//! Accounts: finding them, adding paid credit, turning them off. No chat text and no API key is read here.
use axum::{
    Json,
    extract::{Extension, Path, Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Row, Transaction};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use super::{account_id, reason};
use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

/// $100, the largest single grant. Larger ones need a second person, which is not built.
const MAX_GRANT: i64 = 100_000;
/// $1,000 per staff member in 24 hours.
const DAILY_GRANT: i64 = 1_000_000;

const STAMP: &str = "YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"";

fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "No such account".into())
}

#[derive(Deserialize)]
pub struct Search {
    q: Option<String>,
}

pub async fn list(State(hq): State<Hq>, Query(search): Query<Search>) -> Result<Json<Value>> {
    let q: String = search.q.unwrap_or_default().trim().chars().take(100).collect();
    // `strpos`, so what is typed is matched as it is, with no pattern characters.
    let rows = sqlx::query(
        "SELECT u.id, u.name, u.email, coalesce(a.role, 'member') AS role, coalesce(a.active, true) AS active,
                coalesce(w.paid, 0) AS paid, to_char(u.created_at AT TIME ZONE 'UTC', $2) AS created_at
         FROM public.\"user\" u
         LEFT JOIN core.account a ON a.id = u.id
         LEFT JOIN core.wallet w ON w.account_id = u.id
         WHERE $1 = '' OR strpos(lower(u.email), lower($1)) > 0 OR strpos(lower(u.name), lower($1)) > 0 OR u.id::text = $1
         ORDER BY u.created_at DESC LIMIT 100",
    )
    .bind(&q)
    .bind(STAMP)
    .fetch_all(&hq.db)
    .await?;
    let accounts: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "email": r.get::<String, _>("email"),
                "role": r.get::<String, _>("role"), "active": r.get::<bool, _>("active"), "paid": r.get::<i64, _>("paid"),
                "created_at": r.get::<String, _>("created_at"),
            })
        })
        .collect();
    Ok(Json(json!({ "accounts": accounts })))
}

pub async fn one(State(hq): State<Hq>, id: Path<String>) -> Result<Json<Value>> {
    let id = account_id(id)?;
    let user = sqlx::query(
        "SELECT u.name, u.email, coalesce(a.role, 'member') AS role, coalesce(a.active, true) AS active,
                to_char(u.created_at AT TIME ZONE 'UTC', $2) AS created_at,
                (SELECT count(*) FROM core.api_key k WHERE k.account_id = u.id AND k.revoked_at IS NULL) AS keys
         FROM public.\"user\" u LEFT JOIN core.account a ON a.id = u.id WHERE u.id = $1",
    )
    .bind(id)
    .bind(STAMP)
    .fetch_optional(&hq.db)
    .await?
    .ok_or_else(not_found)?;
    let operations = sqlx::query(
        "SELECT kind, status, charged, free_held + paid_held AS held, to_char(created_at AT TIME ZONE 'UTC', $2) AS at
         FROM core.operation WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(id)
    .bind(STAMP)
    .fetch_all(&hq.db)
    .await?;
    let requests = sqlx::query(
        "SELECT model, status, latency_ms, cost, to_char(created_at AT TIME ZONE 'UTC', $2) AS at
         FROM core.generation WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(id)
    .bind(STAMP)
    .fetch_all(&hq.db)
    .await?;
    let operations: Vec<Value> = operations
        .iter()
        .map(|r| {
            json!({
                "kind": r.get::<String, _>("kind"), "status": r.get::<String, _>("status"),
                "charged": r.get::<i64, _>("charged"), "held": r.get::<i64, _>("held"), "at": r.get::<String, _>("at"),
            })
        })
        .collect();
    let requests: Vec<Value> = requests
        .iter()
        .map(|r| {
            json!({
                "model": r.get::<String, _>("model"), "status": r.get::<i32, _>("status"),
                "latency_ms": r.get::<i64, _>("latency_ms"), "cost": r.get::<Option<i64>, _>("cost"), "at": r.get::<String, _>("at"),
            })
        })
        .collect();
    Ok(Json(json!({
        "id": id,
        "name": user.get::<String, _>("name"),
        "email": user.get::<String, _>("email"),
        "role": user.get::<String, _>("role"),
        "active": user.get::<bool, _>("active"),
        "created_at": user.get::<String, _>("created_at"),
        "api_keys": user.get::<i64, _>("keys"),
        "balance": tara_wallet::balance(&hq.db, id).await?,
        "operations": operations,
        "requests": requests,
    })))
}

/// The person must exist; their core account is made if this is the first thing done with it.
async fn ensure_account(tx: &mut Transaction<'_, Postgres>, id: Uuid) -> Result<()> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM public.\"user\" WHERE id = $1)")
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
    if !exists {
        return Err(not_found());
    }
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(Deserialize)]
pub struct Credit {
    /// Units, 1000 to a dollar.
    amount: i64,
    reason: String,
    /// Chosen by the page for one grant, so a repeated request adds the credit once.
    key: Uuid,
}

pub async fn add_credit(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    id: Path<String>,
    Json(input): Json<Credit>,
) -> Result<Json<Value>> {
    let id = account_id(id)?;
    let why = reason(&input.reason)?;
    if !(1..=MAX_GRANT).contains(&input.amount) {
        return Err(bad("One grant is between $0.001 and $100"));
    }
    // Nobody adds credit to themselves, except an owner: while there is one person, nobody else could.
    if id == by.user_id && !by.owner {
        return Err(Error(StatusCode::FORBIDDEN, "Ask someone else to add credit to your account".into()));
    }
    let mut tx = hq.db.begin().await?;
    // One person's grants queue up, so the daily limit cannot be passed by sending many at once.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 714702903187))")
        .bind(by.user_id.to_string())
        .execute(&mut *tx)
        .await?;
    ensure_account(&mut tx, id).await?;
    let before: i64 = sqlx::query_scalar("SELECT coalesce((SELECT paid FROM core.wallet WHERE account_id = $1), 0)")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    if !tara_wallet::grant_in(&mut tx, id, input.amount, &format!("hq:{}", input.key), "hq_grant").await? {
        return Ok(Json(json!({ "added": false, "paid": before })));
    }
    let today: i64 = sqlx::query_scalar(
        "SELECT coalesce(sum((after->>'amount')::bigint), 0)::bigint FROM core.audit
         WHERE actor_id = $1 AND action = 'credit.add' AND at > now() - interval '24 hours'",
    )
    .bind(by.user_id)
    .fetch_one(&mut *tx)
    .await?;
    if today + input.amount > DAILY_GRANT {
        // Returning drops the transaction, so the grant above is undone.
        return Err(Error(StatusCode::TOO_MANY_REQUESTS, "You have reached $1,000 of grants in 24 hours".into()));
    }
    audit::write(
        &mut tx,
        Some(&by),
        &origin,
        Change {
            category: "money",
            action: "credit.add",
            target: &id.to_string(),
            before: json!({ "paid": before }),
            after: json!({ "paid": before + input.amount, "amount": input.amount, "own_account": id == by.user_id }),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    tracing::warn!(amount = input.amount, account = %id, "HQ added paid credit");
    Ok(Json(json!({ "added": true, "paid": before + input.amount })))
}

#[derive(Deserialize)]
pub struct Active {
    active: bool,
    reason: String,
}

pub async fn set_active(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    id: Path<String>,
    Json(input): Json<Active>,
) -> Result<Json<Value>> {
    let id = account_id(id)?;
    let why = reason(&input.reason)?;
    if id == by.user_id {
        return Err(bad("You cannot turn your own account off or on"));
    }
    let mut tx = hq.db.begin().await?;
    ensure_account(&mut tx, id).await?;
    let before: bool = sqlx::query_scalar("SELECT active FROM core.account WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    if before != input.active {
        sqlx::query("UPDATE core.account SET active = $2 WHERE id = $1")
            .bind(id)
            .bind(input.active)
            .execute(&mut *tx)
            .await?;
        audit::write(
            &mut tx,
            Some(&by),
            &origin,
            Change {
                category: "access",
                action: if input.active { "account.enable" } else { "account.disable" },
                target: &id.to_string(),
                before: json!({ "active": before }),
                after: json!({ "active": input.active }),
                reason: why,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "active": input.active })))
}
