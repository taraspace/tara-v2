//! A site audit for people who are not signed in (`POST /v1/public/audit`, body `{"url": "https://..."}`). Anyone may
//! call it; the limits are what keep it from costing us: the audit is fixed checks over the site's own pages with no
//! model and no credit, 5 a day for one network address (counted as a salted hash, never kept as the address) and 300 a
//! day for everyone, 4 running at once per core copy, 6 pages judged (at most 11 opened) and 3 small files read per audit. The address is the first
//! `X-Forwarded-For` entry (Caddy sets it; a caller outside it could change it, which the day's total of 300 bounds).
//! A signed-out audit keeps only the site's host and score. What a site says is data and is never logged.
use axum::{Json, Router, http::HeaderMap, routing::post};
use serde::Deserialize;
use serde_json::Value;
use tara_audit::Audit;
use tara_db::Result;

pub fn router(audit: Audit) -> Router {
    Router::new().route("/v1/public/audit", post(run)).with_state(audit)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Site {
    url: String,
}

fn caller(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|list| list.split(',').next())
        .map(|ip| ip.trim().chars().take(64).collect())
        .filter(|ip: &String| !ip.is_empty())
        .unwrap_or_else(|| "unknown".to_owned())
}

async fn run(axum::extract::State(audit): axum::extract::State<Audit>, headers: HeaderMap, Json(site): Json<Site>) -> Result<Json<Value>> {
    Ok(Json(audit.run_guest(&caller(&headers), &site.url).await?))
}
