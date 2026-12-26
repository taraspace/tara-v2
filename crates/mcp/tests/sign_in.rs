//! Signing in to a member's own server through the real routes: only the browser that started may finish, and calls made
//! at once renew once. Needs `TEST_DATABASE_URL`.
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use axum::{
    Form, Json, Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_mcp::{Mcp, router};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

async fn mcp(Json(body): Json<Value>) -> Response {
    let result = match body["method"].as_str().unwrap_or_default() {
        "initialize" => json!({"protocolVersion": "2025-06-18", "capabilities": {}}),
        "tools/list" => json!({"tools": [{"name": "look"}]}),
        _ => return StatusCode::ACCEPTED.into_response(),
    };
    Json(json!({"jsonrpc": "2.0", "id": body["id"], "result": result})).into_response()
}

#[tokio::test]
async fn signing_in_to_your_own_server() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let renewed = Arc::new(AtomicUsize::new(0));
    let (about, count) = (base.clone(), renewed.clone());
    let outside = Router::new()
        .route(
            "/.well-known/oauth-authorization-server",
            get(move || async move {
                Json(json!({
                    "authorization_endpoint": format!("{about}/authorize"), "token_endpoint": format!("{about}/token"), "registration_endpoint": format!("{about}/register"),
                }))
            }),
        )
        .route("/register", post(|| async { Json(json!({"client_id": "c"})) }))
        .route(
            "/token",
            post(move |Form(form): Form<std::collections::HashMap<String, String>>| async move {
                // The first token is already running out; a refresh token works once.
                if form["grant_type"] == "authorization_code" {
                    return Json(json!({"access_token": "a1", "refresh_token": "r1", "expires_in": 1})).into_response();
                }
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                if form["refresh_token"] != "r1" || count.fetch_add(1, Ordering::SeqCst) > 0 {
                    return (StatusCode::BAD_REQUEST, Json(json!({"error": "invalid_grant"}))).into_response();
                }
                Json(json!({"access_token": "a2", "refresh_token": "r2", "expires_in": 3600})).into_response()
            }),
        )
        .route("/mcp", post(mcp));
    tokio::spawn(async move { axum::serve(listener, outside).await.unwrap() });

    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
        .bind(user)
        .bind(format!("{user}@test.local"))
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(session.to_string())
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(&db)
        .await
        .unwrap();
    let head = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": 4_000_000_000_u64});
    let bearer = format!("Bearer {}", encode(&head, &claims, &EncodingKey::from_secret(SECRET)).unwrap());

    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let mine = Mcp::new(db, auth, |name| match name {
        "CONNECTORS_KEY" => Some("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".into()),
        "MCP_CUSTOM" | "MCP_ALLOW_LOCAL" => Some("1".into()),
        _ => None,
    });
    let app = router(mine.clone());
    let send = |method: &str, path: String, name: &str, value: &str, body: Value| {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .header(name, value)
            .body(Body::from(body.to_string()))
            .unwrap();
        app.clone().oneshot(request)
    };
    let added = send(
        "POST",
        "/v1/mcp-servers".into(),
        "authorization",
        &bearer,
        json!({"name": "mine", "url": format!("{base}/mcp"), "transport": "http", "auth": "oauth"}),
    )
    .await
    .unwrap();
    assert_eq!(added.status(), StatusCode::OK);
    let id: Uuid = {
        let list = mine.list(user).await.unwrap();
        list[0]["id"].as_str().unwrap().parse().unwrap()
    };
    let started = send("POST", format!("/v1/mcp-servers/{id}/connect"), "authorization", &bearer, json!({}))
        .await
        .unwrap();
    let cookie = started.headers()[header::SET_COOKIE].to_str().unwrap().split(';').next().unwrap().to_owned();
    let body: Value = serde_json::from_slice(&to_bytes(started.into_body(), 1 << 16).await.unwrap()).unwrap();
    let url = reqwest::Url::parse(body["url"].as_str().unwrap()).unwrap();
    let state = url.query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned();
    let other = format!("tara_sign_in={}", "0".repeat(64));
    for (cookie, outcome) in [("", "mcp=failed"), (other.as_str(), "mcp=failed"), (cookie.as_str(), "mcp=ok")] {
        let back = send("GET", format!("/v1/mcp-servers/callback?code=x&state={state}"), "cookie", cookie, json!({}))
            .await
            .unwrap();
        let to = back.headers()[header::LOCATION].to_str().unwrap().to_owned();
        assert!(to.contains(outcome), "{to}");
    }

    let (a, b, c) = tokio::join!(mine.test(user, id), mine.test(user, id), mine.test(user, id));
    for result in [a, b, c] {
        assert!(result.is_ok(), "{:?}", result.err().map(|e| e.1));
    }
    assert_eq!(renewed.load(Ordering::SeqCst), 1);
}
