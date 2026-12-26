//! The person's own artifacts. Sessions, Taraspace keys, or Gateway keys holding the `orbits.artifacts.*` scope (or none), and another person's
//! artifact is reported as not there. Deleting needs the person signed in: no key may do it.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::HeaderMap,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::Auth;
use tara_db::{Result, StatusCode, bad};
use uuid::Uuid;

use crate::data;

#[derive(Clone)]
struct App {
    db: PgPool,
    auth: Auth,
}

pub fn router(db: PgPool, auth: Auth) -> Router {
    Router::new()
        .route("/v1/artifacts", get(list))
        .route("/v1/artifacts/{id}", get(read).patch(change).post(revert).delete(delete))
        .layer(DefaultBodyLimit::max(4 * 1024))
        .with_state(App { db, auth })
}

#[derive(Deserialize)]
struct ListQuery {
    archived: Option<u8>,
}

async fn list(State(app): State<App>, headers: HeaderMap, Query(query): Query<ListQuery>) -> Result<Json<Value>> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_LIST)).await?;
    let artifacts = data::list(&app.db, user.id, query.archived == Some(1)).await?;
    Ok(Json(json!({ "artifacts": artifacts })))
}

#[derive(Deserialize)]
struct ReadQuery {
    v: Option<i32>,
}

async fn read(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>, Query(query): Query<ReadQuery>) -> Result<Json<data::Artifact>> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_READ)).await?;
    Ok(Json(data::read(&app.db, user.id, id, query.v).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    title: Option<String>,
    archived: Option<bool>,
}

async fn change(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Change>) -> Result<StatusCode> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_UPDATE)).await?;
    if input.title.is_none() && input.archived.is_none() {
        return Err(bad("Nothing to change"));
    }
    if let Some(title) = &input.title {
        data::rename(&app.db, user.id, id, title).await?;
    }
    if let Some(archived) = input.archived {
        data::set_archived(&app.db, user.id, id, archived).await?;
    }
    tracing::info!(artifact = %id, account = %user.id, archived = input.archived, renamed = input.title.is_some(), "artifact changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn delete(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = app.auth.session(&headers).await?;
    data::delete(&app.db, user.id, id).await?;
    tracing::info!(artifact = %id, account = %user.id, "artifact deleted");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Revert {
    revert_to: i32,
}

async fn revert(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Revert>) -> Result<Json<data::Summary>> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_REVERT)).await?;
    let saved = data::revert(&app.db, user.id, id, input.revert_to).await?;
    tracing::info!(artifact = %id, account = %user.id, version = saved.version, "artifact version restored");
    Ok(Json(saved))
}
