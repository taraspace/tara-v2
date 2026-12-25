//! The team's credit, limits, controls and activity list.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode, bad};
use tara_realtime::Realtime;
use uuid::Uuid;

use crate::{
    Act, Controls, Teams, event,
    people::{NAME, iso, locked, name_of, role_of},
    ping, rules,
};

const MAX_GIFT: i64 = 1_000_000;
/// Under $1 the owner and admins are told.
const LOW: i64 = 1_000;
const PAGE: usize = 50;

pub fn router(teams: Teams) -> Router {
    Router::new()
        .route("/v1/teams/{id}/credit", get(credit).post(gift))
        .route("/v1/teams/{id}/limit", put(team_limit))
        .route("/v1/teams/{id}/members/{account}/limit", put(member_limit))
        .route("/v1/teams/{id}/fellow-limit", put(fellow_limit))
        .route("/v1/teams/{id}/controls", get(controls).put(set_controls))
        .route("/v1/teams/{id}/activity", get(activity))
        .with_state(teams)
}

async fn credit(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, id).await?;
    let balance = tara_wallet::balance(&teams.db, id).await?.paid;
    let spent = sqlx::query(tara_wallet::TEAM_SPENT_SQL).bind(id).bind(place.who).fetch_one(&teams.db).await?;
    let (limit, fellow_limit): (Option<i64>, Option<i64>) = sqlx::query_as("SELECT monthly_limit, fellow_limit FROM core.team WHERE id = $1")
        .bind(id)
        .fetch_one(&teams.db)
        .await?;
    // The shared Fellow's own runs are the team's, so the team is the one who caused them.
    let fellow = sqlx::query(tara_wallet::TEAM_SPENT_SQL).bind(id).bind(id).fetch_one(&teams.db).await?;
    let sql = format!(
        "SELECT m.account_id, {NAME} AS name, m.monthly_limit,
             coalesce((SELECT sum(CASE WHEN o.status = 'held' THEN o.paid_held ELSE o.charged END) FROM core.operation o
                 WHERE o.account_id = m.team_id AND o.actor_id = m.account_id AND o.status IN ('held', 'charged')
                   AND o.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::bigint AS spent
         FROM core.team_member m LEFT JOIN public.\"user\" u ON u.id = m.account_id
         WHERE m.team_id = $1 AND m.removed_at IS NULL ORDER BY m.joined_at, m.account_id"
    );
    let everyone = rules::may(place.role, Act::Control);
    let mut members = Vec::new();
    let mut mine = None;
    for row in sqlx::query(&sql).bind(id).fetch_all(&teams.db).await? {
        let who: Uuid = row.get("account_id");
        if who == place.who {
            mine = row.get::<Option<i64>, _>("monthly_limit");
        }
        if everyone {
            members.push(json!({"id": who, "name": row.get::<String, _>("name"),
                "spent": row.get::<i64, _>("spent"), "limit": row.get::<Option<i64>, _>("monthly_limit")}));
        }
    }
    Ok(Json(json!({
        "balance": balance,
        "spent": spent.get::<i64, _>("everyone"),
        "limit": limit,
        "mine": {"spent": spent.get::<i64, _>("one"), "limit": mine},
        "fellow": {"spent": fellow.get::<i64, _>("one"), "limit": fellow_limit},
        "members": members,
    })))
}

#[derive(Deserialize)]
struct Gift {
    amount: i64,
    key: String,
}

/// Moves a member's own paid credit to the team, once per key.
async fn gift(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(gift): Json<Gift>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, id).await?;
    if !(1..=MAX_GIFT).contains(&gift.amount) {
        return Err(bad("Add between 1 and 1000000"));
    }
    if gift.key.is_empty() || gift.key.len() > 100 {
        return Err(bad("The key is not valid"));
    }
    let mut tx = teams.db.begin().await?;
    // The person's wallet first, then the team's: every gift takes them in this order.
    let fresh = tara_wallet::charge_in(&mut tx, place.who, gift.amount, &format!("team-gift:{}", gift.key), "team_gift").await?;
    if fresh {
        let key = format!("team-gift:{}:{}", place.who, gift.key);
        tara_wallet::grant_in(&mut tx, id, gift.amount, &key, "team_gift").await?;
        event(&mut tx, id, Some(place.who), "credit", json!({"amount": gift.amount})).await?;
    }
    tx.commit().await?;
    if fresh {
        ping(&teams.db, &teams.realtime, id, "credit").await;
    }
    Ok(Json(json!({"balance": tara_wallet::balance(&teams.db, id).await?.paid})))
}

#[derive(Deserialize)]
struct Limit {
    // A `Value`, so that leaving it out is refused rather than read as "no limit".
    limit: Value,
}

impl Limit {
    fn read(&self) -> Result<Option<i64>> {
        match &self.limit {
            Value::Null => Ok(None),
            value => value
                .as_i64()
                .filter(|limit| *limit >= 0)
                .map(Some)
                .ok_or_else(|| bad("A limit is a whole number, 0 or more, or none")),
        }
    }
}

async fn team_limit(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Limit>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Control)?;
    let limit = body.read()?;
    let mut tx = teams.db.begin().await?;
    if !rules::may(locked(&mut tx, id, place.who).await?, Act::Control) {
        return Err(refused());
    }
    sqlx::query("UPDATE core.team SET monthly_limit = $2 WHERE id = $1")
        .bind(id)
        .bind(limit)
        .execute(&mut *tx)
        .await?;
    event(&mut tx, id, Some(place.who), "team_limit", json!({"limit": limit})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "credit").await;
    Ok(StatusCode::NO_CONTENT)
}

/// What the shared Fellow may spend by itself in a month. A member talking to it spends as themselves.
async fn fellow_limit(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Limit>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Control)?;
    let limit = body.read()?;
    let mut tx = teams.db.begin().await?;
    if !rules::may(locked(&mut tx, id, place.who).await?, Act::Control) {
        return Err(refused());
    }
    sqlx::query("UPDATE core.team SET fellow_limit = $2 WHERE id = $1")
        .bind(id)
        .bind(limit)
        .execute(&mut *tx)
        .await?;
    event(&mut tx, id, Some(place.who), "fellow_limit", json!({"limit": limit})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "credit").await;
    Ok(StatusCode::NO_CONTENT)
}

fn refused() -> Error {
    Error(StatusCode::FORBIDDEN, "Only the team's owner or an admin can do this".into())
}

async fn member_limit(State(teams): State<Teams>, headers: HeaderMap, Path((id, account)): Path<(Uuid, Uuid)>, Json(body): Json<Limit>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Control)?;
    let limit = body.read()?;
    let mut tx = teams.db.begin().await?;
    let mine = locked(&mut tx, id, place.who).await?;
    if !rules::may(mine, Act::Control) {
        return Err(refused());
    }
    let theirs = role_of(&mut tx, id, account)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such member".into()))?;
    if !rules::may_limit(mine, theirs) {
        return Err(Error(StatusCode::FORBIDDEN, "You cannot set this person's limit".into()));
    }
    sqlx::query("UPDATE core.team_member SET monthly_limit = $3 WHERE team_id = $1 AND account_id = $2")
        .bind(id)
        .bind(account)
        .bind(limit)
        .execute(&mut *tx)
        .await?;
    let name = name_of(&mut tx, account).await?;
    event(&mut tx, id, Some(place.who), "member_limit", json!({"name": name, "limit": limit})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "credit").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn controls(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Controls>> {
    Ok(Json(teams.stand(&headers, id).await?.controls))
}

async fn set_controls(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Value>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Control)?;
    // The whole set, so one left out is not quietly put back to its default.
    if Controls::default().rows().iter().any(|(control, _)| body.get(control).is_none()) {
        return Err(bad("Send all of the controls"));
    }
    let new: Controls = serde_json::from_value(body).map_err(|_| bad("Those controls are not valid"))?;
    new.check()?;
    let mut tx = teams.db.begin().await?;
    if !rules::may(locked(&mut tx, id, place.who).await?, Act::Control) {
        return Err(refused());
    }
    let saved: Vec<(String, Value)> = sqlx::query_as("SELECT control, value FROM core.team_control WHERE team_id = $1")
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
    let mut changed = false;
    for ((control, value), (_, default)) in new.rows().into_iter().zip(Controls::default().rows()) {
        let old = saved.iter().find(|(name, _)| name == control).map_or(default, |(_, value)| value.clone());
        if old == value {
            continue;
        }
        changed = true;
        sqlx::query(
            "INSERT INTO core.team_control (team_id, control, value, changed_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (team_id, control) DO UPDATE SET value = EXCLUDED.value, changed_by = EXCLUDED.changed_by, changed_at = now()",
        )
        .bind(id)
        .bind(control)
        .bind(&value)
        .bind(place.who)
        .execute(&mut *tx)
        .await?;
        event(&mut tx, id, Some(place.who), "control", json!({"control": control, "value": value})).await?;
    }
    tx.commit().await?;
    if changed {
        ping(&teams.db, &teams.realtime, id, "controls").await;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Before {
    before: Option<i64>,
}

async fn activity(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Query(query): Query<Before>) -> Result<Json<Value>> {
    teams.stand(&headers, id).await?.need(Act::Control)?;
    let sql = format!(
        "SELECT e.id, CASE WHEN e.actor_id IS NULL THEN NULL ELSE {NAME} END AS by_name, e.kind, e.detail, {} AS at
         FROM core.team_event e LEFT JOIN public.\"user\" u ON u.id = e.actor_id
         WHERE e.team_id = $1 AND ($2::bigint IS NULL OR e.id < $2) ORDER BY e.id DESC LIMIT 51",
        iso("e.created_at")
    );
    let rows = sqlx::query(&sql).bind(id).bind(query.before).fetch_all(&teams.db).await?;
    let events: Vec<Value> = rows
        .iter()
        .take(PAGE)
        .map(|row| {
            json!({"id": row.get::<i64, _>("id"), "by": row.get::<Option<String>, _>("by_name"),
                "kind": row.get::<String, _>("kind"), "detail": row.get::<Value, _>("detail"), "at": row.get::<String, _>("at")})
        })
        .collect();
    Ok(Json(json!({"events": events, "more": rows.len() > PAGE})))
}

/// Raises the credit notices after `who` spent in `team`: cheap when there is nothing to say, so it is safe after
/// every reply. A notice that cannot be written is only logged.
pub async fn after_spend(teams_db: &PgPool, realtime: &Realtime, team: Uuid, who: Uuid) {
    match notify(teams_db, team, who).await {
        Ok(told) if !told.is_empty() => realtime.ping(told, json!({"kind": "team", "team": team, "what": "credit"})),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error.1, "a team credit notice was not raised"),
    }
}

async fn notify(db: &PgPool, team: Uuid, who: Uuid) -> Result<Vec<Uuid>> {
    // One look decides whether there is anything to do.
    let row = sqlx::query(
        "SELECT coalesce((SELECT paid FROM core.wallet WHERE account_id = t.id), 0) < $3 AS low, m.monthly_limit
         FROM core.team t LEFT JOIN core.team_member m ON m.team_id = t.id AND m.account_id = $2 AND m.removed_at IS NULL
         WHERE t.id = $1 AND t.closed_at IS NULL",
    )
    .bind(team)
    .bind(who)
    .bind(LOW)
    .fetch_optional(db)
    .await?;
    let Some(row) = row else { return Ok(Vec::new()) };
    let low: bool = row.get("low");
    // 80% of their own limit. A limit of 0 is "may not spend", not something to run near.
    let near = match row.get::<Option<i64>, _>("monthly_limit").filter(|limit| *limit > 0) {
        Some(limit) => {
            let spent = sqlx::query(tara_wallet::TEAM_SPENT_SQL).bind(team).bind(who).fetch_one(db).await?;
            i128::from(spent.get::<i64, _>("one")) * 5 >= i128::from(limit) * 4
        }
        None => false,
    };
    if !low && !near {
        return Ok(Vec::new());
    }
    let mut told = Vec::new();
    let mut tx = db.begin().await?;
    // Many replies can end at once: one at a time per team, so nobody is told twice.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 714702))")
        .bind(team)
        .execute(&mut *tx)
        .await?;
    if low {
        told = sqlx::query_scalar(
            "INSERT INTO core.team_notice (account_id, team_id, kind)
             SELECT m.account_id, $1, 'credit_low' FROM core.team_member m
             WHERE m.team_id = $1 AND m.removed_at IS NULL AND m.role IN ('owner', 'admin')
               AND NOT EXISTS (SELECT 1 FROM core.team_notice n WHERE n.account_id = m.account_id AND n.team_id = $1
                   AND n.kind = 'credit_low' AND n.created_at > now() - interval '1 day')
             RETURNING account_id",
        )
        .bind(team)
        .fetch_all(&mut *tx)
        .await?;
    }
    if near {
        let added = sqlx::query(
            "INSERT INTO core.team_notice (account_id, team_id, kind)
             SELECT $2, $1, 'limit_near' WHERE NOT EXISTS (SELECT 1 FROM core.team_notice n WHERE n.account_id = $2 AND n.team_id = $1
                 AND n.kind = 'limit_near' AND n.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')",
        )
        .bind(team)
        .bind(who)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if added > 0 && !told.contains(&who) {
            told.push(who);
        }
    }
    tx.commit().await?;
    Ok(told)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn count(db: &PgPool, who: Uuid, kind: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM core.team_notice WHERE account_id = $1 AND kind = $2")
            .bind(who)
            .bind(kind)
            .fetch_one(db)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn low_credit_is_told_once_a_day_and_a_near_limit_once_a_month() {
        let Some(db) = tara_db::testing::fresh_pool().await else { return };
        let [team, owner, admin, member] = std::array::from_fn(|_| Uuid::new_v4());
        for id in [team, owner, admin, member] {
            sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(&db).await.unwrap();
        }
        sqlx::query("INSERT INTO core.team (id, name, colour, created_by) VALUES ($1, 'T', 'blue', $2)")
            .bind(team)
            .bind(owner)
            .execute(&db)
            .await
            .unwrap();
        for (who, role, limit) in [(owner, "owner", None), (admin, "admin", None), (member, "member", Some(100_i64))] {
            sqlx::query("INSERT INTO core.team_member (team_id, account_id, role, monthly_limit) VALUES ($1, $2, $3, $4)")
                .bind(team)
                .bind(who)
                .bind(role)
                .bind(limit)
                .execute(&db)
                .await
                .unwrap();
        }
        let live = Realtime::off();
        tara_wallet::grant(&db, team, 2_000, "g", "test").await.unwrap();
        tara_wallet::hold_as(&db, team, Some(member), "a", "ai", 79, false, None).await.unwrap();
        after_spend(&db, &live, team, member).await;
        assert_eq!((count(&db, owner, "credit_low").await, count(&db, member, "limit_near").await), (0, 0));
        tara_wallet::hold_as(&db, team, Some(member), "b", "ai", 1, false, None).await.unwrap();
        let both = tokio::join!(after_spend(&db, &live, team, member), after_spend(&db, &live, team, member));
        assert_eq!(both, ((), ()));
        assert_eq!(count(&db, member, "limit_near").await, 1);
        assert_eq!(count(&db, owner, "credit_low").await, 0);
        tara_wallet::hold_as(&db, team, Some(owner), "c", "ai", 1_000, false, None).await.unwrap();
        for _ in 0..3 {
            after_spend(&db, &live, team, owner).await;
        }
        assert_eq!((count(&db, owner, "credit_low").await, count(&db, admin, "credit_low").await), (1, 1));
        assert_eq!(count(&db, member, "credit_low").await, 0);
        assert_eq!(count(&db, owner, "limit_near").await, 0);
        // A day later it is said again; in the same month the limit is not.
        sqlx::query("UPDATE core.team_notice SET created_at = created_at - interval '2 days' WHERE kind = 'credit_low'")
            .execute(&db)
            .await
            .unwrap();
        after_spend(&db, &live, team, member).await;
        assert_eq!(count(&db, owner, "credit_low").await, 2);
        assert_eq!(count(&db, member, "limit_near").await, 1);
    }
}
