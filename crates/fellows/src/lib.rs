//! Fellows: agents that run on a schedule. This crate owns `core.fellow`.
//! A run is an ordinary chat turn in the fellow's own chat (the chat has the fellow's id), made by the core on the
//! owner's credit, so billing, queueing and limits are the chat's. Only the owner reads or changes a fellow.
#![forbid(unsafe_code)]

pub mod schedule;
mod tools;
mod watch;

use chrono::{DateTime, Utc};
use schedule::Schedule;
use serde::Serialize;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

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
    pub brief: String,
    pub model: String,
    pub schedule: serde_json::Value,
    pub enabled: bool,
    pub paused_reason: Option<String>,
    pub next_run_at: Option<DateTime<Utc>>,
    pub runs: i32,
    pub max_per_day: i32,
    pub last_run_at: Option<DateTime<Utc>>,
}

pub struct New<'a> {
    pub name: &'a str,
    pub brief: &'a str,
    pub model: Option<&'a str>,
    pub schedule: Schedule,
    pub max_per_day: Option<i32>,
}

fn missing() -> Error {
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
        new.schedule.check(now)?;
        let next = new.schedule.next(now, now);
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
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, next_run_at, anchor, max_per_day)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(brief)
        .bind(model)
        .bind(serde_json::to_value(&new.schedule).map_err(|_| bad("That schedule could not be saved"))?)
        .bind(next)
        .bind(now)
        .bind(per_day)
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
        Ok(rows.iter().map(row).collect())
    }

    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let found = sqlx::query(&format!("{SELECT} WHERE account_id = $1 AND id = $2"))
            .bind(account)
            .bind(id)
            .fetch_optional(&self.db)
            .await?;
        found.as_ref().map(row).ok_or_else(missing)
    }

    /// Stops a fellow's runs until it is resumed.
    pub async fn pause(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let done = sqlx::query(
            "UPDATE core.fellow SET enabled = false, paused_reason = 'Paused by you', next_run_at = NULL, updated_at = now()
             WHERE account_id = $1 AND id = $2",
        )
        .bind(account)
        .bind(id)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        self.read(account, id).await
    }

    /// Starts a fellow again from now; its failures are forgotten and a finished schedule says so.
    pub async fn resume(&self, account: Uuid, id: Uuid, now: DateTime<Utc>) -> Result<Fellow> {
        let fellow = self.read(account, id).await?;
        let schedule: Schedule = serde_json::from_value(fellow.schedule).map_err(|_| bad("This fellow's schedule cannot be read"))?;
        let next = schedule.next(now, now).ok_or_else(|| bad("This schedule has finished; make a new fellow"))?;
        sqlx::query(
            "UPDATE core.fellow SET enabled = true, paused_reason = NULL, next_run_at = $3, anchor = $4, failures = 0, updated_at = now()
             WHERE account_id = $1 AND id = $2",
        )
        .bind(account)
        .bind(id)
        .bind(next)
        .bind(now)
        .execute(&self.db)
        .await?;
        self.read(account, id).await
    }
}

const SELECT: &str = "SELECT id, name, brief, model, schedule, enabled, paused_reason, next_run_at, runs, max_per_day, last_run_at FROM core.fellow";

fn row(r: &sqlx::postgres::PgRow) -> Fellow {
    Fellow {
        id: r.get("id"),
        name: r.get("name"),
        brief: r.get("brief"),
        model: r.get("model"),
        schedule: r.get("schedule"),
        enabled: r.get("enabled"),
        paused_reason: r.get("paused_reason"),
        next_run_at: r.get("next_run_at"),
        runs: r.get("runs"),
        max_per_day: r.get("max_per_day"),
        last_run_at: r.get("last_run_at"),
    }
}
