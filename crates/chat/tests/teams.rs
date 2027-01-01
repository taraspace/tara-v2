//! Team sessions: who may open them, who pays and which tools they get.
//! Needs `TEST_DATABASE_URL` and Redis (`TEST_REDIS_URL`, else the local one).
use std::{
    sync::{Arc, Mutex},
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
use tara_teams::{Open, Place};
use tokio::task::JoinHandle;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

#[derive(Default)]
struct Model {
    /// The messages and offered tools of every request.
    seen: Mutex<Vec<(Value, Vec<String>)>>,
}

impl Model {
    fn requests(&self) -> usize {
        self.seen.lock().unwrap().len()
    }
}

fn call(name: &str, arguments: &Value, index: usize) -> Value {
    json!({"tool_calls": [{"index": index, "id": "call_0", "function": {"name": name, "arguments": arguments.to_string()}}]})
}

async fn provider(State(model): State<Arc<Model>>, Json(body): Json<Value>) -> Response {
    let messages = body["messages"].as_array().unwrap();
    let offered = body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["function"]["name"].as_str().map(str::to_owned))
        .collect();
    model.seen.lock().unwrap().push((json!(messages), offered));
    let usage = json!({"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15});
    // A digest is asked for whole, not streamed.
    if body["stream"] != true {
        return Json(
            json!({"model": "ok", "choices": [{"message": {"role": "assistant", "content": "notes so far"}, "finish_reason": "stop"}], "usage": usage}),
        )
        .into_response();
    }
    let last = messages.last().unwrap();
    let said = last["content"].as_str().unwrap_or("");
    // The shared Fellow is told who writes.
    let said = said.strip_prefix("[Test] ").unwrap_or(said).to_owned();
    let mut deltas = Vec::new();
    let mut pause = Duration::ZERO;
    if last["role"] == "tool" {
        deltas.push(json!({"content": format!("got {said}")}));
    } else if let Some(name) = said.strip_prefix("use ") {
        deltas.push(call(name, &json!({"q": "x"}), 0));
    } else if let Some(question) = said.strip_prefix("ask ") {
        deltas.push(call("ask_user", &json!({"question": question}), 0));
    } else if let Some(count) = said.strip_prefix("split ") {
        for part in 0..count.parse::<usize>().unwrap() {
            deltas.push(call("spawn_agent", &json!({"task": format!("part {part}")}), part));
        }
    } else if said.starts_with("slow") {
        deltas.push(json!({"content": "begun "}));
        pause = Duration::from_secs(20);
        deltas.push(json!({"content": "finished"}));
    } else {
        deltas.push(json!({"content": format!("echo: {said}")}));
    }
    let mut events: Vec<String> = deltas
        .into_iter()
        .map(|delta| json!({"model": "ok", "choices": [{"delta": delta}]}).to_string())
        .collect();
    events.push(json!({"model": "ok", "choices": [{"delta": {}, "finish_reason": "stop"}]}).to_string());
    events.push(json!({"model": "ok", "choices": [], "usage": usage}).to_string());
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

/// Personal tools `look` and `team_list` (area `teams`); in a team, `team_note` and, if allowed, `web_search`.
#[derive(Default)]
struct Fake {
    ran: Mutex<Vec<String>>,
}

fn spec(name: &str, area: &str) -> ToolSpec {
    ToolSpec {
        name: name.into(),
        description: "test".into(),
        input_schema: json!({"type": "object"}),
        repeatable: true,
        ask_first: false,
        area: area.into(),
    }
}

impl Tools for Fake {
    fn list(&self) -> Vec<ToolSpec> {
        vec![spec("look", "test"), spec("team_list", "teams")]
    }

    fn brief(&self) -> Option<String> {
        Some("PERSONAL BRIEF".into())
    }

    fn brief_for<'a>(&'a self, account: Uuid) -> tara_chat::BriefFuture<'a> {
        Box::pin(async move { Some(format!("CONNECTED BY {account}")) })
    }

    fn call<'a>(&'a self, _account: Uuid, name: &'a str, _arguments: Value, _once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            self.ran.lock().unwrap().push(format!("personal {name}"));
            Ok(json!("done"))
        })
    }

    fn list_in(&self, place: &Place) -> Vec<ToolSpec> {
        let mut tools = vec![spec("team_note", "team notes"), spec("list_fellows", tara_chat::FELLOWS_AREA)];
        for name in ["team_change", "team_remove"] {
            tools.push(ToolSpec {
                ask_first: true,
                ..spec(name, "team notes")
            });
        }
        if place.controls.web_search {
            tools.push(spec("web_search", "search"));
        }
        tools
    }

    fn call_in<'a>(&'a self, place: &'a Place, _chat: Uuid, name: &'a str, _arguments: Value, _once: &'a str) -> ToolFuture<'a> {
        Box::pin(async move {
            self.ran.lock().unwrap().push(format!("team {} {name}", place.name));
            Ok(json!("done"))
        })
    }

    fn alone_in(&self, name: &str, _arguments: &Value) -> bool {
        name == "team_change"
    }

    fn brief_in(&self, place: &Place, shared: bool) -> Option<String> {
        Some(format!("TEAM BRIEF {}{}", place.name, if shared { " SHARED" } else { "" }))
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
    let db = tara_db::testing::fresh_pool().await?;
    let model = Arc::new(Model::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let fake = Router::new().route("/chat/completions", post(provider)).with_state(model.clone());
    tokio::spawn(async move { axum::serve(listener, fake).await });
    let price = json!({"input_usd_per_million": "1", "output_usd_per_million": "1"});
    let config = json!({
        "providers": {"a": {"base_url": base}},
        "prices": {"m": price, "other": price},
        "routes": [
            {"provider": "a", "alias": "m", "upstream_model": "ok", "priority": 0},
            {"provider": "a", "alias": "other", "upstream_model": "ok", "priority": 0},
        ],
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
        lease: Duration::from_secs(5),
        heartbeat: Duration::from_millis(100),
        poll: Duration::from_millis(50),
        drain: Duration::from_millis(100),
        answer_within: Duration::from_secs(600),
    };
    let chat = Chat::new(db.clone(), auth.clone(), gateway, live, tools.clone(), limits)
        .with_gateway_url(gateway_url)
        .with_teams(Open::Everyone);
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

/// A team with an owner, two members and `credit` in its wallet.
struct Team {
    id: Uuid,
    owner: (Uuid, String),
    member: (Uuid, String),
    other: (Uuid, String),
}

async fn team(db: &PgPool, credit: i64) -> Team {
    let (owner, member, other) = (sign_in(db).await, sign_in(db).await, sign_in(db).await);
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id, account_kind) VALUES ($1, 'team')")
        .bind(id)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.team (id, name, colour, created_by) VALUES ($1, 'Bakery', 'green', $2)")
        .bind(id)
        .bind(owner.0)
        .execute(db)
        .await
        .unwrap();
    for (who, role) in [(owner.0, "owner"), (member.0, "member"), (other.0, "member")] {
        sqlx::query("INSERT INTO core.team_member (team_id, account_id, role) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(who)
            .bind(role)
            .execute(db)
            .await
            .unwrap();
    }
    if credit > 0 {
        tara_wallet::grant(db, id, credit, &format!("team-{id}"), "test").await.unwrap();
    }
    Team { id, owner, member, other }
}

async fn control(db: &PgPool, team: &Team, control: &str, value: Value) {
    sqlx::query(
        "INSERT INTO core.team_control (team_id, control, value, changed_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (team_id, control) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(team.id)
    .bind(control)
    .bind(value)
    .bind(team.owner.0)
    .execute(db)
    .await
    .unwrap();
}

async fn remove(db: &PgPool, team: &Team, who: Uuid) {
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE team_id = $1 AND account_id = $2")
        .bind(team.id)
        .bind(who)
        .execute(db)
        .await
        .unwrap();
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
    if response
        .headers()
        .get("content-type")
        .is_some_and(|kind| kind.to_str().unwrap().starts_with("text/event-stream"))
        && !status.is_success()
    {
        return (status, String::new());
    }
    let bytes = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

async fn post_turn(s: &Setup, token: &str, chat: Uuid, text: &str, more: Value) -> (StatusCode, String, Uuid) {
    let turn = Uuid::new_v4();
    let mut body = json!({"id": turn, "text": text, "model": "m", "ask": true});
    body.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    let (status, answer) = request(&s.app, token, "POST", &format!("/v1/chats/{chat}/turns"), Some(body)).await;
    (status, answer, turn)
}

async fn send(s: &Setup, token: &str, chat: Uuid, team: &Team, text: &str) -> Uuid {
    let (status, body, turn) = post_turn(s, token, chat, text, json!({"team": team.id})).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    turn
}

async fn status_of(db: &PgPool, turn: Uuid) -> (String, Option<String>) {
    sqlx::query_as("SELECT status, error FROM core.turn WHERE id = $1")
        .bind(turn)
        .fetch_one(db)
        .await
        .unwrap()
}

async fn until(db: &PgPool, turn: Uuid, wanted: &str) -> Option<String> {
    let start = Instant::now();
    loop {
        let (status, error) = status_of(db, turn).await;
        if status == wanted {
            return error;
        }
        assert!(start.elapsed() < Duration::from_secs(20), "turn is {status} ({error:?}), not {wanted}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Every way to reach a session and one of its turns, as `(method, path, body)`.
fn routes(chat: Uuid, turn: Uuid, call: &str) -> Vec<(&'static str, String, Option<Value>)> {
    vec![
        ("GET", format!("/v1/chats/{chat}"), None),
        ("PATCH", format!("/v1/chats/{chat}"), Some(json!({"title": "mine now"}))),
        ("PATCH", format!("/v1/chats/{chat}"), Some(json!({"pinned": true}))),
        ("DELETE", format!("/v1/chats/{chat}"), None),
        ("POST", format!("/v1/chats/{chat}/restore"), None),
        ("GET", format!("/v1/chats/{chat}/context"), None),
        ("GET", format!("/v1/chats/{chat}/context/history"), None),
        ("POST", format!("/v1/chats/{chat}/compact"), None),
        ("POST", format!("/v1/chats/{chat}/continue"), None),
        ("GET", format!("/v1/chats/{chat}/orbit"), None),
        ("PUT", format!("/v1/chats/{chat}/orbit"), Some(json!({"tabs": []}))),
        ("GET", format!("/v1/turns/{turn}/events"), None),
        ("POST", format!("/v1/turns/{turn}/stop"), None),
        ("POST", format!("/v1/turns/{turn}/profile"), Some(json!({"source": "web"}))),
        ("POST", format!("/v1/turns/{turn}/pin"), Some(json!({"pinned": true}))),
        ("GET", format!("/v1/turns/{turn}/calls/{call}"), None),
        ("POST", format!("/v1/turns/{turn}/calls/{call}"), Some(json!({"text": "red"}))),
    ]
}

async fn shut_out(s: &Setup, who: &str, token: &str, chat: Uuid, turn: Uuid, call: &str) {
    for (method, path, body) in routes(chat, turn, call) {
        let (status, answer) = request(&s.app, token, method, &path, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{who} {method} {path}: {answer}");
    }
    let (status, answer, _) = post_turn(s, token, chat, "let me in", json!({})).await;
    // A key is told it may not send into a team at all.
    let expected = if token.starts_with("tara_") {
        StatusCode::FORBIDDEN
    } else {
        StatusCode::NOT_FOUND
    };
    assert_eq!(status, expected, "{who} send: {answer}");
}

#[tokio::test]
async fn only_the_member_opens_their_session() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    let (_, outsider) = sign_in(&s.db).await;
    let chat = Uuid::new_v4();
    let turn = send(&s, &t.member.1, chat, &t, "ask which colour?").await;
    until(&s.db, turn, "waiting").await;
    let call: String = sqlx::query_scalar("SELECT call_id FROM core.ask WHERE turn_id = $1")
        .bind(turn)
        .fetch_one(&s.db)
        .await
        .unwrap();

    let (status, body) = request(&s.app, &t.member.1, "GET", &format!("/v1/chats/{chat}"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let read: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(read["team"], json!({"id": t.id, "name": "Bakery", "colour": "green"}));

    let list = |token: String, query: String| {
        let app = s.app.clone();
        async move {
            let (status, body) = request(&app, &token, "GET", &format!("/v1/chats{query}"), None).await;
            (status, serde_json::from_str::<Value>(&body).unwrap()["chats"].as_array().map_or(0, Vec::len))
        }
    };
    let here = format!("?team={}", t.id);
    assert_eq!(list(t.member.1.clone(), here.clone()).await, (StatusCode::OK, 1));
    assert_eq!(list(t.member.1.clone(), String::new()).await, (StatusCode::OK, 0));
    for token in [&t.owner.1, &t.other.1] {
        assert_eq!(list(token.clone(), here.clone()).await, (StatusCode::OK, 0));
    }
    assert_eq!(list(outsider.clone(), here.clone()).await.0, StatusCode::NOT_FOUND);

    // A page at a time, naming it as the open one: still the member's and nobody else's.
    let paged = format!("/v1/chats?limit=5&team={}&open={chat}", t.id);
    for (token, theirs) in [(&t.member.1, 1), (&t.owner.1, 0), (&t.other.1, 0)] {
        let (_, body) = request(&s.app, token, "GET", &paged, None).await;
        let page: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(page["chats"].as_array().unwrap().len(), theirs, "{body}");
        assert_eq!(page["also"].as_array().unwrap().len(), theirs, "{body}");
    }
    assert_eq!(request(&s.app, &outsider, "GET", &paged, None).await.0, StatusCode::NOT_FOUND);
    // Outside the team, the team's session is not one of the member's own, even named.
    let (_, body) = request(&s.app, &t.member.1, "GET", &format!("/v1/chats?limit=5&open={chat}"), None).await;
    assert_eq!(body, r#"{"also":[],"chats":[],"next":null}"#);

    for (who, token) in [("owner", &t.owner.1), ("member", &t.other.1), ("outsider", &outsider)] {
        shut_out(&s, who, token, chat, turn, &call).await;
    }
    // Nor the member's own API key, nor the member where teams are not open to them.
    let key = add_key(&s.auth, t.member.0, "program", "taraspace").await.unwrap().key;
    shut_out(&s, "key", &key, chat, turn, &call).await;
    assert_eq!(list(key, here.clone()).await.0, StatusCode::NOT_FOUND);
    let closed_to_them = router(s.chat.clone().with_teams(Open::Staff));
    let (status, _) = request(&closed_to_them, &t.member.1, "GET", &format!("/v1/chats/{chat}"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(status_of(&s.db, turn).await.0, "waiting", "nothing above touched it");

    // A closed team, then a removed member.
    sqlx::query("UPDATE core.team SET closed_at = now() WHERE id = $1")
        .bind(t.id)
        .execute(&s.db)
        .await
        .unwrap();
    shut_out(&s, "closed", &t.member.1, chat, turn, &call).await;
    assert_eq!(list(t.member.1.clone(), here.clone()).await.0, StatusCode::NOT_FOUND);
    sqlx::query("UPDATE core.team SET closed_at = NULL WHERE id = $1")
        .bind(t.id)
        .execute(&s.db)
        .await
        .unwrap();
    remove(&s.db, &t, t.member.0).await;
    shut_out(&s, "removed", &t.member.1, chat, turn, &call).await;
    assert_eq!(list(t.member.1.clone(), here).await.0, StatusCode::NOT_FOUND);
    worker.abort();
}

async fn spent(db: &PgPool, account: Uuid) -> (i64, Vec<Option<Uuid>>) {
    let paid = tara_wallet::balance(db, account).await.unwrap().paid;
    let actors = sqlx::query_scalar("SELECT actor_id FROM core.operation WHERE account_id = $1 AND kind = 'ai'")
        .bind(account)
        .fetch_all(db)
        .await
        .unwrap();
    (paid, actors)
}

#[tokio::test]
async fn the_team_pays_for_replies_helpers_and_digests() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    let chat = Uuid::new_v4();
    let turn = send(&s, &t.member.1, chat, &t, "hello").await;
    until(&s.db, turn, "done").await;
    // The chat is already there, so no team needs naming.
    let (status, body, split) = post_turn(&s, &t.member.1, chat, "split 2", json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    until(&s.db, split, "done").await;
    let (status, body) = request(&s.app, &t.member.1, "POST", &format!("/v1/chats/{chat}/compact"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (paid, actors) = spent(&s.db, t.id).await;
    assert!(paid < 1_000_000);
    // One reply, then two steps and two helpers, then the digest.
    assert_eq!(actors.len(), s.model.requests());
    assert_eq!(actors.len(), 6);
    assert!(actors.iter().all(|actor| *actor == Some(t.member.0)), "{actors:?}");
    let (mine, personal) = spent(&s.db, t.member.0).await;
    assert_eq!((mine, personal.len()), (1_000_000, 0));

    // "Continue in a new chat" stays in the team.
    let (status, body) = request(&s.app, &t.member.1, "POST", &format!("/v1/chats/{chat}/continue"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let new: Uuid = serde_json::from_str::<Value>(&body).unwrap()["id"].as_str().unwrap().parse().unwrap();
    let kept: (Uuid, Option<Uuid>) = sqlx::query_as("SELECT account_id, member_id FROM core.chat WHERE id = $1")
        .bind(new)
        .fetch_one(&s.db)
        .await
        .unwrap();
    assert_eq!(kept, (t.id, Some(t.member.0)));
    worker.abort();
}

#[tokio::test]
async fn no_credit_and_limits_end_the_reply_and_never_touch_the_member() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 0).await;
    let turn = send(&s, &t.member.1, Uuid::new_v4(), &t, "hello").await;
    let error = until(&s.db, turn, "failed").await.unwrap();
    assert!(error.contains("The team is out of credit"), "{error}");

    tara_wallet::grant(&s.db, t.id, 1_000_000, "later", "test").await.unwrap();
    sqlx::query("UPDATE core.team_member SET monthly_limit = 0 WHERE team_id = $1 AND account_id = $2")
        .bind(t.id)
        .bind(t.member.0)
        .execute(&s.db)
        .await
        .unwrap();
    let turn = send(&s, &t.member.1, Uuid::new_v4(), &t, "hello").await;
    let error = until(&s.db, turn, "failed").await.unwrap();
    assert!(error.contains("your monthly limit"), "{error}");
    sqlx::query("UPDATE core.team SET monthly_limit = 0 WHERE id = $1")
        .bind(t.id)
        .execute(&s.db)
        .await
        .unwrap();
    let turn = send(&s, &t.other.1, Uuid::new_v4(), &t, "hello").await;
    let error = until(&s.db, turn, "failed").await.unwrap();
    assert!(error.contains("The team reached its monthly limit"), "{error}");

    assert_eq!(s.model.requests(), 0);
    for who in [t.member.0, t.other.0] {
        assert_eq!(spent(&s.db, who).await, (1_000_000, Vec::new()));
    }
    worker.abort();
}

#[tokio::test]
async fn controls_and_the_way_of_calling_are_checked_on_every_message() {
    let Some(s) = setup().await else { return };
    let t = team(&s.db, 1_000_000).await;
    let (_, outsider) = sign_in(&s.db).await;
    let into = json!({"team": t.id});
    let chat = Uuid::new_v4();

    let (status, body, _) = post_turn(&s, &outsider, chat, "hi", into.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let key = add_key(&s.auth, t.member.0, "program", "taraspace").await.unwrap().key;
    let (status, body, _) = post_turn(&s, &key, chat, "hi", into.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body, _) = post_turn(
        &s,
        &t.member.1,
        chat,
        "hi",
        json!({"team": t.id, "device": {"folder": "/tmp/x", "os": "linux", "shell": "bash"}}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // Queued while allowed; the control changes before a worker takes it.
    let turn = send(&s, &t.member.1, chat, &t, "hi").await;
    control(&s.db, &t, "models", json!(["other"])).await;
    let (status, body, _) = post_turn(&s, &t.member.1, chat, "again", json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert!(body.contains("does not allow this model"), "{body}");
    let (status, _, _) = post_turn(&s, &t.member.1, Uuid::new_v4(), "new one", into).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let worker = s.worker();
    let error = until(&s.db, turn, "failed").await.unwrap();
    assert!(error.contains("does not allow this model"), "{error}");
    assert_eq!(s.model.requests(), 0);
    worker.abort();
}

#[tokio::test]
async fn a_team_session_has_the_team_tools_only() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    let chat = Uuid::new_v4();
    for name in ["team_note", "look", "team_list", "search_tools", "load_tools", "local_read_file"] {
        let turn = send(&s, &t.member.1, chat, &t, &format!("use {name}")).await;
        until(&s.db, turn, "done").await;
    }
    // Only the team's own tool ran; the others were refused though the model named them.
    assert_eq!(*s.tools.ran.lock().unwrap(), vec!["team Bakery team_note".to_owned()]);
    {
        let seen = s.model.seen.lock().unwrap();
        for (messages, offered) in seen.iter() {
            assert_eq!(
                *offered,
                [
                    "team_note",
                    "team_change",
                    "team_remove",
                    "web_search",
                    "ask_user",
                    "context_status",
                    "context_digest",
                    "context_recall",
                    "spawn_agent"
                ]
            );
            assert!(messages.to_string().contains("TEAM BRIEF Bakery"));
            assert!(!messages.to_string().contains("PERSONAL BRIEF"));
            assert!(!messages.to_string().contains("CONNECTED BY"));
        }
    }

    // Search switched off: not offered, and refused when named.
    control(&s.db, &t, "webSearch", json!(false)).await;
    let turn = send(&s, &t.member.1, chat, &t, "use web_search").await;
    until(&s.db, turn, "done").await;
    assert_eq!(s.tools.ran.lock().unwrap().len(), 1);
    assert!(!s.model.seen.lock().unwrap().last().unwrap().1.contains(&"web_search".to_owned()));

    // A personal chat keeps the personal tools, and reads teams only where they are open.
    let (status, _, turn) = post_turn(&s, &t.member.1, Uuid::new_v4(), "use team_list", json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    until(&s.db, turn, "done").await;
    assert_eq!(s.tools.ran.lock().unwrap().last().unwrap(), "personal team_list");
    {
        // What they connected is told after the text that is the same for everyone.
        let seen = s.model.seen.lock().unwrap();
        let messages = &seen.last().unwrap().0;
        assert_eq!(messages[0]["content"], "PERSONAL BRIEF");
        assert!(messages[1]["content"].as_str().unwrap().starts_with("CONNECTED BY"));
    }
    worker.abort();

    let staff_only = s.chat.clone().with_teams(Open::Staff);
    let worker = tokio::spawn(work(staff_only));
    let (status, _, turn) = post_turn(&s, &t.member.1, Uuid::new_v4(), "use team_list", json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    until(&s.db, turn, "done").await;
    assert_eq!(s.tools.ran.lock().unwrap().len(), 2, "not run again");
    assert!(!s.model.seen.lock().unwrap().last().unwrap().1.contains(&"team_list".to_owned()));
    worker.abort();
}

#[tokio::test]
async fn while_teams_are_for_staff_only_active_staff_have_them() {
    let Some(s) = setup().await else { return };
    let t = team(&s.db, 1_000_000).await;
    let app = router(s.chat.clone().with_teams(Open::Staff));
    let list = format!("/v1/chats?team={}", t.id);
    let (status, _) = request(&app, &t.member.1, "GET", &list, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    sqlx::query("INSERT INTO core.staff (email, user_id) VALUES ('staff@test.local', $1)")
        .bind(t.member.0)
        .execute(&s.db)
        .await
        .unwrap();
    let (status, body) = request(&app, &t.member.1, "GET", &list, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    sqlx::query("UPDATE core.staff SET active = false WHERE user_id = $1")
        .bind(t.member.0)
        .execute(&s.db)
        .await
        .unwrap();
    let (status, _) = request(&app, &t.member.1, "GET", &list, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn removal_stops_a_reply_and_its_stream() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    let chat = Uuid::new_v4();
    let turn = send(&s, &t.member.1, chat, &t, "slow please").await;
    let start = Instant::now();
    while s.model.requests() == 0 {
        assert!(start.elapsed() < Duration::from_secs(10));
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let (app, token) = (s.app.clone(), t.member.1.clone());
    let watching = tokio::spawn(async move { request(&app, &token, "GET", &format!("/v1/turns/{turn}/events"), None).await });
    tokio::time::sleep(Duration::from_millis(500)).await;
    let removed = Instant::now();
    remove(&s.db, &t, t.member.0).await;
    // The model would take 20 seconds more.
    until(&s.db, turn, "stopped").await;
    let (status, events) = tokio::time::timeout(Duration::from_secs(10), watching).await.unwrap().unwrap();
    assert_eq!(status, StatusCode::OK);
    assert!(!events.contains("finished"), "{events}");
    assert!(removed.elapsed() < Duration::from_secs(10));
    worker.abort();
}

/// The team's shared Fellow: its channel, one task, and the id its session gets on the first run.
async fn shared_fellow(db: &PgPool, team: &Team) -> (Uuid, Uuid, Uuid) {
    let [fellow, task, session] = std::array::from_fn(|_| Uuid::new_v4());
    sqlx::query("INSERT INTO core.fellow (id, account_id, name, brief, schedule) VALUES ($1, $2, 'Bao', 'Calm', 'null'::jsonb)")
        .bind(fellow)
        .bind(team.id)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.chat (id, account_id, title, kind) VALUES ($1, $2, 'Bao', 'fellow')")
        .bind(fellow)
        .bind(team.id)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule) VALUES ($1, $2, $3, 'Look', '{}'::jsonb)")
        .bind(task)
        .bind(fellow)
        .bind(team.id)
        .execute(db)
        .await
        .unwrap();
    (fellow, task, session)
}

async fn view(s: &Setup, token: &str, chat: Uuid) -> Value {
    let (status, body) = request(&s.app, token, "GET", &format!("/v1/chats/{chat}"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    serde_json::from_str(&body).unwrap()
}

#[tokio::test]
async fn the_shared_fellows_channel_is_open_to_the_whole_team_and_to_nobody_else() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    let (fellow, ..) = shared_fellow(&s.db, &t).await;
    let (status, why, _) = post_turn(&s, &t.member.1, fellow, "hello", json!({})).await;
    assert!(status == StatusCode::FORBIDDEN && why.contains("turned off"), "{why}");
    control(&s.db, &t, "fellows", json!(true)).await;

    let first = send(&s, &t.member.1, fellow, &t, "hello").await;
    until(&s.db, first, "done").await;
    let second = send(&s, &t.other.1, fellow, &t, "ask which colour?").await;
    until(&s.db, second, "waiting").await;
    // Each message says who wrote it, on the screen and to the model, which has the Fellow's tools and no helpers.
    let seen = view(&s, &t.owner.1, fellow).await;
    assert_eq!(
        (seen["messages"][0]["text"].clone(), seen["messages"][0]["by"].clone()),
        (json!("hello"), json!("Test"))
    );
    assert_eq!(
        (seen["turns"][1]["mine"].clone(), seen["team"]["name"].clone()),
        (json!(false), json!("Bakery"))
    );
    assert_eq!(view(&s, &t.other.1, fellow).await["turns"][1]["mine"], true);
    {
        let asked = s.model.seen.lock().unwrap();
        let (messages, offered) = asked.first().unwrap();
        assert!(
            messages.to_string().contains("[Test] hello") && messages.to_string().contains("TEAM BRIEF Bakery SHARED"),
            "{messages}"
        );
        assert!(
            offered.contains(&"list_fellows".to_owned()) && !offered.contains(&"spawn_agent".to_owned()),
            "{offered:?}"
        );
    }
    // The question is for whoever asked: another member can neither answer nor stop it, and the owner can stop it.
    let call: String = sqlx::query_scalar("SELECT call_id FROM core.ask WHERE turn_id = $1")
        .bind(second)
        .fetch_one(&s.db)
        .await
        .unwrap();
    let answer = Some(json!({"text": "red"}));
    let path = format!("/v1/turns/{second}/calls/{call}");
    assert_eq!(request(&s.app, &t.member.1, "POST", &path, answer).await.0, StatusCode::NOT_FOUND);
    let stop = format!("/v1/turns/{second}/stop");
    assert_eq!(request(&s.app, &t.member.1, "POST", &stop, None).await.0, StatusCode::FORBIDDEN);
    // No copy, no renaming, no putting away, no picture, and nobody's screen is kept with it.
    for (method, path, body, wanted) in [
        ("POST", format!("/v1/chats/{fellow}/continue"), None, StatusCode::NOT_FOUND),
        ("PATCH", format!("/v1/chats/{fellow}"), Some(json!({"title": "x"})), StatusCode::NOT_FOUND),
        ("DELETE", format!("/v1/chats/{fellow}"), None, StatusCode::NOT_FOUND),
        (
            "PUT",
            format!("/v1/chats/{fellow}/orbit"),
            Some(json!({"tabs": ["mine"]})),
            StatusCode::NO_CONTENT,
        ),
    ] {
        let (status, body) = request(&s.app, &t.owner.1, method, &path, body).await;
        assert_eq!(status, wanted, "{method} {path}: {body}");
    }
    let (_, orbit) = request(&s.app, &t.owner.1, "GET", &format!("/v1/chats/{fellow}/orbit"), None).await;
    assert_eq!(orbit, r#"{"orbit":null}"#);
    assert_eq!(request(&s.app, &t.owner.1, "POST", &stop, None).await.0, StatusCode::NO_CONTENT);
    until(&s.db, second, "stopped").await;
    // A picture is the sender's own upload; the others get its key too, and the model is told who sent it.
    let picture = |of: Uuid| json!({"images": [{"key": format!("chat/{of}/a.png"), "url": "data:image/png;base64,AAAA"}]});
    assert_eq!(post_turn(&s, &t.member.1, fellow, "look", picture(t.other.0)).await.0, StatusCode::BAD_REQUEST);
    for text in ["look", ""] {
        let (status, why, turn) = post_turn(&s, &t.member.1, fellow, text, picture(t.member.0)).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{why}");
        until(&s.db, turn, "done").await;
        let sent = s.model.seen.lock().unwrap().last().unwrap().0.as_array().unwrap().last().unwrap()["content"].clone();
        assert_eq!(sent[0]["text"], json!(format!("[Test] {text}").trim()));
        assert_eq!(sent[1]["type"], "image_url");
    }
    let seen = view(&s, &t.other.1, fellow).await;
    let shown = seen["messages"].as_array().unwrap().iter().filter(|m| m["images"].is_array());
    assert_eq!(
        shown.map(|m| m["images"][0].clone()).collect::<Vec<_>>(),
        vec![json!(format!("chat/{}/a.png", t.member.0)); 2]
    );

    // Whoever asked is who spent it.
    let spent: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT actor_id FROM core.operation WHERE account_id = $1 AND kind = 'ai'")
        .bind(t.id)
        .fetch_all(&s.db)
        .await
        .unwrap();
    assert!(spent.len() == 2 && spent.contains(&t.member.0) && spent.contains(&t.other.0), "{spent:?}");

    let (_, outsider) = sign_in(&s.db).await;
    shut_out(&s, "outsider", &outsider, fellow, second, &call).await;
    remove(&s.db, &t, t.other.0).await;
    shut_out(&s, "removed", &t.other.1, fellow, second, &call).await;
    // A normal session of a member stays shut to the others, and is not offered the Fellow's tools.
    let own = Uuid::new_v4();
    let turn = send(&s, &t.member.1, own, &t, "private").await;
    until(&s.db, turn, "done").await;
    assert!(!s.model.seen.lock().unwrap().last().unwrap().1.contains(&"list_fellows".to_owned()));
    assert_eq!(
        request(&s.app, &t.owner.1, "GET", &format!("/v1/chats/{own}"), None).await.0,
        StatusCode::NOT_FOUND
    );
    worker.abort();
}

#[tokio::test]
async fn the_shared_fellows_run_is_the_teams_and_posts_back() {
    let Some(s) = setup().await else { return };
    let worker = s.worker();
    let t = team(&s.db, 1_000_000).await;
    control(&s.db, &t, "fellows", json!(true)).await;
    let (fellow, task, session) = shared_fellow(&s.db, &t).await;
    fn message(task: Uuid, text: &str) -> tara_chat::Sent<'_> {
        tara_chat::Sent {
            model: "m",
            effort: None,
            text,
            can_ask: false,
            images: &[],
            device: None,
            genius: false,
            fellow_task: Some(task),
            fellow_session: Some(tara_chat::FellowSession { task, title: "Bao · Look" }),
            steer: false,
        }
    }
    let turn = Uuid::new_v4();
    tara_chat::send_message_in(&s.db, t.id, Some(t.id), session, turn, &message(task, "use team_note"))
        .await
        .unwrap();
    until(&s.db, turn, "done").await;
    assert_eq!(s.tools.ran.lock().unwrap().as_slice(), ["team Bakery team_note"]);
    let start = Instant::now();
    while view(&s, &t.member.1, fellow).await["messages"].as_array().unwrap().is_empty() {
        assert!(start.elapsed() < Duration::from_secs(10), "no update in the channel");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(view(&s, &t.other.1, fellow).await["messages"][0]["fellowUpdate"]["sessionId"], json!(session));
    assert_eq!(view(&s, &t.other.1, session).await["turns"][0]["mine"], false);
    let actor: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT actor_id FROM core.operation WHERE account_id = $1 AND kind = 'ai'")
        .bind(t.id)
        .fetch_all(&s.db)
        .await
        .unwrap();
    assert_eq!(actor, [t.id]);
    // With nobody to ask, it does what can be undone and nothing else that needs a yes.
    s.tools.ran.lock().unwrap().clear();
    for name in ["team_change", "team_remove"] {
        let turn = Uuid::new_v4();
        tara_chat::send_message_in(&s.db, t.id, Some(t.id), session, turn, &message(task, &format!("use {name}")))
            .await
            .unwrap();
        until(&s.db, turn, "done").await;
    }
    assert_eq!(s.tools.ran.lock().unwrap().as_slice(), ["team Bakery team_change"]);
    // A message from a person who cannot be asked is not a scheduled run.
    let (_, _, turn) = post_turn(&s, &t.member.1, Uuid::new_v4(), "use team_change", json!({"team": t.id, "ask": false})).await;
    until(&s.db, turn, "done").await;
    assert_eq!(s.tools.ran.lock().unwrap().len(), 1);
    // Its sessions are read by all and written in by the owner and admins.
    let (status, why, _) = post_turn(&s, &t.member.1, session, "hi", json!({})).await;
    assert!(status == StatusCode::FORBIDDEN && why.contains("channel"), "{why}");
    let (status, _, asked) = post_turn(&s, &t.owner.1, session, "hi", json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    until(&s.db, asked, "done").await;
    // Closing the team stops it.
    sqlx::query("UPDATE core.team SET closed_at = now() WHERE id = $1")
        .bind(t.id)
        .execute(&s.db)
        .await
        .unwrap();
    let last = Uuid::new_v4();
    tara_chat::send_message_in(&s.db, t.id, Some(t.id), session, last, &message(task, "again"))
        .await
        .unwrap();
    until(&s.db, last, "failed").await;
    worker.abort();
}
