//! A code project's environment variables (`.env`). The values go in here and never come out: a list gives names and
//! times only. They are sealed in the member's vault and written to the machine's `.env` when it opens, never kept in
//! the project's files or a commit, and never given to Tara. Signed-in session only (API keys are refused); someone
//! else's project is a 404. Request bodies hold values and are never logged.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_code::Code;
use tara_db::Result;
use uuid::Uuid;

#[derive(Clone)]
struct Env {
    auth: Auth,
    code: Code,
}

pub fn router(auth: Auth, code: Code) -> Router {
    Router::new()
        .route("/v1/code/{id}/env", get(list).put(set))
        .route("/v1/code/{id}/env/{name}", delete(remove))
        .with_state(Env { auth, code })
}

async fn list(State(env): State<Env>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    Ok(Json(json!({"variables": env.code.env_list(user.id, id).await?})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Set {
    name: String,
    value: String,
}

async fn set(State(env): State<Env>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Set>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    env.code.env_set(user.id, id, &input.name, &input.value).await?;
    Ok(Json(json!({"ok": true})))
}

async fn remove(State(env): State<Env>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>) -> Result<Json<Value>> {
    let user = env.auth.session(&headers).await?;
    env.code.env_remove(user.id, id, &name).await?;
    Ok(Json(json!({"ok": true})))
}
