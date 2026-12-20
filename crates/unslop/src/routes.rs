//! The routes that carry bytes (an app action's body is only 256 KB). All need a signed-in session or a key naming
//! `orbits.apps.unslop`; a video that is not live is a 404 for anyone but its owner.
use std::time::Duration;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::Value;
use tara_db::{Error, Result, bad};
use uuid::Uuid;

use crate::{Unslop, files, rules};

const SCOPE: &str = "orbits.apps.unslop";
/// The most a source video may be, as in `tara_video`.
const MAX_SOURCE: usize = 20 * 1024 * 1024;

pub fn router(unslop: Unslop) -> Router {
    Router::new()
        .route("/v1/unslop/videos", post(upload))
        .route("/v1/unslop/videos/{id}/video", get(video))
        .route("/v1/unslop/videos/{id}/poster", get(poster))
        .route("/v1/unslop/f/{id}/{kind}", get(stream))
        .layer(DefaultBodyLimit::max(MAX_SOURCE + 1024))
        .with_state(unslop)
}

#[derive(Deserialize)]
struct Made {
    /// Names this upload, so sending it twice keeps one video.
    once: String,
    title: String,
    #[serde(default)]
    caption: String,
}

async fn account(unslop: &Unslop, headers: &HeaderMap) -> Result<uuid::Uuid> {
    let auth = unslop
        .auth
        .as_ref()
        .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Unslop is off here".into()))?;
    Ok(auth.gateway_paid(headers, SCOPE).await?.id)
}

async fn upload(State(unslop): State<Unslop>, Query(query): Query<Made>, headers: HeaderMap, body: Body) -> Result<(StatusCode, Json<Value>)> {
    let account = account(&unslop, &headers).await?;
    if query.once.is_empty() || query.once.len() > 150 {
        return Err(bad("once is 1 to 150 characters"));
    }
    let body = tokio::time::timeout(Duration::from_secs(120), to_bytes(body, MAX_SOURCE))
        .await
        .map_err(|_| bad("The upload was too slow"))?
        .map_err(|_| bad("A video is at most 20 MB"))?;
    let once = format!("file:{}", query.once);
    Ok((
        StatusCode::CREATED,
        Json(unslop.upload(account, &query.title, &query.caption, &once, &body, "upload").await?),
    ))
}

/// A signed-in member's way to a live video's bytes: an R2 link that works for an hour, or, with files in a folder
/// (development), the bytes themselves.
async fn file(unslop: &Unslop, headers: &HeaderMap, id: Uuid, poster: bool) -> Result<Response> {
    let viewer = account(unslop, headers).await?;
    unslop.may_watch(viewer, id).await?;
    let owner: Uuid = sqlx::query_scalar("SELECT account_id FROM core.unslop_video WHERE id = $1")
        .bind(id)
        .fetch_one(&unslop.db)
        .await?;
    let key = if poster { files::poster_key(owner, id) } else { files::video_key(owner, id) };
    if let Some(link) = unslop.storage.presign_get(&key, rules::LINK_SECONDS) {
        return Ok(Redirect::temporary(&link).into_response());
    }
    let bytes = unslop.storage.get(&key).await?;
    let kind = if poster { "image/jpeg" } else { "video/mp4" };
    Ok(([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "private, max-age=3600")], bytes).into_response())
}

async fn video(State(unslop): State<Unslop>, Path(id): Path<Uuid>, headers: HeaderMap) -> Result<Response> {
    file(&unslop, &headers, id, false).await
}

async fn poster(State(unslop): State<Unslop>, Path(id): Path<Uuid>, headers: HeaderMap) -> Result<Response> {
    file(&unslop, &headers, id, true).await
}

#[derive(Deserialize)]
struct Signed {
    expires: u64,
    signature: String,
}

/// Files in a folder (development), streamed to a video tag by a short-lived signed address with Range requests, so
/// the browser starts playing at once and can seek. The address is the permission; it is made only for a video the
/// caller may watch (`shape`). Production serves from R2 and never reaches this.
async fn stream(State(unslop): State<Unslop>, Path((id, kind)): Path<(Uuid, String)>, Query(query): Query<Signed>, headers: HeaderMap) -> Result<Response> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let poster = kind == "poster";
    if (!poster && kind != "video")
        || unslop.secret.is_empty()
        || query.expires < now
        || !files::signed(&unslop.secret, &format!("{id}|{kind}|{}", query.expires), &query.signature)
    {
        return Err(Error(StatusCode::NOT_FOUND, "There is no such video".into()));
    }
    let owner: Uuid = sqlx::query_scalar("SELECT account_id FROM core.unslop_video WHERE id = $1")
        .bind(id)
        .fetch_one(&unslop.db)
        .await?;
    let key = if poster { files::poster_key(owner, id) } else { files::video_key(owner, id) };
    let bytes = unslop.storage.get(&key).await?;
    let total = bytes.len();
    let content = if poster { "image/jpeg" } else { "video/mp4" };
    let range = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("bytes="))
        .and_then(|value| value.split_once('-'))
        .map(|(from, to)| (from.parse::<usize>().ok(), to.parse::<usize>().ok()));
    let common = [
        (header::CONTENT_TYPE, content.to_string()),
        (header::ACCEPT_RANGES, "bytes".to_string()),
        (header::CACHE_CONTROL, "private, max-age=3600".to_string()),
    ];
    let Some((from, to)) = range else {
        return Ok((common, bytes).into_response());
    };
    let (start, end) = match (from, to) {
        (Some(from), Some(to)) => (from, to.min(total.saturating_sub(1))),
        (Some(from), None) => (from, total.saturating_sub(1)),
        (None, Some(last)) => (total.saturating_sub(last), total.saturating_sub(1)),
        (None, None) => return Err(bad("That range is not understood")),
    };
    if total == 0 || start > end || start >= total {
        return Ok((StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{total}"))]).into_response());
    }
    Ok((
        StatusCode::PARTIAL_CONTENT,
        common,
        [(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))],
        bytes.slice(start..=end),
    )
        .into_response())
}
