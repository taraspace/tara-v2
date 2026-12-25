//! Usage over a window: what the models were asked and cost, and where credit came from and went.
//! Who the people are is shown only to staff who may see accounts; the credit part only to those who may see money.
use axum::{
    Json,
    extract::{Extension, Query, State},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::Row;
use tara_db::Result;

use crate::{
    Hq,
    access::{Permission, Staff},
};

/// Paid credit that moved for work finished in the window, one row per ledger entry. A hold and what came back of it
/// belong to one operation, so they sum to what was really charged; work still running is left out. `fresh` is
/// credit that is new to people: bought, granted or redeemed, less what a promotion took back. A refund paid as a grant
/// is spending undone, not new credit, and a gift to a team only moves credit, so it is neither.
const MOVED: &str = "SELECT l.account_id, l.delta,
        (o.status = 'granted' AND right(o.kind, 7) <> '_refund' AND o.kind <> 'recs') OR o.kind = 'promotion_end' AS fresh
    FROM core.operation o JOIN core.ledger l ON l.operation_id = o.id
    WHERE l.pool = 'paid' AND o.status <> 'held' AND o.kind <> 'team_gift' AND o.created_at > now() - make_interval(days => $1)";

#[derive(Deserialize)]
pub struct Window {
    days: Option<i32>,
}

pub async fn usage(State(hq): State<Hq>, Extension(staff): Extension<Staff>, Query(window): Query<Window>) -> Result<Json<Value>> {
    let days = window.days.unwrap_or(7).clamp(1, 90);
    let named = staff.allows(Permission::SeeAccounts);
    let mut out = Map::new();
    out.insert("days".into(), json!(days));

    let total = sqlx::query(
        "SELECT count(*) AS requests, count(DISTINCT account_id) AS people,
                count(*) FILTER (WHERE status >= 400 OR error IS NOT NULL) AS failed,
                coalesce(sum(input_tokens), 0)::bigint AS input, coalesce(sum(output_tokens), 0)::bigint AS output,
                coalesce(sum(reasoning_tokens), 0)::bigint AS reasoning, coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE created_at > now() - make_interval(days => $1)",
    )
    .bind(days)
    .fetch_one(&hq.db)
    .await?;
    out.insert(
        "ai".into(),
        json!({
            "requests": total.get::<i64, _>("requests"), "people": total.get::<i64, _>("people"),
            "failed": total.get::<i64, _>("failed"), "input_tokens": total.get::<i64, _>("input"),
            "output_tokens": total.get::<i64, _>("output"), "reasoning_tokens": total.get::<i64, _>("reasoning"),
            "cost": total.get::<i64, _>("cost"),
        }),
    );

    let daily = sqlx::query(
        "SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*) AS requests,
                count(DISTINCT account_id) AS people, coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE created_at > now() - make_interval(days => $1)
         GROUP BY 1 ORDER BY 1",
    )
    .bind(days)
    .fetch_all(&hq.db)
    .await?;
    out.insert(
        "daily".into(),
        Value::Array(
            daily
                .iter()
                .map(|r| json!({ "day": r.get::<String, _>("day"), "requests": r.get::<i64, _>("requests"), "people": r.get::<i64, _>("people"), "cost": r.get::<i64, _>("cost") }))
                .collect(),
        ),
    );

    let models = sqlx::query(
        "SELECT model, source, count(*) AS requests, count(DISTINCT account_id) AS people,
                coalesce(sum(input_tokens), 0)::bigint AS input, coalesce(sum(output_tokens), 0)::bigint AS output,
                coalesce(sum(cost), 0)::bigint AS cost
         FROM core.generation WHERE created_at > now() - make_interval(days => $1)
         GROUP BY 1, 2 ORDER BY cost DESC, requests DESC LIMIT 100",
    )
    .bind(days)
    .fetch_all(&hq.db)
    .await?;
    out.insert(
        "models".into(),
        Value::Array(
            models
                .iter()
                .map(|r| {
                    json!({
                        "model": r.get::<String, _>("model"), "source": r.get::<String, _>("source"),
                        "requests": r.get::<i64, _>("requests"), "people": r.get::<i64, _>("people"),
                        "input_tokens": r.get::<i64, _>("input"), "output_tokens": r.get::<i64, _>("output"),
                        "cost": r.get::<i64, _>("cost"),
                    })
                })
                .collect(),
        ),
    );

    let people = sqlx::query(
        "SELECT g.account_id::text AS id, u.name, u.email, count(*) AS requests,
                coalesce(sum(g.input_tokens), 0)::bigint + coalesce(sum(g.output_tokens), 0)::bigint AS tokens,
                coalesce(sum(g.cost), 0)::bigint AS cost
         FROM core.generation g LEFT JOIN public.\"user\" u ON u.id = g.account_id
         WHERE g.created_at > now() - make_interval(days => $1)
         GROUP BY 1, 2, 3 ORDER BY cost DESC, requests DESC LIMIT 25",
    )
    .bind(days)
    .fetch_all(&hq.db)
    .await?;
    out.insert(
        "top_ai".into(),
        Value::Array(
            people
                .iter()
                .map(|r| {
                    person(
                        r,
                        named,
                        json!({ "requests": r.get::<i64, _>("requests"), "tokens": r.get::<i64, _>("tokens"), "cost": r.get::<i64, _>("cost") }),
                    )
                })
                .collect(),
        ),
    );

    if staff.allows(Permission::SeeMoneyLog) {
        let kinds = sqlx::query(
            "SELECT kind, status, count(*) AS operations, count(DISTINCT account_id) AS people,
                    coalesce(sum(charged), 0)::bigint AS charged
             FROM core.operation WHERE created_at > now() - make_interval(days => $1)
             GROUP BY 1, 2 ORDER BY charged DESC, operations DESC",
        )
        .bind(days)
        .fetch_all(&hq.db)
        .await?;
        let ledger = sqlx::query(&format!(
            "SELECT coalesce(sum(delta) FILTER (WHERE fresh), 0)::bigint AS added,
                    coalesce(-sum(delta) FILTER (WHERE NOT fresh), 0)::bigint AS spent
             FROM ({MOVED}) moved"
        ))
        .bind(days)
        .fetch_one(&hq.db)
        .await?;
        let spenders = sqlx::query(&format!(
            "SELECT m.account_id::text AS id, u.name, u.email, -sum(m.delta)::bigint AS spent,
                    coalesce(w.paid, 0)::bigint AS balance
             FROM ({MOVED}) m LEFT JOIN public.\"user\" u ON u.id = m.account_id
             LEFT JOIN core.wallet w ON w.account_id = m.account_id
             WHERE NOT m.fresh
             GROUP BY 1, 2, 3, w.paid HAVING sum(m.delta) < 0 ORDER BY spent DESC LIMIT 25"
        ))
        .bind(days)
        .fetch_all(&hq.db)
        .await?;
        out.insert(
            "credit".into(),
            json!({
                "added": ledger.get::<i64, _>("added"),
                "spent": ledger.get::<i64, _>("spent"),
                "kinds": kinds.iter().map(|r| json!({
                    "kind": r.get::<String, _>("kind"), "status": r.get::<String, _>("status"),
                    "operations": r.get::<i64, _>("operations"), "people": r.get::<i64, _>("people"), "charged": r.get::<i64, _>("charged"),
                })).collect::<Vec<_>>(),
                "top": spenders.iter().map(|r| person(r, named, json!({ "spent": r.get::<i64, _>("spent"), "balance": r.get::<i64, _>("balance") }))).collect::<Vec<_>>(),
            }),
        );
    }
    Ok(Json(Value::Object(out)))
}

/// A row about one person, with their name only for staff who may see accounts.
fn person(row: &sqlx::postgres::PgRow, named: bool, mut numbers: Value) -> Value {
    let id: String = row.get("id");
    if let Value::Object(map) = &mut numbers {
        map.insert("id".into(), json!(id));
        if named {
            map.insert("name".into(), json!(row.get::<Option<String>, _>("name")));
            map.insert("email".into(), json!(row.get::<Option<String>, _>("email")));
        }
    }
    numbers
}
