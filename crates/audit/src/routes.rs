//! The pictures of a deep audit. Only the member whose audit it is may see them, signed in or with a Taraspace key;
//! anyone else gets a 404. Everything else about audits goes through `/v1/apps/audit`.
use axum::{
    Router,
    extract::{Path, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::get,
};
use tara_auth::Auth;
use tara_db::Result;
use uuid::Uuid;

use crate::Audit;

pub fn router(audit: Audit, auth: Auth) -> Router {
    Router::new().route("/v1/audits/{id}/pictures/{number}", get(picture)).with_state((audit, auth))
}

async fn picture(State((audit, auth)): State<(Audit, Auth)>, Path((id, number)): Path<(Uuid, usize)>, headers: HeaderMap) -> Result<Response> {
    let user = auth.control_caller(&headers).await?;
    let (kind, bytes) = audit.picture(user.id, id, number).await?;
    Ok((
        [
            (header::CONTENT_TYPE, kind),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox".to_owned()),
            (header::CACHE_CONTROL, "private, max-age=3600".to_owned()),
        ],
        bytes,
    )
        .into_response())
}
