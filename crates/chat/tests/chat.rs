//! The whole path with a fake model: queued messages, tools, subagents, crashes, stops and who may look.
//! Needs `TEST_DATABASE_URL` and Redis (`TEST_REDIS_URL`, else the local one).
use std::{
    sync::{
        Arc, Mutex,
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
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_key, encode};
use tara_chat::{Chat, Limits, Live, ToolFuture, ToolSpec, Tools, router, work};
use tara_gateway::{Gateway, build_providers, parse_routing};
use tokio::task::JoinHandle;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

#[derive(Default)]
struct Model {
    calls: AtomicUsize,
    helpers_now: AtomicUsize,
    helpers_most: AtomicUsize,
    /// The tools offered in the latest request.
    offered: Mutex<Vec<String>>,
    /// The messages of every request, so tests can see what the model was shown.
    seen: Mutex<Vec<Value>>,
    /// The `reasoning_effort` of every request.
    efforts: Mutex<Vec<Value>>,
}

fn call(index: usize, name: &str, arguments: &Value) -> [Value; 2] {
    let arguments = arguments.to_string();
    let (a, b) = arguments.split_at(arguments.len() / 2);
    [
        // Providers send a call in pieces, and may use the same id again in a later step.
        json!({"tool_calls": [{"index": index, "id": "call_0", "function": {"name": name, "arguments": a}}]}),
        json!({"tool_calls": [{"index": index, "function": {"arguments": b}}]}),
    ]
}

/// Answers by what it was last told. A real provider refuses a call without an answer, so this one does too.
async fn provider(State(model): State<Arc<Model>>, Json(body): Json<Value>) -> Response {
    model.calls.fetch_add(1, Ordering::SeqCst);
    let messages = body["messages"].as_array().unwrap();
    model.seen.lock().unwrap().push(json!(messages));
    model.efforts.lock().unwrap().push(body["reasoning_effort"].clone());
    let asked = messages.iter().filter_map(|m| m["tool_calls"].as_array()).map(Vec::len).sum::<usize>();
    let answered = messages.iter().filter(|m| m["role"] == "tool").count();
    if asked != answered {
        return (StatusCode::BAD_REQUEST, "unanswered tool call").into_response();
    }
    let last = messages.last().unwrap();
    let said = last["content"].as_str().unwrap_or("").to_owned();
    *model.offered.lock().unwrap() = body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["function"]["name"].as_str().map(str::to_owned))
        .collect();
    let genius_parent = messages
        .iter()
        .any(|m| m["content"].as_str().is_some_and(|c| c.starts_with("Genius Mode is on")));
    let helper = messages[0]["role"] == "system"
        && !genius_parent
        && said != "delegate"
        && !said.starts_with("use ")
        && !said.starts_with("load ")
        && last["role"] != "tool";
    let mut deltas = Vec::new();
    let mut pause = Duration::ZERO;
    let first = messages.iter().find(|m| m["role"] == "user").and_then(|m| m["content"].as_str()).unwrap_or("");
    let told = messages
        .iter()
        .filter(|m| m["content"].as_str().is_some_and(|c| c.starts_with("[Automatic note")))
        .count();
    if first == "loop forever" || first == "loop until told" && told == 0 {
        deltas.extend(call(0, "look", &json!({"q": "same"})));
    } else if first == "loop until told" {
        deltas.push(json!({"content": "found another way"}));
    } else if first == "long work" && model.calls.load(Ordering::SeqCst) <= 130 {
        deltas.extend(call(0, "look", &json!({"q": model.calls.load(Ordering::SeqCst)})));
    } else if first == "long work" {
        deltas.push(json!({"content": "all finished"}));
    } else if helper {
        let now = model.helpers_now.fetch_add(1, Ordering::SeqCst) + 1;
        model.helpers_most.fetch_max(now, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(150)).await;
        model.helpers_now.fetch_sub(1, Ordering::SeqCst);
        deltas.push(json!({"content": format!("did {said}")}));
    } else if last["role"] == "tool" {
        let results: Vec<&str> = messages
            .iter()
            .rev()
            .take_while(|m| m["role"] == "tool")
            .filter_map(|m| m["content"].as_str())
            .collect();
        deltas.push(json!({"content": format!("got {}", results.into_iter().rev().collect::<Vec<_>>().join("; "))}));
    } else if let Some(name) = said.strip_prefix("use ") {
        deltas.extend(call(0, name, &json!({"q": "x"})));
    } else if let Some(name) = said.strip_prefix("leave ") {
        deltas.extend(call(0, name, &json!({"q": "x", "background": true})));
    } else if let Some(query) = said.strip_prefix("find ") {
        deltas.extend(call(0, "search_tools", &json!({"query": query})));
    } else if let Some(names) = said.strip_prefix("load ") {
        let names: Vec<&str> = names.split(',').map(str::trim).filter(|name| !name.is_empty()).collect();
        deltas.extend(call(0, "load_tools", &json!({"names": names})));
    } else if let Some(names) = said.strip_prefix("unload ") {
        let names: Vec<&str> = names.split(',').map(str::trim).filter(|name| !name.is_empty()).collect();
        deltas.extend(call(0, "unload_tools", &json!({"names": names})));
    } else if let Some(question) = said.strip_prefix("ask ") {
        deltas.extend(call(0, "ask_user", &json!({"question": question, "options": ["red", "blue"]})));
    } else if said.starts_with("think") {
        deltas.push(json!({"reasoning_content": "weighing "}));
        deltas.push(json!({"reasoning": "it up", "citations": ["a"]}));
        deltas.push(json!({"citations": ["b"]}));
        deltas.push(json!({"content": "decided"}));
    } else if said == "long look" {
        deltas.extend(call(0, "look", &json!({"q": "x".repeat(6000)})));
    } else if said == "delegate" {
        deltas.extend(call(0, "spawn_agent", &json!({"task": "use pay"})));
    } else if let Some(count) = said.strip_prefix("split ") {
        for part in 0..count.parse::<usize>().unwrap() {
            deltas.extend(call(part, "spawn_agent", &json!({"task": format!("part {part}")})));
        }
    } else if said == "silent" {
        // Nothing comes back: not even the start of an answer.
        tokio::time::sleep(Duration::from_secs(30)).await;
    } else if said == "write a long file" {
        // Half of the call's arguments, then a long wait for the rest.
        deltas.extend(call(0, "note", &json!({"q": "x".repeat(200)})));
        pause = Duration::from_secs(30);
    } else if said == "ponder" {
        deltas.push(json!({"reasoning_content": "hmm "}));
        pause = Duration::from_secs(10);
        deltas.push(json!({"content": "a long thought"}));
    } else if said.starts_with("slow") {
        deltas.push(json!({"content": "begun "}));
        pause = Duration::from_millis(1500);
        deltas.push(json!({"content": "finished"}));
    } else {
        deltas.push(json!({"content": format!("echo: {said}")}));
    }
    let mut events: Vec<String> = deltas
        .into_iter()
        .map(|delta| json!({"model": "ok", "choices": [{"delta": delta}]}).to_string())
        .collect();
    events.push(json!({"model": "ok", "choices": [{"delta": {}, "finish_reason": "stop"}]}).to_string());
    events.push(json!({"model": "ok", "choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}).to_string());
    events.push("[DONE]".into());
    let stream = futures_util::stream::unfold((events.into_iter().enumerate(), pause), |(mut events, pause)| async move {
        let (at, event) = events.next()?;
        if at == 1 {
            tokio::time::sleep(pause).await;
        }
        Some((Ok::<_, std::io::Error>(Bytes::from(format!("data: {event}\n\n"))), (events, pause)))
    });
    Body::from_stream(stream).into_response()
}

/// `look` may be run again, `note` and `slow_note` may not. `slow_note` hangs the first time. `pay` needs a yes.
#[derive(Default)]
struct Fake {
    ran: Mutex<Vec<(String, String)>>,
    pinned: Mutex<Option<Vec<String>>>,
    /// Offers `slow_note` only on demand.
    on_demand: Mutex<bool>,
    /// Puts `slow_note` in a kit that the word "kitty" calls for.
    kit: Mutex<bool>,
    /// How long `slow_note` hangs the first time, in place of 30 seconds.
    hang: Mutex<Option<Duration>>,
    /// Says `slow_note` made again joins the work it began.
    joins: Mutex<bool>,
    given: Mutex<Vec<Value>>,
}

impl Fake {
    fn ran(&self, name: &str) -> Vec<String> {
        self.ran
            .lock()
            .unwrap()
            .iter()
            .filter(|(n, _)| n == name)
            .map(|(_, once)| once.clone())
            .collect()
    }
}

impl Tools for Fake {
    fn slow(&self, name: &str) -> bool {
        name == "slow_note"
    }

    fn again(&self, name: &str, _arguments: &Value) -> bool {
        name == "slow_note" && *self.joins.lock().unwrap()
    }

    fn brief(&self) -> Option<String> {
        self.kit.lock().unwrap().then(|| "The brief.".into())
    }

    fn show(&self, name: &str, arguments: &Value, _result: &Value) -> Option<Value> {
        (name == "pay").then(|| json!({"app": "till", "id": arguments["q"]}))
    }

    fn pinned(&self) -> Option<Vec<String>> {
        self.pinned.lock().unwrap().clone()
    }

    fn on_demand(&self) -> Option<tara_chat::ToolGroup> {
        self.on_demand.lock().unwrap().then(|| tara_chat::ToolGroup {
            names: vec!["slow_note".into()],
            words: &["poster"],
            brief: "The guide.".into(),
            hint: "The hint.".into(),
        })
    }

    fn kits(&self) -> Vec<tara_chat::Kit> {
        let kit = tara_chat::Kit {
            name: "cat",
            about: "cats",
            names: vec!["slow_note".into()],
            words: &["cat"],
            ready: &["kitty"],
            guide: "How cats work.",
        };
        self.kit.lock().unwrap().then_some(kit).into_iter().collect()
    }

    fn list(&self) -> Vec<ToolSpec> {
        ["look", "note", "slow_note", "pay"]
            .map(|name| ToolSpec {
                name: name.into(),
                description: "test".into(),
                input_schema: json!({"type": "object"}),
                repeatable: name == "look",
                ask_first: name == "pay",
                area: "test".into(),
            })
            .into()
    }

    fn call<'a>(&'a self, _account: Uuid, name: &'a str, arguments: Value, once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            let before = self.ran(name).len();
            self.ran.lock().unwrap().push((name.into(), once.into()));
            self.given.lock().unwrap().push(arguments.clone());
            if name == "slow_note" && before == 0 {
                let hang = self.hang.lock().unwrap().unwrap_or(Duration::from_secs(30));
                tokio::time::sleep(hang).await;
            }
            Ok(json!({"saw": arguments["q"], "nul": "a\u{0}b"}))
        })
    }
}

struct Setup {
    db: PgPool,
    auth: Auth,
    chat: Chat,
    app: Router,
    model: Arc<Model>,
    tools: Arc<Fake>,
}

impl Setup {
    fn worker(&self) -> JoinHandle<()> {
        tokio::spawn(work(self.chat.clone()))
    }
}

async fn setup() -> Option<Setup> {
    setup_waiting(Duration::from_secs(600)).await
}

async fn setup_waiting(answer_within: Duration) -> Option<Setup> {
    let db = tara_db::testing::fresh_pool().await?;
    let model = Arc::new(Model::default());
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
    // Chat reaches the gateway over HTTP with the person's built-in key, as in production; each test serves its own,
    // since each has its own database. The built-in key is sealed with, and sent beside, CORE_API_KEY.
    static SERVICE_KEY: std::sync::Once = std::sync::Once::new();
    // SAFETY: every test sets the same value, once, before anything here reads it.
    SERVICE_KEY.call_once(|| unsafe { std::env::set_var("CORE_API_KEY", "chat-test-service-key") });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let gateway_url = format!("http://{}", listener.local_addr().unwrap());
    let served = tara_gateway::router(gateway.clone());
    tokio::spawn(async move { axum::serve(listener, served).await });
    let redis = std::env::var("TEST_REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".into());
    let live = Live::connect(&redis).await.expect("Redis");
    let tools = Arc::new(Fake::default());
    let limits = Limits {
        per_copy: 64,
        per_account: 3,
        lease: Duration::from_secs(2),
        heartbeat: Duration::from_millis(100),
        poll: Duration::from_millis(50),
        drain: Duration::from_millis(100),
        answer_within,
    };
    let chat = Chat::new(db.clone(), auth.clone(), gateway, live, tools.clone(), limits).with_gateway_url(gateway_url);
    let app = router(chat.clone());
    Some(Setup {
        db,
        auth,
        chat,
        app,
        model,
        tools,
    })
}

/// A signed-in person: their id and the token the app would send.
async fn sign_in(db: &PgPool) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
        .bind(user)
        .bind(format!("{user}@test.local"))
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
    // The gateway holds and charges credit for every model call, and there is no free credit: give some.
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    tara_wallet::grant(db, user, 1_000_000, &format!("test-{user}"), "test").await.unwrap();
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    (user, encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap())
}

async fn request(app: &Router, token: &str, method: &str, path: &str, body: Option<Value>) -> (StatusCode, String) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

async fn send(s: &Setup, token: &str, chat: Uuid, text: &str) -> Uuid {
    let turn = Uuid::new_v4();
    let (status, body) = request(
        &s.app,
        token,
        "POST",
        &format!("/v1/chats/{chat}/turns"),
        Some(json!({"id": turn, "text": text, "model": "m"})),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    turn
}

async fn read(s: &Setup, token: &str, chat: Uuid) -> Value {
    let (status, body) = request(&s.app, token, "GET", &format!("/v1/chats/{chat}"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    serde_json::from_str(&body).unwrap()
}

/// The chat once nothing in it is still being worked on.
async fn settled(s: &Setup, token: &str, chat: Uuid) -> Value {
    let started = Instant::now();
    loop {
        let value = read(s, token, chat).await;
        let open = value["turns"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| ["queued", "running", "waiting"].contains(&t["status"].as_str().unwrap()));
        if !open {
            return value;
        }
        assert!(started.elapsed() < Duration::from_secs(60), "never settled: {value}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn said(chat: &Value) -> Vec<&str> {
    chat["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["text"].as_str().unwrap())
        .filter(|t| !t.is_empty())
        .collect()
}

fn statuses(chat: &Value) -> Vec<&str> {
    chat["turns"].as_array().unwrap().iter().map(|t| t["status"].as_str().unwrap()).collect()
}

async fn until(what: &str, mut check: impl FnMut() -> bool) {
    let started = Instant::now();
    while !check() {
        assert!(started.elapsed() < Duration::from_secs(20), "waited too long for {what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn count(db: &PgPool, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(db).await.unwrap()
}

#[tokio::test]
async fn a_message_is_answered_with_nobody_watching_once_and_in_order() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    // Queued while no worker runs, then sent again as after a lost answer.
    let turn = send(&s, &token, chat, "hello there?").await;
    let again = json!({"id": turn, "text": "hello there?", "model": "m"});
    assert_eq!(
        request(&s.app, &token, "POST", &format!("/v1/chats/{chat}/turns"), Some(again)).await.0,
        StatusCode::ACCEPTED
    );
    send(&s, &token, chat, "and this").await;
    s.worker();
    let value = settled(&s, &token, chat).await;
    assert_eq!(value["title"], "Hello there");
    assert_eq!(said(&value), ["hello there?", "echo: hello there?", "and this", "echo: and this"]);
    assert_eq!(statuses(&value), ["done", "done"]);
    // The gateway writes the charge just after the stream it is for ends.
    let started = Instant::now();
    while count(&s.db, "SELECT count(*) FROM core.generation WHERE source = 'app' AND cost > 0").await != 2 {
        assert!(started.elapsed() < Duration::from_secs(20), "both replies are charged");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // Coming back later: the finished reply's pieces and its end are still there to read.
    let (status, events) = request(&s.app, &token, "GET", &format!("/v1/turns/{turn}/events"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(events.contains("echo: hello there?") && events.contains(r#""type":"end""#), "{events}");

    let (_, found) = request(&s.app, &token, "GET", "/v1/chats?q=hello+echo", None).await;
    assert!(found.contains("Hello there"), "{found}");
    let (_, none) = request(&s.app, &token, "GET", "/v1/chats?q=hello+%25", None).await;
    assert!(!none.contains("Hello there"), "{none}");
}

#[tokio::test]
async fn tools_run_once_on_the_server_and_their_answers_reach_the_model() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    send(&s, &token, chat, "use note").await;
    settled(&s, &token, chat).await;
    send(&s, &token, chat, "use note").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done", "done"], "{value}");
    assert!(said(&value)[1].starts_with("got {"), "{value}");
    let ran = s.tools.ran("note");
    assert_eq!(ran.len(), 2);
    assert_ne!(ran[0], ran[1], "each call has its own key though the provider reused its id");

    send(&s, &token, chat, "use missing").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(*said(&value).last().unwrap(), "got There is no such tool.");
}

#[tokio::test]
async fn a_reply_has_no_step_limit_and_a_stuck_one_still_ends_with_an_answer() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    s.worker();
    // More steps than the old limit of 100, all of them new.
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "long work").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!((statuses(&value), *said(&value).last().unwrap()), (vec!["done"], "all finished"));
    assert_eq!(s.tools.ran("look").len(), 130);

    // Told once, it goes on another way. The note is not shown as something the person wrote.
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "loop until told").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(said(&value), ["loop until told", "found another way"]);
    assert_eq!(s.tools.ran("look").len(), 134);

    // It never listens: twelve calls run, no more, and the person gets words and not an error.
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "loop forever").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert!(said(&value).last().unwrap().starts_with("I got stuck"), "{value}");
    assert_eq!(s.tools.ran("look").len(), 146);
}

#[tokio::test]
async fn progressive_loading_loads_once_per_chat_until_unloaded() {
    let Some(s) = setup().await else { return };
    *s.tools.pinned.lock().unwrap() = Some(vec!["look".into()]);
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let _worker = s.worker();

    // A catalog tool the model was not offered cannot run before it is loaded.
    send(&s, &token, chat, "use note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("not loaded"), "{value}");
    assert!(s.tools.ran("note").is_empty());

    // Search returns a compact card, and loading adds the full tool to the next step.
    send(&s, &token, chat, "find note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("\"name\":\"note\""), "{value}");
    send(&s, &token, chat, "load note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("\"loaded\":[\"note\"]"), "{value}");
    let offered = s.model.offered.lock().unwrap().clone();
    assert!(offered.iter().any(|name| name == "look"), "{offered:?}");
    assert!(offered.iter().any(|name| name == "note"), "{offered:?}");
    assert!(offered.iter().any(|name| name == "search_tools"), "{offered:?}");
    assert!(offered.iter().any(|name| name == "load_tools"), "{offered:?}");
    assert!(offered.iter().any(|name| name == "unload_tools"), "{offered:?}");
    assert!(!offered.iter().any(|name| name == "slow_note"), "{offered:?}");

    // The tool stays loaded for the rest of this chat session.
    send(&s, &token, chat, "hello").await;
    let _ = settled(&s, &token, chat).await;
    let offered = s.model.offered.lock().unwrap().clone();
    assert!(offered.iter().any(|name| name == "note"), "{offered:?}");

    // A new chat starts from the pinned set only.
    let other = Uuid::new_v4();
    send(&s, &token, other, "hello").await;
    let _ = settled(&s, &token, other).await;
    let offered = s.model.offered.lock().unwrap().clone();
    assert!(!offered.iter().any(|name| name == "note"), "{offered:?}");

    // Unloading removes it on the next step; using it again is refused until it is loaded again.
    send(&s, &token, chat, "unload note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("\"unloaded\":[\"note\"]"), "{value}");
    let offered = s.model.offered.lock().unwrap().clone();
    assert!(!offered.iter().any(|name| name == "note"), "{offered:?}");
    send(&s, &token, chat, "use note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("not loaded"), "{value}");
    assert!(s.tools.ran("note").is_empty());

    // Pinned tools cannot be unloaded, and a tool can be loaded again after unloading.
    send(&s, &token, chat, "unload look").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("cannot be unloaded"), "{value}");
    send(&s, &token, chat, "load note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("\"loaded\":[\"note\"]"), "{value}");
    send(&s, &token, chat, "use note").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).join("\n").contains("\"saw\":\"x\""), "{value}");
    assert_eq!(s.tools.ran("note").len(), 1);
}

#[tokio::test]
async fn reasoning_and_how_the_call_went_reach_screens_and_not_the_model() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turns = format!("/v1/chats/{chat}/turns");
    let turn = Uuid::new_v4();
    let mut message = json!({"id": turn, "text": "think apples", "model": "m", "effort": "loads"});
    assert_eq!(request(&s.app, &token, "POST", &turns, Some(message.clone())).await.0, StatusCode::BAD_REQUEST);
    // `m` has no thinking control, so a level that exists is refused too: a switch is never for show.
    message["effort"] = json!("high");
    assert_eq!(request(&s.app, &token, "POST", &turns, Some(message.clone())).await.0, StatusCode::BAD_REQUEST);
    message.as_object_mut().unwrap().remove("effort");
    assert_eq!(request(&s.app, &token, "POST", &turns, Some(message)).await.0, StatusCode::ACCEPTED);
    let value = settled(&s, &token, chat).await;

    let reply = &value["messages"][1];
    assert_eq!((&reply["text"], &reply["reasoning"]), (&json!("decided"), &json!("weighing it up")), "{value}");
    assert_eq!((&reply["model"], &reply["finish_reason"]), (&json!("m"), &json!("stop")));
    assert_eq!(reply["usage"]["total_tokens"], 15, "{reply}");
    // What a provider sends that has no field of its own is kept too.
    assert_eq!(reply["extra"]["citations"], json!(["a", "b"]), "{reply}");
    assert!(
        reply["request_id"].is_string() && reply["ms"].is_u64() && reply["reasoning_ms"].is_u64(),
        "{reply}"
    );
    assert!(reply["at"].as_str().unwrap().ends_with('Z'));
    let shown = &value["turns"][0];
    assert_eq!((&shown["model"], &shown["effort"]), (&json!("m"), &Value::Null));
    assert!(shown["created_at"].is_string() && shown["finished_at"].is_string());
    let (_, events) = request(&s.app, &token, "GET", &format!("/v1/turns/{turn}/events"), None).await;
    assert!(events.contains(r#""type":"reasoning""#), "{events}");

    send(&s, &token, chat, "and pears").await;
    settled(&s, &token, chat).await;
    let efforts = s.model.efforts.lock().unwrap().clone();
    assert_eq!(efforts, [Value::Null, Value::Null]);
    let sent = s.model.seen.lock().unwrap().last().unwrap().to_string();
    assert!(!sent.contains("tara_") && !sent.contains("weighing"), "{sent}");
}

#[tokio::test]
async fn a_tool_call_is_shown_with_what_it_was_given_and_gave_back() {
    let Some(s) = setup().await else { return };
    let (owner, token) = sign_in(&s.db).await;
    let (_, theirs) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send(&s, &token, chat, "long look").await;
    let value = settled(&s, &token, chat).await;

    let shown = &value["messages"][1]["calls"][0];
    assert_eq!(
        (&shown["name"], &shown["ok"], &shown["cut"]),
        (&json!("look"), &json!(true), &json!(true)),
        "{value}"
    );
    assert_eq!(shown["arguments"].as_str().unwrap().len(), 4000);
    assert_eq!(shown["result"].as_str().unwrap().len(), 4000);
    assert!(shown["started_at"].is_string() && shown["finished_at"].is_string());

    let path = format!("/v1/turns/{turn}/calls/{}", shown["id"].as_str().unwrap());
    let (status, whole) = request(&s.app, &token, "GET", &path, None).await;
    assert_eq!(status, StatusCode::OK, "{whole}");
    let whole: Value = serde_json::from_str(&whole).unwrap();
    assert!(whole["arguments"].as_str().unwrap().len() > 6000 && whole["result"].as_str().unwrap().len() > 6000);
    assert_eq!(whole["ok"], true);

    let key = add_key(&s.auth, owner, "ci", "gateway").await.unwrap().key;
    for (who, expected) in [
        (theirs.as_str(), StatusCode::NOT_FOUND),
        (key.as_str(), StatusCode::FORBIDDEN),
        ("nobody", StatusCode::UNAUTHORIZED),
    ] {
        assert_eq!(request(&s.app, who, "GET", &path, None).await.0, expected);
    }
    let unknown = format!("/v1/turns/{turn}/calls/nothing");
    assert_eq!(request(&s.app, &token, "GET", &unknown, None).await.0, StatusCode::NOT_FOUND);

    let (_, events) = request(&s.app, &token, "GET", &format!("/v1/turns/{turn}/events"), None).await;
    assert!(events.contains(r#""arguments":"#) && events.contains(r#""result":"#), "events carry both");
}

#[tokio::test]
async fn many_subagents_run_in_parallel_within_the_account_limit() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    s.worker(); // two copies of the core
    send(&s, &token, chat, "split 12").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    let answer = *said(&value).last().unwrap();
    let expected: Vec<String> = (0..12).map(|i| format!("did part {i}")).collect();
    assert_eq!(answer, format!("got {}", expected.join("; ")), "every result, in the order asked");
    let agents = value["turns"][0]["agents"].as_array().unwrap();
    assert_eq!(agents.len(), 12);
    assert!(agents.iter().all(|a| a["status"] == "done"));
    let most = s.model.helpers_most.load(Ordering::SeqCst);
    assert!((2..=3).contains(&most), "ran side by side, never above the limit: {most}");
    assert_eq!(s.model.calls.load(Ordering::SeqCst), 14, "one to ask, one each helper, one to finish");

    send(&s, &token, chat, "split 60").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(value["turns"][1]["agents"].as_array().unwrap().len(), 50);
    assert_eq!(statuses(&value), ["done", "done"]);
}

#[tokio::test]
async fn a_dead_worker_is_replaced_and_an_action_is_not_repeated() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let first = s.worker();
    send(&s, &token, chat, "use slow_note").await;
    until("the tool to start", || !s.tools.ran("slow_note").is_empty()).await;
    first.abort(); // the process dies mid-action
    s.worker();
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert_eq!(s.tools.ran("slow_note").len(), 1);
    assert!(said(&value).last().unwrap().contains("may or may not have happened"), "{value}");
}

#[tokio::test]
async fn a_reply_cut_off_by_a_crash_is_made_again_once() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let first = s.worker();
    send(&s, &token, chat, "slow one").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    first.abort();
    s.worker();
    let value = settled(&s, &token, chat).await;
    assert_eq!(said(&value), ["slow one", "begun finished"]);
    assert_eq!(statuses(&value), ["done"]);
}

#[tokio::test]
async fn a_shutting_down_copy_hands_its_work_back() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let worker = s.worker();
    send(&s, &token, chat, "slow one").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    s.chat.shut_down();
    worker.await.unwrap();
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE status = 'queued' AND attempts = 0").await, 1);
}

#[tokio::test]
async fn stop_ends_a_reply_and_its_subagents_and_the_chat_goes_on() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send(&s, &token, chat, "slow one").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        request(&s.app, &token, "POST", &format!("/v1/turns/{turn}/stop"), None).await.0,
        StatusCode::NO_CONTENT
    );
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["stopped"]);
    assert_eq!(said(&value), ["slow one", "begun "], "what was shown is kept");

    let turn = send(&s, &token, chat, "split 20").await;
    until("helpers to run", || s.model.helpers_most.load(Ordering::SeqCst) > 0).await;
    request(&s.app, &token, "POST", &format!("/v1/turns/{turn}/stop"), None).await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value)[1], "stopped");
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(
        count(&s.db, "SELECT count(*) FROM core.turn WHERE status IN ('queued', 'running', 'waiting')").await,
        0
    );

    // The stopped reply left calls without answers; the model is still given a history it accepts.
    send(&s, &token, chat, "still there").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value)[2], "done", "{value}");
}

/// Presses Stop and returns once the reply has ended, well before any heartbeat, model or tool would end it.
async fn stop_now(s: &Setup, token: &str, chat: Uuid, turn: Uuid) -> Value {
    let started = Instant::now();
    assert_eq!(
        request(&s.app, token, "POST", &format!("/v1/turns/{turn}/stop"), None).await.0,
        StatusCode::NO_CONTENT
    );
    let value = settled(s, token, chat).await;
    assert!(started.elapsed() < Duration::from_secs(5), "stopping took {:?}", started.elapsed());
    value
}

/// A worker that would take a minute to look by itself, so only being told of Stop ends a reply in time.
fn slow_to_beat(s: &mut Setup) {
    s.chat.limits.heartbeat = Duration::from_secs(60);
    s.chat.limits.lease = Duration::from_secs(120);
}

#[tokio::test]
async fn stop_while_a_call_is_being_written_ends_the_reply_and_runs_nothing() {
    let Some(mut s) = setup().await else { return };
    slow_to_beat(&mut s);
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send(&s, &token, chat, "write a long file").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let value = stop_now(&s, &token, chat, turn).await;
    assert_eq!(statuses(&value), ["stopped"], "{value}");
    assert!(s.tools.ran("note").is_empty(), "a half-written call never runs");
    send(&s, &token, chat, "still there").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["stopped", "done"], "{value}");
}

#[tokio::test]
async fn stop_before_the_models_first_byte_ends_the_reply_at_once() {
    let Some(mut s) = setup().await else { return };
    slow_to_beat(&mut s);
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send(&s, &token, chat, "silent").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    // The Stop reaches another copy of the core than the one working on the reply.
    let redis = std::env::var("TEST_REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".into());
    let live = Live::connect(&redis).await.expect("Redis");
    s.app = router(Chat::new(
        s.db.clone(),
        s.auth.clone(),
        s.chat.gateway.clone(),
        live,
        s.tools.clone(),
        s.chat.limits.clone(),
    ));
    let value = stop_now(&s, &token, chat, turn).await;
    assert_eq!(statuses(&value), ["stopped"], "{value}");
    assert_eq!(said(&value), ["silent"]);
}

#[tokio::test]
async fn stop_while_a_tool_runs_ends_the_reply_and_never_runs_it_again() {
    let Some(mut s) = setup().await else { return };
    slow_to_beat(&mut s);
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send(&s, &token, chat, "use slow_note").await;
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    let value = stop_now(&s, &token, chat, turn).await;
    assert_eq!(statuses(&value), ["stopped"], "{value}");
    send(&s, &token, chat, "did it happen").await;
    settled(&s, &token, chat).await;
    assert_eq!(s.tools.ran("slow_note").len(), 1, "an action is never run twice");
    let last = s.model.seen.lock().unwrap().last().unwrap().to_string();
    assert!(last.contains("It may or may not have happened"), "{last}");
}

/// Nothing works on a reply that waits its turn (or a retry, or its helpers), so Stop itself tells whoever watches.
#[tokio::test]
async fn stopping_a_reply_nothing_works_on_tells_its_watchers() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let turn = send(&s, &token, chat, "hello").await;
    let (app, watching, path) = (s.app.clone(), token.clone(), format!("/v1/turns/{turn}/events"));
    let watch = tokio::spawn(async move { request(&app, &watching, "GET", &path, None).await });
    // Past the first seconds, when a quiet stream is only looked at every ten.
    tokio::time::sleep(Duration::from_millis(5600)).await;
    let started = Instant::now();
    request(&s.app, &token, "POST", &format!("/v1/turns/{turn}/stop"), None).await;
    let (_, events) = watch.await.unwrap();
    assert!(events.contains(r#""status":"stopped""#), "{events}");
    assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
}

#[tokio::test]
async fn only_the_owner_signed_in_can_reach_a_chat() {
    let Some(s) = setup().await else { return };
    let (owner, mine) = sign_in(&s.db).await;
    let (_, theirs) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let turn = send(&s, &mine, chat, "private").await;
    let key = add_key(&s.auth, owner, "ci", "gateway").await.unwrap().key;

    let routes = [
        ("GET", format!("/v1/chats/{chat}"), None),
        ("PATCH", format!("/v1/chats/{chat}"), Some(json!({"title": "taken"}))),
        ("PATCH", format!("/v1/chats/{chat}"), Some(json!({"pinned": true}))),
        ("DELETE", format!("/v1/chats/{chat}"), None),
        ("POST", format!("/v1/chats/{chat}/restore"), None),
        ("GET", format!("/v1/chats/{chat}/orbit"), None),
        ("PUT", format!("/v1/chats/{chat}/orbit"), Some(json!({"tabs": ["notes"]}))),
        (
            "POST",
            format!("/v1/chats/{chat}/turns"),
            Some(json!({"id": Uuid::new_v4(), "text": "in", "model": "m"})),
        ),
        ("GET", format!("/v1/turns/{turn}/events"), None),
        ("POST", format!("/v1/turns/{turn}/stop"), None),
    ];
    for (method, path, body) in &routes {
        assert_eq!(
            request(&s.app, &theirs, method, path, body.clone()).await.0,
            StatusCode::NOT_FOUND,
            "{method} {path}"
        );
        assert_eq!(
            request(&s.app, &key, method, path, body.clone()).await.0,
            StatusCode::FORBIDDEN,
            "{method} {path}"
        );
        assert_eq!(
            request(&s.app, "nobody", method, path, body.clone()).await.0,
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
    }
    let (_, list) = request(&s.app, &theirs, "GET", "/v1/chats", None).await;
    assert_eq!(list, r#"{"chats":[]}"#);
    assert_eq!(request(&s.app, &key, "GET", "/v1/chats", None).await.0, StatusCode::FORBIDDEN);
    // A message id is not a way into someone else's chat.
    let (status, _) = request(
        &s.app,
        &theirs,
        "POST",
        &format!("/v1/chats/{}/turns", Uuid::new_v4()),
        Some(json!({"id": turn, "text": "x", "model": "m"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // A session keeps what it had open in Orbit: a small object, and nothing else.
    let orbit = format!("/v1/chats/{chat}/orbit");
    assert_eq!(request(&s.app, &mine, "GET", &orbit, None).await.1, r#"{"orbit":null}"#);
    let view = json!({"v": 1, "tabs": ["notes"], "active": "notes"});
    assert_eq!(request(&s.app, &mine, "PUT", &orbit, Some(view.clone())).await.0, StatusCode::NO_CONTENT);
    let (_, saved) = request(&s.app, &mine, "GET", &orbit, None).await;
    assert_eq!(serde_json::from_str::<Value>(&saved).unwrap()["orbit"], view);
    for bad in [json!(["notes"]), json!({"a": "x".repeat(9000)}), json!({"a": "\u{0}"})] {
        assert_eq!(request(&s.app, &mine, "PUT", &orbit, Some(bad)).await.0, StatusCode::BAD_REQUEST);
    }

    // Deleting hides and stops; nothing is destroyed.
    assert_eq!(
        request(&s.app, &mine, "DELETE", &format!("/v1/chats/{chat}"), None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(request(&s.app, &mine, "GET", &format!("/v1/chats/{chat}"), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE status = 'stopped'").await, 1);
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.message").await, 1);

    // Undo is for its owner only, and only for a while.
    let restore = format!("/v1/chats/{chat}/restore");
    for (who, status) in [(&theirs, StatusCode::NOT_FOUND), (&key, StatusCode::FORBIDDEN)] {
        assert_eq!(request(&s.app, who, "POST", &restore, None).await.0, status);
    }
    assert_eq!(request(&s.app, &mine, "POST", &restore, None).await.0, StatusCode::NO_CONTENT);
    assert_eq!(request(&s.app, &mine, "GET", &format!("/v1/chats/{chat}"), None).await.0, StatusCode::OK);
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE status = 'stopped'").await, 1);
    sqlx::query("UPDATE core.chat SET archived_at = now() - interval '2 hours'")
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(request(&s.app, &mine, "POST", &restore, None).await.0, StatusCode::NOT_FOUND);
}

/// What the sidebar reads: pins, and what is being worked on with the turn that stops it.
#[tokio::test]
async fn the_list_says_what_is_pinned_and_what_is_being_worked_on() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let (old, new) = (Uuid::new_v4(), Uuid::new_v4());
    let turn = send(&s, &token, old, "first").await;
    let newer = send(&s, &token, new, "second").await;
    let list = async || {
        let (_, text) = request(&s.app, &token, "GET", "/v1/chats", None).await;
        serde_json::from_str::<Value>(&text).unwrap()["chats"].clone()
    };
    let path = format!("/v1/chats/{old}");
    let patch = async |body: Value| request(&s.app, &token, "PATCH", &path, Some(body)).await.0;
    assert_eq!(patch(json!({})).await, StatusCode::BAD_REQUEST);
    assert_eq!(patch(json!({"pinned": true})).await, StatusCode::NO_CONTENT);

    // No worker runs here, so both replies still wait. Newest first, pinned or not.
    let chats = list().await;
    assert_eq!((&chats[0]["id"], &chats[0]["pinned"]), (&json!(new), &json!(false)));
    assert_eq!((&chats[1]["id"], &chats[1]["pinned"]), (&json!(old), &json!(true)));
    assert_eq!(chats[1]["work"]["turn"], json!(turn));
    assert_eq!(chats[1]["work"]["doing"], Value::Null);

    sqlx::query("INSERT INTO core.tool_run (turn_id, call_id, name) VALUES ($1, 'c', 'run_code')")
        .bind(turn)
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(list().await[1]["work"]["doing"], json!("run_code"));
    sqlx::query("UPDATE core.turn SET status = 'failed', finished_at = now() WHERE id = $1")
        .bind(newer)
        .execute(&s.db)
        .await
        .unwrap();
    let chats = list().await;
    assert_eq!((&chats[0]["failed"], &chats[0]["work"]), (&json!(true), &Value::Null));
    assert_eq!(chats[1]["failed"], json!(false));

    assert_eq!(patch(json!({"pinned": false, "title": "Renamed"})).await, StatusCode::NO_CONTENT);
    let chats = list().await;
    assert_eq!((&chats[1]["title"], &chats[1]["pinned"]), (&json!("Renamed"), &json!(false)));
}

#[tokio::test]
async fn the_list_comes_a_page_at_a_time_and_a_cursor_opens_nobody_elses() {
    let Some(s) = setup().await else { return };
    let (me, token) = sign_in(&s.db).await;
    let (them, theirs) = sign_in(&s.db).await;
    // Seven sessions of each, every two made at the same microsecond, so only the id puts those in order.
    for account in [me, them] {
        sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(account)
            .execute(&s.db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO core.chat (id, account_id, title, updated_at)
             SELECT gen_random_uuid(), $1, 'chat ' || n, timestamptz '2026-01-01 00:00:00.000123+00' + (n / 2) * interval '1 day'
             FROM generate_series(1, 7) n",
        )
        .bind(account)
        .execute(&s.db)
        .await
        .unwrap();
    }
    let get = async |token: &str, query: String| {
        let (status, text) = request(&s.app, token, "GET", &format!("/v1/chats{query}"), None).await;
        (status, serde_json::from_str::<Value>(&text).unwrap_or(Value::Null))
    };
    let ids = |list: &Value| {
        list.as_array()
            .unwrap()
            .iter()
            .map(|chat| chat["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let ordered = async |account: Uuid| {
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM core.chat WHERE account_id = $1 ORDER BY updated_at DESC, id DESC")
            .bind(account)
            .fetch_all(&s.db)
            .await
            .unwrap()
            .iter()
            .map(Uuid::to_string)
            .collect::<Vec<_>>()
    };
    let mine = ordered(me).await;

    // Without `limit` or `cursor` it is the whole list, in the shape older apps read.
    let (_, whole) = get(&token, String::new()).await;
    assert_eq!((ids(&whole["chats"]).len(), whole.as_object().unwrap().len()), (7, 1));

    // Page by page: every session once, in order, across ties.
    let (_, first) = get(&token, "?limit=3".into()).await;
    assert_eq!(first["also"], json!([]));
    let mut seen = ids(&first["chats"]);
    let mut next = first["next"].as_str().map(str::to_owned);
    let middle = next.clone().unwrap();
    while let Some(cursor) = next {
        let (_, page) = get(&token, format!("?limit=3&cursor={cursor}")).await;
        assert!(page.get("also").is_none());
        seen.extend(ids(&page["chats"]));
        next = page["next"].as_str().map(str::to_owned);
    }
    assert_eq!(seen, mine);
    // A page that ends exactly at the end says so.
    assert_eq!(get(&token, "?limit=7".into()).await.1["next"], Value::Null);
    // The server's bounds.
    assert_eq!(ids(&get(&token, "?limit=0".into()).await.1["chats"]).len(), 1);
    assert_eq!(get(&token, "?limit=100000".into()).await.0, StatusCode::OK);
    for bad in [
        "x",
        "1.x",
        "-1.00000000-0000-0000-0000-000000000000",
        "999999999999999999.00000000-0000-0000-0000-000000000000",
    ] {
        assert_eq!(get(&token, format!("?cursor={bad}")).await.0, StatusCode::BAD_REQUEST, "{bad}");
    }

    // Pinned and worked-on sessions, and the open one, come with the first page however old they are.
    let (pinned, busy, open) = (&mine[6], &mine[5], &mine[4]);
    assert_eq!(
        request(&s.app, &token, "PATCH", &format!("/v1/chats/{pinned}"), Some(json!({"pinned": true})))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status, not_before) VALUES ($1, $2, $3, 'm', 'queued', now() + interval '1 day')")
        .bind(Uuid::new_v4())
        .bind(busy.parse::<Uuid>().unwrap())
        .bind(me)
        .execute(&s.db)
        .await
        .unwrap();
    let (_, first) = get(&token, format!("?limit=2&open={open}")).await;
    assert_eq!(ids(&first["chats"]), mine[..2]);
    assert_eq!(ids(&first["also"]), [open.clone(), busy.clone(), pinned.clone()]);
    assert_eq!((&first["also"][1]["working"], &first["also"][2]["pinned"]), (&json!(true), &json!(true)));
    // A pinned one is not in the pages too.
    let (_, rest) = get(&token, format!("?limit=100&cursor={}", first["next"].as_str().unwrap())).await;
    assert_eq!(ids(&rest["chats"]), mine[2..6]);

    // Another person's cursor and chat ids are a place in one's own list and nothing more.
    let (_, page) = get(&theirs, format!("?limit=100&cursor={middle}")).await;
    let other = ordered(them).await;
    assert!(ids(&page["chats"]).iter().all(|id| other.contains(id)));
    let (_, page) = get(&theirs, format!("?limit=100&open={open}")).await;
    assert!(ids(&page["chats"]).iter().chain(&ids(&page["also"])).all(|id| other.contains(id)));
    // Nor does paging open a way in for a key that may not list.
    let key = add_key(&s.auth, me, "ci", "gateway").await.unwrap().key;
    assert_eq!(get(&key, "?limit=3".into()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(get("nobody", "?limit=3".into()).await.0, StatusCode::UNAUTHORIZED);
}

/// Many people with many chats at once, on two copies. `CHAT_LOAD_PEOPLE` raises the size for a load run.
#[tokio::test]
async fn many_people_with_many_chats_are_all_answered_exactly_once() {
    let Some(s) = setup().await else { return };
    let people: usize = std::env::var("CHAT_LOAD_PEOPLE").ok().and_then(|v| v.parse().ok()).unwrap_or(12);
    const CHATS: usize = 5;
    let mut sent = Vec::new();
    for _ in 0..people {
        let (_, token) = sign_in(&s.db).await;
        for n in 0..CHATS {
            let chat = Uuid::new_v4();
            send(&s, &token, chat, &format!("question {n}")).await;
            sent.push((token.clone(), chat, n));
        }
    }
    let started = Instant::now();
    s.worker();
    s.worker();
    for (token, chat, n) in &sent {
        let value = settled(&s, token, *chat).await;
        assert_eq!(said(&value), [format!("question {n}"), format!("echo: question {n}")]);
    }
    eprintln!("{} replies in {:?}", sent.len(), started.elapsed());
    assert_eq!(s.model.calls.load(Ordering::SeqCst), sent.len(), "no reply was made twice");
}

/// A message from an app that can put questions to its person.
async fn send_asking(s: &Setup, token: &str, chat: Uuid, text: &str) -> Uuid {
    let turn = Uuid::new_v4();
    let body = json!({"id": turn, "text": text, "model": "m", "ask": true});
    let (status, body) = request(&s.app, token, "POST", &format!("/v1/chats/{chat}/turns"), Some(body)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    turn
}

/// The open question of the chat's latest reply, once there is one.
async fn asked(s: &Setup, token: &str, chat: Uuid) -> Value {
    let started = Instant::now();
    loop {
        let value = read(s, token, chat).await;
        let turn = value["turns"].as_array().unwrap().last().unwrap().clone();
        if turn["status"] == "waiting"
            && let Some(ask) = turn["asks"].as_array().unwrap().iter().find(|a| a["state"] == "open")
        {
            return ask.clone();
        }
        assert!(started.elapsed() < Duration::from_secs(20), "never asked: {value}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn reply(s: &Setup, token: &str, turn: Uuid, ask: &Value, body: Value) -> StatusCode {
    let path = format!("/v1/turns/{turn}/calls/{}", ask["call"].as_str().unwrap());
    request(&s.app, token, "POST", &path, Some(body)).await.0
}

#[tokio::test]
async fn a_question_waits_for_the_person_without_a_worker_and_the_answer_reaches_the_model() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send_asking(&s, &token, chat, "ask which colour?").await;
    let ask = asked(&s, &token, chat).await;
    assert_eq!((ask["kind"].as_str(), ask["question"].as_str()), (Some("question"), Some("which colour?")));
    assert_eq!(ask["options"], json!(["red", "blue"]));
    assert!(request(&s.app, &token, "GET", "/v1/chats", None).await.1.contains(r#""asking":true"#));
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(s.model.calls.load(Ordering::SeqCst), 1, "nothing happens until they answer");
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE lease_until IS NOT NULL").await, 0);

    assert_eq!(reply(&s, &token, turn, &ask, json!({"allow": true})).await, StatusCode::BAD_REQUEST);
    assert_eq!(reply(&s, &token, turn, &ask, json!({"text": "  "})).await, StatusCode::BAD_REQUEST);
    assert_eq!(reply(&s, &token, turn, &ask, json!({"text": "blue"})).await, StatusCode::NO_CONTENT);
    assert_eq!(reply(&s, &token, turn, &ask, json!({"text": "blue"})).await, StatusCode::NO_CONTENT, "a retry");
    assert_eq!(reply(&s, &token, turn, &ask, json!({"text": "red"})).await, StatusCode::CONFLICT);
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert_eq!(*said(&value).last().unwrap(), "got blue");
    assert_eq!(value["turns"][0]["asks"][0]["state"], "answered");
    assert_eq!(value["turns"][0]["asks"][0]["answer"], "blue");
}

#[tokio::test]
async fn an_action_that_needs_a_yes_runs_only_after_one() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();

    let turn = send_asking(&s, &token, chat, "use pay").await;
    let ask = asked(&s, &token, chat).await;
    assert_eq!((ask["tool"].as_str(), &ask["arguments"]), (Some("pay"), &json!({"q": "x"})));
    assert!(s.tools.ran("pay").is_empty());
    assert_eq!(reply(&s, &token, turn, &ask, json!({"allow": false})).await, StatusCode::NO_CONTENT);
    let value = settled(&s, &token, chat).await;
    assert!(s.tools.ran("pay").is_empty());
    assert!(said(&value).last().unwrap().contains("did not allow"), "{value}");

    let turn = send_asking(&s, &token, chat, "use pay").await;
    let ask = asked(&s, &token, chat).await;
    assert_eq!(reply(&s, &token, turn, &ask, json!({"allow": true})).await, StatusCode::NO_CONTENT);
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done", "done"], "{value}");
    assert_eq!(s.tools.ran("pay").len(), 1);
    // What the screen should open travels with the live event, not in what the model reads.
    let (_, events) = request(&s.app, &token, "GET", &format!("/v1/turns/{turn}/events"), None).await;
    assert!(events.contains(r#""show":{"app":"till","id":"x"}"#), "{events}");
    assert!(!said(&value).last().unwrap().contains("till"), "{value}");

    // An app that cannot ask is not offered it, and a model calling it anyway gets nothing done.
    send(&s, &token, chat, "use pay").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).last().unwrap().contains("cannot be asked"), "{value}");
    let offered = s.model.offered.lock().unwrap().clone();
    assert!(!offered.iter().any(|t| t == "pay" || t == "ask_user"), "{offered:?}");
    // Nor can a helper, even when the person's app can ask.
    send_asking(&s, &token, chat, "delegate").await;
    let value = settled(&s, &token, chat).await;
    assert!(said(&value).last().unwrap().contains("cannot be asked"), "{value}");
    assert_eq!(s.tools.ran("pay").len(), 1);
}

#[tokio::test]
async fn a_scheduled_run_acts_alone_only_for_a_task_with_the_persons_yes() {
    let Some(s) = setup().await else { return };
    let (me, token) = sign_in(&s.db).await;
    s.worker();
    let fellow = Uuid::new_v4();
    sqlx::query("INSERT INTO core.fellow (id, account_id, name, brief, schedule) VALUES ($1, $2, 'Ploy', 'Calm', 'null'::jsonb)")
        .bind(fellow)
        .bind(me)
        .execute(&s.db)
        .await
        .unwrap();
    let approvals = async |mode: String| {
        let (status, _) = request(&s.app, &token, "PUT", "/v1/approvals", Some(json!({"mode": mode}))).await;
        assert_eq!(status, StatusCode::OK);
    };
    let mut paid = 0;
    // What the task allows, the person's own setting, what the run tries, and whether it is done.
    for (yes, mode, text, done) in [
        (false, "standard", "use pay", false),
        (true, "standard", "use pay", true),
        (true, "strict", "use pay", true),
        // Its helpers never have the yes.
        (true, "standard", "delegate", false),
        (false, "yolo", "use pay", true),
    ] {
        approvals(mode.to_owned()).await;
        let [task, session, turn] = std::array::from_fn(|_| Uuid::new_v4());
        sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, may_act) VALUES ($1, $2, $3, 'Pay', '{}'::jsonb, $4)")
            .bind(task)
            .bind(fellow)
            .bind(me)
            .bind(yes)
            .execute(&s.db)
            .await
            .unwrap();
        let run = tara_chat::Sent {
            model: "m",
            effort: None,
            text,
            can_ask: false,
            images: &[],
            device: None,
            genius: false,
            fellow_task: Some(task),
            fellow_session: Some(tara_chat::FellowSession { task, title: "Ploy · Pay" }),
            steer: false,
        };
        tara_chat::send_message(&s.db, me, session, turn, &run).await.unwrap();
        let value = settled(&s, &token, session).await;
        paid += usize::from(done);
        assert_eq!(s.tools.ran("pay").len(), paid, "{yes} {mode} {text}: {value}");
        assert_eq!(said(&value).last().unwrap().contains("cannot be asked"), !done, "{value}");
        let told = s.model.seen.lock().unwrap().last().unwrap().to_string().contains("said yes to this task");
        assert_eq!(told, yes, "{yes} {mode} {text}");
        // The person writing in that same session is asked as always.
        if yes && done {
            approvals("standard".to_owned()).await;
            send(&s, &token, session, "use pay").await;
            settled(&s, &token, session).await;
            assert_eq!(s.tools.ran("pay").len(), paid);
        }
    }
}

#[tokio::test]
async fn a_new_message_or_stop_closes_a_question_and_nothing_is_done() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();

    let turn = send_asking(&s, &token, chat, "use pay").await;
    let ask = asked(&s, &token, chat).await;
    send_asking(&s, &token, chat, "never mind").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["stopped", "done"], "{value}");
    assert_eq!(value["turns"][0]["asks"][0]["state"], "missed");
    assert_eq!(reply(&s, &token, turn, &ask, json!({"allow": true})).await, StatusCode::CONFLICT);

    let turn = send_asking(&s, &token, chat, "use pay").await;
    let ask = asked(&s, &token, chat).await;
    request(&s.app, &token, "POST", &format!("/v1/turns/{turn}/stop"), None).await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value)[2], "stopped");
    assert_eq!(reply(&s, &token, turn, &ask, json!({"allow": true})).await, StatusCode::CONFLICT);
    send(&s, &token, chat, "still there").await;
    assert_eq!(statuses(&settled(&s, &token, chat).await)[3], "done");
    assert!(s.tools.ran("pay").is_empty());
}

#[tokio::test]
async fn an_unanswered_question_expires() {
    let Some(s) = setup_waiting(Duration::from_millis(600)).await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    send_asking(&s, &token, chat, "use pay").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert!(said(&value).last().unwrap().contains("did not answer in time"), "{value}");
    assert_eq!(value["turns"][0]["asks"][0]["state"], "missed");
    assert!(s.tools.ran("pay").is_empty());
}

#[tokio::test]
async fn only_the_owner_signed_in_can_answer() {
    let Some(s) = setup().await else { return };
    let (owner, mine) = sign_in(&s.db).await;
    let (_, theirs) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = send_asking(&s, &mine, chat, "use pay").await;
    let key = add_key(&s.auth, owner, "ci", "gateway").await.unwrap().key;
    let ask = asked(&s, &mine, chat).await;
    let yes = json!({"allow": true});
    assert_eq!(reply(&s, &theirs, turn, &ask, yes.clone()).await, StatusCode::NOT_FOUND);
    assert_eq!(reply(&s, &key, turn, &ask, yes.clone()).await, StatusCode::FORBIDDEN);
    assert_eq!(reply(&s, "nobody", turn, &ask, yes).await, StatusCode::UNAUTHORIZED);
    assert_eq!(asked(&s, &mine, chat).await, ask);
    assert!(s.tools.ran("pay").is_empty());
}

const PHOTO_URL: &str = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

async fn send_photo(s: &Setup, token: &str, chat: Uuid, key: &str, url: &str, text: &str) -> (StatusCode, String) {
    let turn = Uuid::new_v4();
    request(
        &s.app,
        token,
        "POST",
        &format!("/v1/chats/{chat}/turns"),
        Some(json!({"id": turn, "text": text, "model": "m", "images": [{"key": key, "url": url}]})),
    )
    .await
}

/// A chat pays for the on-demand tools only once it calls for them, and then keeps them.
#[tokio::test]
async fn on_demand_tools_come_with_a_word_a_picture_or_a_load() {
    let Some(s) = setup().await else { return };
    *s.tools.pinned.lock().unwrap() = Some(vec!["look".into()]);
    *s.tools.on_demand.lock().unwrap() = true;
    let (user, token) = sign_in(&s.db).await;
    let _worker = s.worker();
    let offered = || s.model.offered.lock().unwrap().iter().any(|name| name == "slow_note");

    let chat = Uuid::new_v4();
    send(&s, &token, chat, "hello").await;
    settled(&s, &token, chat).await;
    assert!(!offered());
    send(&s, &token, chat, "two posters please").await;
    settled(&s, &token, chat).await;
    assert!(offered());
    send(&s, &token, chat, "hello").await;
    settled(&s, &token, chat).await;
    assert!(offered(), "it stays for the chat");

    let loads = Uuid::new_v4();
    send(&s, &token, loads, "load slow_note").await;
    let value = settled(&s, &token, loads).await;
    assert!(said(&value).join("\n").contains("\"loaded\":[\"slow_note\"]"), "{value}");
    assert!(offered());
    send(&s, &token, loads, "unload slow_note").await;
    settled(&s, &token, loads).await;
    assert!(offered(), "it does not come and go");

    let photo = Uuid::new_v4();
    let (status, body) = send_photo(&s, &token, photo, &format!("chat/{user}/photo.jpg"), PHOTO_URL, "hello").await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    settled(&s, &token, photo).await;
    assert!(offered());
}

#[tokio::test]
async fn a_kit_is_there_from_the_first_step_when_the_person_names_its_work() {
    let Some(s) = setup().await else { return };
    *s.tools.pinned.lock().unwrap() = Some(vec!["look".into()]);
    *s.tools.kit.lock().unwrap() = true;
    let (_, token) = sign_in(&s.db).await;
    let _worker = s.worker();
    let offered = || s.model.offered.lock().unwrap().iter().any(|name| name == "slow_note");
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "hello").await;
    settled(&s, &token, chat).await;
    assert!(!offered());
    let told = || s.model.seen.lock().unwrap().last().unwrap().to_string().contains("How cats work.");
    assert!(!told(), "a guide is paid for only by a chat that uses its kit");
    send(&s, &token, chat, "my kitty").await;
    settled(&s, &token, chat).await;
    assert!(offered());
    let seen = s.model.seen.lock().unwrap().last().unwrap().to_string();
    assert!(seen.contains("Already in your tools now"), "she is told, or she loads it again");
    send(&s, &token, chat, "hello").await;
    settled(&s, &token, chat).await;
    assert!(offered() && told(), "it stays for the chat");

    let loads = Uuid::new_v4();
    send(&s, &token, loads, "load slow_note").await;
    settled(&s, &token, loads).await;
    assert!(offered() && told(), "loaded, it comes with its guide");
}

async fn agent_of(s: &Setup, path: &str, token: &str) -> (StatusCode, Value) {
    let (status, body) = request(&s.app, token, "GET", path, None).await;
    (status, serde_json::from_str(&body).unwrap_or_default())
}

/// A subagent's own steps, for whoever may open the chat and nobody else.
#[tokio::test]
async fn a_subagent_is_opened_by_the_chats_owner_only() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let (_, stranger) = sign_in(&s.db).await;
    let _worker = s.worker();
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "split 2").await;
    let value = settled(&s, &token, chat).await;
    let turn = &value["turns"][0];
    let agent = turn["agents"][0]["id"].as_str().unwrap();
    let path = format!("/v1/turns/{agent}/agent");
    let (status, seen) = agent_of(&s, &path, &token).await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    assert_eq!((&seen["chat"], &seen["status"]), (&json!(chat), &json!("done")));
    let messages = seen["messages"].as_array().unwrap();
    assert_eq!(messages[0]["text"], "part 0");
    assert_eq!(messages.last().unwrap()["role"], "assistant");
    assert!(messages.iter().all(|message| message["turn"] == agent), "{seen}");
    assert_eq!(agent_of(&s, &path, &stranger).await.0, StatusCode::NOT_FOUND);
    assert_eq!(agent_of(&s, &path, "nothing").await.0, StatusCode::UNAUTHORIZED);
    // A reply is read with its chat.
    let reply = format!("/v1/turns/{}/agent", turn["id"].as_str().unwrap());
    assert_eq!(agent_of(&s, &reply, &token).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_photo_reaches_the_model_and_comes_back_as_a_key_not_bytes() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let key = format!("chat/{user}/photo.jpg");
    let (status, body) = send_photo(&s, &token, chat, &key, PHOTO_URL, "what is this?").await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    // The app is shown the key to serve, never the data URI.
    assert_eq!(value["messages"][0]["text"], "what is this?");
    assert_eq!(value["messages"][0]["images"], json!([key]));
    // The model is shown the image part, without anything about storage.
    let seen = s.model.seen.lock().unwrap();
    let shown = seen.last().unwrap();
    let content = shown[0]["content"].as_array().unwrap();
    assert_eq!(content[0], json!({"type": "text", "text": "what is this?"}));
    assert_eq!(content[1], json!({"type": "image_url", "image_url": {"url": PHOTO_URL}}));
    assert!(!shown.to_string().contains("tara_attachments"), "{shown}");
}

/// A photo sent in a chat can be edited on the server: by its sender, from a later turn too, and by nobody else.
#[tokio::test]
async fn a_sent_photo_is_found_for_editing_only_by_its_sender() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    let (other, _) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let (status, body) = send_photo(&s, &token, chat, &format!("chat/{user}/photo.jpg"), PHOTO_URL, "restore this").await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    settled(&s, &token, chat).await;
    // "Save it for me": a later message without a picture still means the one sent before.
    for text in ["save it for me", "[My Images editor has the design \"photo-a\" open.]\n\nwarmer"] {
        let turn = Uuid::new_v4();
        let sent = json!({"id": turn, "text": text, "model": "m"});
        let (status, body) = request(&s.app, &token, "POST", &format!("/v1/chats/{chat}/turns"), Some(sent)).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        settled(&s, &token, chat).await;
        let found = tara_chat::sent_picture(&s.db, user, turn, 1).await.unwrap().unwrap();
        assert_eq!(found.url, PHOTO_URL);
        assert!(tara_chat::sent_picture(&s.db, user, turn, 2).await.unwrap().is_none());
        assert!(tara_chat::sent_picture(&s.db, other, turn, 1).await.unwrap().is_none());
        // Only a message from a screen with the editor open can have its picture adjusted there.
        assert_eq!(tara_chat::editor_open(&s.db, user, turn).await.unwrap(), text.starts_with('['));
        assert!(!tara_chat::editor_open(&s.db, other, turn).await.unwrap());
    }
}

#[tokio::test]
async fn uploads_from_someone_else_or_in_a_bad_shape_are_refused() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let mine = format!("chat/{user}/photo.jpg");
    // Someone else's upload, a key that escapes, and a URL that is not image data.
    for (key, url) in [
        (format!("chat/{}/photo.jpg", Uuid::new_v4()), PHOTO_URL),
        (format!("chat/{user}/../photo.jpg"), PHOTO_URL),
        (mine.clone(), "https://example.com/photo.jpg"),
        (mine.clone(), "data:text/html;base64,AAAA"),
    ] {
        let (status, _) = send_photo(&s, &token, chat, &key, url, "hi").await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key} {url}");
    }
    // More than the gateway takes per request.
    let turn = Uuid::new_v4();
    let images: Vec<Value> = (0..5).map(|n| json!({"key": format!("{mine}-{n}"), "url": PHOTO_URL})).collect();
    let (status, _) = request(
        &s.app,
        &token,
        "POST",
        &format!("/v1/chats/{chat}/turns"),
        Some(json!({"id": turn, "text": "hi", "model": "m", "images": images})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_chat_style_is_kept_for_its_owner_and_only_what_the_spec_allows() {
    let Some(s) = setup().await else { return };
    let (owner, mine) = sign_in(&s.db).await;
    let (_, theirs) = sign_in(&s.db).await;
    let style = |token: String, method: &'static str, body: Option<Value>| {
        let app = s.app.clone();
        async move {
            let (status, text) = request(&app, &token, method, "/v1/chat-style", body).await;
            (status, serde_json::from_str::<Value>(&text).unwrap_or(Value::Null))
        }
    };
    // Nothing saved: the default.
    let (status, first) = style(mine.clone(), "GET", None).await;
    assert_eq!((status, &first["style"]["tools"]), (StatusCode::OK, &json!("names")), "{first}");

    style(mine.clone(), "PUT", Some(json!({"tools": "off", "time": true}))).await;
    let (status, saved) = style(mine.clone(), "PUT", Some(json!({"textSize": "l"}))).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let kept = &style(mine.clone(), "GET", None).await.1["style"];
    assert_eq!((&kept["tools"], &kept["time"], &kept["textSize"]), (&json!("off"), &json!(true), &json!("l")));
    assert_eq!(style(theirs, "GET", None).await.1["style"]["tools"], "names");

    for refused in [json!({"tools": "all"}), json!({"theme": "dark"}), json!({"time": "yes"}), json!(["tools"])] {
        let status = style(mine.clone(), "PUT", Some(refused.clone())).await.0;
        assert!(status.is_client_error(), "{refused} {status}");
    }
    // Not for a program holding a key, nor for nobody.
    let key = add_key(&s.auth, owner, "ci", "gateway").await.unwrap().key;
    assert_eq!(style(key, "GET", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(style("nobody".into(), "PUT", Some(json!({"tools": "off"}))).await.0, StatusCode::UNAUTHORIZED);
}

/// What we told Google: chats that may hold its data never go to a gateway that is not ours.
#[tokio::test]
async fn google_data_keeps_chat_on_our_own_gateway() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    let choice = json!({"preset": "openai", "apiKey": "sk-test", "model": "m"});
    let payer = tara_auth::User {
        id: user,
        role: "user".into(),
        via: tara_auth::Via::Session,
        key_kind: None,
        key_id: None,
        actor: None,
        scopes: Vec::new(),
    };
    let (status, body) = request(&s.app, &token, "PUT", "/v1/chat-gateway", Some(choice.clone())).await;
    assert!(status.is_success(), "{status} {body}");
    assert!(!tara_chat::upstream::target(&s.chat, &payer).await.unwrap().ours);

    // Marked after the gateway was chosen and its address remembered: still refused.
    tara_db::google_data::mark(&s.db, user).await.unwrap();
    assert_eq!(tara_chat::upstream::target(&s.chat, &payer).await.err().unwrap().0, StatusCode::FORBIDDEN);
    assert!(request(&s.app, &token, "DELETE", "/v1/chat-gateway", None).await.0.is_success());
    assert!(tara_chat::upstream::target(&s.chat, &payer).await.unwrap().ours);
    assert_eq!(request(&s.app, &token, "PUT", "/v1/chat-gateway", Some(choice)).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn hidden_models_are_kept_for_their_owner_and_not_for_a_gateway_key() {
    let Some(s) = setup().await else { return };
    let (owner, mine) = sign_in(&s.db).await;
    let (_, theirs) = sign_in(&s.db).await;
    let hidden = |token: String, method: &'static str, body: Option<Value>| {
        let app = s.app.clone();
        async move {
            let (status, text) = request(&app, &token, method, "/v1/hidden-models", body).await;
            (status, serde_json::from_str::<Value>(&text).unwrap_or(Value::Null))
        }
    };
    let none = json!({"makers": [], "models": []});
    assert_eq!(hidden(mine.clone(), "GET", None).await, (StatusCode::OK, none.clone()));

    let (status, saved) = hidden(mine.clone(), "PUT", Some(json!({"makers": ["NVIDIA"], "models": ["b", "a", "a"]}))).await;
    assert_eq!((status, &saved), (StatusCode::OK, &json!({"makers": ["NVIDIA"], "models": ["a", "b"]})));
    assert_eq!(hidden(mine.clone(), "GET", None).await.1, saved);
    assert_eq!(hidden(theirs, "GET", None).await.1, none);
    // The whole list is replaced, so showing everything again is saving nothing.
    assert_eq!(hidden(mine.clone(), "PUT", Some(json!({}))).await.1, none);

    for refused in [
        json!({"models": [""]}),
        json!({"models": vec!["x"; 1], "other": []}),
        json!({"makers": ["m".repeat(101)]}),
        json!({"models": "a"}),
    ] {
        let status = hidden(mine.clone(), "PUT", Some(refused.clone())).await.0;
        assert!(status.is_client_error(), "{refused} {status}");
    }
    let key = add_key(&s.auth, owner, "ci", "gateway").await.unwrap().key;
    assert_eq!(hidden(key, "GET", None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(hidden("nobody".into(), "PUT", Some(none)).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn genius_mode_is_opt_in_gives_helpers_a_contract_and_leaves_normal_replies_alone() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    s.worker();

    // Normal: no Genius brief, no contract, no extra tool fields.
    let normal = Uuid::new_v4();
    send(&s, &token, normal, "split 2").await;
    let value = settled(&s, &token, normal).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE genius").await, 0);
    assert!(!s.model.seen.lock().unwrap().iter().any(|m| m.to_string().contains("Genius Mode")));
    let calls_before = s.model.calls.load(Ordering::SeqCst);

    // Genius: the sender opts in.
    let (chat, turn) = (Uuid::new_v4(), Uuid::new_v4());
    let (status, body) = request(
        &s.app,
        &token,
        "POST",
        &format!("/v1/chats/{chat}/turns"),
        Some(json!({"id": turn, "text": "split 2", "model": "m", "genius": true})),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done"], "{value}");
    assert!(
        s.model.seen.lock().unwrap().iter().any(|m| m.to_string().contains("Genius Mode is on")),
        "the parent is given the Genius brief"
    );
    assert!(
        s.model
            .seen
            .lock()
            .unwrap()
            .iter()
            .any(|m| m.to_string().contains("You have 300 seconds and 12 steps")),
        "a helper is told its limits"
    );
    assert_eq!(
        count(
            &s.db,
            "SELECT count(*) FROM core.turn WHERE genius AND parent_id IS NOT NULL AND deadline_at IS NOT NULL AND max_steps = 12"
        )
        .await,
        2
    );
    assert_eq!(count(&s.db, "SELECT count(*) FROM core.turn WHERE genius").await, 3);
    assert!(s.model.calls.load(Ordering::SeqCst) > calls_before);
    assert_eq!(said(&value).last().copied(), Some("got did part 0; did part 1"));
}

/// A draft is drawn again from the calls in its own chat: nobody else's account finds them.
#[tokio::test]
async fn a_chats_tool_calls_are_read_only_by_its_person() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    let (other, _) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    let turn = Uuid::new_v4();
    let sent = json!({"id": turn, "text": "hello", "model": "m"});
    let (status, body) = request(&s.app, &token, "POST", &format!("/v1/chats/{chat}/turns"), Some(sent)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    settled(&s, &token, chat).await;
    let call = json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": "call_1", "type": "function", "function": {"name": "edit_picture_file", "arguments": "{\"steps\":[]}"}},
        {"id": "call_2", "type": "function", "function": {"name": "look", "arguments": "{}"}},
    ]});
    sqlx::query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)")
        .bind(turn)
        .bind(call)
        .execute(&s.db)
        .await
        .unwrap();
    let read = |account| tara_chat::tool_calls(&s.db, account, turn, "edit_picture_file");
    assert_eq!(read(user).await.unwrap(), [(turn, "call_1".to_owned(), "{\"steps\":[]}".to_owned())]);
    assert!(read(other).await.unwrap().is_empty());
}

/// The jobs of a chat as its owner sees them.
fn job_statuses(chat: &Value) -> Vec<&str> {
    chat["jobs"].as_array().unwrap().iter().map(|j| j["status"].as_str().unwrap()).collect()
}

async fn chat_when(s: &Setup, token: &str, chat: Uuid, what: &str, check: impl Fn(&Value) -> bool) -> Value {
    let started = Instant::now();
    loop {
        let value = read(s, token, chat).await;
        if check(&value) {
            return value;
        }
        assert!(started.elapsed() < Duration::from_secs(20), "waited too long for {what}: {value}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Moves the running `slow_note` of this turn to the background, as the button does.
async fn move_call(s: &Setup, token: &str, turn: Uuid) -> (String, StatusCode) {
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    let once = s.tools.ran("slow_note")[0].clone();
    let call = once.split_once(':').unwrap().1.to_owned();
    let path = format!("/v1/turns/{turn}/calls/{call}/background");
    let status = request(&s.app, token, "POST", &path, None).await.0;
    (path, status)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_slow_call_moves_to_the_background_and_its_end_starts_a_reply() {
    let Some(s) = setup().await else { return };
    *s.tools.hang.lock().unwrap() = Some(Duration::from_secs(4));
    let ((user, token), (_, other)) = (sign_in(&s.db).await, sign_in(&s.db).await);
    s.worker();
    let chat = Uuid::new_v4();
    let turn = send(&s, &token, chat, "use slow_note").await;
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    assert_eq!(move_call(&s, &other, turn).await.1, StatusCode::NOT_FOUND, "someone else's call");
    let (path, status) = move_call(&s, &token, turn).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    // The reply goes on without it, and the chat is free.
    let value = settled(&s, &token, chat).await;
    assert_eq!((statuses(&value), job_statuses(&value)), (vec!["done"], vec!["running"]), "{value}");
    assert!(said(&value)[1].contains("\"background\":true"), "{value}");
    assert_eq!(
        request(&s.app, &token, "POST", &path, None).await.0,
        StatusCode::CONFLICT,
        "it has moved already"
    );
    send(&s, &token, chat, "hello").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(said(&value).last(), Some(&"echo: hello"));
    let job = value["jobs"][0]["id"].as_str().unwrap().to_owned();

    // Only its owner sees it.
    let mine = request(&s.app, &token, "GET", "/v1/background-jobs", None).await.1;
    assert!(mine.contains(&job), "{mine}");
    assert_eq!(request(&s.app, &other, "GET", "/v1/background-jobs", None).await.1, r#"{"jobs":[]}"#);
    let unsigned = Request::builder().uri("/v1/background-jobs").body(Body::empty()).unwrap();
    assert_eq!(s.app.clone().oneshot(unsigned).await.unwrap().status(), StatusCode::UNAUTHORIZED);

    // Its end starts a reply by itself, and the person does not see the note Tara was given.
    let value = chat_when(&s, &token, chat, "the result", |value| statuses(value) == ["done", "done", "done"]).await;
    assert_eq!(job_statuses(&value), ["done"]);
    let last = value["messages"].as_array().unwrap().last().unwrap();
    assert!(
        last["text"].as_str().unwrap().starts_with("echo: [Automatic note") && last["text"].as_str().unwrap().contains(r#""saw":"x""#),
        "{last}"
    );
    assert_eq!(
        (last["after"][0]["tool"].as_str(), last["after"][0]["status"].as_str()),
        (Some("slow_note"), Some("done"))
    );
    assert_eq!(value["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user").count(), 2);
    assert_eq!(s.tools.ran("slow_note").len(), 1, "run once");

    // It is news until its person has read it.
    let news = tara_chat::unseen_jobs(&s.db, user, None).await.unwrap();
    assert_eq!((news.len(), news[0].chat), (1, chat));
    assert!(
        tara_chat::unseen_jobs(&s.db, user, Some(chat)).await.unwrap().is_empty(),
        "it is in front of them"
    );
    let seen = format!("/v1/background-jobs/{job}/seen");
    assert_eq!(request(&s.app, &other, "POST", &seen, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(request(&s.app, &token, "POST", &seen, None).await.0, StatusCode::NO_CONTENT);
    assert!(tara_chat::unseen_jobs(&s.db, user, None).await.unwrap().is_empty());
}

/// Tara tried again and again by herself: one thing to read, at the end, and read once.
#[tokio::test(flavor = "multi_thread")]
async fn retries_in_the_background_are_one_piece_of_news() {
    let Some(s) = setup().await else { return };
    let (user, token) = sign_in(&s.db).await;
    s.worker();
    let chat = Uuid::new_v4();
    let mut turns = Vec::new();
    for words in ["begin", "first try", "second try"] {
        turns.push(send(&s, &token, chat, words).await);
        settled(&s, &token, chat).await;
    }
    // The last two replies were started by jobs, not by the person.
    let mut jobs = Vec::new();
    for n in 0..2 {
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO core.background_job (account_id, chat_id, turn_id, call_id, tool, status, ended_at, woken, wake_turn)
             VALUES ($1, $2, $3, 'c', 't', 'failed', now(), true, $4) RETURNING id",
        )
        .bind(user)
        .bind(chat)
        .bind(turns[n])
        .bind(turns[n + 1])
        .fetch_one(&s.db)
        .await
        .unwrap();
        jobs.push(id);
    }
    let news = || async {
        let news = tara_chat::unseen_jobs(&s.db, user, None).await.unwrap();
        news.iter().map(|news| news.reply).collect::<Vec<_>>()
    };
    assert_eq!(news().await, [turns[2]]);

    // A third try is still running: nothing to read yet.
    sqlx::query("INSERT INTO core.background_job (account_id, chat_id, turn_id, call_id, tool, status, lease_until) VALUES ($1, $2, $3, 'd', 't', 'running', now() + interval '1 hour')")
        .bind(user)
        .bind(chat)
        .bind(turns[2])
        .execute(&s.db)
        .await
        .unwrap();
    assert!(news().await.is_empty());
    sqlx::query("DELETE FROM core.background_job WHERE call_id = 'd'").execute(&s.db).await.unwrap();

    // Having read only the first leaves the newest; reading the newest is reading all.
    let read = |job: Uuid| {
        let (app, token) = (s.app.clone(), token.clone());
        async move { request(&app, &token, "POST", &format!("/v1/background-jobs/{job}/seen"), None).await.0 }
    };
    assert_eq!(read(jobs[0]).await, StatusCode::NO_CONTENT);
    assert_eq!(news().await, [turns[2]]);
    sqlx::query("UPDATE core.background_job SET seen_at = NULL").execute(&s.db).await.unwrap();
    assert_eq!(read(jobs[1]).await, StatusCode::NO_CONTENT);
    assert!(news().await.is_empty());

    // Writing in the chat is reading it too.
    sqlx::query("UPDATE core.background_job SET seen_at = NULL").execute(&s.db).await.unwrap();
    assert_eq!(news().await, [turns[2]]);
    send(&s, &token, chat, "thanks").await;
    settled(&s, &token, chat).await;
    assert!(news().await.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn tara_starts_a_job_herself_and_only_its_owner_stops_it() {
    let Some(s) = setup().await else { return };
    let ((_, token), (_, other)) = (sign_in(&s.db).await, sign_in(&s.db).await);
    s.worker();
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "leave slow_note").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(job_statuses(&value), ["running"], "{value}");
    assert_eq!(*s.tools.given.lock().unwrap(), [json!({"q": "x"})], "the tool is not told where it runs");
    let stop = format!("/v1/background-jobs/{}/stop", value["jobs"][0]["id"].as_str().unwrap());
    assert_eq!(request(&s.app, &other, "POST", &stop, None).await.0, StatusCode::NOT_FOUND);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(job_statuses(&read(&s, &token, chat).await), ["running"]);
    assert_eq!(request(&s.app, &token, "POST", &stop, None).await.0, StatusCode::NO_CONTENT);
    chat_when(&s, &token, chat, "it to stop", |value| job_statuses(value) == ["stopped"]).await;
    // They stopped it, so there is nothing to tell them.
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(statuses(&read(&s, &token, chat).await), ["done"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_job_whose_core_is_gone_is_joined_or_said_to_be_interrupted_but_never_done_twice() {
    for joins in [false, true] {
        let Some(s) = setup().await else { return };
        *s.tools.joins.lock().unwrap() = joins;
        let (_, token) = sign_in(&s.db).await;
        s.worker();
        let chat = Uuid::new_v4();
        send(&s, &token, chat, "leave slow_note").await;
        settled(&s, &token, chat).await;
        // Its lease ran out, and what ran it can no longer write to it.
        sqlx::query("UPDATE core.background_job SET epoch = epoch + 1, lease_until = now() - interval '1 second'")
            .execute(&s.db)
            .await
            .unwrap();
        let value = chat_when(&s, &token, chat, "the result", |value| statuses(value) == ["done", "done"]).await;
        let ran = s.tools.ran("slow_note");
        if joins {
            assert_eq!((job_statuses(&value), ran.len()), (vec!["done"], 2), "{value}");
            assert_eq!(ran[0], ran[1], "the same call");
        } else {
            assert_eq!((job_statuses(&value), ran.len()), (vec!["interrupted"], 1), "{value}");
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_finished_job_does_not_close_a_question_that_waits() {
    let Some(s) = setup().await else { return };
    // Longer than the first reply takes on a slow machine: the question must be asked while the job still runs.
    *s.tools.hang.lock().unwrap() = Some(Duration::from_secs(6));
    let (_, token) = sign_in(&s.db).await;
    s.worker();
    let chat = Uuid::new_v4();
    send(&s, &token, chat, "leave slow_note").await;
    settled(&s, &token, chat).await;
    let turn = Uuid::new_v4();
    let asked = json!({"id": turn, "text": "ask colour?", "model": "m", "ask": true});
    assert_eq!(
        request(&s.app, &token, "POST", &format!("/v1/chats/{chat}/turns"), Some(asked)).await.0,
        StatusCode::ACCEPTED
    );
    chat_when(&s, &token, chat, "the job to end", |value| job_statuses(value) == ["done"]).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let value = read(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done", "waiting"], "{value}");
    let ask = &value["turns"][1]["asks"][0];
    assert_eq!(ask["state"], "open", "{value}");
    let path = format!("/v1/turns/{turn}/calls/{}", ask["call"].as_str().unwrap());
    assert_eq!(
        request(&s.app, &token, "POST", &path, Some(json!({"text": "red"}))).await.0,
        StatusCode::NO_CONTENT
    );
    // The reply that asked goes on with the answer and the result, both in view.
    let value = chat_when(&s, &token, chat, "both answers", |value| statuses(value) == ["done", "done"]).await;
    assert_eq!(value["jobs"][0]["reply"], json!(turn), "{value}");
    let seen = s.model.seen.lock().unwrap().last().unwrap().as_array().unwrap().clone();
    assert!(seen.iter().any(|m| m["role"] == "tool" && m["content"] == "red"), "{seen:?}");
    assert!(
        seen.last().unwrap()["content"].as_str().unwrap().contains("in the middle of a reply"),
        "{seen:?}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn only_so_many_jobs_run_at_once() {
    let Some(s) = setup().await else { return };
    *s.tools.hang.lock().unwrap() = Some(Duration::from_secs(3));
    let (user, token) = sign_in(&s.db).await;
    s.worker();
    let (chat, busy) = (Uuid::new_v4(), Uuid::new_v4());
    let first = send(&s, &token, busy, "hi").await;
    settled(&s, &token, busy).await;
    for n in 0..5 {
        sqlx::query("INSERT INTO core.background_job (account_id, chat_id, turn_id, call_id, tool, status, lease_until) VALUES ($1, $2, $3, $4, 't', 'running', now() + interval '1 hour')")
            .bind(user)
            .bind(busy)
            .bind(first)
            .bind(format!("c{n}"))
            .execute(&s.db)
            .await
            .unwrap();
    }
    let turn = send(&s, &token, chat, "leave slow_note").await;
    assert_eq!(move_call(&s, &token, turn).await.1, StatusCode::TOO_MANY_REQUESTS);
    // Tara's wish is not granted either: the reply waits for the tool.
    let value = settled(&s, &token, chat).await;
    assert!(said(&value)[1].contains(r#""saw":"x""#) && value["jobs"] == json!([]), "{value}");
}

/// A job that ended in this chat, begun by the call `c` of this turn, whose result Tara has not read.
async fn ended_job(s: &Setup, user: Uuid, chat: Uuid, turn: Uuid) {
    sqlx::query("INSERT INTO core.tool_run (turn_id, call_id, name, ok, finished_at) VALUES ($1, 'c', 'note', true, now())")
        .bind(turn)
        .execute(&s.db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO core.background_job (account_id, chat_id, turn_id, call_id, tool, status, result, ended_at)
         VALUES ($1, $2, $3, 'c', 'note', 'done', '{\"text\": \"the render is ready\"}', now())",
    )
    .bind(user)
    .bind(chat)
    .bind(turn)
    .execute(&s.db)
    .await
    .unwrap();
}

/// What ended is read before the next step of the reply that is going on, not in a reply after it.
#[tokio::test(flavor = "multi_thread")]
async fn a_result_is_read_between_the_steps_of_a_running_reply() {
    let Some(s) = setup().await else { return };
    *s.tools.hang.lock().unwrap() = Some(Duration::from_secs(2));
    let (user, token) = sign_in(&s.db).await;
    s.worker();
    let chat = Uuid::new_v4();
    let first = send(&s, &token, chat, "hello").await;
    settled(&s, &token, chat).await;
    let turn = send(&s, &token, chat, "use slow_note").await;
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    ended_job(&s, user, chat, first).await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done", "done"], "no reply of its own: {value}");
    assert_eq!(
        (&value["jobs"][0]["pending"], &value["jobs"][0]["reply"]),
        (&json!(false), &json!(turn)),
        "{value}"
    );
    let last = value["messages"].as_array().unwrap().last().unwrap();
    assert!(last["text"].as_str().unwrap().contains("the render is ready"), "{last}");
    assert_eq!(last["after"][0]["tool"], "note", "said where she read it: {value}");
    assert_eq!(value["messages"].as_array().unwrap().iter().filter(|m| !m["after"].is_null()).count(), 1);
    // Handed over once.
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(statuses(&read(&s, &token, chat).await), ["done", "done"]);
}

/// A slow call gives way by itself when a result or the person's words wait to be read, and still runs once.
#[tokio::test(flavor = "multi_thread")]
async fn a_long_call_moves_by_itself_when_something_waits_to_be_read() {
    for wrote in [false, true] {
        let Some(s) = setup().await else { return };
        let (user, token) = sign_in(&s.db).await;
        s.worker();
        let chat = Uuid::new_v4();
        let first = send(&s, &token, chat, "hello").await;
        settled(&s, &token, chat).await;
        send(&s, &token, chat, "use slow_note").await;
        until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
        if wrote {
            steer(&s, &token, chat, "make it blue").await;
        } else {
            ended_job(&s, user, chat, first).await;
        }
        // The tool hangs for 30 seconds.
        let words = if wrote { "make it blue" } else { "the render is ready" };
        let value = chat_when(&s, &token, chat, "her to read it", |value| {
            said(value).last().is_some_and(|text| text.contains(words)) && statuses(value).iter().all(|status| *status == "done")
        })
        .await;
        assert_eq!(value["messages"].as_array().unwrap().last().unwrap()["role"], "assistant", "{value}");
        assert!(job_statuses(&value).contains(&"running"), "{value}");
        assert_eq!(s.tools.ran("slow_note").len(), 1, "run once");
    }
}

async fn steer(s: &Setup, token: &str, chat: Uuid, text: &str) -> Uuid {
    let turn = Uuid::new_v4();
    let body = json!({"id": turn, "text": text, "model": "m", "steer": true});
    let (status, body) = request(&s.app, token, "POST", &format!("/v1/chats/{chat}/turns"), Some(body)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    turn
}

/// The person writes while a tool runs: the tool is not cut off and runs once, the work so far is kept, and the next
/// step has their words.
#[tokio::test]
async fn a_steering_message_is_read_as_soon_as_the_running_tool_ends() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    *s.tools.hang.lock().unwrap() = Some(Duration::from_millis(700));
    s.worker();
    send(&s, &token, chat, "use slow_note").await;
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    steer(&s, &token, chat, "make it blue").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(statuses(&value), ["done", "done"], "{value}");
    assert_eq!(s.tools.ran("slow_note").len(), 1, "an action is never repeated or cut off");
    assert_eq!(
        said(&value),
        ["use slow_note", "make it blue", "did make it blue"],
        "no answer in between, and no note of ours"
    );
    assert_eq!(value["messages"].as_array().unwrap().last().unwrap()["role"], "assistant");
    let last = s.model.seen.lock().unwrap().last().unwrap().as_array().unwrap().clone();
    assert!(last.iter().any(|m| m["role"] == "tool"), "what was done is in view: {last:?}");
    assert!(
        last.iter().any(|m| m["content"].as_str().is_some_and(|c| c.contains("paused, not cancelled"))),
        "{last:?}"
    );

    // A message after that is an ordinary one.
    send(&s, &token, chat, "thanks").await;
    settled(&s, &token, chat).await;
    let seen = s.model.seen.lock().unwrap();
    assert!(!seen.last().unwrap().to_string().contains("paused, not cancelled"));
}

/// An answer that is already being written ends by itself; one still being thought about gives way at once.
#[tokio::test]
async fn a_steering_message_interrupts_thinking_but_not_an_answer() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    s.worker();
    send(&s, &token, chat, "slow one").await;
    until("the model to be asked", || s.model.calls.load(Ordering::SeqCst) == 1).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    steer(&s, &token, chat, "and this").await;
    let value = settled(&s, &token, chat).await;
    assert_eq!(said(&value), ["slow one", "begun finished", "and this", "echo: and this"]);

    let asked = s.model.calls.load(Ordering::SeqCst);
    send(&s, &token, chat, "ponder").await;
    until("the model to think", || s.model.calls.load(Ordering::SeqCst) == asked + 1).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let started = Instant::now();
    steer(&s, &token, chat, "wait, something else").await;
    let value = settled(&s, &token, chat).await;
    assert!(started.elapsed() < Duration::from_secs(5), "it did not wait for the long thought");
    assert_eq!(said(&value)[4..], ["ponder", "wait, something else", "did wait, something else"]);
    assert_eq!(statuses(&value)[2..], ["done", "done"]);
}

/// Without `steer`, a message waits for the reply that runs, as before.
#[tokio::test]
async fn a_message_that_does_not_steer_waits_its_turn() {
    let Some(s) = setup().await else { return };
    let (_, token) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    *s.tools.hang.lock().unwrap() = Some(Duration::from_millis(500));
    s.worker();
    send(&s, &token, chat, "use slow_note").await;
    until("the tool to run", || s.tools.ran("slow_note").len() == 1).await;
    send(&s, &token, chat, "later").await;
    let value = settled(&s, &token, chat).await;
    let said = said(&value);
    assert_eq!(said.len(), 4, "{said:?}");
    assert!(said[1].starts_with("got "), "{said:?}");
}
