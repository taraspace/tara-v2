//! A signed-in person's own things (balance and API keys), and the admin's view of the gateway.
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_auth::Auth;
use tara_db::Result;
use uuid::Uuid;

#[derive(Clone)]
pub struct Account {
    pub db: PgPool,
    pub auth: Auth,
}

pub fn router(account: Account) -> Router {
    Router::new()
        .route("/v1/wallet", get(wallet))
        .route("/v1/usage", get(usage))
        .route("/v1/usage/requests", get(requests))
        .route("/v1/keys", get(keys).post(add_key))
        .route("/v1/keys/{id}", delete(revoke_key))
        .route("/v1/gateway/keys", get(keys).post(add_gateway_key))
        .route("/v1/taraspace/keys", get(keys).post(add_taraspace_key))
        .with_state(account)
}

async fn wallet(State(a): State<Account>, headers: HeaderMap) -> Result<Json<tara_wallet::Balance>> {
    let user = a.auth.control_caller(&headers).await?;
    Ok(Json(tara_wallet::balance(&a.db, user.id).await?))
}

#[derive(Deserialize)]
struct Window {
    days: Option<i32>,
}

/// The caller's own model use and credit moved over the last `days` (1 to 90, default 7). Totals and counts only:
/// never what was asked or answered. A session or a Taraspace key; a Gateway key is refused.
async fn usage(State(a): State<Account>, headers: HeaderMap, Query(window): Query<Window>) -> Result<Json<Value>> {
    let user = a.auth.control_caller(&headers).await?;
    Ok(Json(usage_of(&a.db, user.id, window.days.unwrap_or(7)).await?))
}

#[derive(Deserialize)]
struct Page {
    before: Option<Uuid>,
}

/// The caller's own model requests, newest first, 50 at a time; `before` is the last id of the page above. What each
/// took and cost, never what was asked or answered, nor a provider's own error text. Same callers as `usage`.
async fn requests(State(a): State<Account>, headers: HeaderMap, Query(page): Query<Page>) -> Result<Json<Value>> {
    let user = a.auth.control_caller(&headers).await?;
    Ok(Json(requests_of(&a.db, user.id, page.before).await?))
}

pub async fn requests_of(db: &PgPool, account: Uuid, before: Option<Uuid>) -> Result<Value> {
    const PAGE: usize = 50;
    // One more than a page, to know whether there is another. `before` counts only if it is the caller's own.
    let mut rows = sqlx::query(
        "SELECT id, model, (SELECT r.kind FROM core.model_route r WHERE r.alias = model ORDER BY r.enabled DESC LIMIT 1) AS kind, source, status, status < 400 AND error IS NULL AS ok, latency_ms, input_tokens, output_tokens, cost,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS at
         FROM core.generation
         WHERE account_id = $1 AND ($2::uuid IS NULL
            OR (created_at, id) < (SELECT created_at, id FROM core.generation WHERE id = $2 AND account_id = $1))
         ORDER BY created_at DESC, id DESC LIMIT $3",
    )
    .bind(account)
    .bind(before)
    .bind(PAGE as i64 + 1)
    .fetch_all(db)
    .await?;
    let more = rows.len() > PAGE;
    rows.truncate(PAGE);
    Ok(json!({
        "requests": rows.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id"), "at": r.get::<String, _>("at"), "model": r.get::<String, _>("model"),
            "kind": r.get::<Option<String>, _>("kind"), "source": r.get::<String, _>("source"), "status": r.get::<i32, _>("status"), "ok": r.get::<bool, _>("ok"),
            "latency_ms": r.get::<i64, _>("latency_ms"), "input_tokens": r.get::<Option<i64>, _>("input_tokens"),
            "output_tokens": r.get::<Option<i64>, _>("output_tokens"), "cost": r.get::<Option<i64>, _>("cost"),
        })).collect::<Vec<_>>(),
        "more": more,
    }))
}

/// The same numbers for one account, also read by Tara's `get_usage` tool.
pub async fn usage_of(db: &PgPool, account: Uuid, days: i32) -> Result<Value> {
    let days = days.clamp(1, 90);
    let total = sqlx::query(
        "SELECT count(*) AS requests, count(*) FILTER (WHERE status >= 400 OR error IS NOT NULL) AS failed,
                coalesce(sum(input_tokens), 0)::bigint AS input, coalesce(sum(output_tokens), 0)::bigint AS output,
                coalesce(sum(reasoning_tokens), 0)::bigint AS reasoning, coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE account_id = $1 AND created_at > now() - make_interval(days => $2)",
    )
    .bind(account)
    .bind(days)
    .fetch_one(db)
    .await?;

    let daily = sqlx::query(
        "SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*) AS requests,
                coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE account_id = $1 AND created_at > now() - make_interval(days => $2)
         GROUP BY 1 ORDER BY 1",
    )
    .bind(account)
    .bind(days)
    .fetch_all(db)
    .await?;

    let models = sqlx::query(
        "SELECT model, count(*) AS requests, coalesce(sum(input_tokens), 0)::bigint AS input,
                coalesce(sum(output_tokens), 0)::bigint AS output, coalesce(sum(cost), 0)::bigint AS cost,
                (SELECT r.kind FROM core.model_route r WHERE r.alias = model ORDER BY r.enabled DESC LIMIT 1) AS kind
         FROM core.generation WHERE account_id = $1 AND created_at > now() - make_interval(days => $2)
         GROUP BY 1 ORDER BY cost DESC, requests DESC LIMIT 50",
    )
    .bind(account)
    .bind(days)
    .fetch_all(db)
    .await?;

    let credit = sqlx::query(
        "SELECT coalesce(sum(delta) FILTER (WHERE delta > 0), 0)::bigint AS added,
                coalesce(-sum(delta) FILTER (WHERE delta < 0), 0)::bigint AS spent
         FROM core.ledger WHERE account_id = $1 AND created_at > now() - make_interval(days => $2)",
    )
    .bind(account)
    .bind(days)
    .fetch_one(db)
    .await?;

    Ok(json!({
        "days": days,
        "ai": {
            "requests": total.get::<i64, _>("requests"), "failed": total.get::<i64, _>("failed"),
            "input_tokens": total.get::<i64, _>("input"), "output_tokens": total.get::<i64, _>("output"),
            "reasoning_tokens": total.get::<i64, _>("reasoning"), "cost": total.get::<i64, _>("cost"),
        },
        "daily": daily.iter().map(|r| json!({
            "day": r.get::<String, _>("day"), "requests": r.get::<i64, _>("requests"), "cost": r.get::<i64, _>("cost"),
        })).collect::<Vec<_>>(),
        "models": models.iter().map(|r| json!({
            "model": r.get::<String, _>("model"), "kind": r.get::<Option<String>, _>("kind"), "requests": r.get::<i64, _>("requests"),
            "input_tokens": r.get::<i64, _>("input"), "output_tokens": r.get::<i64, _>("output"), "cost": r.get::<i64, _>("cost"),
        })).collect::<Vec<_>>(),
        "credit": { "added": credit.get::<i64, _>("added"), "spent": credit.get::<i64, _>("spent") },
    }))
}

/// A signed-in person sees every key; a Taraspace key with `taraspace.keys.gateway` sees only the keys it made.
async fn keys(State(a): State<Account>, headers: HeaderMap) -> Result<Json<Value>> {
    let (user, by) = a.auth.key_manager(&headers).await?;
    Ok(Json(json!({ "keys": tara_auth::list_keys_made_by(&a.auth, user.id, by).await? })))
}

#[derive(Deserialize)]
struct NewKey {
    name: String,
    /// `gateway` or `taraspace`. Old `models`/`platform` accepted. Missing means `gateway` (data-plane default).
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

async fn add_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let kind = input.kind.as_deref().unwrap_or("gateway");
    let (user, by) = a.auth.key_manager(&headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, kind, &input.scopes, input.expires_at, by).await?),
    ))
}

async fn add_gateway_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let (user, by) = a.auth.key_manager(&headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, "gateway", &input.scopes, input.expires_at, by).await?),
    ))
}

/// Signed in only: no key makes a Taraspace key.
async fn add_taraspace_key(State(a): State<Account>, headers: HeaderMap, Json(input): Json<NewKey>) -> Result<(StatusCode, Json<tara_auth::NewApiKey>)> {
    let user = a.auth.session(&headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(tara_auth::add_scoped_key(&a.auth, user.id, &input.name, "taraspace", &input.scopes, input.expires_at, None).await?),
    ))
}

async fn revoke_key(State(a): State<Account>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let (user, by) = a.auth.key_manager(&headers).await?;
    tara_auth::revoke_key_made_by(&a.auth, user.id, id, by).await?;
    Ok(StatusCode::NO_CONTENT)
}
