//! Model routes and prices: which provider serves what, and what a person is charged. The core takes a change up
//! within half a minute. Nothing is deleted: a route is turned off.
use axum::{
    Json,
    extract::{Extension, Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};

use super::reason;
use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

pub async fn list(State(hq): State<Hq>) -> Result<Json<Value>> {
    let routes: Vec<Value> = sqlx::query(
        "SELECT alias, provider, upstream_model, kind, priority, enabled FROM core.model_route
         ORDER BY kind, alias, priority, provider",
    )
    .fetch_all(&hq.db)
    .await?
    .iter()
    .map(|r| {
        json!({
            "alias": r.get::<String, _>("alias"), "provider": r.get::<String, _>("provider"),
            "upstream_model": r.get::<String, _>("upstream_model"), "kind": r.get::<String, _>("kind"),
            "priority": r.get::<i32, _>("priority"), "enabled": r.get::<bool, _>("enabled"),
        })
    })
    .collect();
    let prices: Vec<Value> = sqlx::query("SELECT alias, input_usd_per_million, output_usd_per_million, request_units FROM core.model_price")
        .fetch_all(&hq.db)
        .await?
        .iter()
        .map(|r| {
            json!({
                "alias": r.get::<String, _>("alias"),
                "input_usd_per_million": r.get::<Option<String>, _>("input_usd_per_million"),
                "output_usd_per_million": r.get::<Option<String>, _>("output_usd_per_million"),
                "request_units": r.get::<Option<i64>, _>("request_units"),
            })
        })
        .collect();
    Ok(Json(json!({ "routes": routes, "prices": prices })))
}

#[derive(Deserialize)]
pub struct HistoryPage {
    alias: Option<String>,
    before: Option<i64>,
}

/// Every price a model has had, newest first, older than `before` when paging. The database writes these rows
/// itself, so a price changed outside HQ is here too, without a name.
pub async fn history(State(hq): State<Hq>, Query(page): Query<HistoryPage>) -> Result<Json<Value>> {
    let entries: Vec<Value> = sqlx::query(
        "SELECT id, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS at, alias, change, before, after, actor_email, reason
         FROM core.model_price_history WHERE ($1::text IS NULL OR alias = $1) AND ($2::bigint IS NULL OR id < $2)
         ORDER BY id DESC LIMIT 100",
    )
    .bind(&page.alias)
    .bind(page.before)
    .fetch_all(&hq.db)
    .await?
    .iter()
    .map(|r| {
        json!({
            "id": r.get::<i64, _>("id"), "at": r.get::<String, _>("at"), "alias": r.get::<String, _>("alias"),
            "change": r.get::<String, _>("change"), "before": r.get::<Option<Value>, _>("before"),
            "after": r.get::<Option<Value>, _>("after"), "actor": r.get::<Option<String>, _>("actor_email"),
            "reason": r.get::<Option<String>, _>("reason"),
        })
    })
    .collect();
    Ok(Json(json!({ "entries": entries })))
}

#[derive(Deserialize)]
pub struct RouteChange {
    alias: String,
    provider: String,
    upstream_model: String,
    enabled: bool,
    priority: i32,
    reason: String,
}

pub async fn set_route(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<RouteChange>,
) -> Result<StatusCode> {
    let reason = reason(&input.reason)?;
    if !(0..=1000).contains(&input.priority) {
        return Err(bad("Priority is a number from 0 to 1000"));
    }
    let mut tx = hq.db.begin().await?;
    let before = sqlx::query(
        "SELECT enabled, priority FROM core.model_route
         WHERE alias = $1 AND provider = $2 AND upstream_model = $3 FOR UPDATE",
    )
    .bind(&input.alias)
    .bind(&input.provider)
    .bind(&input.upstream_model)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such route".into()))?;
    sqlx::query(
        "UPDATE core.model_route SET enabled = $4, priority = $5, updated_at = now()
         WHERE alias = $1 AND provider = $2 AND upstream_model = $3",
    )
    .bind(&input.alias)
    .bind(&input.provider)
    .bind(&input.upstream_model)
    .bind(input.enabled)
    .bind(input.priority)
    .execute(&mut *tx)
    .await?;
    let target = format!("{} via {} {}", input.alias, input.provider, input.upstream_model);
    let change = Change {
        category: "settings",
        action: "route",
        target: &target,
        before: json!({"enabled": before.get::<bool, _>("enabled"), "priority": before.get::<i32, _>("priority")}),
        after: json!({"enabled": input.enabled, "priority": input.priority}),
        reason,
    };
    audit::write(&mut tx, Some(&by), &origin, change).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct PriceChange {
    alias: String,
    input_usd_per_million: Option<String>,
    output_usd_per_million: Option<String>,
    request_units: Option<i64>,
    reason: String,
}

/// A plain decimal from 0 to 100000 with at most six places, which is what the core reads.
fn dollars(text: &str) -> bool {
    let (whole, part) = text.split_once('.').unwrap_or((text, "0"));
    let digits = |s: &str, most: usize| !s.is_empty() && s.len() <= most && s.bytes().all(|b| b.is_ascii_digit());
    digits(whole, 6) && digits(part, 6) && whole.parse::<u32>().is_ok_and(|n| n <= 100_000)
}

pub async fn set_price(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Json(input): Json<PriceChange>,
) -> Result<StatusCode> {
    let reason = reason(&input.reason)?;
    let mut tx = hq.db.begin().await?;
    let kind: String = sqlx::query_scalar("SELECT kind FROM core.model_route WHERE alias = $1 LIMIT 1")
        .bind(&input.alias)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such model".into()))?;
    // Each kind is priced one way, so a change cannot leave a model without the price it is charged by.
    let by_size = matches!(kind.as_str(), "chat" | "embedding" | "speech");
    let valid = match (&input.input_usd_per_million, &input.output_usd_per_million, input.request_units) {
        (Some(i), Some(o), None) => by_size && dollars(i) && dollars(o),
        (None, None, Some(units)) => !by_size && (1..=1_000_000).contains(&units),
        _ => false,
    };
    if !valid {
        return Err(bad(if by_size {
            "Give input and output dollars per million, such as 0.25"
        } else {
            "Give the price of one request in thousandths of a dollar, from 1"
        }));
    }
    let before = sqlx::query("SELECT input_usd_per_million, output_usd_per_million, request_units FROM core.model_price WHERE alias = $1 FOR UPDATE")
        .bind(&input.alias)
        .fetch_optional(&mut *tx)
        .await?
        .map_or(Value::Null, |r| {
            json!({
                "input_usd_per_million": r.get::<Option<String>, _>("input_usd_per_million"),
                "output_usd_per_million": r.get::<Option<String>, _>("output_usd_per_million"),
                "request_units": r.get::<Option<i64>, _>("request_units"),
            })
        });
    // The price history is written by a trigger, which reads who and why from here; both end with the transaction.
    sqlx::query("SELECT set_config('tara.price_actor', $1, true), set_config('tara.price_reason', $2, true)")
        .bind(&by.email)
        .bind(reason)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO core.model_price (alias, input_usd_per_million, output_usd_per_million, request_units)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (alias) DO UPDATE SET input_usd_per_million = $2, output_usd_per_million = $3,
             request_units = $4, updated_at = now()",
    )
    .bind(&input.alias)
    .bind(&input.input_usd_per_million)
    .bind(&input.output_usd_per_million)
    .bind(input.request_units)
    .execute(&mut *tx)
    .await?;
    let change = Change {
        category: "money",
        action: "model price",
        target: &input.alias,
        before,
        after: json!({
            "input_usd_per_million": input.input_usd_per_million,
            "output_usd_per_million": input.output_usd_per_million,
            "request_units": input.request_units,
        }),
        reason,
    };
    audit::write(&mut tx, Some(&by), &origin, change).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
