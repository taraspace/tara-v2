//! A fellow's tasks: each one thing to do and when (`core.fellow_task`). All of a fellow's tasks run in its one chat,
//! one at a time; the fellow's daily cap and failure count cover them together.
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{Postgres, Row as _, Transaction};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Fellows, Keeper, MAX_BRIEF, missing, schedule::Schedule};

pub const MAX_TASKS: i64 = 20;

/// One run session of a task: a fresh chat for a scheduled fire (or the empty placeholder before the first run).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SessionMode {
    #[default]
    Fresh,
    Continuous,
}

impl SessionMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fresh => "fresh",
            Self::Continuous => "continuous",
        }
    }

    pub fn parse(text: &str) -> Self {
        if text == "continuous" { Self::Continuous } else { Self::Fresh }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSession {
    pub id: Uuid,
    pub title: String,
    pub turn_id: Option<Uuid>,
    pub status: Option<String>,
    pub run: Option<i32>,
    pub run_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub summary: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: Uuid,
    #[serde(skip)]
    pub fellow_id: Uuid,
    /// The latest task session, kept for old callers; all sessions are in `sessions`.
    pub chat_id: Option<Uuid>,
    pub brief: String,
    pub schedule: serde_json::Value,
    pub session_mode: SessionMode,
    /// Its runs may use tools that normally ask the person first.
    pub may_act: bool,
    pub enabled: bool,
    pub paused_reason: Option<String>,
    pub next_run_at: Option<DateTime<Utc>>,
    pub runs: i32,
    pub last_run_at: Option<DateTime<Utc>>,
    /// The newest sessions (up to 12) and how many exist in all.
    pub sessions: Vec<TaskSession>,
    pub session_count: i64,
}

pub struct NewTask<'a> {
    pub brief: &'a str,
    pub schedule: Schedule,
    pub session_mode: SessionMode,
    /// The person's yes for this task, in Personal only: a team's runs never have it.
    pub may_act: bool,
}

pub(crate) const SELECT: &str =
    "SELECT id, fellow_id, chat_id, brief, schedule, session_mode, may_act, enabled, paused_reason, next_run_at, runs, last_run_at FROM core.fellow_task";

pub(crate) fn row(r: &sqlx::postgres::PgRow) -> Task {
    Task {
        id: r.get("id"),
        fellow_id: r.get("fellow_id"),
        chat_id: r.get("chat_id"),
        brief: r.get("brief"),
        schedule: r.get("schedule"),
        session_mode: SessionMode::parse(&r.get::<String, _>("session_mode")),
        may_act: r.get("may_act"),
        enabled: r.get("enabled"),
        paused_reason: r.get("paused_reason"),
        next_run_at: r.get("next_run_at"),
        runs: r.get("runs"),
        last_run_at: r.get("last_run_at"),
        sessions: Vec::new(),
        session_count: 0,
    }
}

pub(crate) fn task_title(fellow: &str, brief: &str) -> String {
    let brief = brief.split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{fellow} · {brief}").chars().take(160).collect()
}

/// The title of one run session, keeping the run suffix even when the brief is long.
pub(crate) fn session_title(fellow: &str, brief: &str, run: i32) -> String {
    let brief = brief.split_whitespace().collect::<Vec<_>>().join(" ");
    let suffix = format!(" · run {run}");
    let base = format!("{fellow} · {brief}");
    let room = 160usize.saturating_sub(suffix.chars().count());
    format!("{}{}", base.chars().take(room).collect::<String>(), suffix)
}

/// Makes the empty placeholder session for a new task; its first scheduled run uses it, and later runs get new ones.
pub(crate) async fn create_chat(tx: &mut Transaction<'_, Postgres>, keeper: Keeper, task: Uuid, fellow: &str, brief: &str) -> Result<Uuid> {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.chat (id, account_id, title, kind, fellow_task_id, member_id) VALUES ($1, $2, $3, 'fellow_task', $4, $5)")
        .bind(id)
        .bind(keeper.account)
        .bind(task_title(fellow, brief))
        .bind(task)
        .bind(keeper.member)
        .execute(&mut **tx)
        .await?;
    Ok(id)
}

/// Fills each task's newest sessions and total session count in one query.
pub(crate) async fn hydrate(db: &sqlx::PgPool, account: Uuid, tasks: &mut [Task]) -> Result<()> {
    if tasks.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = tasks.iter().map(|task| task.id).collect();
    let rows = sqlx::query(
        "WITH ranked AS (
             SELECT c.fellow_task_id, c.id, c.title, t.id AS turn_id, t.status,
                    t.created_at AS run_at, t.finished_at,
                    CASE WHEN t.id IS NOT NULL THEN
                        (SELECT count(*) FROM core.turn r
                         WHERE r.fellow_task_id = c.fellow_task_id AND r.parent_id IS NULL AND r.seq <= t.seq)::int
                    END AS run,
                    (SELECT left(m.body->>'content', 600) FROM core.message m
                     WHERE m.turn_id = t.id AND m.body->>'role' = 'assistant' ORDER BY m.id DESC LIMIT 1) AS summary,
                    row_number() OVER (PARTITION BY c.fellow_task_id ORDER BY c.created_at DESC) AS n,
                    count(*) OVER (PARTITION BY c.fellow_task_id) AS total
             FROM core.chat c
             LEFT JOIN LATERAL (
                 SELECT id, status, created_at, finished_at, seq FROM core.turn
                 WHERE chat_id = c.id AND parent_id IS NULL ORDER BY seq DESC LIMIT 1
             ) t ON true
             WHERE c.account_id = $1 AND c.kind = 'fellow_task' AND c.fellow_task_id = ANY($2)
         )
         SELECT * FROM ranked WHERE n <= 12 ORDER BY fellow_task_id, n",
    )
    .bind(account)
    .bind(&ids)
    .fetch_all(db)
    .await?;
    for task in tasks.iter_mut() {
        task.sessions.clear();
        task.session_count = 0;
    }
    for row in rows {
        let task_id: Uuid = row.get("fellow_task_id");
        let Some(task) = tasks.iter_mut().find(|task| task.id == task_id) else {
            continue;
        };
        task.session_count = row.get("total");
        task.sessions.push(TaskSession {
            id: row.get("id"),
            title: row.get("title"),
            turn_id: row.get("turn_id"),
            status: row.get("status"),
            run: row.get("run"),
            run_at: row.get("run_at"),
            finished_at: row.get("finished_at"),
            summary: row.get("summary"),
        });
    }
    Ok(())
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
    pub async fn add_task(&self, keeper: impl Into<Keeper>, fellow: Uuid, new: NewTask<'_>, now: DateTime<Utc>) -> Result<Task> {
        let keeper = keeper.into();
        let account = keeper.account;
        let (brief, next) = check(&new, now)?;
        let mut tx = self.db.begin().await?;
        let owned: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM core.fellow WHERE account_id = $1 AND id = $2 AND member_id IS NOT DISTINCT FROM $3 AND archived_at IS NULL FOR UPDATE",
        )
        .bind(account)
        .bind(fellow)
        .bind(keeper.member)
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
        let fellow_name: String = sqlx::query_scalar("SELECT name FROM core.fellow WHERE id = $1")
            .bind(fellow)
            .fetch_one(&mut *tx)
            .await?;
        let chat = create_chat(&mut tx, keeper, id, &fellow_name, &brief).await?;
        sqlx::query(
            "INSERT INTO core.fellow_task (id, fellow_id, account_id, chat_id, brief, schedule, next_run_at, anchor, session_mode, may_act) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(id)
        .bind(fellow)
        .bind(account)
        .bind(chat)
        .bind(&brief)
        .bind(serde_json::to_value(&new.schedule).map_err(|_| bad("That schedule could not be saved"))?)
        .bind(next)
        .bind(now)
        .bind(new.session_mode.as_str())
        .bind(new.may_act && !keeper.team)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.tell(keeper, fellow).await;
        let found = sqlx::query(&format!("{SELECT} WHERE id = $1")).bind(id).fetch_one(&self.db).await?;
        let mut task = row(&found);
        hydrate(&self.db, account, std::slice::from_mut(&mut task)).await?;
        Ok(task)
    }

    /// Stops one task for good; the fellow and its other tasks go on. Nothing is deleted.
    pub async fn stop_task(&self, keeper: impl Into<Keeper>, task: Uuid) -> Result<Task> {
        let keeper = keeper.into();
        let account = keeper.account;
        let done = sqlx::query(
            "UPDATE core.fellow_task k SET enabled = false, paused_reason = 'Stopped by you', next_run_at = NULL
             FROM core.fellow f WHERE f.id = k.fellow_id AND k.account_id = $1 AND k.id = $2 AND f.member_id IS NOT DISTINCT FROM $3",
        )
        .bind(account)
        .bind(task)
        .bind(keeper.member)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        let found = sqlx::query(&format!("{SELECT} WHERE id = $1")).bind(task).fetch_one(&self.db).await?;
        let fellow_id: Uuid = found.get("fellow_id");
        self.tell(keeper, fellow_id).await;
        let mut stopped = row(&found);
        hydrate(&self.db, account, std::slice::from_mut(&mut stopped)).await?;
        Ok(stopped)
    }
}
