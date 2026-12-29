//! The whole path: a credential, a route with a failing first provider, a streamed answer, and the charge.
use std::{sync::Arc, time::Duration};

use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    http::{HeaderMap, Request, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_key, encode, revoke_key};
use tara_gateway::{Gateway, REQUEST_ID, build_providers, parse_routing, router};
use tara_wallet::{FREE_WEEKLY, balance, grant};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

/// "Hello, မင်္ဂလာ" streamed in pieces that cut a Burmese character in half.
fn stream_chunks() -> Vec<Result<Bytes, std::io::Error>> {
    let text = format!(
        "data: {}\n\ndata: {}\n\n",
        json!({"model":"ok","choices":[{"delta":{"content":"Hello, မင်္ဂလာ"},"finish_reason":"stop"}]}),
        json!({"model":"ok","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}),
    )
    .into_bytes();
    let cut = text.windows(3).position(|w| w == "မ".as_bytes()).unwrap() + 1;
    vec![Ok(Bytes::copy_from_slice(&text[..cut])), Ok(Bytes::copy_from_slice(&text[cut..]))]
}

async fn provider(headers: HeaderMap, Json(body): Json<Value>) -> Response {
    assert_eq!(headers["authorization"], "Bearer provider-key");
    assert!(body.get("user").is_none(), "unknown fields must not reach a provider");
    match body["model"].as_str().unwrap() {
        "fail" => (StatusCode::INTERNAL_SERVER_ERROR, "down").into_response(),
        "reject" => (StatusCode::BAD_REQUEST, "secret provider detail").into_response(),
        "silent" => Json(json!({"choices":[{"message":{"content":"hi"}}]})).into_response(),
        _ if body["stream"] == true => {
            let chunks = futures_util::stream::iter(stream_chunks());
            Body::from_stream(chunks).into_response()
        }
        _ => Json(json!({
            "model": "ok",
            "choices": [{"message": {"content": "hi"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        }))
        .into_response(),
    }
}

struct Setup {
    db: PgPool,
    auth: Auth,
    app: Router,
}

async fn setup() -> Option<Setup> {
    let db = tara_db::testing::pool().await?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, Router::new().route("/chat/completions", post(provider))).await });
    let routes = [
        "a:m:fail:0",
        "b:m:ok:1",
        "b:reject:reject:0",
        "b:silent:silent:0",
        "b:unpriced:ok:0",
        "opencode:free:x-contributor:0",
    ]
    .map(|route| {
        let p: Vec<&str> = route.split(':').collect();
        json!({"provider": p[0], "alias": p[1], "upstream_model": p[2], "priority": p[3].parse::<i32>().unwrap()})
    });
    // $1000 and $2000 per million tokens: 1 unit per input token, 2 per output token.
    let price = json!({"input_usd_per_million": "1000", "output_usd_per_million": "2000"});
    let config = json!({
        "providers": {"a": {"base_url": base}, "b": {"base_url": base}, "opencode": {"base_url": base}},
        "prices": {"m": price, "reject": price, "silent": price, "free": price},
        "routes": routes,
    });
    let config = parse_routing(&config.to_string()).unwrap();
    let providers = build_providers(&config.providers, None, |name| name.ends_with("_API_KEY").then(|| "provider-key".into())).unwrap();
    let client = reqwest::Client::new();
    let jwt = Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET));
    let auth = Auth::new(db.clone(), client.clone(), jwt);
    let app = router(Arc::new(Gateway::new(db.clone(), auth.clone(), client, config, providers)));
    Some(Setup { db, auth, app })
}

/// A person signed in through the auth service: their id and the token the app would send.
async fn sign_in(db: &PgPool) -> (Uuid, Uuid, String) {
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
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    let token = encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap();
    (user, session, token)
}

async fn ask(app: &Router, token: &str, model: &str, streamed: bool) -> (StatusCode, HeaderMap, String) {
    let body = json!({"model": model, "stream": streamed, "max_tokens": 100, "user": "x",
        "messages": [{"role": "user", "content": "hello"}]});
    let request = Request::post("/v1/chat/completions")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    let text = String::from_utf8(to_bytes(body, 1 << 20).await.unwrap().to_vec()).unwrap();
    (parts.status, parts.headers, text)
}

/// Billing finishes just after the last byte is sent.
async fn generation(db: &PgPool, id: &str) -> sqlx::postgres::PgRow {
    let id = Uuid::parse_str(id).unwrap();
    for _ in 0..100 {
        let row = sqlx::query("SELECT source, provider, attempts, cost, status, error FROM core.generation WHERE id = $1")
            .bind(id)
            .fetch_optional(db)
            .await
            .unwrap();
        if let Some(row) = row {
            return row;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("no generation was recorded");
}

/// There is no free credit (one wallet): a person needs some before any call.
async fn fund(db: &PgPool, user: Uuid, amount: i64) {
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    grant(db, user, amount, &format!("test-{user}"), "test").await.unwrap();
}

#[tokio::test]
async fn a_signed_in_person_falls_back_to_a_working_provider_and_pays_from_their_credit() {
    let Some(s) = setup().await else { return };
    let (user, session, token) = sign_in(&s.db).await;
    fund(&s.db, user, 10_000).await;

    let (status, headers, text) = ask(&s.app, &token, "m", false).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    let answer: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(answer["model"], "m", "the provider's model name stays private");
    let row = generation(&s.db, headers[REQUEST_ID].to_str().unwrap()).await;
    assert_eq!(row.get::<String, _>("source"), "app");
    assert_eq!(row.get::<String, _>("provider"), "b");
    assert_eq!(row.get::<i32, _>("attempts"), 2);
    assert_eq!(row.get::<i64, _>("cost"), 20);
    assert_eq!(balance(&s.db, user).await.unwrap().paid, 9_980);

    let (status, headers, text) = ask(&s.app, &token, "m", true).await;
    assert_eq!(status, StatusCode::OK);
    assert!(text.contains("Hello, မင်္ဂလာ"), "split characters survive: {text}");
    assert!(text.trim_end().ends_with("data: [DONE]"), "{text}");
    assert_eq!(generation(&s.db, headers[REQUEST_ID].to_str().unwrap()).await.get::<i64, _>("cost"), 20);
    assert_eq!(balance(&s.db, user).await.unwrap().paid, 9_960);

    // Signing out ends access at once, though the token has not expired.
    sqlx::query("DELETE FROM public.\"session\" WHERE id = $1")
        .bind(session)
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(ask(&s.app, &token, "m", false).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_api_key_spends_only_paid_credit_and_stops_when_revoked() {
    let Some(s) = setup().await else { return };
    let (user, _, token) = sign_in(&s.db).await;
    // Their account is already there, so signing in brings no welcome gift: they start with no credit.
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(user)
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(ask(&s.app, &token, "nope", false).await.0, StatusCode::NOT_FOUND);
    let key = add_key(&s.auth, user, "ci", "gateway").await.unwrap();

    assert_eq!(ask(&s.app, &key.key, "m", false).await.0, StatusCode::PAYMENT_REQUIRED, "no credit yet");
    grant(&s.db, user, 5_000, "top-up", "test").await.unwrap();
    let (status, headers, _) = ask(&s.app, &key.key, "m", false).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(generation(&s.db, headers[REQUEST_ID].to_str().unwrap()).await.get::<String, _>("source"), "api");
    let wallet = balance(&s.db, user).await.unwrap();
    assert_eq!((wallet.free, wallet.paid), (FREE_WEEKLY, 4_980));

    revoke_key(&s.auth, user, key.id).await.unwrap();
    assert_eq!(ask(&s.app, &key.key, "m", false).await.0, StatusCode::UNAUTHORIZED);
}

/// What we told Google: whoever used Google data can reach no model that trains on it, by session or by key.
#[tokio::test]
async fn google_data_never_reaches_a_model_that_trains() {
    let Some(s) = setup().await else { return };
    let (user, _, token) = sign_in(&s.db).await;
    fund(&s.db, user, 1_000_000).await;
    assert_eq!(ask(&s.app, &token, "free", false).await.0, StatusCode::OK);
    tara_db::google_data::mark(&s.db, user).await.unwrap();
    let key = add_key(&s.auth, user, "ci", "gateway").await.unwrap().key;
    for credential in [&token, &key] {
        for streamed in [false, true] {
            let (status, _, body) = ask(&s.app, credential, "free", streamed).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
            assert!(body.contains("trains on what it is sent"), "{body}");
        }
        assert_eq!(ask(&s.app, credential, "m", false).await.0, StatusCode::OK);
    }
}

#[tokio::test]
async fn failures_cost_nothing_and_leak_nothing() {
    let Some(s) = setup().await else { return };
    let (user, _, token) = sign_in(&s.db).await;
    fund(&s.db, user, 10_000).await;
    let (status, _, text) = ask(&s.app, &token, "reject", false).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(!text.contains("secret provider detail"));
    assert_eq!(ask(&s.app, &token, "silent", false).await.0, StatusCode::BAD_GATEWAY, "no usage, no charge");
    assert_eq!(ask(&s.app, &token, "unpriced", false).await.0, StatusCode::NOT_FOUND);
    assert_eq!(balance(&s.db, user).await.unwrap().paid, 10_000);
    assert_eq!(ask(&s.app, "not-a-token", "m", false).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(ask(&s.app, "tara_wrong", "m", false).await.0, StatusCode::UNAUTHORIZED);
}
