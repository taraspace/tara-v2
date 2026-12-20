//! Fellows: agents that work on schedules. This crate owns `core.fellow` (who a fellow is) and `core.fellow_task`
//! (what it does and when). A run is an ordinary chat turn in the fellow's own chat (the chat has the fellow's id),
//! made by the core on the owner's credit, so billing, queueing and limits are the chat's. A fellow has any number
//! of tasks, each on its own schedule, all in that one chat. Only the owner reads or changes a fellow.
#![forbid(unsafe_code)]

pub mod schedule;
mod tasks;
mod tools;
mod watch;

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tasks::{MAX_TASKS, NewTask, Task};
pub use tools::Spec;
pub use watch::watch;

pub const MAX_NAME: usize = 60;
pub const MAX_BRIEF: usize = 4000;
pub const MAX_FELLOWS: i64 = 10;
pub const DEFAULT_PER_DAY: i32 = 24;
pub const MAX_PER_DAY: i32 = 500;
/// Runs in a row that fail before the fellow pauses itself.
pub const MAX_FAILURES: i32 = 3;

#[derive(Clone)]
pub struct Fellows {
    db: PgPool,
    /// The model a fellow uses when none is named.
    model: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fellow {
    pub id: Uuid,
    pub name: String,
    /// Who it is and how it works, for every task.
    pub brief: String,
    pub model: String,
    pub enabled: bool,
    pub paused_reason: Option<String>,
    /// The soonest of its tasks' next runs; none when paused or nothing is scheduled.
    pub next_run_at: Option<DateTime<Utc>>,
    pub runs: i32,
    pub max_per_day: i32,
    pub last_run_at: Option<DateTime<Utc>>,
    pub tasks: Vec<Task>,
}

pub struct New<'a> {
    pub name: &'a str,
    pub brief: &'a str,
    pub model: Option<&'a str>,
    pub tasks: Vec<NewTask<'a>>,
    pub max_per_day: Option<i32>,
}

pub(crate) fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such fellow".into())
}

impl Fellows {
    pub fn new(db: PgPool, model: impl Into<String>) -> Self {
        Self { db, model: model.into() }
    }

    pub async fn create(&self, account: Uuid, new: New<'_>, now: DateTime<Utc>) -> Result<Fellow> {
        let (name, brief) = (new.name.trim(), new.brief.trim());
        if name.is_empty() || name.chars().count() > MAX_NAME {
            return Err(bad("A fellow's name is 1 to 60 characters"));
        }
        if brief.is_empty() || brief.chars().count() > MAX_BRIEF || brief.contains('\0') {
            return Err(bad("A fellow's brief is 1 to 4000 characters"));
        }
        let per_day = new.max_per_day.unwrap_or(DEFAULT_PER_DAY);
        if !(1..=MAX_PER_DAY).contains(&per_day) {
            return Err(bad("Runs a day is 1 to 500"));
        }
        if new.tasks.len() as i64 > MAX_TASKS {
            return Err(bad("A fellow has 20 tasks at most"));
        }
        let checked = new.tasks.iter().map(|task| tasks::check(task, now)).collect::<Result<Vec<_>>>()?;
        let model = new.model.unwrap_or(&self.model);
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.fellow WHERE account_id = $1")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if held >= MAX_FELLOWS {
            return Err(bad("You have 10 fellows already; pause none, they all count"));
        }
        let id = Uuid::new_v4();
        // `schedule` is the old per-fellow clock: no longer read, kept (as JSON null) until a later release drops it.
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, anchor, max_per_day)
             VALUES ($1, $2, $3, $4, $5, 'null'::jsonb, $6, $7)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(brief)
        .bind(model)
        .bind(now)
        .bind(per_day)
        .execute(&mut *tx)
        .await?;
        for (task, (text, next)) in new.tasks.iter().zip(checked) {
            sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, next_run_at, anchor) VALUES ($1, $2, $3, $4, $5, $6, $7)")
                .bind(Uuid::new_v4())
                .bind(id)
                .bind(account)
                .bind(text)
                .bind(serde_json::to_value(&task.schedule).map_err(|_| bad("That schedule could not be saved"))?)
                .bind(next)
                .bind(now)
                .execute(&mut *tx)
                .await?;
        }
        // Its chat is the fellow's id, made now so the person can open it before the first run.
        sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING")
            .bind(id)
            .bind(account)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.read(account, id).await
    }

    pub async fn list(&self, account: Uuid) -> Result<Vec<Fellow>> {
        let rows = sqlx::query(&format!("{SELECT} WHERE account_id = $1 ORDER BY created_at DESC"))
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        let mut tasks = sqlx::query(&format!("{} WHERE account_id = $1 ORDER BY created_at", tasks::SELECT))
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        Ok(rows
            .iter()
            .map(|r| {
                let id: Uuid = r.get("id");
                let (mine, rest): (Vec<_>, Vec<_>) = tasks.drain(..).partition(|t| t.get::<Uuid, _>("fellow_id") == id);
                tasks = rest;
                row(r, mine.iter().map(tasks::row).collect())
            })
            .collect())
    }

    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let found = sqlx::query(&format!("{SELECT} WHERE account_id = $1 AND id = $2"))
            .bind(account)
            .bind(id)
            .fetch_optional(&self.db)
            .await?;
        let found = found.ok_or_else(missing)?;
        let tasks = sqlx::query(&format!("{} WHERE fellow_id = $1 ORDER BY created_at", tasks::SELECT))
            .bind(id)
            .fetch_all(&self.db)
            .await?;
        Ok(row(&found, tasks.iter().map(tasks::row).collect()))
    }

    /// Stops all of a fellow's runs until it is resumed.
    pub async fn pause(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let done = sqlx::query("UPDATE core.fellow SET enabled = false, paused_reason = 'Paused by you', updated_at = now() WHERE account_id = $1 AND id = $2")
            .bind(account)
            .bind(id)
            .execute(&self.db)
            .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        self.read(account, id).await
    }

    /// Starts a fellow again from now: its failures are forgotten and every task that is on takes its next time after now.
    pub async fn resume(&self, account: Uuid, id: Uuid, now: DateTime<Utc>) -> Result<Fellow> {
        let fellow = self.read(account, id).await?;
        let mut tx = self.db.begin().await?;
        sqlx::query("UPDATE core.fellow SET enabled = true, paused_reason = NULL, failures = 0, updated_at = now() WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        for task in fellow.tasks.iter().filter(|t| t.enabled) {
            let schedule: schedule::Schedule = serde_json::from_value(task.schedule.clone()).map_err(|_| bad("A task's schedule cannot be read"))?;
            let next = schedule.next(now, now);
            sqlx::query("UPDATE core.fellow_task SET next_run_at = $2, anchor = $3, paused_reason = CASE WHEN $2 IS NULL THEN 'Finished its schedule' END, enabled = $2 IS NOT NULL WHERE id = $1")
                .bind(task.id)
                .bind(next)
                .bind(now)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        self.read(account, id).await
    }
}

const SELECT: &str = "SELECT id, name, brief, model, enabled, paused_reason, runs, max_per_day, last_run_at FROM core.fellow";

fn row(r: &sqlx::postgres::PgRow, tasks: Vec<Task>) -> Fellow {
    let enabled: bool = r.get("enabled");
    let next_run_at = enabled
        .then(|| tasks.iter().filter(|t| t.enabled).filter_map(|t| t.next_run_at).min())
        .flatten();
    Fellow {
        id: r.get("id"),
        name: r.get("name"),
        brief: r.get("brief"),
        model: r.get("model"),
        enabled,
        paused_reason: r.get("paused_reason"),
        next_run_at,
        runs: r.get("runs"),
        max_per_day: r.get("max_per_day"),
        last_run_at: r.get("last_run_at"),
        tasks,
    }
}
