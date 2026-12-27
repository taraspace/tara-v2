//! What a person's own Fellows have to tell them, for their buddy: a finished run's update, and a run or a Fellow that
//! stopped. Read from where it lives; the Fellow keeps only up to when each was seen. A team's Fellows are not here.
use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::{PgPool, Row as _};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Fellows, STOPPED_BY_FAILURES, missing};

/// What is being told.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum What {
    /// A run finished well. The newest one speaks for those before it.
    Update,
    /// Its last run failed; it goes on at its next time.
    Failed,
    /// It paused itself after `MAX_FAILURES` failed runs.
    Stopped,
}

#[derive(Clone, Debug)]
pub struct News {
    pub fellow: Uuid,
    pub name: String,
    pub what: What,
    /// The turn it is about, or for `Stopped` how many runs it had done: together with the Fellow, one thing told once.
    pub mark: String,
    /// The update's words, written by a model.
    pub text: String,
    /// The task it did.
    pub task: String,
    /// There are updates before this one that were not seen either.
    pub more: bool,
    pub at: DateTime<Utc>,
}

/// Everything not seen yet, for all of a person's Fellows or only one.
pub async fn unseen(db: &PgPool, account: Uuid, only: Option<Uuid>) -> Result<Vec<News>> {
    let updates = sqlx::query(
        "SELECT f.id, f.name, u.id AS turn, u.finished_at, u.body->>'content' AS text, u.body->'tara_fellow_update'->>'task' AS task,
                EXISTS (SELECT 1 FROM core.turn o WHERE o.chat_id = f.id AND o.fellow_update_for IS NOT NULL
                        AND o.finished_at > f.updates_seen_at AND o.finished_at < u.finished_at) AS more
         FROM core.fellow f CROSS JOIN LATERAL (
             SELECT t.id, t.finished_at, m.body FROM core.turn t
             JOIN LATERAL (SELECT body FROM core.message WHERE turn_id = t.id AND body->>'role' = 'assistant' ORDER BY id DESC LIMIT 1) m ON true
             WHERE t.chat_id = f.id AND t.fellow_update_for IS NOT NULL AND t.finished_at > f.updates_seen_at
             ORDER BY t.finished_at DESC LIMIT 1) u
         WHERE f.account_id = $1 AND f.member_id IS NULL AND f.archived_at IS NULL AND ($2::uuid IS NULL OR f.id = $2)",
    )
    .bind(account)
    .bind(only)
    .fetch_all(db)
    .await?;
    let trouble = sqlx::query(
        "SELECT f.id, f.name, f.runs, t.id AS turn, coalesce(t.finished_at, f.updated_at) AS at, coalesce(ft.brief, '') AS task
         FROM core.fellow f
         LEFT JOIN core.turn t ON t.id = f.last_turn AND t.status = 'failed' AND f.enabled
         LEFT JOIN core.fellow_task ft ON ft.id = t.fellow_task_id
         WHERE f.account_id = $1 AND f.member_id IS NULL AND f.archived_at IS NULL AND ($2::uuid IS NULL OR f.id = $2)
           AND (t.finished_at > f.trouble_seen_at OR (NOT f.enabled AND f.paused_reason = $3 AND f.updated_at > f.trouble_seen_at))",
    )
    .bind(account)
    .bind(only)
    .bind(STOPPED_BY_FAILURES)
    .fetch_all(db)
    .await?;
    let short = |text: String| text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect::<String>();
    let mut all: Vec<News> = updates
        .iter()
        .map(|row| News {
            fellow: row.get("id"),
            name: row.get("name"),
            what: What::Update,
            mark: row.get::<Uuid, _>("turn").to_string(),
            text: row.get::<Option<String>, _>("text").unwrap_or_default(),
            task: short(row.get::<Option<String>, _>("task").unwrap_or_default()),
            more: row.get("more"),
            at: row.get("finished_at"),
        })
        .collect();
    all.extend(trouble.iter().map(|row| {
        let turn: Option<Uuid> = row.get("turn");
        News {
            fellow: row.get("id"),
            name: row.get("name"),
            what: if turn.is_some() { What::Failed } else { What::Stopped },
            mark: turn.map_or_else(|| row.get::<i32, _>("runs").to_string(), |turn| turn.to_string()),
            text: String::new(),
            task: short(row.get("task")),
            more: false,
            at: row.get("at"),
        }
    }));
    Ok(all)
}

/// Whether this is, or was, something one of this person's Fellows told them.
pub async fn was_told(db: &PgPool, account: Uuid, fellow: Uuid, what: What, mark: &str) -> Result<bool> {
    let turn = Uuid::parse_str(mark).ok();
    let sql = match what {
        What::Update => {
            "SELECT EXISTS (SELECT 1 FROM core.fellow f JOIN core.turn t ON t.chat_id = f.id
             WHERE f.id = $1 AND f.account_id = $2 AND f.member_id IS NULL AND t.id = $3 AND t.fellow_update_for IS NOT NULL)"
        }
        What::Failed => {
            "SELECT EXISTS (SELECT 1 FROM core.fellow_task ft JOIN core.fellow f ON f.id = ft.fellow_id JOIN core.turn t ON t.fellow_task_id = ft.id
             WHERE f.id = $1 AND f.account_id = $2 AND f.member_id IS NULL AND t.id = $3 AND t.status = 'failed')"
        }
        What::Stopped => {
            let Ok(runs) = mark.parse::<i32>() else { return Ok(false) };
            return Ok(sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM core.fellow WHERE id = $1 AND account_id = $2 AND member_id IS NULL AND $3 BETWEEN 0 AND runs)",
            )
            .bind(fellow)
            .bind(account)
            .bind(runs)
            .fetch_one(db)
            .await?);
        }
    };
    let Some(turn) = turn else { return Ok(false) };
    Ok(sqlx::query_scalar(sql).bind(fellow).bind(account).bind(turn).fetch_one(db).await?)
}

impl Fellows {
    /// The person has seen what this Fellow told them: all of it, or only its updates or its trouble, up to a moment.
    /// Nothing is written and nobody is told when there was nothing new.
    pub async fn seen(&self, account: Uuid, fellow: Uuid, only: Option<&str>, up_to: Option<DateTime<Utc>>) -> Result<()> {
        let (updates, trouble) = match only {
            None => (true, true),
            Some("updates") => (true, false),
            Some("trouble") => (false, true),
            Some(_) => return Err(bad("What was seen is 'updates' or 'trouble'")),
        };
        let theirs: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.fellow WHERE id = $1 AND account_id = $2 AND member_id IS NULL AND archived_at IS NULL)")
                .bind(fellow)
                .bind(account)
                .fetch_one(&self.db)
                .await?;
        if !theirs {
            return Err(missing());
        }
        let new = unseen(&self.db, account, Some(fellow)).await?;
        if !new.iter().any(|one| if one.what == What::Update { updates } else { trouble }) {
            return Ok(());
        }
        // Never later than now, and never back.
        sqlx::query(
            "UPDATE core.fellow SET
                 updates_seen_at = CASE WHEN $3 THEN greatest(updates_seen_at, least($5, now())) ELSE updates_seen_at END,
                 trouble_seen_at = CASE WHEN $4 THEN greatest(trouble_seen_at, least($5, now())) ELSE trouble_seen_at END
             WHERE id = $1 AND account_id = $2",
        )
        .bind(fellow)
        .bind(account)
        .bind(updates)
        .bind(trouble)
        .bind(up_to.unwrap_or_else(Utc::now))
        .execute(&self.db)
        .await?;
        self.live.ping([account], json!({"kind": "buddy"}));
        Ok(())
    }
}
