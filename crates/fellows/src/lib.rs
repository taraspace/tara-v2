//! Fellows: agents that work on schedules. This crate owns `core.fellow` (who a fellow is) and `core.fellow_task`
//! (what it does and when). A run is an ordinary chat turn in the fellow's own chat (the chat has the fellow's id),
//! made by the core on the owner's credit, so billing, queueing and limits are the chat's. A fellow has any number
//! of tasks, each on its own schedule, all in that one chat. Only the owner reads or changes a fellow.
//! In a team the team owns and pays: `team.rs` says who may do what there.
#![forbid(unsafe_code)]

mod news;
pub mod schedule;
mod tasks;
mod team;
mod tools;
mod watch;

use std::sync::Arc;

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::json;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tara_realtime::Realtime;
use tara_teams::Open;
use uuid::Uuid;

pub use news::{News, What, unseen, was_told};
pub use tasks::{MAX_TASKS, NewTask, SessionMode, Task, TaskSession};
pub use team::router as team_router;
pub use tools::Spec;

pub const MAX_NAME: usize = 60;
pub const MAX_BRIEF: usize = 4000;
pub const MAX_ICON: usize = 40;
pub const DEFAULT_ICON: &str = "sparkles";
/// The model fellows run on unless `FELLOWS_MODEL` names another. It must be on in `config/routes.json` (tested).
pub const DEFAULT_MODEL: &str = "nexus-auto";
pub const MAX_FELLOWS: i64 = 10;
pub const DEFAULT_PER_DAY: i32 = 24;
pub const MAX_PER_DAY: i32 = 500;
/// Runs in a row that fail before the fellow pauses itself.
pub const MAX_FAILURES: i32 = 3;
/// Why it is paused then: how `news.rs` tells it from one the person paused.
pub const STOPPED_BY_FAILURES: &str = "Its last 3 runs failed, which is often no credit left";

/// Whose fellows these are: one person's own, or in a team one member's (`member`) or the shared one (none).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Keeper {
    /// Who owns the fellow and pays: the person, or the team.
    pub account: Uuid,
    pub member: Option<Uuid>,
    pub team: bool,
}

impl From<Uuid> for Keeper {
    fn from(person: Uuid) -> Self {
        Self {
            account: person,
            member: None,
            team: false,
        }
    }
}

#[derive(Clone)]
pub struct Fellows {
    db: PgPool,
    /// Names the model fellows run on now. Asked at each run and never saved with a fellow, so retiring a model
    /// cannot leave one behind on it.
    model: Arc<dyn Fn() -> String + Send + Sync>,
    live: Realtime,
    /// Teams' fellows run only while teams are open to anyone.
    teams: Open,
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
    /// What its next run uses: the same for every fellow (`DEFAULT_MODEL`).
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

/// The chosen model while it is served, else the default; the chosen one again when neither is, so the error names it.
fn pick(chosen: String, served: impl Fn(&str) -> bool) -> String {
    if !served(&chosen) && served(DEFAULT_MODEL) {
        DEFAULT_MODEL.into()
    } else {
        chosen
    }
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
        let model = model.into();
        Self {
            db,
            model: Arc::new(move || model.clone()),
            live: Realtime::off(),
            teams: Open::Nobody,
        }
    }

    /// Falls back to `DEFAULT_MODEL` whenever the chosen model is not served, instead of failing every run.
    pub fn with_served(self, served: impl Fn(&str) -> bool + Send + Sync + 'static) -> Self {
        let chosen = self.model.clone();
        Self {
            model: Arc::new(move || pick(chosen(), &served)),
            ..self
        }
    }

    /// Open Fellow screens are pinged when a Fellow or one of its tasks changes.
    pub fn with_live(self, live: Realtime) -> Self {
        Self { live, ..self }
    }

    pub fn with_teams(self, teams: Open) -> Self {
        Self { teams, ..self }
    }

    pub(crate) async fn tell(&self, keeper: Keeper, fellow: Uuid) {
        if keeper.team {
            tara_teams::ping(&self.db, &self.live, keeper.account, "fellows").await;
        } else {
            self.live.ping([keeper.account], json!({"kind": "fellow", "fellowId": fellow}));
        }
    }

    pub async fn create(&self, account: Uuid, new: New<'_>, now: DateTime<Utc>) -> Result<Fellow> {
        self.create_for(account.into(), new, now, MAX_FELLOWS, "You have 10 fellows already; pause none, they all count")
            .await
    }

    /// `most` is how many this keeper may have, and `full` what is said past it.
    pub(crate) async fn create_for(&self, keeper: Keeper, new: New<'_>, now: DateTime<Utc>, most: i64, full: &str) -> Result<Fellow> {
        let account = keeper.account;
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
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let held: i64 =
            sqlx::query_scalar("SELECT count(*) FROM core.fellow WHERE account_id = $1 AND member_id IS NOT DISTINCT FROM $2 AND archived_at IS NULL")
                .bind(account)
                .bind(keeper.member)
                .fetch_one(&mut *tx)
                .await?;
        if held >= most {
            return Err(bad(full));
        }
        let id = Uuid::new_v4();
        // `schedule` is the old per-fellow clock: no longer read, kept (as JSON null) until a later release drops it.
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, icon, schedule, anchor, max_per_day, member_id)
             VALUES ($1, $2, $3, $4, $5, 'null'::jsonb, $6, $7, $8)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(brief)
        .bind(&icon)
        .bind(now)
        .bind(per_day)
        .bind(keeper.member)
        .execute(&mut *tx)
        .await?;
        for (task, (text, next)) in new.tasks.iter().zip(checked) {
            let task_id = Uuid::new_v4();
            let chat = tasks::create_chat(&mut tx, keeper, task_id, name, &text).await?;
            sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, chat_id, brief, schedule, next_run_at, anchor, session_mode, may_act) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)")
                .bind(task_id)
                .bind(id)
                .bind(account)
                .bind(chat)
                .bind(text)
                .bind(serde_json::to_value(&task.schedule).map_err(|_| bad("That schedule could not be saved"))?)
                .bind(next)
                .bind(now)
                .bind(task.session_mode.as_str())
                .bind(task.may_act && !keeper.team)
                .execute(&mut *tx)
                .await?;
        }
        // Its channel is the fellow's id, made now so the person can open it before the first run.
        sqlx::query("INSERT INTO core.chat (id, account_id, title, kind, member_id) VALUES ($1, $2, $3, 'fellow', $4) ON CONFLICT (id) DO NOTHING")
            .bind(id)
            .bind(account)
            .bind(name)
            .bind(keeper.member)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.tell(keeper, id).await;
        self.read(keeper, id).await
    }

    pub async fn list(&self, keeper: impl Into<Keeper>) -> Result<Vec<Fellow>> {
        let keeper = keeper.into();
        let rows = sqlx::query(&format!(
            "{SELECT} WHERE account_id = $1 AND member_id IS NOT DISTINCT FROM $2 AND archived_at IS NULL ORDER BY created_at DESC"
        ))
        .bind(keeper.account)
        .bind(keeper.member)
        .fetch_all(&self.db)
        .await?;
        let ids: Vec<Uuid> = rows.iter().map(|row| row.get("id")).collect();
        let task_rows = sqlx::query(&format!("{} WHERE fellow_id = ANY($1) ORDER BY created_at", tasks::SELECT))
            .bind(&ids)
            .fetch_all(&self.db)
            .await?;
        let mut all: Vec<Task> = task_rows.iter().map(tasks::row).collect();
        tasks::hydrate(&self.db, keeper.account, &mut all).await?;
        Ok(rows
            .iter()
            .map(|r| {
                let id: Uuid = r.get("id");
                let (mine, rest): (Vec<_>, Vec<_>) = all.drain(..).partition(|t| t.fellow_id == id);
                all = rest;
                row(r, (self.model)(), mine)
            })
            .collect())
    }

    pub async fn read(&self, keeper: impl Into<Keeper>, id: Uuid) -> Result<Fellow> {
        let keeper = keeper.into();
        let found = sqlx::query(&format!(
            "{SELECT} WHERE account_id = $1 AND id = $2 AND member_id IS NOT DISTINCT FROM $3 AND archived_at IS NULL"
        ))
        .bind(keeper.account)
        .bind(id)
        .bind(keeper.member)
        .fetch_optional(&self.db)
        .await?;
        let found = found.ok_or_else(missing)?;
        let task_rows = sqlx::query(&format!("{} WHERE fellow_id = $1 ORDER BY created_at", tasks::SELECT))
            .bind(id)
            .fetch_all(&self.db)
            .await?;
        let mut mine: Vec<Task> = task_rows.iter().map(tasks::row).collect();
        tasks::hydrate(&self.db, keeper.account, &mut mine).await?;
        Ok(row(&found, (self.model)(), mine))
    }

    /// Changes the fellow's name, brief, or daily cap. Omitted values stay as they are.
    pub async fn update(&self, keeper: impl Into<Keeper>, id: Uuid, changes: Changes<'_>) -> Result<Fellow> {
        let keeper = keeper.into();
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
             WHERE account_id = $1 AND id = $2 AND member_id IS NOT DISTINCT FROM $7 AND archived_at IS NULL",
        )
        .bind(keeper.account)
        .bind(id)
        .bind(name)
        .bind(brief)
        .bind(changes.max_per_day)
        .bind(icon.as_deref())
        .bind(keeper.member)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        // The channel and every task-session title are what Brain and chat history show, so a rename follows them.
        if let Some(name) = name {
            sqlx::query("UPDATE core.chat SET title = $3, updated_at = now() WHERE id = $2 AND account_id = $1 AND kind = 'fellow'")
                .bind(keeper.account)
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
            .bind(keeper.account)
            .bind(id)
            .bind(name)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        self.tell(keeper, id).await;
        self.read(keeper, id).await
    }

    /// Stops all of a fellow's runs until it is resumed.
    pub async fn pause(&self, account: Uuid, id: Uuid) -> Result<Fellow> {
        self.pause_for(account.into(), id, "Paused by you", None).await
    }

    /// `held` is the owner or admin who paused a member's fellow in a team; only one of them starts it again.
    pub(crate) async fn pause_for(&self, keeper: Keeper, id: Uuid, why: &str, held: Option<Uuid>) -> Result<Fellow> {
        let done = sqlx::query(
            "UPDATE core.fellow SET enabled = false, paused_reason = $4, held_by = $5, updated_at = now()
             WHERE account_id = $1 AND id = $2 AND member_id IS NOT DISTINCT FROM $3 AND archived_at IS NULL",
        )
        .bind(keeper.account)
        .bind(id)
        .bind(keeper.member)
        .bind(why)
        .bind(held)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        self.tell(keeper, id).await;
        self.read(keeper, id).await
    }

    /// Takes a fellow off the person's list: its tasks stop and its chat is archived. Nothing is erased.
    pub async fn delete(&self, keeper: impl Into<Keeper>, id: Uuid) -> Result<()> {
        let keeper = keeper.into();
        let mut tx = self.db.begin().await?;
        let done = sqlx::query(
            "UPDATE core.fellow SET enabled = false, paused_reason = 'Deleted by you', archived_at = now(), updated_at = now()
             WHERE account_id = $1 AND id = $2 AND member_id IS NOT DISTINCT FROM $3 AND archived_at IS NULL",
        )
        .bind(keeper.account)
        .bind(id)
        .bind(keeper.member)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        sqlx::query(
            "UPDATE core.fellow_task SET enabled = false, paused_reason = 'Fellow deleted', next_run_at = NULL WHERE fellow_id = $1 AND account_id = $2",
        )
        .bind(id)
        .bind(keeper.account)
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
        .bind(keeper.account)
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
        .bind(keeper.account)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.tell(keeper, id).await;
        Ok(())
    }

    /// Starts a fellow again from now: its failures are forgotten and every task that is on takes its next time after now.
    pub async fn resume(&self, keeper: impl Into<Keeper>, id: Uuid, now: DateTime<Utc>) -> Result<Fellow> {
        let keeper = keeper.into();
        let fellow = self.read(keeper, id).await?;
        let mut tx = self.db.begin().await?;
        sqlx::query("UPDATE core.fellow SET enabled = true, paused_reason = NULL, held_by = NULL, failures = 0, updated_at = now() WHERE id = $1")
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
        self.tell(keeper, id).await;
        self.read(keeper, id).await
    }
}

const SELECT: &str = "SELECT id, name, brief, icon, enabled, paused_reason, runs, max_per_day, last_run_at FROM core.fellow";

fn row(r: &sqlx::postgres::PgRow, model: String, tasks: Vec<Task>) -> Fellow {
    let enabled: bool = r.get("enabled");
    let next_run_at = enabled
        .then(|| tasks.iter().filter(|t| t.enabled).filter_map(|t| t.next_run_at).min())
        .flatten();
    Fellow {
        id: r.get("id"),
        name: r.get("name"),
        brief: r.get("brief"),
        icon: r.get("icon"),
        model,
        enabled,
        paused_reason: r.get("paused_reason"),
        next_run_at,
        runs: r.get("runs"),
        max_per_day: r.get("max_per_day"),
        last_run_at: r.get("last_run_at"),
        tasks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_retired_model_gives_way_to_the_default() {
        assert_eq!(pick("kimi-k3.1".into(), |_| true), "kimi-k3.1");
        assert_eq!(pick("kimi-k3".into(), |model| model == DEFAULT_MODEL), DEFAULT_MODEL);
        assert_eq!(pick("kimi-k3".into(), |_| false), "kimi-k3");
    }

    /// Retiring the model fellows run on must come with choosing the next one.
    #[test]
    fn the_default_model_is_on_in_the_routes() {
        let routes: serde_json::Value = serde_json::from_str(include_str!("../../../config/routes.json")).unwrap();
        let on =
            |route: &serde_json::Value| route["alias"] == DEFAULT_MODEL && route["enabled"] == true && route["kind"].as_str().is_none_or(|kind| kind == "chat");
        assert!(
            routes["routes"].as_array().unwrap().iter().any(on),
            "{DEFAULT_MODEL} is off or gone: set DEFAULT_MODEL to a model that is on"
        );
    }
}
