//! Polar credit orders: what was bought, how much credit was granted and the order log. Read only.
use axum::{
    Json,
    extract::{Extension, State},
};
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::Result;

use crate::{
    Hq,
    access::{Permission, Staff},
};

fn set(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|value| value.trim().to_string()).filter(|value| !value.is_empty())
}

pub async fn view(State(hq): State<Hq>, Extension(staff): Extension<Staff>) -> Result<Json<Value>> {
    let named = staff.allows(Permission::SeeAccounts);
    let totals = sqlx::query(
        "SELECT count(*) AS orders, coalesce(sum(tara_units), 0)::bigint AS tara_units,
                coalesce(sum(amount_cents) FILTER (WHERE lower(currency) = 'usd'), 0)::bigint AS usd_cents,
                count(*) FILTER (WHERE paid_at > now() - interval '30 days') AS orders_30d,
                coalesce(sum(tara_units) FILTER (WHERE paid_at > now() - interval '30 days'), 0)::bigint AS tara_units_30d
         FROM core.polar_order",
    )
    .fetch_one(&hq.db)
    .await?;
    let rows = sqlx::query(
        "SELECT p.order_id::text AS order_id, p.account_id::text AS account, u.name, u.email,
                p.product_id, p.units, p.tara_units, p.amount_cents, p.currency, p.status,
                p.checkout_id::text AS checkout_id,
                to_char(p.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS paid_at,
                to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM core.polar_order p LEFT JOIN public.\"user\" u ON u.id = p.account_id
         ORDER BY p.paid_at DESC, p.created_at DESC LIMIT 200",
    )
    .fetch_all(&hq.db)
    .await?;
    let orders: Vec<Value> = rows
        .iter()
        .map(|row| {
            let mut order = json!({
                "order_id": row.get::<String, _>("order_id"),
                "account": row.get::<String, _>("account"),
                "product_id": row.get::<String, _>("product_id"),
                "units": row.get::<i32, _>("units"),
                "tara_units": row.get::<i64, _>("tara_units"),
                "amount_cents": row.get::<i64, _>("amount_cents"),
                "currency": row.get::<String, _>("currency"),
                "status": row.get::<String, _>("status"),
                "checkout_id": row.get::<Option<String>, _>("checkout_id"),
                "paid_at": row.get::<String, _>("paid_at"),
                "created_at": row.get::<String, _>("created_at"),
            });
            if named && let Value::Object(map) = &mut order {
                map.insert("name".into(), json!(row.get::<Option<String>, _>("name")));
                map.insert("email".into(), json!(row.get::<Option<String>, _>("email")));
            }
            order
        })
        .collect();
    let product = set("POLAR_PRODUCT_ID");
    Ok(Json(json!({
        "configured": {
            "checkout": set("POLAR_ACCESS_TOKEN").is_some() && product.is_some(),
            "webhook": set("POLAR_WEBHOOK_SECRET").is_some() && product.is_some(),
            "product_id": product,
        },
        "totals": {
            "orders": totals.get::<i64, _>("orders"),
            "tara_units": totals.get::<i64, _>("tara_units"),
            "usd_cents": totals.get::<i64, _>("usd_cents"),
            "orders_30d": totals.get::<i64, _>("orders_30d"),
            "tara_units_30d": totals.get::<i64, _>("tara_units_30d"),
        },
        "orders": orders,
    })))
}
