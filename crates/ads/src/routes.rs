//! The routes that are not app actions. Serving and clicking are for screens and ad slots; the payment profile
//! is session-only so details never reach an API key, Tara or a chat.
//!
//! - `POST /v1/ads/serve`: a signed-in session or a key naming `orbits.apps.ads`. Body `{"creator": uuid?}` names
//!   the creator whose placement shows it. Gives `{"ad": null}` when there is nothing to show.
//! - `GET /v1/ads/c/{id}`: the click link; the id (made when the ad was shown, unguessable) is the capability.
//!   It counts one click and redirects to the advertiser's https address. Anything else is a 404.
//! - `GET /v1/ads/creator`, `PUT /v1/ads/profile`: session only.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::Value;
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::Ads;

const SCOPE: &str = "orbits.apps.ads";

pub fn router(ads: Ads) -> Router {
    Router::new()
        .route("/v1/ads/serve", axum::routing::post(serve))
        .route("/v1/ads/c/{id}", get(click))
        .route("/v1/ads/creator", get(creator))
        .route("/v1/ads/profile", put(profile))
        .with_state(ads)
}

fn auth(ads: &Ads) -> Result<&tara_auth::Auth> {
    ads.auth
        .as_ref()
        .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Tara Ads is not set up".into()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Serve {
    creator: Option<Uuid>,
}

async fn serve(State(ads): State<Ads>, headers: HeaderMap, Json(body): Json<Value>) -> Result<Json<Value>> {
    let user = auth(&ads)?.gateway_paid(&headers, SCOPE).await?;
    let input: Serve = serde_json::from_value(body).map_err(|_| Error(StatusCode::BAD_REQUEST, "creator must be an id".into()))?;
    Ok(Json(ads.serve(user.id, input.creator).await?))
}

async fn click(State(ads): State<Ads>, Path(id): Path<Uuid>) -> Result<Response> {
    let url = ads.click(id).await?;
    Ok((
        StatusCode::SEE_OTHER,
        [(header::LOCATION, url), (header::REFERRER_POLICY, "no-referrer".into())],
    )
        .into_response())
}

async fn creator(State(ads): State<Ads>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = auth(&ads)?.session(&headers).await?;
    Ok(Json(ads.creator(user.id).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    method: String,
    holder: String,
    details: String,
}

async fn profile(State(ads): State<Ads>, headers: HeaderMap, Json(body): Json<Value>) -> Result<Json<Value>> {
    let user = auth(&ads)?.session(&headers).await?;
    let input: Profile = serde_json::from_value(body).map_err(|_| Error(StatusCode::BAD_REQUEST, "method, holder and details are needed".into()))?;
    Ok(Json(ads.set_profile(user.id, &input.method, &input.holder, &input.details).await?))
}
