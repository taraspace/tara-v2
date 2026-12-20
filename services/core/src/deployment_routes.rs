//! A deployment's settings (secrets) for the Deployments app. Values go in here and never come out: a list gives
//! names and times only. They are sealed in the member's vault (never given to Tara) and written to the server's
//! `.env` (mode 600) at the next deploy. Signed-in session only (API keys are refused); someone else's deployment
//! is a 404. Request bodies hold values and are never logged.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_db::Result;
use tara_deployments::Deployments;
use uuid::Uuid;

#[derive(Clone)]
struct Env {
    auth: Auth,
    deployments: Deployments,
}

pub fn router(auth: Auth, deployments: Deployments) -> Router {
    Router::new()
        .route("/v1/deployments/{id}/env", get(list).put(set))
        .route("/v1/deployments/{id}/env/{name}", delete(remove))
        .with_state(Env { auth, deployments })
}

async fn list(State(env): State<Env>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    // The deployment must be theirs before its names are listed.
    env.deployments.deployment(user.id, id).await?;
    Ok(Json(json!({"variables": env.deployments.env_list(user.id, id).await?})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Set {
    name: String,
    value: String,
}

async fn set(State(env): State<Env>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Set>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    env.deployments.env_set(user.id, id, &input.name, &input.value).await?;
    Ok(Json(json!({"ok": true})))
}

async fn remove(State(env): State<Env>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    env.deployments.env_remove(user.id, id, &name).await?;
    Ok(Json(json!({"ok": true})))
}
