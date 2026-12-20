//! The clock. Every few seconds each core copy claims the tasks that are due (`SKIP LOCKED`, so two copies never
//! take the same one) and sends each a message in its fellow's own chat. A fellow does one run at a time: a task that
//! comes due while the last run is still going waits for it. The fellow's daily cap covers all its tasks, and three
//! failed runs in a row pause the fellow.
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

/// Handles every task due at `now`; returns how many runs were started.
pub async fn tick(db: &PgPool, now: DateTime<Utc>) -> tara_db::Result<usize> {
    let mut started = 0;
    let mut tx = db.begin().await?;
    let due = sqlx::query(
        "SELECT t.id, t.fellow_id, t.brief, t.schedule, t.anchor, t.runs, t.next_run_at
         FROM core.fellow_task t JOIN core.fellow f ON f.id = t.fellow_id
         WHERE t.enabled AND f.enabled AND t.next_run_at <= $1 ORDER BY t.next_run_at LIMIT $2 FOR UPDATE OF t, f SKIP LOCKED",
    )
    .bind(now)
    .bind(BATCH)
    .fetch_all(&mut *tx)
    .await?;
    for t in due {
        let (task, id): (Uuid, Uuid) = (t.get("id"), t.get("fellow_id"));
        let (runs, planned): (i32, DateTime<Utc>) = (t.get("runs"), t.get("next_run_at"));
        let Ok(schedule) = serde_json::from_value::<Schedule>(t.get("schedule")) else {
            sqlx::query("UPDATE core.fellow_task SET enabled = false, paused_reason = 'The schedule could not be read', next_run_at = NULL WHERE id = $1")
                .bind(task)
                .execute(&mut *tx)
                .await?;
            continue;
        };
        // The fellow's own state is read again for each task: an earlier task in this batch may have run.
        let f = sqlx::query("SELECT account_id, name, model, max_per_day, day, day_runs, failures, last_turn, enabled FROM core.fellow WHERE id = $1")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        if !f.get::<bool, _>("enabled") {
            continue;
        }
        let mut failures: i32 = f.get("failures");
        let mut busy = false;
        let mut spent = false;
        // How the last run ended decides whether this one may start.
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
            sqlx::query(
                "UPDATE core.fellow SET failures = $2, last_turn = NULL, enabled = false, paused_reason = 'Its last 3 runs failed, which is often no credit left', updated_at = now() WHERE id = $1",
            )
            .bind(id)
            .bind(failures)
            .execute(&mut *tx)
            .await?;
            continue;
        }
        if busy {
            // Wait for the run in progress; the task stays due and is looked at again in a few seconds.
            continue;
        }
        let due = schedule.resolve(planned, now, t.get("anchor"));
        let today = now.date_naive();
        let day_runs = if f.get::<chrono::NaiveDate, _>("day") == today {
            f.get::<i32, _>("day_runs")
        } else {
            0
        };
        let over = day_runs >= f.get::<i32, _>("max_per_day");
        let turn = Uuid::new_v4();
        let mut ran = false;
        if due.fire && !over {
            let text = format!(
                "[Scheduled run of your fellow \"{}\", started by the clock, not by a person. Anything you post is from an AI. Nobody can answer questions in this run. Task run number {}.]\n\n{}",
                f.get::<String, _>("name"),
                runs + 1,
                t.get::<String, _>("brief")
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
            if let Err(error) = send_message(db, f.get("account_id"), id, turn, &sent).await {
                tracing::warn!(error = %error.1, "fellow run could not start");
                failures += 1;
            } else {
                started += 1;
                ran = true;
            }
        }
        let finished = due.next.is_none() || (ran && schedule.max_runs.is_some_and(|max| runs + 1 >= max as i32));
        sqlx::query(
            "UPDATE core.fellow_task SET next_run_at = CASE WHEN $2 THEN NULL ELSE $3 END, enabled = NOT $2,
                 paused_reason = CASE WHEN $2 THEN 'Finished its schedule' ELSE paused_reason END,
                 runs = runs + $4, last_run_at = CASE WHEN $4 = 1 THEN $5 ELSE last_run_at END
             WHERE id = $1",
        )
        .bind(task)
        .bind(finished)
        .bind(due.next)
        .bind(i32::from(ran))
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE core.fellow SET runs = runs + $2, day = $3, day_runs = $4, failures = $5,
                 last_turn = CASE WHEN $6 THEN $7 WHEN $8 THEN NULL ELSE last_turn END, last_run_at = CASE WHEN $6 THEN $9 ELSE last_run_at END,
                 updated_at = now()
             WHERE id = $1",
        )
        .bind(id)
        .bind(i32::from(ran))
        .bind(today)
        .bind(day_runs + i32::from(ran))
        .bind(failures)
        .bind(ran)
        .bind(turn)
        .bind(spent)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(started)
}
