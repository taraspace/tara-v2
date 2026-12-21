//! Buying Tara credit with Polar (`https://polar.sh`).
//!
//! A signed-in member starts a checkout for a number of units (1 unit = $1 = 1,000 Tara credit units). Polar sends
//! `order.paid` to the public webhook; its Standard Webhooks signature is checked against `POLAR_WEBHOOK_SECRET`, and
//! the order is recorded and credited once in one transaction (`core.polar_order`, `0077_polar_orders.sql`).
//! Off without `POLAR_ACCESS_TOKEN` and `POLAR_PRODUCT_ID` (checkout) or `POLAR_WEBHOOK_SECRET` (webhook).
#![forbid(unsafe_code)]

use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    Json, Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD},
};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::PgPool;
use tara_auth::Auth;
use tara_db::{Error, Result, bad};
use uuid::Uuid;

/// The product is "Taraspace credit": one Polar unit costs $1 and grants $1 (1,000 units) of Tara credit.
pub const MIN_UNITS: i64 = 5;
pub const MAX_UNITS: i64 = 1_000;
pub const TARA_UNITS_PER_UNIT: i64 = 1_000;
/// Polar rejects deliveries whose timestamp is more than 5 minutes from the server's clock.
const TOLERANCE_SECS: i64 = 300;
const POLAR_VERSION: &str = "2026-10";

#[derive(Clone)]
pub struct Polar {
    pub db: PgPool,
    pub auth: Auth,
    pub client: reqwest::Client,
    pub api_base: String,
    pub access_token: Option<String>,
    pub product_id: Option<String>,
    pub webhook_secret: Option<String>,
    pub web_origin: String,
}

impl Polar {
    pub fn new(db: PgPool, auth: Auth, web_origin: String) -> Self {
        let var = |name: &str| std::env::var(name).ok().map(|value| value.trim().to_string()).filter(|value| !value.is_empty());
        Self {
            db,
            auth,
            client: reqwest::Client::new(),
            api_base: var("POLAR_API_BASE")
                .unwrap_or_else(|| "https://api.polar.sh/v1".into())
                .trim_end_matches('/')
                .to_string(),
            access_token: var("POLAR_ACCESS_TOKEN"),
            product_id: var("POLAR_PRODUCT_ID"),
            webhook_secret: var("POLAR_WEBHOOK_SECRET"),
            web_origin: web_origin.trim_end_matches('/').to_string(),
        }
    }

    pub fn checkout_enabled(&self) -> bool {
        self.access_token.is_some() && self.product_id.is_some()
    }

    pub fn webhook_enabled(&self) -> bool {
        self.webhook_secret.is_some() && self.product_id.is_some()
    }
}

pub fn router(polar: Polar) -> Router {
    Router::new()
        .route("/v1/payments/polar", get(config))
        .route("/v1/payments/polar/checkout", post(checkout))
        .route("/v1/payments/polar/webhook", post(webhook))
        .with_state(polar)
}

/// What the Bag needs to show the buy form. Signed in only.
async fn config(State(p): State<Polar>, headers: HeaderMap) -> Result<Json<Value>> {
    let _user = p.auth.session(&headers).await?;
    Ok(Json(json!({
        "enabled": p.checkout_enabled(),
        "min_units": MIN_UNITS,
        "max_units": MAX_UNITS,
        "tara_units_per_unit": TARA_UNITS_PER_UNIT,
    })))
}

#[derive(Deserialize)]
struct CheckoutRequest {
    units: i64,
}

#[derive(Deserialize)]
struct PolarCheckout {
    id: String,
    url: String,
}

/// Starts a Polar checkout for the signed-in member. Signed-in session only; API keys cannot spend or pay.
async fn checkout(State(p): State<Polar>, headers: HeaderMap, Json(input): Json<CheckoutRequest>) -> Result<Json<Value>> {
    let user = p.auth.session(&headers).await?;
    if !p.checkout_enabled() {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Polar payments are not set up".into()));
    }
    if !(MIN_UNITS..=MAX_UNITS).contains(&input.units) {
        return Err(bad("Choose between $5 and $1,000 of credit"));
    }
    // Make sure the wallet's account row exists and is not turned off.
    let mut tx = p.db.begin().await?;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    let active: bool = sqlx::query_scalar("SELECT active FROM core.account WHERE id = $1")
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    if !active {
        return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into()));
    }
    tx.commit().await?;

    let product = p.product_id.clone().unwrap_or_default();
    let token = p.access_token.clone().unwrap_or_default();
    let body = json!({
        "products": [product],
        "units": input.units,
        "external_customer_id": user.id.to_string(),
        "metadata": { "account_id": user.id.to_string() },
        "success_url": format!("{}/settings/usage?polar=success&checkout_id={{CHECKOUT_ID}}", p.web_origin),
        "return_url": format!("{}/settings/usage", p.web_origin),
    });
    let response = p
        .client
        .post(format!("{}/checkouts/", p.api_base))
        .header("Authorization", format!("Bearer {token}"))
        .header("Polar-Version", POLAR_VERSION)
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            tracing::warn!(%error, "polar checkout request failed");
            Error(StatusCode::BAD_GATEWAY, "Could not reach Polar".into())
        })?;
    let status = response.status();
    if !status.is_success() {
        tracing::warn!(%status, "polar checkout failed");
        return Err(Error(StatusCode::BAD_GATEWAY, "Polar could not start a checkout".into()));
    }
    let created: PolarCheckout = response.json().await.map_err(|error| {
        tracing::warn!(%error, "polar checkout answer was not readable");
        Error(StatusCode::BAD_GATEWAY, "Polar gave an unexpected answer".into())
    })?;
    let url = checkout_url(&created.url)?;
    Ok(Json(json!({ "id": created.id, "url": url })))
}

/// The browser is sent to this address, so only an https link from Polar is accepted.
fn checkout_url(url: &str) -> Result<String> {
    if url.starts_with("https://") {
        Ok(url.to_string())
    } else {
        tracing::warn!("polar checkout answer had an unexpected address");
        Err(Error(StatusCode::BAD_GATEWAY, "Polar gave an unexpected checkout address".into()))
    }
}

/// Public Polar webhook. Every delivery is verified by its signature before anything is read; a paid order credits
/// the member's wallet once, keyed by the order id, and records the purchase.
async fn webhook(State(p): State<Polar>, headers: HeaderMap, body: Bytes) -> Result<StatusCode> {
    if !p.webhook_enabled() {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Polar webhooks are not set up".into()));
    }
    let secret = p.webhook_secret.as_deref().unwrap_or_default();
    let id = header(&headers, "webhook-id")?;
    let timestamp = header(&headers, "webhook-timestamp")?;
    let signature = header(&headers, "webhook-signature")?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    if !verify_signature(secret, id, timestamp, &body, signature, now) {
        return Err(Error(StatusCode::FORBIDDEN, "Invalid webhook signature".into()));
    }
    let event: Value = serde_json::from_slice(&body).map_err(|_| bad("Webhook body is not JSON"))?;
    if event.get("type").and_then(Value::as_str) != Some("order.paid") {
        return Ok(StatusCode::ACCEPTED);
    }
    let data = event.get("data").cloned().unwrap_or(Value::Null);
    let order_id = data
        .get("id")
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok())
        .ok_or_else(|| bad("Order has no valid id"))?;
    let product = data.get("product_id").and_then(Value::as_str).unwrap_or_default();
    if p.product_id.as_deref() != Some(product) {
        tracing::warn!(%order_id, "polar order is for another product; ignored");
        return Ok(StatusCode::ACCEPTED);
    }
    let paid = data.get("paid").and_then(Value::as_bool).unwrap_or(false);
    let status = data.get("status").and_then(Value::as_str).unwrap_or_default();
    if !paid || status != "paid" {
        tracing::warn!(%order_id, %status, "polar order.paid is not marked paid; ignored");
        return Ok(StatusCode::ACCEPTED);
    }
    let units = data.get("units").and_then(Value::as_i64).unwrap_or(0);
    if !(MIN_UNITS..=MAX_UNITS).contains(&units) {
        tracing::warn!(%order_id, units, "polar order has an unexpected unit count; ignored");
        return Ok(StatusCode::ACCEPTED);
    }
    let account = data
        .get("metadata")
        .and_then(|metadata| metadata.get("account_id"))
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok());
    let Some(account) = account else {
        tracing::warn!(%order_id, "polar order has no account_id metadata; ignored");
        return Ok(StatusCode::ACCEPTED);
    };
    let tara_units = units * TARA_UNITS_PER_UNIT;
    let amount_cents = data.get("total_amount").and_then(Value::as_i64).unwrap_or(0);
    let currency = data.get("currency").and_then(Value::as_str).unwrap_or("usd");
    let checkout_id = data.get("checkout_id").and_then(Value::as_str).and_then(|id| Uuid::parse_str(id).ok());

    let mut tx = p.db.begin().await?;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(account)
        .execute(&mut *tx)
        .await?;
    let fresh = sqlx::query(
        "INSERT INTO core.polar_order
            (order_id, account_id, product_id, units, tara_units, amount_cents, currency, status, checkout_id, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now()) ON CONFLICT (order_id) DO NOTHING",
    )
    .bind(order_id)
    .bind(account)
    .bind(product)
    .bind(units as i32)
    .bind(tara_units)
    .bind(amount_cents)
    .bind(currency)
    .bind(status)
    .bind(checkout_id)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;
    if fresh {
        let key = format!("polar:{order_id}");
        tara_wallet::grant_in(&mut tx, account, tara_units, &key, "polar").await?;
    }
    tx.commit().await?;
    if fresh {
        tracing::info!(%order_id, %account, units, tara_units, "polar order credited");
    }
    Ok(StatusCode::ACCEPTED)
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Result<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| Error(StatusCode::FORBIDDEN, format!("Missing {name} header")))
}

/// Verifies a Standard Webhooks signature. Polar secrets made on or after 2026-09-08 use the Standard Webhooks key
/// (base64 after `whsec_`); older ones use the UTF-8 bytes of the whole secret, so both are tried.
pub fn verify_signature(secret: &str, id: &str, timestamp: &str, body: &[u8], signature: &str, now: i64) -> bool {
    let Ok(ts) = timestamp.trim().parse::<i64>() else { return false };
    if (now - ts).abs() > TOLERANCE_SECS {
        return false;
    }
    let signatures: Vec<&str> = signature.split_whitespace().filter_map(|part| part.strip_prefix("v1,")).collect();
    if signatures.is_empty() {
        return false;
    }
    let mut signed = Vec::with_capacity(id.len() + timestamp.len() + body.len() + 2);
    signed.extend_from_slice(id.as_bytes());
    signed.push(b'.');
    signed.extend_from_slice(timestamp.as_bytes());
    signed.push(b'.');
    signed.extend_from_slice(body);
    for key in key_candidates(secret) {
        let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(&key) else { continue };
        mac.update(&signed);
        let digest = mac.finalize().into_bytes();
        let expected = STANDARD.encode(digest);
        for candidate in &signatures {
            if constant_time_eq(expected.as_bytes(), candidate.as_bytes()) {
                return true;
            }
        }
    }
    false
}

fn key_candidates(secret: &str) -> Vec<Vec<u8>> {
    let mut keys = Vec::new();
    if let Some(rest) = secret.strip_prefix("whsec_") {
        for engine in [&STANDARD, &STANDARD_NO_PAD, &URL_SAFE, &URL_SAFE_NO_PAD] {
            if let Ok(bytes) = engine.decode(rest)
                && !keys.contains(&bytes)
            {
                keys.push(bytes);
            }
        }
    }
    let raw = secret.as_bytes().to_vec();
    if !keys.contains(&raw) {
        keys.push(raw);
    }
    keys
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(secret: &str, id: &str, timestamp: &str, body: &[u8]) -> String {
        let key = secret
            .strip_prefix("whsec_")
            .and_then(|rest| STANDARD.decode(rest).ok())
            .unwrap_or_else(|| secret.as_bytes().to_vec());
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
        mac.update(id.as_bytes());
        mac.update(b".");
        mac.update(timestamp.as_bytes());
        mac.update(b".");
        mac.update(body);
        format!("v1,{}", STANDARD.encode(mac.finalize().into_bytes()))
    }

    #[test]
    fn verifies_standard_webhooks_signatures() {
        let secret = format!("whsec_{}", STANDARD.encode(b"0123456789abcdef0123456789abcdef"));
        let body = br#"{"type":"order.paid"}"#;
        let sig = sign(&secret, "evt_1", "1000", body);
        assert!(verify_signature(&secret, "evt_1", "1000", body, &sig, 1000));
        assert!(verify_signature(&secret, "evt_1", "1000", body, &format!("v1,bad {sig}"), 1100));
        assert!(!verify_signature(&secret, "evt_1", "1000", body, &sig, 1000 + TOLERANCE_SECS + 1));
        assert!(!verify_signature(&secret, "evt_2", "1000", body, &sig, 1000));
        assert!(!verify_signature(&secret, "evt_1", "1000", b"{}", &sig, 1000));
        assert!(!verify_signature(
            &format!("whsec_{}", STANDARD.encode(b"another-key-another-key-another!")),
            "evt_1",
            "1000",
            body,
            &sig,
            1000
        ));
    }

    #[test]
    fn verifies_older_secret_scheme_too() {
        let secret = "whsec_legacy-secret";
        let body = b"{}";
        let sig = sign(secret, "evt_1", "1000", body);
        assert!(verify_signature(secret, "evt_1", "1000", body, &sig, 1000));
    }

    #[test]
    fn only_https_checkout_urls_are_sent_to_the_browser() {
        assert!(checkout_url("https://polar.sh/checkout/abc").is_ok());
        assert!(checkout_url("http://polar.sh/checkout/abc").is_err());
        assert!(checkout_url("javascript:alert(1)").is_err());
        assert!(checkout_url("").is_err());
    }
}
