//! `/v1/buddy`: the signed-in person's own, never with an API key. While it is not open to someone, `GET /v1/buddy` says
//! so and the rest answer as if they were not there.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::{Buddy, Look};

pub fn router(buddy: Buddy) -> Router {
    Router::new()
        .route("/v1/buddy", get(now))
        .route("/v1/buddy/look", put(look))
        .route("/v1/buddy/later", post(later))
        .route("/v1/buddy/done", post(done))
        .route("/v1/buddy/sky", get(sky))
        .layer(DefaultBodyLimit::max(4 * 1024))
        .with_state(buddy)
}

impl Buddy {
    async fn person(&self, headers: &HeaderMap) -> Result<Uuid> {
        let user = self.auth.session(headers).await?;
        if self.open.allows(&self.db, user.id).await? {
            Ok(user.id)
        } else {
            Err(Error(StatusCode::NOT_FOUND, "Not found".into()))
        }
    }
}

#[derive(Deserialize)]
struct At {
    /// The chat open in front of the person.
    chat: Option<Uuid>,
    /// What they are answering now.
    source: Option<String>,
    item: Option<String>,
}

async fn now(State(buddy): State<Buddy>, headers: HeaderMap, Query(at): Query<At>) -> Result<Json<Value>> {
    let user = buddy.auth.session(&headers).await?;
    if !buddy.open.allows(&buddy.db, user.id).await? {
        return Ok(Json(json!({"open": false})));
    }
    Ok(Json(
        json!({"open": true, "now": buddy.now(user.id, at.chat, at.source.as_deref().zip(at.item.as_deref())).await?}),
    ))
}

async fn look(State(buddy): State<Buddy>, headers: HeaderMap, Json(input): Json<Look>) -> Result<StatusCode> {
    let account = buddy.person(&headers).await?;
    buddy.choose(account, &input).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Which {
    source: String,
    item: String,
}

async fn later(State(buddy): State<Buddy>, headers: HeaderMap, Json(which): Json<Which>) -> Result<StatusCode> {
    let account = buddy.person(&headers).await?;
    buddy.later(account, &which.source, &which.item).await?;
    tracing::info!(account = %account, source = %which.source, "buddy: later");
    Ok(StatusCode::NO_CONTENT)
}

async fn done(State(buddy): State<Buddy>, headers: HeaderMap, Json(which): Json<Which>) -> Result<StatusCode> {
    let account = buddy.person(&headers).await?;
    buddy.done(account, &which.source, &which.item).await?;
    tracing::info!(account = %account, source = %which.source, "buddy: answered");
    Ok(StatusCode::NO_CONTENT)
}

async fn sky(State(buddy): State<Buddy>, headers: HeaderMap) -> Result<Json<Value>> {
    let account = buddy.person(&headers).await?;
    Ok(Json(json!({"stars": buddy.sky(account).await?})))
}
