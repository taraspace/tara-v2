//! Signing in to a service and staying signed in, against a stand-in service on this machine that is as strict as the
//! real ones: a refresh token works once, and using it twice ends the sign-in. Needs `TEST_DATABASE_URL`.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Form, Json, Router,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, Request, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use reqwest::Url;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_connectors::{Auth as Way, Connector, Connectors, Kind, router};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

/// The stand-in service's own books.
#[derive(Default)]
struct Books {
    base: String,
    /// Takes only clients with a secret, as Supabase and Figma do.
    secret_only: bool,
    /// Answers 503 at the token endpoint.
    down: bool,
    clients: Vec<String>,
    access: String,
    refresh: String,
    made: usize,
    renewed: usize,
    calls: usize,
}
type Service = Arc<Mutex<Books>>;

async fn about(State(s): State<Service>) -> Json<Value> {
    let s = s.lock().unwrap();
    let methods = if s.secret_only {
        json!(["client_secret_post"])
    } else {
        json!(["none", "client_secret_post"])
    };
    Json(json!({
        "authorization_endpoint": format!("{}/authorize", s.base), "token_endpoint": format!("{}/token", s.base),
        "registration_endpoint": format!("{}/register", s.base), "token_endpoint_auth_methods_supported": methods,
    }))
}

async fn register(State(s): State<Service>, Json(body): Json<Value>) -> Response {
    let mut s = s.lock().unwrap();
    let method = body["token_endpoint_auth_method"].as_str().unwrap_or_default();
    if s.secret_only && method == "none" {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "invalid_client_metadata"}))).into_response();
    }
    let id = format!("client-{}", s.clients.len() + 1);
    s.clients.push(id.clone());
    Json(json!({"client_id": id, "client_secret": s.secret_only.then_some("shh")})).into_response()
}

async fn token(State(s): State<Service>, Form(form): Form<HashMap<String, String>>) -> Response {
    // Long enough for calls made at once to meet.
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let mut s = s.lock().unwrap();
    let no = |error: &str| (StatusCode::BAD_REQUEST, Json(json!({"error": error}))).into_response();
    if s.down {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    if !form.get("client_id").is_some_and(|id| s.clients.contains(id)) || s.secret_only && form.get("client_secret").map(String::as_str) != Some("shh") {
        return no("invalid_client");
    }
    match form["grant_type"].as_str() {
        "authorization_code" if form["code"] == "good" => {}
        "refresh_token" => {
            s.renewed += 1;
            if form["refresh_token"] != s.refresh {
                // Used twice: the whole sign-in ends.
                s.access.clear();
                s.refresh.clear();
                return no("invalid_grant");
            }
        }
        _ => return no("invalid_grant"),
    }
    s.made += 1;
    s.access = format!("a{}", s.made);
    s.refresh = format!("r{}", s.made);
    Json(json!({"access_token": s.access, "refresh_token": s.refresh, "expires_in": 3600})).into_response()
}

async fn mcp(State(s): State<Service>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let mut s = s.lock().unwrap();
    let given = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if s.access.is_empty() || given != format!("Bearer {}", s.access) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let result = match body["method"].as_str().unwrap_or_default() {
        "initialize" => json!({"protocolVersion": "2025-06-18", "capabilities": {}}),
        "tools/list" => json!({"tools": [
            {"name": "look", "annotations": {"readOnlyHint": true}, "inputSchema": {}}, {"name": "change", "inputSchema": {}},
        ]}),
        "tools/call" => {
            s.calls += 1;
            json!({"content": [{"type": "text", "text": "done"}]})
        }
        _ => return StatusCode::ACCEPTED.into_response(),
    };
    Json(json!({"jsonrpc": "2.0", "id": body["id"], "result": result})).into_response()
}

struct World {
    db: PgPool,
    app: Router,
    connectors: Connectors,
    service: Service,
    id: &'static str,
    user: Uuid,
    bearer: String,
}

async fn world(secret_only: bool) -> Option<World> {
    named("stand-in", secret_only).await
}

async fn named(name: &str, secret_only: bool) -> Option<World> {
    let db = tara_db::testing::pool().await?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let service: Service = Arc::new(Mutex::new(Books {
        base: base.clone(),
        secret_only,
        ..Books::default()
    }));
    let outside = Router::new()
        .route("/.well-known/oauth-authorization-server", get(about))
        .route("/register", post(register))
        .route("/token", post(token))
        .route("/mcp", post(mcp))
        .with_state(service.clone());
    tokio::spawn(async move { axum::serve(listener, outside).await.unwrap() });

    // Its own name, since the database is shared with the other tests.
    let id: &'static str = format!("{name}-{}", Uuid::new_v4().simple()).leak();
    let catalog: &'static [Connector] = vec![Connector {
        id,
        kind: Kind::Mcp,
        name: "Stand-in",
        description: "",
        group: "Test",
        examples: &[],
        mcp: format!("{base}/mcp").leak(),
        auth: Way::Discover,
        wait: std::time::Duration::from_secs(60),
    }]
    .leak();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let connectors = Connectors::new(db.clone(), auth, |name| match name {
        "CONNECTORS_KEY" => Some("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".into()),
        "MCP_ALLOW_LOCAL" => Some("1".into()),
        "WEB_ORIGIN" => Some("http://tara.test".into()),
        _ => None,
    })
    .with_catalog(catalog);
    let (user, bearer) = person(&db).await;
    Some(World {
        app: router(connectors.clone()),
        db,
        connectors,
        service,
        id,
        user,
        bearer,
    })
}

/// A signed-in person: their id and the token the app would send.
async fn person(db: &PgPool) -> (Uuid, String) {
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

impl World {
    async fn send(&self, method: &str, path: &str, headers: &[(&str, &str)]) -> (StatusCode, HeaderMap, Value) {
        let mut request = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = self.app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        (status, headers, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    /// Presses Connect: the one-time state and the cookie the browser was given.
    async fn press(&self) -> (String, String) {
        let bearer = format!("Bearer {}", self.bearer);
        let (status, headers, body) = self
            .send("POST", &format!("/v1/connectors/{}/connect", self.id), &[("authorization", &bearer)])
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let url = Url::parse(body["url"].as_str().unwrap()).unwrap();
        let state = url.query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned();
        let cookie = headers[header::SET_COOKIE].to_str().unwrap().split(';').next().unwrap().to_owned();
        (state, cookie)
    }

    /// Where the callback sends the browser.
    async fn back(&self, query: &str, cookie: &str) -> String {
        let (_, headers, _) = self.send("GET", &format!("/v1/connectors/callback?{query}"), &[("cookie", cookie)]).await;
        headers[header::LOCATION].to_str().unwrap().to_owned()
    }

    async fn sign_in(&self) {
        let (state, cookie) = self.press().await;
        let to = self.back(&format!("code=good&state={state}"), &cookie).await;
        assert!(to.ends_with("connect=ok"), "{to}");
    }

    async fn look(&self) -> Result<Value, String> {
        let args = json!({"connector": self.id, "tool": "look", "arguments": {}});
        self.connectors.call(self.user, "connector_read", args).await.map_err(|error| error.1)
    }

    async fn run_out(&self) {
        sqlx::query("UPDATE core.connector_token SET expires_at = now() - interval '1 minute' WHERE account_id = $1")
            .bind(self.user)
            .execute(&self.db)
            .await
            .unwrap();
    }

    async fn state(&self) -> (bool, bool) {
        let list = self.connectors.list(self.user).await.unwrap();
        (list[0]["connected"] == true, list[0]["needsSignIn"] == true)
    }
}

#[tokio::test]
async fn only_the_browser_that_started_may_finish() {
    let Some(w) = world(false).await else { return };
    let connect = format!("/v1/connectors/{}/connect", w.id);
    let tools = format!("/v1/connectors/{}/tools", w.id);
    for (method, path) in [("GET", "/v1/connectors"), ("POST", connect.as_str()), ("GET", tools.as_str())] {
        assert_eq!(w.send(method, path, &[]).await.0, StatusCode::UNAUTHORIZED, "{path}");
    }
    let key = format!("Bearer {}abc", tara_auth::KEY_PREFIX);
    assert_eq!(w.send("POST", &connect, &[("authorization", &key)]).await.0, StatusCode::FORBIDDEN);
    assert_eq!(w.send("GET", &tools, &[("authorization", &key)]).await.0, StatusCode::FORBIDDEN);
    let mine = format!("Bearer {}", w.bearer);
    assert_eq!(w.send("GET", &tools, &[("authorization", &mine)]).await.0, StatusCode::NOT_FOUND);

    // The link of someone else's sign-in, opened by a person with no cookie, or with their own.
    let (state, cookie) = w.press().await;
    let other = format!("tara_sign_in={}", "0".repeat(64));
    for wrong in ["", other.as_str()] {
        let to = w.back(&format!("code=good&state={state}"), wrong).await;
        assert!(to.ends_with("connect=expired"), "{to}");
        assert_eq!(w.state().await, (false, false));
    }
    // It still works for the one who started, once.
    let to = w.back(&format!("code=good&state={state}"), &cookie).await;
    assert!(to.contains(w.id) && to.ends_with("connect=ok"), "{to}");
    assert_eq!(w.state().await, (true, false));
    let to = w.back(&format!("code=good&state={state}"), &cookie).await;
    assert!(to.ends_with("connect=expired"), "{to}");
    assert_eq!(w.look().await.unwrap()["content"][0]["text"], "done");

    // The tools are listed for them, and not for another person who has not connected it.
    let (status, _, body) = w.send("GET", &tools, &[("authorization", &mine)]).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!((&body["tools"][0]["name"], &body["tools"][0]["readOnly"]), (&json!("look"), &json!(true)));
    assert_eq!(body["tools"][1]["readOnly"], false);
    let theirs = format!("Bearer {}", person(&w.db).await.1);
    assert_eq!(w.send("GET", &tools, &[("authorization", &theirs)]).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn googles_apps_are_for_staff_until_google_approves() {
    let Some(w) = named("google-test", false).await else { return };
    let bearer = format!("Bearer {}", w.bearer);
    let connect = format!("/v1/connectors/{}/connect", w.id);
    let headers = [("authorization", bearer.as_str())];
    // Anyone else neither sees it nor gets in, by its address or through Tara.
    assert_eq!(w.connectors.list(w.user).await.unwrap(), Vec::<Value>::new());
    assert_eq!(w.send("POST", &connect, &headers).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        w.send("GET", &format!("/v1/connectors/{}/tools", w.id), &headers).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(w.look().await.unwrap_err(), "There is no such connector");

    sqlx::query("INSERT INTO core.staff (email, user_id) VALUES ($1, $2)")
        .bind(format!("{}@test.local", w.user))
        .bind(w.user)
        .execute(&w.db)
        .await
        .unwrap();
    assert_eq!(w.connectors.list(w.user).await.unwrap().len(), 1);
    w.sign_in().await;
    w.look().await.unwrap();
}

/// What we told Google: its data goes to no gateway but ours, and whoever used it is marked before the call.
#[tokio::test]
async fn google_data_is_marked_and_stays_off_other_gateways() {
    let Some(w) = named("google-test", false).await else { return };
    // A reviewer sees Google's apps without being staff; nobody else does (the test above).
    let w = World {
        connectors: w.connectors.clone().with_google_reviewers(vec![w.user]),
        app: router(w.connectors.clone().with_google_reviewers(vec![w.user])),
        ..w
    };
    let used = || async { tara_db::google_data::used(&w.db, &[w.user]).await.unwrap() };
    w.sign_in().await;
    assert!(!used().await);
    sqlx::query("INSERT INTO core.model_gateway (account_id, preset, base_url, api_key, model) VALUES ($1, 'custom', 'https://x.test/v1', $2, 'm')")
        .bind(w.user)
        .bind(&b"sealed"[..])
        .execute(&w.db)
        .await
        .unwrap();
    assert!(w.look().await.unwrap_err().contains("only with Tara's own gateway"));
    assert_eq!(w.service.lock().unwrap().calls, 0);
    assert!(!used().await);
    sqlx::query("DELETE FROM core.model_gateway WHERE account_id = $1")
        .bind(w.user)
        .execute(&w.db)
        .await
        .unwrap();
    w.look().await.unwrap();
    assert!(used().await);

    // Any other service is left as it was.
    let other = world(false).await.unwrap();
    other.sign_in().await;
    other.look().await.unwrap();
    assert!(!tara_db::google_data::used(&other.db, &[other.user]).await.unwrap());
}

#[tokio::test]
async fn a_sign_in_that_fails_says_how() {
    let Some(w) = world(false).await else { return };
    for (query, outcome) in [("error=access_denied", "refused"), ("error=server_error", "failed"), ("code=bad", "failed")] {
        let (state, cookie) = w.press().await;
        let to = w.back(&format!("{query}&state={state}"), &cookie).await;
        assert!(to.contains(w.id) && to.ends_with(&format!("connect={outcome}")), "{to}");
    }
    assert_eq!(w.state().await, (false, false));
}

#[tokio::test]
async fn calls_at_once_renew_once() {
    let Some(w) = world(false).await else { return };
    w.sign_in().await;
    w.run_out().await;
    let (a, b, c, d) = tokio::join!(w.look(), w.look(), w.look(), w.look());
    for result in [a, b, c, d] {
        assert!(result.is_ok(), "{result:?}");
    }
    assert_eq!(w.service.lock().unwrap().renewed, 1);
    assert_eq!(w.state().await, (true, false));
}

#[tokio::test]
async fn a_token_ended_early_is_renewed() {
    let Some(w) = world(false).await else { return };
    w.sign_in().await;
    w.service.lock().unwrap().access = "another".into();
    w.look().await.unwrap();
    let service = w.service.lock().unwrap();
    assert_eq!((service.renewed, service.calls), (1, 1));
}

#[tokio::test]
async fn an_ended_sign_in_asks_for_a_new_one() {
    let Some(w) = world(false).await else { return };
    w.sign_in().await;
    {
        let mut service = w.service.lock().unwrap();
        service.access.clear();
        service.refresh.clear();
    }
    assert!(w.look().await.unwrap_err().contains("sign in again"));
    assert_eq!(w.state().await, (true, true));
    // It is not tried again until they do.
    assert!(w.look().await.is_err());
    assert_eq!(w.service.lock().unwrap().renewed, 1);
    w.sign_in().await;
    assert_eq!(w.state().await, (true, false));
    w.look().await.unwrap();
}

#[tokio::test]
async fn a_service_in_trouble_does_not_end_a_sign_in() {
    let Some(w) = world(false).await else { return };
    w.sign_in().await;
    w.run_out().await;
    w.service.lock().unwrap().down = true;
    assert!(w.look().await.unwrap_err().contains("Try again soon"));
    assert_eq!(w.state().await, (true, false));
    w.service.lock().unwrap().down = false;
    w.look().await.unwrap();
}

#[tokio::test]
async fn a_service_that_forgot_tara_is_registered_with_again() {
    let Some(w) = world(true).await else { return };
    // This one takes only clients with a secret.
    w.sign_in().await;
    let plain: Option<String> = sqlx::query_scalar("SELECT client_secret FROM core.connector_client WHERE connector = $1")
        .bind(w.id)
        .fetch_one(&w.db)
        .await
        .unwrap();
    assert_eq!(plain, None, "the secret is kept sealed only");
    w.service.lock().unwrap().clients = vec!["someone-else".into()];
    w.run_out().await;
    assert!(w.look().await.unwrap_err().contains("sign in again"));
    w.sign_in().await;
    assert_eq!(w.service.lock().unwrap().clients.len(), 2);
    w.look().await.unwrap();
}

/// Reads only what the services publish; nothing is registered. Run by hand, since it needs the internet:
/// `cargo test -p tara-connectors -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "reads the real services"]
async fn the_real_services_say_where_to_sign_in() {
    let mut problems = Vec::new();
    for c in tara_connectors::CATALOG.iter().filter(|c| matches!(c.auth, Way::Discover)) {
        match tara_mcp::oauth::discover(&Url::parse(c.mcp).unwrap(), false).await {
            Ok(meta) if meta.registration.is_some() || meta.cimd => {
                println!("{}: {} cimd={} scope={:?}", c.id, meta.method, meta.cimd, meta.scope);
            }
            Ok(_) => problems.push(format!("{}: no way to register", c.id)),
            Err(error) => problems.push(format!("{}: {}", c.id, error.1)),
        }
    }
    assert!(problems.is_empty(), "{problems:?}");
}
