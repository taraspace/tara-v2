//! A paid order credits the member once, even when Polar retries it.
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use jsonwebtoken::{Algorithm, DecodingKey};
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_polar::{Polar, router};
use tower::ServiceExt;
use uuid::Uuid;

fn polar(db: PgPool, product: &str, secret: &str) -> Polar {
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
        access_token: None,
        product_id: Some(product.into()),
        webhook_secret: Some(secret.into()),
        web_origin: "https://taraspace.space".into(),
    }
}

fn signed(secret: &str, id: &str, timestamp: &str, body: &str) -> String {
    let key = secret
        .strip_prefix("whsec_")
        .map(|rest| STANDARD.decode(rest).unwrap())
        .unwrap_or_else(|| secret.as_bytes().to_vec());
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
    mac.update(id.as_bytes());
    mac.update(b".");
    mac.update(timestamp.as_bytes());
    mac.update(b".");
    mac.update(body.as_bytes());
    format!("v1,{}", STANDARD.encode(mac.finalize().into_bytes()))
}

async fn deliver(p: Polar, secret: &str, event: &str) -> StatusCode {
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        .to_string();
    let signature = signed(secret, "evt_1", &timestamp, event);
    let request = Request::builder()
        .method("POST")
        .uri("/v1/payments/polar/webhook")
        .header(header::CONTENT_TYPE, "application/json")
        .header("webhook-id", "evt_1")
        .header("webhook-timestamp", &timestamp)
        .header("webhook-signature", &signature)
        .header("webhook-api-version", "2026-10")
        .body(Body::from(event.to_string()))
        .unwrap();
    router(p).oneshot(request).await.unwrap().status()
}

fn paid_order(order: Uuid, account: Uuid, product: &str) -> String {
    json!({
        "type": "order.paid",
        "timestamp": "2026-12-21T00:00:00Z",
        "api_version": "2026-10",
        "data": {
            "id": order.to_string(),
            "status": "paid",
            "paid": true,
            "product_id": product,
            "units": 10,
            "total_amount": 1000,
            "currency": "usd",
            "checkout_id": Uuid::new_v4().to_string(),
            "metadata": { "account_id": account.to_string() }
        }
    })
    .to_string()
}

#[tokio::test]
async fn a_paid_order_credits_once_and_another_product_is_ignored() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let account = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
    let product = "11111111-1111-4111-8111-111111111111";
    let secret = format!("whsec_{}", STANDARD.encode(b"0123456789abcdef0123456789abcdef"));
    let order = Uuid::new_v4();
    let event = paid_order(order, account, product);

    assert_eq!(deliver(polar(db.clone(), product, &secret), &secret, &event).await, StatusCode::ACCEPTED);
    let paid: i64 = sqlx::query_scalar("SELECT paid FROM core.wallet WHERE account_id = $1")
        .bind(account)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(paid, 10_000);
    let row: Value = sqlx::query_scalar("SELECT to_jsonb(polar_order) FROM core.polar_order polar_order WHERE order_id = $1")
        .bind(order)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(row["units"], 10);
    assert_eq!(row["tara_units"], 10_000);

    // A retry of the same order adds nothing.
    assert_eq!(deliver(polar(db.clone(), product, &secret), &secret, &event).await, StatusCode::ACCEPTED);
    let paid_again: i64 = sqlx::query_scalar("SELECT paid FROM core.wallet WHERE account_id = $1")
        .bind(account)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(paid_again, 10_000);

    // An order for a different product is ignored and credits nothing.
    let other = paid_order(Uuid::new_v4(), account, "22222222-2222-4222-8222-222222222222");
    assert_eq!(deliver(polar(db.clone(), product, &secret), &secret, &other).await, StatusCode::ACCEPTED);
    let paid_other: i64 = sqlx::query_scalar("SELECT paid FROM core.wallet WHERE account_id = $1")
        .bind(account)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(paid_other, 10_000);
}

#[tokio::test]
async fn a_forged_webhook_credits_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let account = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
    let product = "11111111-1111-4111-8111-111111111111";
    let secret = format!("whsec_{}", STANDARD.encode(b"0123456789abcdef0123456789abcdef"));
    let order = Uuid::new_v4();
    let event = paid_order(order, account, product);
    let tampered = event.replace("\"units\":10", "\"units\":1000");
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        .to_string();
    // The signature belongs to the untampered event; the body was changed after signing.
    let signature = signed(&secret, "evt_1", &timestamp, &event);
    let request = Request::builder()
        .method("POST")
        .uri("/v1/payments/polar/webhook")
        .header(header::CONTENT_TYPE, "application/json")
        .header("webhook-id", "evt_1")
        .header("webhook-timestamp", &timestamp)
        .header("webhook-signature", &signature)
        .header("webhook-api-version", "2026-10")
        .body(Body::from(tampered))
        .unwrap();
    let status = router(polar(db.clone(), product, &secret)).oneshot(request).await.unwrap().status();
    assert_eq!(status, StatusCode::FORBIDDEN);
    let paid: Option<i64> = sqlx::query_scalar("SELECT paid FROM core.wallet WHERE account_id = $1")
        .bind(account)
        .fetch_optional(&db)
        .await
        .unwrap();
    assert_eq!(paid, None);
    let orders: i64 = sqlx::query_scalar("SELECT count(*) FROM core.polar_order WHERE order_id = $1")
        .bind(order)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(orders, 0);
}
