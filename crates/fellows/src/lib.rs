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
use serde_json::json;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tara_realtime::Realtime;
use uuid::Uuid;

pub use tasks::{MAX_TASKS, NewTask, SessionMode, Task, TaskSession};
pub use tools::Spec;
pub use watch::watch;

pub const MAX_NAME: usize = 60;
pub const MAX_BRIEF: usize = 4000;
pub const MAX_ICON: usize = 40;
pub const DEFAULT_ICON: &str = "sparkles";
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
    live: Realtime,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fellow {
    pub id: Uuid,
    pub name: String,
    /// Who it is and how it works, for every task.
    pub brief: String,
    /// Which icon the screen draws for it; a short key such as `sparkles` or `search`.
    pub icon: String,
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
    pub icon: Option<&'a str>,
    pub model: Option<&'a str>,
    pub tasks: Vec<NewTask<'a>>,
    pub max_per_day: Option<i32>,
}

/// What a person may change on an existing fellow. `None` leaves the value as it is.
pub struct Changes<'a> {
    pub name: Option<&'a str>,
    pub brief: Option<&'a str>,
    pub icon: Option<&'a str>,
    pub max_per_day: Option<i32>,
}

fn clean_icon(value: &str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() || value.len() > MAX_ICON || !value.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') {
        return Err(bad("That fellow icon is not valid"));
    }
    Ok(value.to_string())
}

pub(crate) fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such fellow".into())
}

impl Fellows {
    pub fn new(db: PgPool, model: impl Into<String>) -> Self {
        Self {
            db,
            model: model.into(),
            live: Realtime::off(),
        }
    }

    /// Open Fellow screens are pinged when a Fellow or one of its tasks changes.
    pub fn with_live(self, live: Realtime) -> Self {
        Self { live, ..self }
    }

    pub(crate) fn tell(&self, account: Uuid, fellow: Uuid) {
        self.live.ping([account], json!({"kind": "fellow", "fellowId": fellow}));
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
        let icon = clean_icon(new.icon.unwrap_or(DEFAULT_ICON))?;
        let model = new.model.unwrap_or(&self.model);
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.fellow WHERE account_id = $1 AND archived_at IS NULL")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if held >= MAX_FELLOWS {
            return Err(bad("You have 10 fellows already; pause none, they all count"));
        }
        let id = Uuid::new_v4();
        // `schedule` is the old per-fellow clock: no longer read, kept (as JSON null) until a later release drops it.
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, icon, schedule, anchor, max_per_day)
             VALUES ($1, $2, $3, $4, $5, $6, 'null'::jsonb, $7, $8)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(brief)
        .bind(model)
        .bind(&icon)
        .bind(now)
        .bind(per_day)
        .execute(&mut *tx)
        .await?;
        for (task, (text, next)) in new.tasks.iter().zip(checked) {
            let task_id = Uuid::new_v4();
            let chat = tasks::create_chat(&mut tx, account, task_id, name, &text).await?;
            sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, chat_id, brief, schedule, next_run_at, anchor, session_mode) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)")
                .bind(task_id)
                .bind(id)
                .bind(account)
                .bind(chat)
                .bind(text)
                .bind(serde_json::to_value(&task.schedule).map_err(|_| bad("That schedule could not be saved"))?)
                .bind(next)
                .bind(now)
                .bind(task.session_mode.as_str())
                .execute(&mut *tx)
                .await?;
        }
        // Its channel is the fellow's id, made now so the person can open it before the first run.
        sqlx::query("INSERT INTO core.chat (id, account_id, title, kind) VALUES ($1, $2, $3, 'fellow') ON CONFLICT (id) DO NOTHING")
            .bind(id)
            .bind(account)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.tell(account, id);
        self.read(account, id).await
    }

    pub async fn list(&self, account: Uuid) -> Result<Vec<Fellow>> {
        let rows = sqlx::query(&format!("{SELECT} WHERE account_id = $1 AND archived_at IS NULL ORDER BY created_at DESC"))
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        let task_rows = sqlx::query(&format!("{} WHERE account_id = $1 ORDER BY created_at", tasks::SELECT))
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        let mut all: Vec<Task> = task_rows.iter().map(tasks::row).collect();
        tasks::hydrate(&self.db, account, &mut all).await?;
        Ok(rows
            .iter()
            .map(|r| {
                let id: Uuid = r.get("id");
                let (mine, rest): (Vec<_>, Vec<_>) = all.drain(..).partition(|t| t.fellow_id == id);
                all = rest;
                row(r, mine)
            })
            .collect())
    }

    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let found = sqlx::query(&format!("{SELECT} WHERE account_id = $1 AND id = $2 AND archived_at IS NULL"))
            .bind(account)
            .bind(id)
            .fetch_optional(&self.db)
            .await?;
        let found = found.ok_or_else(missing)?;
        let task_rows = sqlx::query(&format!("{} WHERE fellow_id = $1 ORDER BY created_at", tasks::SELECT))
            .bind(id)
            .fetch_all(&self.db)
            .await?;
        let mut mine: Vec<Task> = task_rows.iter().map(tasks::row).collect();
        tasks::hydrate(&self.db, account, &mut mine).await?;
        Ok(row(&found, mine))
    }

    /// Changes the fellow's name, brief, or daily cap. Omitted values stay as they are.
    pub async fn update(&self, account: Uuid, id: Uuid, changes: Changes<'_>) -> Result<Fellow> {
        let name = match changes.name {
            Some(name) => {
                let name = name.trim();
                if name.is_empty() || name.chars().count() > MAX_NAME {
                    return Err(bad("A fellow's name is 1 to 60 characters"));
                }
                Some(name)
            }
            None => None,
        };
        let brief = match changes.brief {
            Some(brief) => {
                let brief = brief.trim();
                if brief.is_empty() || brief.chars().count() > MAX_BRIEF || brief.contains('\0') {
                    return Err(bad("A fellow's brief is 1 to 4000 characters"));
                }
                Some(brief)
            }
            None => None,
        };
        if let Some(per_day) = changes.max_per_day
            && !(1..=MAX_PER_DAY).contains(&per_day)
        {
            return Err(bad("Runs a day is 1 to 500"));
        }
        let icon = match changes.icon {
            Some(icon) => Some(clean_icon(icon)?),
            None => None,
        };
        let mut tx = self.db.begin().await?;
        let done = sqlx::query(
            "UPDATE core.fellow SET name = COALESCE($3::text, name), brief = COALESCE($4::text, brief),
                 max_per_day = COALESCE($5::integer, max_per_day), icon = COALESCE($6::text, icon), updated_at = now()
             WHERE account_id = $1 AND id = $2 AND archived_at IS NULL",
        )
        .bind(account)
        .bind(id)
        .bind(name)
        .bind(brief)
        .bind(changes.max_per_day)
        .bind(icon.as_deref())
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        // The channel and every task-session title are what Brain and chat history show, so a rename follows them.
        if let Some(name) = name {
            sqlx::query("UPDATE core.chat SET title = $3, updated_at = now() WHERE id = $2 AND account_id = $1 AND kind = 'fellow'")
                .bind(account)
                .bind(id)
                .bind(name)
                .execute(&mut *tx)
                .await?;
            sqlx::query(
                r"UPDATE core.chat c
                  SET title = left($3 || ' · ' || regexp_replace(ft.brief, '\s+', ' ', 'g'),
                                  160 - char_length(coalesce(substring(c.title from ' · run [0-9]+$'), '')))
                              || coalesce(substring(c.title from ' · run [0-9]+$'), ''),
                      updated_at = now()
                  FROM core.fellow_task ft
                  WHERE ft.fellow_id = $2 AND ft.account_id = $1 AND c.kind = 'fellow_task'
                    AND (c.fellow_task_id = ft.id OR c.id = ft.chat_id)",
            )
            .bind(account)
            .bind(id)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        self.tell(account, id);
        self.read(account, id).await
    }

    /// Stops all of a fellow's runs until it is resumed.
    pub async fn pause(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        let done = sqlx::query(
            "UPDATE core.fellow SET enabled = false, paused_reason = 'Paused by you', updated_at = now()
             WHERE account_id = $1 AND id = $2 AND archived_at IS NULL",
        )
        .bind(account)
        .bind(id)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        self.tell(account, id);
        self.read(account, id).await
    }

    /// Takes a fellow off the person's list: its tasks stop and its chat is archived. Nothing is erased.
    pub async fn delete(&self, account: Uuid, id: Uuid) -> Result<()> {
        let mut tx = self.db.begin().await?;
        let done = sqlx::query(
            "UPDATE core.fellow SET enabled = false, paused_reason = 'Deleted by you', archived_at = now(), updated_at = now()
             WHERE account_id = $1 AND id = $2 AND archived_at IS NULL",
        )
        .bind(account)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        sqlx::query(
            "UPDATE core.fellow_task SET enabled = false, paused_reason = 'Fellow deleted', next_run_at = NULL WHERE fellow_id = $1 AND account_id = $2",
        )
        .bind(id)
        .bind(account)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE core.turn SET stop_requested = true,
                 status = CASE WHEN status = 'running' THEN status ELSE 'stopped' END,
                 finished_at = CASE WHEN status = 'running' THEN NULL ELSE now() END
             WHERE status IN ('queued', 'running', 'waiting') AND chat_id IN (
                 SELECT c.id FROM core.chat c
                 WHERE c.account_id = $2 AND (
                     c.id = $1
                     OR c.fellow_task_id IN (SELECT id FROM core.fellow_task WHERE fellow_id = $1)
                     OR c.id IN (SELECT chat_id FROM core.fellow_task WHERE fellow_id = $1 AND chat_id IS NOT NULL)
                 )
             )",
        )
        .bind(id)
        .bind(account)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE core.chat c SET archived_at = COALESCE(c.archived_at, now())
             WHERE c.account_id = $2 AND (
                 c.id = $1
                 OR c.fellow_task_id IN (SELECT id FROM core.fellow_task WHERE fellow_id = $1)
                 OR c.id IN (SELECT chat_id FROM core.fellow_task WHERE fellow_id = $1 AND chat_id IS NOT NULL)
             )",
        )
        .bind(id)
        .bind(account)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.tell(account, id);
        Ok(())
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
        self.tell(account, id);
        self.read(account, id).await
    }
}

const SELECT: &str = "SELECT id, name, brief, icon, model, enabled, paused_reason, runs, max_per_day, last_run_at FROM core.fellow";

fn row(r: &sqlx::postgres::PgRow, tasks: Vec<Task>) -> Fellow {
    let enabled: bool = r.get("enabled");
    let next_run_at = enabled
        .then(|| tasks.iter().filter(|t| t.enabled).filter_map(|t| t.next_run_at).min())
        .flatten();
    Fellow {
        id: r.get("id"),
        name: r.get("name"),
        brief: r.get("brief"),
        icon: r.get("icon"),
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
