//! The signed internal endpoint a Factory app runner calls back into for capabilities (storage, identity).
use axum::{Json, Router, body::Bytes, extract::State, http::HeaderMap, routing::post};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use tara_factory::Factory;
use uuid::Uuid;

pub fn router(factory: Factory) -> Router {
    Router::new().route("/v1/internal/factory/capability", post(capability)).with_state(factory)
}

async fn capability(State(factory): State<Factory>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>> {
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let app = header("x-tara-app").ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Missing app header".into()))?;
    let account: Uuid = header("x-tara-account")
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Missing account header".into()))?;
    let timestamp: i64 = header("x-tara-timestamp")
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Missing timestamp header".into()))?;
    let signature = header("x-tara-signature").ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Missing signature header".into()))?;
    let text = std::str::from_utf8(&body).map_err(|_| bad("Body must be UTF-8"))?;
    let result = factory.capability(app, account, timestamp, signature, text).await?;
    Ok(Json(json!({"result": result})))
}
