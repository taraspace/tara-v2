//! What HQ staff do with Tara Ads: check a creator's payment profile and pay payouts. Called inside a
//! transaction by HQ, which writes the audit row; nothing here is reachable by a member.
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::rules::{self, MICRO};
use crate::{AT, duplicate, missing};

pub struct Decided {
    pub account: Uuid,
    pub before: Value,
    pub after: Value,
}

fn note(value: &str, name: &str, min: usize) -> Result<String> {
    let value = value.trim();
    let count = value.chars().count();
    if count < min || count > 500 {
        return Err(bad(&format!("{name} must be {min} to 500 characters")));
    }
    Ok(value.to_string())
}

/// What staff see: profiles waiting, payouts waiting and recently paid, and totals.
pub async fn overview(db: &PgPool) -> Result<Value> {
    let profiles = sqlx::query(&format!(
        "SELECT c.account_id, c.method, c.holder, c.details, c.earned_micro, c.paid_micro, to_char(c.updated_at AT TIME ZONE 'UTC', {AT}) AS at, a.email
         FROM core.ad_creator c JOIN public.\"user\" a ON a.id = c.account_id WHERE c.status = 'pending' ORDER BY c.updated_at LIMIT 100"
    ))
    .fetch_all(db)
    .await?;
    let payouts = sqlx::query(&format!(
        "SELECT p.id, p.account_id, p.amount, p.method, p.holder, p.details, p.status, p.reference, p.note,
                to_char(p.created_at AT TIME ZONE 'UTC', {AT}) AS at, a.email
         FROM core.ad_payout p JOIN public.\"user\" a ON a.id = p.account_id
         WHERE p.status = 'pending' OR p.reviewed_at > now() - interval '30 days' ORDER BY (p.status = 'pending') DESC, p.created_at DESC LIMIT 100"
    ))
    .fetch_all(db)
    .await?;
    let totals = sqlx::query(
        "SELECT (SELECT coalesce(sum(spent_micro), 0) FROM core.ad_campaign)::bigint AS spent,
                (SELECT coalesce(sum(earned_micro), 0) FROM core.ad_creator)::bigint AS earned,
                (SELECT coalesce(sum(paid_micro), 0) FROM core.ad_creator)::bigint AS paid,
                (SELECT coalesce(sum(held_micro), 0) FROM core.ad_creator)::bigint AS held",
    )
    .fetch_one(db)
    .await?;
    Ok(json!({
        "profiles": profiles.iter().map(|r| json!({
            "account": r.get::<Uuid, _>("account_id"), "email": r.get::<String, _>("email"), "method": r.get::<String, _>("method"),
            "holder": r.get::<String, _>("holder"), "details": r.get::<String, _>("details"), "earned": r.get::<i64, _>("earned_micro") / MICRO,
            "paid": r.get::<i64, _>("paid_micro") / MICRO, "at": r.get::<String, _>("at"),
        })).collect::<Vec<_>>(),
        "payouts": payouts.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id"), "account": r.get::<Uuid, _>("account_id"), "email": r.get::<String, _>("email"),
            "amount": r.get::<i64, _>("amount"), "method": r.get::<String, _>("method"), "holder": r.get::<String, _>("holder"),
            "details": r.get::<String, _>("details"), "status": r.get::<String, _>("status"), "reference": r.get::<String, _>("reference"),
            "note": r.get::<String, _>("note"), "at": r.get::<String, _>("at"),
        })).collect::<Vec<_>>(),
        "spent": totals.get::<i64, _>("spent") / MICRO, "earned": totals.get::<i64, _>("earned") / MICRO,
        "paid": totals.get::<i64, _>("paid") / MICRO, "held": totals.get::<i64, _>("held") / MICRO,
    }))
}

/// Approves or rejects a creator's payment profile (a rejection needs a note saying why).
pub async fn review_profile(tx: &mut Transaction<'_, Postgres>, account: Uuid, approve: bool, text: &str, by: Uuid) -> Result<Decided> {
    let text = note(text, "Note", if approve { 0 } else { 5 })?;
    let row = sqlx::query("SELECT status, method FROM core.ad_creator WHERE account_id = $1 FOR UPDATE")
        .bind(account)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| missing("payment profile"))?;
    let before: String = row.get("status");
    if before != "pending" {
        return Err(bad("That profile is not waiting for a check"));
    }
    let after = if approve { "approved" } else { "rejected" };
    sqlx::query("UPDATE core.ad_creator SET status = $2, note = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now() WHERE account_id = $1")
        .bind(account)
        .bind(after)
        .bind(&text)
        .bind(by)
        .execute(&mut **tx)
        .await?;
    Ok(Decided {
        account,
        before: json!({"status": before}),
        after: json!({"status": after}),
    })
}

/// Marks a payout paid (the transfer was made off-site; `reference` names it and pays one payout only) or
/// rejects it, which gives the held earnings back to the creator.
pub async fn review_payout(tx: &mut Transaction<'_, Postgres>, id: Uuid, paid: bool, reference: &str, text: &str, by: Uuid) -> Result<Decided> {
    let text = note(text, "Note", if paid { 0 } else { 5 })?;
    let reference = if paid { rules::line(reference, "Reference", 3, 200)? } else { String::new() };
    let row = sqlx::query("SELECT account_id, amount, status FROM core.ad_payout WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| missing("payout"))?;
    let (account, amount): (Uuid, i64) = (row.get("account_id"), row.get("amount"));
    let before: String = row.get("status");
    if before != "pending" {
        return Err(bad("That payout is not waiting"));
    }
    let after = if paid { "paid" } else { "rejected" };
    sqlx::query("UPDATE core.ad_payout SET status = $2, reference = $3, note = $4, reviewed_by = $5, reviewed_at = now() WHERE id = $1")
        .bind(id)
        .bind(after)
        .bind(&reference)
        .bind(&text)
        .bind(by)
        .execute(&mut **tx)
        .await
        .map_err(duplicate)?;
    // The held amount leaves "held" either way: into "paid" when sent, back to available when rejected.
    sqlx::query("UPDATE core.ad_creator SET held_micro = held_micro - $2, paid_micro = paid_micro + $3, updated_at = now() WHERE account_id = $1")
        .bind(account)
        .bind(amount * MICRO)
        .bind(if paid { amount * MICRO } else { 0 })
        .execute(&mut **tx)
        .await?;
    Ok(Decided {
        account,
        before: json!({"status": before, "amount": amount}),
        after: json!({"status": after, "amount": amount}),
    })
}
