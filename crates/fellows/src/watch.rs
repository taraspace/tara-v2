//! The clock. Every few seconds each core copy claims the tasks that are due (`SKIP LOCKED`, so two copies never
//! take the same one) and sends each a message in its fellow's own chat. A fellow does one run at a time: a task that
//! comes due while the last run is still going waits for it. The fellow's daily cap covers all its tasks, and three
//! failed runs in a row pause the fellow.
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::{PgPool, Row as _};
use tara_chat::{Sent, send_message};
use tara_realtime::Realtime;
use uuid::Uuid;

use crate::{Fellows, MAX_FAILURES, schedule::Schedule};

const EVERY: Duration = Duration::from_secs(5);
const BATCH: i64 = 25;

/// The id of the run for one due time of a task, or of the new session it opens. A run is saved before this tick
/// commits its own bookkeeping, so a tick that rolls back comes to the same due time again and must find the same ids.
fn run_id(task: Uuid, planned: DateTime<Utc>, what: &str) -> Uuid {
    Uuid::new_v5(&task, format!("{what}:{}", planned.timestamp_micros()).as_bytes())
}

impl Fellows {
    pub async fn watch(self) {
        loop {
            if let Err(error) = tick_inner(&self.db, Utc::now(), &(self.model)(), Some(&self.live)).await {
                tracing::warn!(error = %error.1, "fellow watch failed");
            }
            tokio::time::sleep(EVERY).await;
        }
    }
}

/// Creates the private session for tasks made by an older core during a rolling deploy.
async fn ensure_task_chats(db: &PgPool) -> tara_db::Result<()> {
    let mut tx = db.begin().await?;
    let rows = sqlx::query(
        "SELECT ft.id, ft.account_id, f.name, ft.brief
         FROM core.fellow_task ft JOIN core.fellow f ON f.id = ft.fellow_id
         WHERE ft.chat_id IS NULL FOR UPDATE OF ft SKIP LOCKED",
    )
    .fetch_all(&mut *tx)
    .await?;
    for row in rows {
        let task: Uuid = row.get("id");
        let chat = crate::tasks::create_chat(&mut tx, row.get("account_id"), task, row.get("name"), row.get("brief")).await?;
        sqlx::query("UPDATE core.fellow_task SET chat_id = $2 WHERE id = $1")
            .bind(task)
            .bind(chat)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Handles every task due at `now`, running them on `model`; returns how many runs were started.
async fn tick_inner(db: &PgPool, now: DateTime<Utc>, model: &str, live: Option<&Realtime>) -> tara_db::Result<usize> {
    ensure_task_chats(db).await?;
    let mut started = 0;
    let mut changed: Vec<Uuid> = Vec::new();
    let mut tx = db.begin().await?;
    let due = sqlx::query(
        "SELECT t.id, t.fellow_id, t.chat_id, t.brief, t.schedule, t.session_mode, t.anchor, t.runs, t.next_run_at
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
        let f = sqlx::query("SELECT account_id, name, max_per_day, day, day_runs, failures, last_turn, enabled FROM core.fellow WHERE id = $1")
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
            changed.push(f.get("account_id"));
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
        let turn = run_id(task, planned, "turn");
        // Already started by a tick that never committed: record it, do not start it again.
        let started_in: Option<Uuid> = sqlx::query_scalar("SELECT chat_id FROM core.turn WHERE id = $1")
            .bind(turn)
            .fetch_optional(&mut *tx)
            .await?;
        let mut ran = started_in.is_some();
        let mut ran_chat: Option<Uuid> = started_in;
        if started_in.is_none() && due.fire && !over {
            let account: Uuid = f.get("account_id");
            let mode = crate::SessionMode::parse(&t.get::<String, _>("session_mode"));
            // Reuse the empty placeholder made with the task for its first run; later fresh runs get a new session.
            let empty_chat: Option<Uuid> = sqlx::query_scalar(
                "SELECT c.id FROM core.chat c
                 WHERE c.account_id = $1 AND c.fellow_task_id = $2 AND c.kind = 'fellow_task' AND c.archived_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM core.turn t WHERE t.chat_id = c.id)
                 ORDER BY c.created_at LIMIT 1",
            )
            .bind(account)
            .bind(task)
            .fetch_optional(&mut *tx)
            .await?;
            let task_chat = match mode {
                crate::SessionMode::Fresh => empty_chat.unwrap_or_else(|| run_id(task, planned, "chat")),
                crate::SessionMode::Continuous => {
                    let current: Option<Uuid> = if let Some(chat) = t.get::<Option<Uuid>, _>("chat_id") {
                        sqlx::query_scalar("SELECT id FROM core.chat WHERE id = $1 AND account_id = $2 AND kind = 'fellow_task' AND archived_at IS NULL")
                            .bind(chat)
                            .bind(account)
                            .fetch_optional(&mut *tx)
                            .await?
                    } else {
                        None
                    };
                    current.or(empty_chat).unwrap_or_else(|| run_id(task, planned, "chat"))
                }
            };
            let name: String = f.get("name");
            let brief: String = t.get("brief");
            let title = match mode {
                crate::SessionMode::Fresh => crate::tasks::session_title(&name, &brief, runs + 1),
                crate::SessionMode::Continuous => crate::tasks::task_title(&name, &brief),
            };
            let text = format!(
                "[Scheduled run of your fellow \"{name}\", started by the clock, not by a person. Anything you post is from an AI. Nobody can answer questions in this run. Task run number {}.]\n\n{brief}",
                runs + 1
            );
            let sent = Sent {
                model,
                effort: None,
                text: &text,
                can_ask: false,
                images: &[],
                device: None,
                genius: false,
                fellow_task: Some(task),
                fellow_session: Some(tara_chat::FellowSession { task, title: &title }),
            };
            if let Err(error) = send_message(db, account, task_chat, turn, &sent).await {
                tracing::warn!(error = %error.1, "fellow run could not start");
                failures += 1;
            } else {
                started += 1;
                ran = true;
                ran_chat = Some(task_chat);
            }
        }
        let finished = due.next.is_none() || (ran && schedule.max_runs.is_some_and(|max| runs + 1 >= max as i32));
        sqlx::query(
            "UPDATE core.fellow_task SET next_run_at = CASE WHEN $2 THEN NULL ELSE $3 END, enabled = NOT $2,
                 paused_reason = CASE WHEN $2 THEN 'Finished its schedule' ELSE paused_reason END,
                 runs = runs + $4, last_run_at = CASE WHEN $4 = 1 THEN $5 ELSE last_run_at END,
                 chat_id = COALESCE($6, chat_id)
             WHERE id = $1",
        )
        .bind(task)
        .bind(finished)
        .bind(due.next)
        .bind(i32::from(ran))
        .bind(now)
        .bind(ran_chat)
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
        changed.push(f.get("account_id"));
    }
    tx.commit().await?;
    if let Some(live) = live {
        changed.sort_unstable();
        changed.dedup();
        if !changed.is_empty() {
            live.ping(changed, json!({"kind": "fellow"}));
        }
    }
    Ok(started)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn each_due_run_gets_a_fresh_session_and_the_first_uses_the_placeholder() {
        let Some(db) = tara_db::testing::fresh_pool().await else { return };
        let account = Uuid::new_v4();
        let fellow = Uuid::new_v4();
        let task = Uuid::new_v4();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, next_run_at)
             VALUES ($1, $2, 'Tara', 'Brief', 'test', 'null'::jsonb, now() - interval '1 second')",
        )
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, next_run_at, anchor)
             VALUES ($1, $2, $3, 'Check the news', '{\"rule\":{\"kind\":\"every\",\"seconds\":300}}'::jsonb, now() - interval '1 second', now() - interval '301 seconds')",
        )
        .bind(task)
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 1);
        let first_chat: Uuid = sqlx::query_scalar("SELECT chat_id FROM core.fellow_task WHERE id = $1")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();
        let first_title: String = sqlx::query_scalar("SELECT title FROM core.chat WHERE id = $1")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(first_title.ends_with(" · run 1"), "{first_title}");
        let model: String = sqlx::query_scalar("SELECT model FROM core.turn WHERE chat_id = $1")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(model, "current", "a run uses the model of now, not the one in the fellow's row");
        let first_turn: Uuid = sqlx::query_scalar("SELECT id FROM core.turn WHERE chat_id = $1")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE core.turn SET status = 'done', finished_at = now() WHERE id = $1")
            .bind(first_turn)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE core.fellow_task SET next_run_at = now() - interval '1 second', runs = 1 WHERE id = $1")
            .bind(task)
            .execute(&db)
            .await
            .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 1);
        let second_chat: Uuid = sqlx::query_scalar("SELECT chat_id FROM core.fellow_task WHERE id = $1")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_ne!(second_chat, first_chat, "the second run gets a new session");
        let chats: i64 = sqlx::query_scalar("SELECT count(*) FROM core.chat WHERE fellow_task_id = $1 AND kind = 'fellow_task'")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(chats, 2);
        let second_title: String = sqlx::query_scalar("SELECT title FROM core.chat WHERE id = $1")
            .bind(second_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(second_title.ends_with(" · run 2"), "{second_title}");
    }

    #[tokio::test]
    async fn a_tick_that_rolled_back_does_not_run_the_same_time_twice() {
        let Some(db) = tara_db::testing::fresh_pool().await else { return };
        let (account, fellow, task) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, next_run_at)
             VALUES ($1, $2, 'Tara', 'Brief', 'test', 'null'::jsonb, now() - interval '1 second')",
        )
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, next_run_at, anchor)
             VALUES ($1, $2, $3, 'Check the news', '{\"rule\":{\"kind\":\"every\",\"seconds\":300}}'::jsonb, now() - interval '1 second', now() - interval '301 seconds')",
        )
        .bind(task)
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
        let planned: DateTime<Utc> = sqlx::query_scalar("SELECT next_run_at FROM core.fellow_task WHERE id = $1")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 1);
        // What a rollback leaves behind: the run is saved, the clock's own bookkeeping is not.
        sqlx::query("UPDATE core.fellow_task SET next_run_at = $2, runs = 0, chat_id = NULL WHERE id = $1")
            .bind(task)
            .bind(planned)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE core.fellow SET runs = 0, day_runs = 0, last_turn = NULL WHERE id = $1")
            .bind(fellow)
            .execute(&db)
            .await
            .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 0, "nothing new is started");
        let turns: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE account_id = $1")
            .bind(account)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(turns, 1);
        let (runs, day_runs): (i32, i32) = sqlx::query_as("SELECT runs, day_runs FROM core.fellow WHERE id = $1")
            .bind(fellow)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!((runs, day_runs), (1, 1), "the run is counted once");
    }

    #[tokio::test]
    async fn a_continuous_task_keeps_the_same_session_across_runs() {
        let Some(db) = tara_db::testing::fresh_pool().await else { return };
        let account = Uuid::new_v4();
        let fellow = Uuid::new_v4();
        let task = Uuid::new_v4();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, next_run_at)
             VALUES ($1, $2, 'Tara', 'Brief', 'test', 'null'::jsonb, now() - interval '1 second')",
        )
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, session_mode, next_run_at, anchor)
             VALUES ($1, $2, $3, 'Keep working', '{\"rule\":{\"kind\":\"every\",\"seconds\":300}}'::jsonb, 'continuous', now() - interval '1 second', now() - interval '301 seconds')",
        )
        .bind(task)
        .bind(fellow)
        .bind(account)
        .execute(&db)
        .await
        .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 1);
        let first_chat: Uuid = sqlx::query_scalar("SELECT chat_id FROM core.fellow_task WHERE id = $1")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();
        let first_turn: Uuid = sqlx::query_scalar("SELECT id FROM core.turn WHERE chat_id = $1")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE core.turn SET status = 'done', finished_at = now() WHERE id = $1")
            .bind(first_turn)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE core.fellow_task SET next_run_at = now() - interval '1 second', runs = 1 WHERE id = $1")
            .bind(task)
            .execute(&db)
            .await
            .unwrap();

        assert_eq!(tick_inner(&db, Utc::now(), "current", None).await.unwrap(), 1);
        let second_chat: Uuid = sqlx::query_scalar("SELECT chat_id FROM core.fellow_task WHERE id = $1")
            .bind(task)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(second_chat, first_chat, "continuous mode reuses the same session");
        let turns: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(turns, 2);
        let title: String = sqlx::query_scalar("SELECT title FROM core.chat WHERE id = $1")
            .bind(first_chat)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(!title.contains(" · run "), "{title}");
    }
}
