//! `/v1/attachments`: signed-in session only (API keys are refused); someone else's file is a 404.
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

use crate::{Attachments, key, rules};

pub fn router(attachments: Attachments) -> Router {
    let small = Router::new()
        .route("/v1/attachments", get(list).post(begin))
        .route("/v1/attachments/{id}/done", post(done))
        .layer(DefaultBodyLimit::max(16 * 1024));
    // When the browser cannot reach the bucket (its CORS rule is missing, a strict network), or in development without one:
    // the file comes through here, passed on as it arrives.
    let data = Router::new().route("/v1/attachments/{id}/data", put(data)).layer(DefaultBodyLimit::disable());
    small.merge(data).with_state(attachments)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Begin {
    name: String,
    size: i64,
    #[serde(default)]
    content_type: String,
}

async fn begin(State(this): State<Attachments>, headers: HeaderMap, Json(input): Json<Begin>) -> Result<Json<Value>> {
    let user = this.auth.session(&headers).await?;
    if !this.storing() {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "File storage is not set up".into()));
    }
    let made = this.begin(user.id, &input.name, input.size, &input.content_type).await?;
    let upload = match this.upload_link(user.id, made.id) {
        Some(url) => json!({"url": url, "method": "PUT", "direct": true}),
        None => json!({"url": format!("/v1/attachments/{}/data", made.id), "method": "PUT", "direct": false}),
    };
    Ok(Json(json!({"id": made.id, "name": made.name, "size": made.size, "upload": upload})))
}

async fn done(State(this): State<Attachments>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = this.auth.session(&headers).await?;
    let ready = this.finish(user.id, id).await?;
    Ok(Json(json!(ready)))
}

async fn list(State(this): State<Attachments>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = this.auth.session(&headers).await?;
    Ok(Json(json!({"attachments": this.list(user.id).await?})))
}

async fn data(State(this): State<Attachments>, headers: HeaderMap, Path(id): Path<Uuid>, body: Body) -> Result<StatusCode> {
    let user = this.auth.session(&headers).await?;
    let found = this.find(user.id, id, false).await?;
    let Some(path) = this.storage.folder_path(&key(user.id, id)) else {
        if found.size > rules::THROUGH_BYTES {
            return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, "A file over 100 MB cannot be sent this way".into()));
        }
        // The bucket is told the size first, and refuses more or fewer bytes; `finish` checks it again.
        let body = reqwest::Body::wrap_stream(body.into_data_stream());
        this.storage.put_stream(&key(user.id, id), found.size as u64, body).await?;
        return Ok(StatusCode::NO_CONTENT);
    };
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|_| Error(StatusCode::BAD_GATEWAY, "File storage did not answer".into()))?;
    }
    let mut file = tokio::fs::File::create(&path)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "File storage did not answer".into()))?;
    let (mut seen, most) = (0i64, found.size.min(rules::MAX_BYTES));
    let mut stream = body.into_data_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| bad("The upload was cut off"))?;
        seen += chunk.len() as i64;
        if seen > most {
            return Err(bad("More bytes than the file said"));
        }
        file.write_all(&chunk)
            .await
            .map_err(|_| Error(StatusCode::BAD_GATEWAY, "File storage did not answer".into()))?;
    }
    file.flush().await.ok();
    Ok(StatusCode::NO_CONTENT)
}
