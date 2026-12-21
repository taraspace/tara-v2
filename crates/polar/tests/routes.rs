//! Who may not start a checkout or read the buy form, and webhooks with no valid signature.
//! These refusals come before any database work, so none is connected.
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use jsonwebtoken::{Algorithm, DecodingKey};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_polar::{Polar, router};
use tower::ServiceExt;

fn polar() -> Polar {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"unused")),
    );
    Polar {
        db,
        auth,
        client: reqwest::Client::new(),
        api_base: "https://api.polar.sh/v1".into(),
        access_token: Some("test".into()),
        product_id: Some("00000000-0000-4000-8000-000000000000".into()),
        webhook_secret: Some("whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=".into()),
        web_origin: "https://taraspace.space".into(),
    }
}

async fn ask(method: &str, uri: &str, token: Option<&str>, body: &str) -> StatusCode {
    let mut request = Request::builder().method(method).uri(uri).header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    router(polar())
        .oneshot(request.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap()
        .status()
}

#[tokio::test]
async fn nobody_bad_tokens_and_api_keys_are_refused() {
    for (method, uri, body) in [("GET", "/v1/payments/polar", ""), ("POST", "/v1/payments/polar/checkout", r#"{"units":10}"#)] {
        assert_eq!(ask(method, uri, None, body).await, StatusCode::UNAUTHORIZED, "{uri}");
        assert_eq!(ask(method, uri, Some("not-a-token"), body).await, StatusCode::UNAUTHORIZED, "{uri}");
        // Paying needs a signed-in person: no API key starts a checkout or reads the form.
        for key in ["tara_gw_0123456789abcdef", "tara_sp_0123456789abcdef"] {
            assert_eq!(ask(method, uri, Some(key), body).await, StatusCode::FORBIDDEN, "{uri} {key}");
        }
    }
}

#[tokio::test]
async fn webhooks_need_a_valid_signature() {
    let uri = "/v1/payments/polar/webhook";
    let body = r#"{"type":"order.paid","data":{}}"#;
    assert_eq!(ask("POST", uri, None, body).await, StatusCode::FORBIDDEN);
    let mut request = Request::builder()
        .method("POST")
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .header("webhook-id", "evt_1")
        .header("webhook-timestamp", "1000")
        .header("webhook-signature", "v1,bm90LWEtc2lnbmF0dXJl");
    request = request.header("webhook-api-version", "2026-10");
    let response = router(polar()).oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn webhooks_are_off_without_a_secret() {
    let mut p = polar();
    p.webhook_secret = None;
    let request = Request::builder()
        .method("POST")
        .uri("/v1/payments/polar/webhook")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap();
    let response = router(p).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}
