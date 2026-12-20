//! The clock. Every few seconds each core copy claims the fellows that are due (`SKIP LOCKED`, so two copies never
//! take the same one) and sends each a message in its own chat. A run is never started on top of the last one, a
//! fellow past its daily cap waits, and three failed runs in a row pause it.
use std::time::Duration;

use chrono::{DateTime, Utc};
use sqlx::{PgPool, Row as _};
use tara_chat::{Sent, send_message};
use uuid::Uuid;

use crate::{MAX_FAILURES, schedule::Schedule};

const EVERY: Duration = Duration::from_secs(5);
const BATCH: i64 = 25;

pub async fn watch(db: PgPool) {
    loop {
        if let Err(error) = tick(&db, Utc::now()).await {
            tracing::warn!(error = %error.1, "fellow watch failed");
        }
        tokio::time::sleep(EVERY).await;
    }
}

/// Handles every fellow due at `now`; returns how many runs were started.
pub async fn tick(db: &PgPool, now: DateTime<Utc>) -> tara_db::Result<usize> {
    let mut started = 0;
    let mut tx = db.begin().await?;
    let due = sqlx::query(
        "SELECT id, account_id, name, brief, model, schedule, anchor, runs, max_per_day, day, day_runs, failures, last_turn, next_run_at
         FROM core.fellow WHERE enabled AND next_run_at <= $1 ORDER BY next_run_at LIMIT $2 FOR UPDATE SKIP LOCKED",
    )
    .bind(now)
    .bind(BATCH)
    .fetch_all(&mut *tx)
    .await?;
    for f in due {
        let id: Uuid = f.get("id");
        let (account, runs): (Uuid, i32) = (f.get("account_id"), f.get("runs"));
        let planned: DateTime<Utc> = f.get("next_run_at");
        let Ok(schedule) = serde_json::from_value::<Schedule>(f.get("schedule")) else {
            pause(&mut tx, id, "The schedule could not be read").await?;
            continue;
        };
        // How the last run ended decides whether this one may start.
        let mut failures: i32 = f.get("failures");
        let mut busy = false;
        let mut spent = false;
        if let Some(last) = f.get::<Option<Uuid>, _>("last_turn") {
            let status: Option<String> = sqlx::query_scalar("SELECT status FROM core.turn WHERE id = $1")
                .bind(last)
                .fetch_optional(&mut *tx)
                .await?;
            match status.as_deref() {
                Some("queued" | "running" | "waiting") => busy = true,
                Some("failed") => {
                    failures += 1;
                    spent = true;
                }
                _ => failures = 0,
            }
        }
        if failures >= MAX_FAILURES {
            sqlx::query("UPDATE core.fellow SET failures = $2, last_turn = NULL WHERE id = $1")
                .bind(id)
                .bind(failures)
                .execute(&mut *tx)
                .await?;
            pause(&mut tx, id, "Its last 3 runs failed, which is often no credit left").await?;
            continue;
        }
        let due = schedule.resolve(planned, now, f.get("anchor"));
        let today = now.date_naive();
        let day_runs = if f.get::<chrono::NaiveDate, _>("day") == today {
            f.get::<i32, _>("day_runs")
        } else {
            0
        };
        let over = day_runs >= f.get::<i32, _>("max_per_day");
        let fire = due.fire && !busy && !over;
        let turn = Uuid::new_v4();
        let mut ran = false;
        if fire {
            let text = format!(
                "[Scheduled run {} of your fellow \"{}\", started by the clock, not by a person. Anything you post is from an AI. Nobody can answer questions in this run.]\n\n{}",
                runs + 1,
                f.get::<String, _>("name"),
                f.get::<String, _>("brief")
            );
            let model: String = f.get("model");
            let sent = Sent {
                model: &model,
                effort: None,
                text: &text,
                can_ask: false,
                images: &[],
                device: None,
                genius: false,
            };
            if let Err(error) = send_message(db, account, id, turn, &sent).await {
                tracing::warn!(error = %error.1, "fellow run could not start");
                failures += 1;
            } else {
                started += 1;
                ran = true;
            }
        }
        let finished = due.next.is_none() || (ran && schedule.max_runs.is_some_and(|max| runs + 1 >= max as i32));
        sqlx::query(
            "UPDATE core.fellow SET next_run_at = CASE WHEN $2 THEN NULL ELSE $3 END, enabled = enabled AND NOT $2,
                 paused_reason = CASE WHEN $2 THEN 'Finished its schedule' ELSE paused_reason END,
                 runs = runs + $4, day = $5, day_runs = $6, failures = $7,
                 last_turn = CASE WHEN $8 THEN $9 WHEN $11 THEN NULL ELSE last_turn END, last_run_at = CASE WHEN $8 THEN $1 ELSE last_run_at END,
                 updated_at = now()
             WHERE id = $10",
        )
        .bind(now)
        .bind(finished)
        .bind(due.next)
        .bind(i32::from(ran))
        .bind(today)
        .bind(day_runs + i32::from(ran))
        .bind(failures)
        .bind(ran)
        .bind(turn)
        .bind(id)
        .bind(spent)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(started)
}

async fn pause(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: Uuid, why: &str) -> tara_db::Result<()> {
    sqlx::query("UPDATE core.fellow SET enabled = false, paused_reason = $2, next_run_at = NULL, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(why)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
