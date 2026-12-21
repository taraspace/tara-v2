//! How much one core copy carries: the real queue, workers, Postgres and Redis, with a stand-in model that takes
//! as long as a real one and tools that answer at once. Nothing here reaches a real provider.
//!
//! Ignored by default (it runs for minutes). Run one scenario at a time, release build, against a local
//! throwaway Postgres and Redis:
//!   TEST_DATABASE_URL=postgres://postgres@127.0.0.1/postgres cargo test --release -p tara-chat --test load -- --ignored --nocapture <name>
//! Sizes come from the environment: LOAD_PEOPLE, LOAD_CHATS (each person's at once), LOAD_STEPS (tool steps a
//! reply takes before it answers), LOAD_MODEL_MS (how long one model call takes), LOAD_RESULT_BYTES.
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    extract::State,
    http::{Request, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_chat::{Chat, Limits, Live, ToolFuture, ToolSpec, Tools, router, work};
use tara_gateway::{Gateway, build_providers, parse_routing};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

fn env(name: &str, default: usize) -> usize {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

struct Model {
    steps: usize,
    call_ms: u64,
    calls: AtomicUsize,
    now: AtomicUsize,
    most: AtomicUsize,
    prompt_bytes: AtomicUsize,
}

/// Streams like a provider: a first-token wait, then the rest in 20 pieces. Calls `look` until the reply has
/// made `steps` calls, then answers.
async fn provider(State(model): State<Arc<Model>>, Json(body): Json<Value>) -> Response {
    model.calls.fetch_add(1, Ordering::Relaxed);
    let now = model.now.fetch_add(1, Ordering::Relaxed) + 1;
    model.most.fetch_max(now, Ordering::Relaxed);
    model.prompt_bytes.fetch_add(body["messages"].to_string().len(), Ordering::Relaxed);
    let messages = body["messages"].as_array().unwrap();
    let done = messages
        .iter()
        .rev()
        .take_while(|m| m["role"] != "user")
        .filter(|m| m["role"] == "tool")
        .count();
    let mut pieces: Vec<Value> = if done < model.steps {
        let arguments = json!({"q": format!("step {done}")}).to_string();
        vec![json!({"tool_calls": [{"index": 0, "id": format!("call_{done}"), "type": "function", "function": {"name": "look", "arguments": arguments}}]})]
    } else {
        (0..20).map(|n| json!({"content": format!("part {n} of the answer. ")})).collect()
    };
    pieces.push(json!({}));
    let first = Duration::from_millis(model.call_ms * 2 / 5);
    let each = Duration::from_millis(model.call_ms * 3 / 5 / pieces.len() as u64);
    let model_done = model.clone();
    let stream = futures_util::stream::unfold((pieces.into_iter().enumerate(), false), move |(mut pieces, ended)| {
        let model = model_done.clone();
        async move {
            if ended {
                return None;
            }
            let Some((at, delta)) = pieces.next() else {
                model.now.fetch_sub(1, Ordering::Relaxed);
                let tail = format!(
                    "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
                    json!({"model": "ok", "choices": [{"delta": {}, "finish_reason": "stop"}]}),
                    json!({"model": "ok", "choices": [], "usage": {"prompt_tokens": 100, "completion_tokens": 50, "total_tokens": 150}})
                );
                return Some((Ok::<_, std::io::Error>(Bytes::from(tail)), (pieces, true)));
            };
            tokio::time::sleep(if at == 0 { first } else { each }).await;
            let event = json!({"model": "ok", "choices": [{"delta": delta}]});
            Some((Ok(Bytes::from(format!("data: {event}\n\n"))), (pieces, false)))
        }
    });
    Body::from_stream(stream).into_response()
}

struct Look {
    result: String,
    calls: AtomicUsize,
}

impl Tools for Look {
    fn list(&self) -> Vec<ToolSpec> {
        vec![ToolSpec {
            name: "look".into(),
            description: "look".into(),
            input_schema: json!({"type": "object"}),
            repeatable: true,
            ask_first: false,
            area: "test".into(),
        }]
    }
    fn call<'a>(&'a self, _account: Uuid, _name: &'a str, arguments: Value, _once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            self.calls.fetch_add(1, Ordering::Relaxed);
            Ok(json!({"q": arguments["q"], "found": self.result}))
        })
    }
}

struct Setup {
    db: PgPool,
    app: Router,
    chat: Chat,
    model: Arc<Model>,
    tools: Arc<Look>,
}

async fn setup(per_account: usize) -> Option<Setup> {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(std::env::var("RUST_LOG").unwrap_or_else(|_| "warn".into()))
        .try_init();
    let db = tara_db::testing::fresh_pool_of(env("LOAD_DB_CONNECTIONS", 20) as u32).await?;
    let model = Arc::new(Model {
        steps: env("LOAD_STEPS", 3),
        call_ms: env("LOAD_MODEL_MS", 1500) as u64,
        calls: AtomicUsize::new(0),
        now: AtomicUsize::new(0),
        most: AtomicUsize::new(0),
        prompt_bytes: AtomicUsize::new(0),
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let fake = Router::new().route("/chat/completions", post(provider)).with_state(model.clone());
    tokio::spawn(async move { axum::serve(listener, fake).await });
    let price = json!({"input_usd_per_million": "1", "output_usd_per_million": "1"});
    let config = json!({
        "providers": {"a": {"base_url": base}},
        "prices": {"m": price},
        "routes": [{"provider": "a", "alias": "m", "upstream_model": "ok", "priority": 0}],
    });
    let config = parse_routing(&config.to_string()).unwrap();
    let providers = build_providers(&config.providers, None, |name| name.ends_with("_API_KEY").then(|| "provider-key".into())).unwrap();
    let client = reqwest::Client::new();
    let auth = Auth::new(
        db.clone(),
        client.clone(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let gateway = Arc::new(Gateway::new(db.clone(), auth.clone(), client, config, providers));
    // Chat reaches Tara Gateway over HTTP with each person's built-in key, as in production: serve it on a port.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let gateway_url = format!("http://{}", listener.local_addr().unwrap());
    // SAFETY: set once, before any worker or request reads them.
    unsafe {
        std::env::set_var("GATEWAY_URL", gateway_url);
        std::env::set_var("CORE_API_KEY", "load-test-service-key");
    }
    let served = tara_gateway::router(gateway.clone());
    tokio::spawn(async move { axum::serve(listener, served).await });
    let redis = std::env::var("TEST_REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".into());
    let live = Live::connect(&redis).await.expect("Redis");
    let tools = Arc::new(Look {
        result: "r".repeat(env("LOAD_RESULT_BYTES", 4_000)),
        calls: AtomicUsize::new(0),
    });
    // What production runs with (`Limits::default`), but the per-account limit may be raised to load one copy.
    let limits = Limits {
        per_account: per_account as i64,
        ..Limits::default()
    };
    let chat = Chat::new(db.clone(), auth, gateway, live, tools.clone(), limits);
    let app = router(chat.clone());
    Some(Setup { db, app, chat, model, tools })
}

async fn sign_in(db: &PgPool) -> String {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Load', $2)")
        .bind(user)
        .bind(format!("{user}@load.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    // The gateway holds and charges credit for every model call: enough for any run.
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    tara_wallet::grant(db, user, 100_000_000, &format!("load-{user}"), "test").await.unwrap();
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 3600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap()
}

async fn send(s: &Setup, token: &str, chat: Uuid, text: &str) -> Duration {
    let started = Instant::now();
    let body = json!({"id": Uuid::new_v4(), "text": text, "model": "m"});
    let request = Request::builder()
        .method("POST")
        .uri(format!("/v1/chats/{chat}/turns"))
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = s.app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let text = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    assert_eq!(status, StatusCode::ACCEPTED, "{}", String::from_utf8_lossy(&text));
    started.elapsed()
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    sorted[((sorted.len() - 1) as f64 * p).round() as usize]
}

/// Sends everything, starts one worker loop (one core copy), waits for all of it, and prints one JSON line.
async fn run(name: &str, s: Setup, messages: Vec<(String, Uuid, String)>) -> Value {
    let started = Instant::now();
    let mut accepted: Vec<f64> = Vec::new();
    let worker = tokio::spawn(work(s.chat.clone()));
    // Sent at once from many tasks, as many apps would.
    let s = Arc::new(s);
    let mut sends = tokio::task::JoinSet::new();
    for (token, chat, text) in messages.clone() {
        let s = s.clone();
        sends.spawn(async move { send(&s, &token, chat, &text).await });
    }
    while let Some(took) = sends.join_next().await {
        accepted.push(took.unwrap().as_secs_f64() * 1000.0);
    }
    let (mut most_running, mut most_per_account, mut most_queued) = (0i64, 0i64, 0i64);
    loop {
        let row = sqlx::query(
            "SELECT count(*) FILTER (WHERE status = 'running') AS running,
                    count(*) FILTER (WHERE status = 'queued') AS queued,
                    count(*) FILTER (WHERE status IN ('queued', 'running', 'waiting')) AS open,
                    coalesce((SELECT max(n) FROM (SELECT count(*) AS n FROM core.turn WHERE status = 'running' GROUP BY account_id) a), 0) AS per_account
             FROM core.turn",
        )
        .fetch_one(&s.db)
        .await
        .unwrap();
        most_running = most_running.max(row.get("running"));
        most_queued = most_queued.max(row.get("queued"));
        most_per_account = most_per_account.max(row.get("per_account"));
        if row.get::<i64, _>("open") == 0 {
            break;
        }
        assert!(started.elapsed() < Duration::from_secs(1800), "never finished");
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let wall = started.elapsed().as_secs_f64();
    let times: Vec<(f64, String)> = sqlx::query("SELECT extract(epoch FROM finished_at - created_at)::float8 AS took, status FROM core.turn")
        .fetch_all(&s.db)
        .await
        .unwrap()
        .iter()
        .map(|r| (r.get::<f64, _>("took"), r.get::<String, _>("status")))
        .collect();
    let failed = times.iter().filter(|(_, status)| status != "done").count();
    let mut took: Vec<f64> = times.iter().map(|(t, _)| *t).collect();
    took.sort_by(f64::total_cmp);
    accepted.sort_by(f64::total_cmp);
    let calls = s.model.calls.load(Ordering::Relaxed);
    let ideal = (s.model.steps + 1) as f64 * s.model.call_ms as f64 / 1000.0;
    let out = json!({
        "scenario": name,
        "turns": messages.len(),
        "failed": failed,
        "wall_s": (wall * 10.0).round() / 10.0,
        "turns_per_s": ((messages.len() as f64 / wall) * 100.0).round() / 100.0,
        "model_calls": calls,
        "model_calls_per_s": ((calls as f64 / wall) * 10.0).round() / 10.0,
        "tool_calls": s.tools.calls.load(Ordering::Relaxed),
        "tool_calls_per_s": ((s.tools.calls.load(Ordering::Relaxed) as f64 / wall) * 10.0).round() / 10.0,
        "avg_prompt_kb": s.model.prompt_bytes.load(Ordering::Relaxed).checked_div(calls).unwrap_or(0) / 1000,
        "most_model_calls_at_once": s.model.most.load(Ordering::Relaxed),
        "most_running": most_running,
        "most_running_one_account": most_per_account,
        "most_queued": most_queued,
        "reply_ideal_s": ideal,
        "reply_p50_s": (percentile(&took, 0.5) * 10.0).round() / 10.0,
        "reply_p95_s": (percentile(&took, 0.95) * 10.0).round() / 10.0,
        "reply_max_s": (percentile(&took, 1.0) * 10.0).round() / 10.0,
        "send_p50_ms": percentile(&accepted, 0.5).round(),
        "send_p95_ms": percentile(&accepted, 0.95).round(),
        "steps": s.model.steps,
        "model_ms": s.model.call_ms,
    });
    println!("LOAD {out}");
    s.chat.shut_down();
    let _ = tokio::time::timeout(Duration::from_secs(30), worker).await;
    out
}

/// Many people, each with several chats running at once: how much one copy carries.
#[tokio::test]
#[ignore]
async fn many_people() {
    let Some(s) = setup(16).await else { return };
    let (people, chats) = (env("LOAD_PEOPLE", 50), env("LOAD_CHATS", 2));
    let mut messages = Vec::new();
    for _ in 0..people {
        let token = sign_in(&s.db).await;
        for n in 0..chats {
            messages.push((token.clone(), Uuid::new_v4(), format!("task {n}")));
        }
    }
    let out = run("many_people", s, messages).await;
    assert_eq!(out["failed"], 0);
}

/// One person opening many sessions at once: at most `CHAT_PER_ACCOUNT` (16) run, the rest wait their turn.
#[tokio::test]
#[ignore]
async fn one_person_many_sessions() {
    let Some(s) = setup(16).await else { return };
    let token = sign_in(&s.db).await;
    let messages = (0..env("LOAD_CHATS", 40))
        .map(|n| (token.clone(), Uuid::new_v4(), format!("task {n}")))
        .collect();
    let out = run("one_person_many_sessions", s, messages).await;
    assert_eq!(out["failed"], 0);
    assert!(out["most_running_one_account"].as_i64().unwrap() <= 16);
}

/// One person sending several messages into one session at once: they queue and are answered one at a time.
#[tokio::test]
#[ignore]
async fn one_session_queue() {
    let Some(s) = setup(16).await else { return };
    let token = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let messages = (0..env("LOAD_QUEUED", 5)).map(|n| (token.clone(), chat, format!("message {n}"))).collect();
    let out = run("one_session_queue", s, messages).await;
    assert_eq!(out["failed"], 0);
    assert_eq!(out["most_running"], 1, "one reply at a time inside a chat");
}

/// How long one database round trip takes from the core's client, before blaming the core for slowness.
#[tokio::test]
#[ignore]
async fn database_round_trip() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    for (what, sql) in [("select", "SELECT 1"), ("write", "SELECT pg_current_xact_id()")] {
        let started = Instant::now();
        for _ in 0..200 {
            sqlx::query(sql).execute(&db).await.unwrap();
        }
        println!("LOAD {what}: {:.2} ms each", started.elapsed().as_secs_f64() * 1000.0 / 200.0);
    }
    let mut one = db.acquire().await.unwrap();
    let started = Instant::now();
    for _ in 0..200 {
        sqlx::raw_sql("SELECT 1").execute(&mut *one).await.unwrap();
    }
    println!(
        "LOAD simple protocol, one connection: {:.2} ms each",
        started.elapsed().as_secs_f64() * 1000.0 / 200.0
    );
    let started = Instant::now();
    for _ in 0..200 {
        sqlx::query("SELECT 1").execute(&mut *one).await.unwrap();
    }
    println!(
        "LOAD extended protocol, one connection: {:.2} ms each",
        started.elapsed().as_secs_f64() * 1000.0 / 200.0
    );
}

/// The same for Redis, from the same program, to tell a slow database from a slow machine.
#[tokio::test]
#[ignore]
async fn redis_round_trip() {
    let client = redis::Client::open("redis://127.0.0.1:6379").unwrap();
    let mut connection = client.get_multiplexed_async_connection().await.unwrap();
    let started = Instant::now();
    for _ in 0..200 {
        let _: String = redis::cmd("PING").query_async(&mut connection).await.unwrap();
    }
    println!("LOAD redis: {:.2} ms each", started.elapsed().as_secs_f64() * 1000.0 / 200.0);
    let started = Instant::now();
    for _ in 0..50 {
        let stream = tokio::net::TcpStream::connect("127.0.0.1:5433").await.unwrap();
        drop(stream);
    }
    println!("LOAD tcp connect to postgres: {:.2} ms each", started.elapsed().as_secs_f64() * 1000.0 / 50.0);
}
