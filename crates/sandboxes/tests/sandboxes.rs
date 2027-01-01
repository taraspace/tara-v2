//! Against a stand-in for the provider: who may reach a sandbox, and what it costs.
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode, header},
    routing::{delete, get, post},
};
use base64::Engine;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_key, encode};
use tara_sandboxes::{Config, Sandboxes, Source, router};
use tara_wallet::FREE_WEEKLY;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

#[derive(Clone, Default)]
struct Provider {
    created: Arc<AtomicUsize>,
    killed: Arc<AtomicUsize>,
}

/// One server for both E2B's API and the daemon inside its machines.
async fn provider() -> (String, Provider) {
    let seen = Provider::default();
    let (created, killed) = (seen.created.clone(), seen.killed.clone());
    let app = Router::new()
        .route(
            "/v2/sandboxes",
            post(move |Json(asked): Json<Value>| async move {
                // The control port is locked and app ports are open, or previews open for nobody.
                assert_eq!((&asked["secure"], &asked["network"]["allowPublicTraffic"]), (&json!(true), &json!(true)));
                let n = created.fetch_add(1, Ordering::SeqCst);
                Json(json!({"sandboxID": format!("m{n}")}))
            }),
        )
        .route(
            "/sandboxes/{id}",
            delete(move || async move {
                killed.fetch_add(1, Ordering::SeqCst);
                StatusCode::NO_CONTENT
            })
            .get(|| async { Json(json!({"envdAccessToken": "t"})) }),
        )
        .route(
            "/process.Process/Start",
            post(|| async {
                let mut out = Vec::new();
                let stdout = base64::engine::general_purpose::STANDARD.encode("ok\n");
                for event in [json!({"event": {"data": {"stdout": stdout}}}), json!({"event": {"end": {}}})] {
                    let body = event.to_string().into_bytes();
                    out.push(0);
                    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
                    out.extend(body);
                }
                out
            }),
        )
        .route(
            "/files",
            get(|| async { "<script>" }).post(|body: Bytes| async move {
                assert!(body.is_empty());
                Json(json!([{"path": "/home/user/a.py"}]))
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, seen)
}

async fn setup() -> Option<(PgPool, Sandboxes, Auth, Provider)> {
    let db = tara_db::testing::pool().await?;
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let (url, seen) = provider().await;
    let config = Config {
        api_key: Some("k".into()),
        api_url: url.clone(),
        envd_url: url,
        domain: "preview.test".into(),
        max_per_account: 2,
        tara_url: None,
        templates: [Some("base".into()), None, None, None],
    };
    let sandboxes = Sandboxes::new(db.clone(), auth.clone(), reqwest::Client::new(), config);
    Some((db, sandboxes, auth, seen))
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
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": 4_000_000_000_u64});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    (user, encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap())
}

async fn request(app: &Router, token: Option<&str>, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    if body.is_some() {
        builder = builder.header(header::CONTENT_TYPE, "application/json");
    }
    let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
    let response = app.clone().oneshot(builder.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned())),
    )
}

/// What is left, free and paid together: the wallet spends the free weekly credit first.
async fn left(db: &PgPool, account: Uuid) -> i64 {
    let balance = tara_wallet::balance(db, account).await.unwrap();
    balance.free + balance.paid
}

/// Pretends the sandbox has been running for `seconds`.
async fn age(db: &PgPool, id: &str, seconds: i32) {
    sqlx::query("UPDATE core.sandbox SET started_at = started_at - make_interval(secs => $2) WHERE id = $1::uuid")
        .bind(id)
        .bind(f64::from(seconds))
        .execute(db)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_sandbox_is_billed_for_what_it_ran_and_only_its_owner_reaches_it() {
    let Some((db, sandboxes, _, seen)) = setup().await else { return };
    let app = router(sandboxes);
    let (owner, token) = sign_in(&db).await;
    let (_, other) = sign_in(&db).await;
    tara_wallet::grant(&db, owner, 1_000, "a", "test").await.unwrap();

    assert_eq!(request(&app, None, "GET", "/v1/sandboxes", None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(request(&app, None, "POST", "/v1/sandboxes", Some(json!({}))).await.0, StatusCode::UNAUTHORIZED);

    // Longer than free credit allows, so paid credit has to cover it: 3600 s at 35 = 126 units.
    let (status, made) = request(&app, Some(&token), "POST", "/v1/sandboxes", Some(json!({"timeout_seconds": 3600}))).await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    assert_eq!((made["status"].as_str(), made["reserved"].as_i64()), (Some("running"), Some(126)));
    let id = made["id"].as_str().unwrap();
    let at = format!("/v1/sandboxes/{id}");

    for (method, path, body) in [
        ("GET", at.clone(), None),
        ("DELETE", at.clone(), None),
        ("POST", format!("{at}/exec"), Some(json!({"command": "id"}))),
        ("GET", format!("{at}/files?path=a"), None),
        ("PUT", format!("{at}/files?path=a"), None),
        ("GET", format!("{at}/ports/3000"), None),
    ] {
        assert_eq!(
            request(&app, Some(&other), method, &path, body).await.0,
            StatusCode::NOT_FOUND,
            "{method} {path}"
        );
    }
    assert_eq!(request(&app, Some(&other), "GET", "/v1/sandboxes", None).await.1["sandboxes"], json!([]));

    let ran = request(&app, Some(&token), "POST", &format!("{at}/exec"), Some(json!({"command": "echo ok"}))).await;
    assert_eq!(
        (ran.0, ran.1["stdout"].as_str(), ran.1["exit_code"].as_i64()),
        (StatusCode::OK, Some("ok\n"), Some(0))
    );
    let wrote = request(&app, Some(&token), "PUT", &format!("{at}/files?path=a.py"), None).await;
    assert_eq!(wrote.1["path"], "/home/user/a.py");
    let read = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("{at}/files?path=a"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(read.headers()[header::CONTENT_DISPOSITION], "attachment");
    assert_eq!(
        request(&app, Some(&token), "GET", &format!("{at}/ports/3000"), None).await.1["url"],
        "https://3000-m0.preview.test"
    );
    // The provider's control port is not handed out.
    assert_eq!(
        request(&app, Some(&token), "GET", &format!("{at}/ports/49983"), None).await.0,
        StatusCode::BAD_REQUEST
    );

    age(&db, id, 600).await;
    let (_, stopped) = request(&app, Some(&token), "DELETE", &at, None).await;
    // 600 s (and the moment the test took) at 35 millionths = 21 or 22 units; the rest came back.
    let charged = stopped["charged"].as_i64().unwrap();
    assert!((21..=22).contains(&charged), "{stopped}");
    assert_eq!(left(&db, owner).await, FREE_WEEKLY + 1_000 - charged);
    // Stopping again neither charges nor kills again.
    assert_eq!(request(&app, Some(&token), "DELETE", &at, None).await.1["charged"], charged);
    assert_eq!(left(&db, owner).await, FREE_WEEKLY + 1_000 - charged);
    assert_eq!(seen.killed.load(Ordering::SeqCst), 1);
    assert_eq!(
        request(&app, Some(&token), "POST", &format!("{at}/exec"), Some(json!({"command": "id"})))
            .await
            .0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn a_sandbox_needs_credit_and_each_person_runs_two_at_most() {
    let Some((db, sandboxes, auth, _)) = setup().await else { return };
    let app = router(sandboxes);
    let (owner, token) = sign_in(&db).await;
    // Sandboxes spend credit: a Gateway key reaches them only when `orbits.sandboxes` is named on it.
    let unscoped = add_key(&auth, owner, "plain", "gateway").await.unwrap().key;
    assert_eq!(request(&app, Some(&unscoped), "GET", "/v1/sandboxes", None).await.0, StatusCode::FORBIDDEN);
    let key = tara_auth::add_scoped_key(&auth, owner, "k", "gateway", &["orbits.sandboxes".into()], None, None)
        .await
        .unwrap()
        .key;
    let start = |seconds: i64| Some(json!({"timeout_seconds": seconds}));

    // There is no free credit: with none, a session and a key are both refused.
    for credential in [&key, &token] {
        assert_eq!(
            request(&app, Some(credential), "POST", "/v1/sandboxes", start(60)).await.0,
            StatusCode::PAYMENT_REQUIRED
        );
    }
    tara_wallet::grant(&db, owner, 10_000, "a", "test").await.unwrap();
    assert_eq!(request(&app, Some(&token), "POST", "/v1/sandboxes", start(59)).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(request(&app, Some(&key), "POST", "/v1/sandboxes", start(60)).await.0, StatusCode::CREATED);
    assert_eq!(request(&app, Some(&token), "POST", "/v1/sandboxes", start(600)).await.0, StatusCode::CREATED);
    assert_eq!(
        request(&app, Some(&token), "POST", "/v1/sandboxes", start(60)).await.0,
        StatusCode::TOO_MANY_REQUESTS
    );
    // What was refused is not left behind.
    assert_eq!(
        request(&app, Some(&token), "GET", "/v1/sandboxes", None).await.1["sandboxes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[tokio::test]
async fn the_cap_holds_when_starts_race_and_one_call_starts_one() {
    let Some((db, sandboxes, _, seen)) = setup().await else { return };
    let (owner, _) = sign_in(&db).await;
    tara_wallet::grant(&db, owner, 10_000, "a", "test").await.unwrap();
    let (a, b, c) = tokio::join!(
        sandboxes.start(owner, Source::App, Some(60), None),
        sandboxes.start(owner, Source::App, Some(60), None),
        sandboxes.start(owner, Source::App, Some(60), None),
    );
    assert_eq!([a.is_ok(), b.is_ok(), c.is_ok()].iter().filter(|ok| **ok).count(), 2);

    let (second, _) = sign_in(&db).await;
    tara_wallet::grant(&db, second, 10_000, "b", "test").await.unwrap();
    let before = seen.created.load(Ordering::SeqCst);
    let first = sandboxes.call(second, "start_sandbox", json!({"seconds": 60}), "turn:call").await.unwrap();
    let again = sandboxes.call(second, "start_sandbox", json!({"seconds": 60}), "turn:call").await.unwrap();
    assert_eq!(first["sandboxId"], again["sandboxId"]);
    assert_eq!(seen.created.load(Ordering::SeqCst), before + 1);
}

#[tokio::test]
async fn clean_up_settles_what_expired_and_a_long_hold_is_not_given_back_early() {
    let Some((db, sandboxes, _, _)) = setup().await else { return };
    let (owner, _) = sign_in(&db).await;
    tara_wallet::grant(&db, owner, 1_000, "a", "test").await.unwrap();
    let made = sandboxes.start(owner, Source::App, Some(3600), None).await.unwrap();
    sqlx::query("UPDATE core.operation SET created_at = now() - interval '50 minutes' WHERE account_id = $1")
        .bind(owner)
        .execute(&db)
        .await
        .unwrap();
    tara_wallet::refund_stale(&db).await.unwrap();
    assert_eq!(left(&db, owner).await, FREE_WEEKLY + 1_000 - 126, "still held while it runs");

    sqlx::query("UPDATE core.sandbox SET started_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1")
        .bind(made.id)
        .execute(&db)
        .await
        .unwrap();
    sandboxes.maintain().await.unwrap();
    let after = sandboxes.get(owner, made.id).await.unwrap();
    // Billed to when it expired, not to when it was noticed.
    assert_eq!((after.status.as_str(), after.charged), ("stopped", Some(126)));
    assert_eq!(left(&db, owner).await, FREE_WEEKLY + 1_000 - 126);
}

#[tokio::test]
async fn a_start_the_provider_refuses_costs_nothing() {
    let Some((db, _, auth, _)) = setup().await else { return };
    let (owner, _) = sign_in(&db).await;
    tara_wallet::grant(&db, owner, 1_000, "a", "test").await.unwrap();
    let nowhere = "http://127.0.0.1:1".to_owned();
    let config = Config {
        api_key: Some("k".into()),
        api_url: nowhere.clone(),
        envd_url: nowhere,
        domain: "preview.test".into(),
        max_per_account: 2,
        tara_url: None,
        templates: [Some("base".into()), None, None, None],
    };
    let broken = Sandboxes::new(db.clone(), auth, reqwest::Client::new(), config);
    assert_eq!(broken.start(owner, Source::App, Some(3600), None).await.unwrap_err().0, StatusCode::BAD_GATEWAY);
    assert_eq!(left(&db, owner).await, FREE_WEEKLY + 1_000);
    assert_eq!(broken.list(owner).await.unwrap()[0].status, "failed");
}

#[tokio::test]
async fn a_reply_never_stops_a_sandbox_another_chat_is_working_in() {
    let Some((db, sandboxes, _, seen)) = setup().await else { return };
    let (owner, _) = sign_in(&db).await;
    tara_wallet::grant(&db, owner, 10_000, "a", "test").await.unwrap();
    let mut turns = Vec::new();
    for _ in 0..3 {
        let (chat, turn) = (Uuid::new_v4(), Uuid::new_v4());
        sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 't')")
            .bind(chat)
            .bind(owner)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status) VALUES ($1, $2, $3, 'm', 'running')")
            .bind(turn)
            .bind(chat)
            .bind(owner)
            .execute(&db)
            .await
            .unwrap();
        turns.push(turn);
    }
    let start = |turn: Uuid| {
        let sandboxes = sandboxes.clone();
        async move { sandboxes.call(owner, "start_sandbox", json!({"seconds": 600}), &format!("{turn}:start")).await }
    };
    let first = start(turns[0]).await.unwrap()["sandboxId"].clone();
    let second = start(turns[1]).await.unwrap()["sandboxId"].clone();
    let call = |turn: Uuid, name: &'static str, id: Value| {
        let (sandboxes, given) = (sandboxes.clone(), if id.is_null() { json!({}) } else { json!({"sandboxId": id}) });
        async move { sandboxes.call(owner, name, given, &format!("{turn}:other")).await }
    };

    // It sees whose each is, and may not stop the other's while that chat works.
    let seen_by_first = call(turns[0], "list_sandboxes", Value::Null).await.unwrap();
    let from = |id: &Value| {
        let list = seen_by_first["sandboxes"].as_array().unwrap();
        list.iter().find(|one| one["sandboxId"] == *id).unwrap()["from"].as_str().unwrap().to_owned()
    };
    assert_eq!(
        (from(&first).as_str(), from(&second).as_str()),
        ("this chat", "other work that is still going on")
    );
    assert!(call(turns[0], "stop_sandbox", second.clone()).await.unwrap_err().contains("Not stopped"));
    assert_eq!(seen.killed.load(Ordering::SeqCst), 0);

    // Both places are busy: the third waits, and starts as soon as one is free.
    let waiting = tokio::spawn(start(turns[2]));
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(!waiting.is_finished());
    call(turns[0], "stop_sandbox", first).await.unwrap();
    assert!(waiting.await.unwrap().is_ok());

    // Once that chat has finished, its machine is idle: a full house says so at once, and it may be stopped.
    sqlx::query("UPDATE core.turn SET status = 'done' WHERE id = $1")
        .bind(turns[1])
        .execute(&db)
        .await
        .unwrap();
    assert!(
        start(turns[0]).await.is_ok_and(|same| same["status"] == "stopped"),
        "the same call starts nothing new"
    );
    let full = sandboxes
        .call(owner, "start_sandbox", json!({"seconds": 600}), &format!("{}:again", turns[0]))
        .await
        .unwrap_err();
    assert!(full.contains("another chat, idle now"), "{full}");
    call(turns[0], "stop_sandbox", second).await.unwrap();
}
