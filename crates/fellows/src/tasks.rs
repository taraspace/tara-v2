//! A fellow's tasks: each one thing to do and when (`core.fellow_task`). All of a fellow's tasks run in its one chat,
//! one at a time; the fellow's daily cap and failure count cover them together.
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::Row as _;
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Fellows, MAX_BRIEF, missing, schedule::Schedule};

pub const MAX_TASKS: i64 = 20;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: Uuid,
    pub brief: String,
    pub schedule: serde_json::Value,
    pub enabled: bool,
    pub paused_reason: Option<String>,
    pub next_run_at: Option<DateTime<Utc>>,
    pub runs: i32,
    pub last_run_at: Option<DateTime<Utc>>,
}

pub struct NewTask<'a> {
    pub brief: &'a str,
    pub schedule: Schedule,
}

pub(crate) const SELECT: &str = "SELECT id, fellow_id, brief, schedule, enabled, paused_reason, next_run_at, runs, last_run_at FROM core.fellow_task";

pub(crate) fn row(r: &sqlx::postgres::PgRow) -> Task {
    Task {
        id: r.get("id"),
        brief: r.get("brief"),
        schedule: r.get("schedule"),
        enabled: r.get("enabled"),
        paused_reason: r.get("paused_reason"),
        next_run_at: r.get("next_run_at"),
        runs: r.get("runs"),
        last_run_at: r.get("last_run_at"),
    }
}

pub(crate) fn check(task: &NewTask<'_>, now: DateTime<Utc>) -> Result<(String, Option<DateTime<Utc>>)> {
    let brief = task.brief.trim();
    if brief.is_empty() || brief.chars().count() > MAX_BRIEF || brief.contains('\0') {
        return Err(bad("A task is 1 to 4000 characters"));
    }
    task.schedule.check(now)?;
    Ok((brief.to_string(), task.schedule.next(now, now)))
}

impl Fellows {
    /// Adds a task to the person's own fellow; its first run is the schedule's next time after `now`.
    pub async fn add_task(&self, account: Uuid, fellow: Uuid, new: NewTask<'_>, now: DateTime<Utc>) -> Result<Task> {
        let (brief, next) = check(&new, now)?;
        let mut tx = self.db.begin().await?;
        let owned: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.fellow WHERE account_id = $1 AND id = $2 FOR UPDATE")
            .bind(account)
            .bind(fellow)
            .fetch_optional(&mut *tx)
            .await?;
        if owned.is_none() {
            return Err(missing());
        }
        let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.fellow_task WHERE fellow_id = $1 AND enabled")
            .bind(fellow)
            .fetch_one(&mut *tx)
            .await?;
        if held >= MAX_TASKS {
            return Err(bad("A fellow has 20 tasks at most; stop one first"));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, next_run_at, anchor) VALUES ($1, $2, $3, $4, $5, $6, $7)")
            .bind(id)
            .bind(fellow)
            .bind(account)
            .bind(&brief)
            .bind(serde_json::to_value(&new.schedule).map_err(|_| bad("That schedule could not be saved"))?)
            .bind(next)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        let found = sqlx::query(&format!("{SELECT} WHERE id = $1")).bind(id).fetch_one(&self.db).await?;
        Ok(row(&found))
    }

    /// Stops one task for good; the fellow and its other tasks go on. Nothing is deleted.
    pub async fn stop_task(&self, account: Uuid, task: Uuid) -> Result<Task> {
        let done =
            sqlx::query("UPDATE core.fellow_task SET enabled = false, paused_reason = 'Stopped by you', next_run_at = NULL WHERE account_id = $1 AND id = $2")
                .bind(account)
                .bind(task)
                .execute(&self.db)
                .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        let found = sqlx::query(&format!("{SELECT} WHERE id = $1")).bind(task).fetch_one(&self.db).await?;
        Ok(row(&found))
    }
}
