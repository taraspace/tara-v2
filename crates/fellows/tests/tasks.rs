//! Against a real database: a fellow holds many tasks, each on its own schedule. Skipped without `TEST_DATABASE_URL`.
use chrono::Utc;
use tara_fellows::schedule::{Rule, Schedule};
use tara_fellows::{Changes, Fellows, New, NewTask, SessionMode};
use uuid::Uuid;

async fn member(db: &sqlx::PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'T', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

fn every(seconds: u32) -> Schedule {
    serde_json::from_value(serde_json::json!({"rule": {"kind": "every", "seconds": seconds}})).unwrap()
}

#[tokio::test]
async fn a_fellow_keeps_many_tasks_and_only_its_owner_changes_them() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let fellows = Fellows::new(db.clone(), "test");
    let (owner, other) = (member(&db).await, member(&db).await);
    let now = Utc::now();

    let first = [NewTask {
        brief: "Watch the site",
        schedule: every(300),
        session_mode: SessionMode::Fresh,
        may_act: false,
    }];
    let made = fellows
        .create(
            owner,
            New {
                name: "Ploy",
                brief: "Calm and brief",
                icon: Some("search"),
                tasks: first.into(),
                max_per_day: None,
            },
            now,
        )
        .await
        .unwrap();
    assert_eq!(made.tasks.len(), 1);
    assert_eq!(made.icon, "search");
    let first_chat = made.tasks[0].chat_id.expect("a task has its own session");
    assert_ne!(first_chat, made.id);
    let first_kind: String = sqlx::query_scalar("SELECT kind FROM core.chat WHERE id = $1")
        .bind(first_chat)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(first_kind, "fellow_task");

    let daily = Schedule {
        rule: Rule::Cron { pattern: "0 9 * * *".into() },
        ..every(60)
    };
    let added = fellows
        .add_task(
            owner,
            made.id,
            NewTask {
                brief: "Morning summary",
                schedule: daily,
                session_mode: SessionMode::Continuous,
                may_act: false,
            },
            now,
        )
        .await
        .unwrap();
    let read = fellows.read(owner, made.id).await.unwrap();
    assert_eq!(read.tasks.len(), 2);
    assert!(read.next_run_at.is_some());
    assert_eq!(read.tasks[0].session_mode, SessionMode::Fresh);
    assert_eq!(read.tasks[1].session_mode, SessionMode::Continuous);
    let second_chat = added.chat_id.expect("each task gets its own session");
    assert_ne!(second_chat, first_chat);
    assert_ne!(second_chat, made.id);

    // A task can own several run sessions; the task lists them newest first with run numbers and summaries.
    let run_chat = Uuid::new_v4();
    sqlx::query("INSERT INTO core.chat (id, account_id, title, kind, fellow_task_id) VALUES ($1, $2, 'Old · run 1', 'fellow_task', $3)")
        .bind(run_chat)
        .bind(owner)
        .bind(made.tasks[0].id)
        .execute(&db)
        .await
        .unwrap();
    let run_turn = Uuid::new_v4();
    sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status, fellow_task_id) VALUES ($1, $2, $3, 'test', 'done', $4)")
        .bind(run_turn)
        .bind(run_chat)
        .bind(owner)
        .bind(made.tasks[0].id)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)")
        .bind(run_turn)
        .bind(serde_json::json!({"role": "assistant", "content": "Watched the site; nothing new."}))
        .execute(&db)
        .await
        .unwrap();
    let with_sessions = fellows.read(owner, made.id).await.unwrap();
    let first_task = with_sessions.tasks.iter().find(|task| task.id == made.tasks[0].id).unwrap();
    assert_eq!(first_task.session_count, 2);
    let latest = first_task
        .sessions
        .iter()
        .find(|session| session.id == run_chat)
        .expect("the run session is listed");
    assert_eq!(latest.run, Some(1));
    assert_eq!(latest.summary.as_deref(), Some("Watched the site; nothing new."));

    // Someone else's fellow and task do not exist for them.
    assert!(
        fellows
            .add_task(
                other,
                made.id,
                NewTask {
                    brief: "x",
                    schedule: every(300),
                    session_mode: SessionMode::Fresh,
                    may_act: false,
                },
                now
            )
            .await
            .is_err()
    );
    assert!(fellows.stop_task(other, added.id).await.is_err());
    assert!(fellows.read(other, made.id).await.is_err());

    let stopped = fellows.stop_task(owner, added.id).await.unwrap();
    assert!(!stopped.enabled && stopped.next_run_at.is_none());
    assert_eq!(fellows.read(owner, made.id).await.unwrap().tasks.iter().filter(|t| t.enabled).count(), 1);

    // A person can edit the fellow, and deleting hides it and archives its chat without erasing rows.
    let edited = fellows
        .update(
            owner,
            made.id,
            Changes {
                name: Some("Ploy Two"),
                brief: Some("Calm, brief and careful"),
                icon: Some("chart"),
                max_per_day: Some(12),
            },
        )
        .await
        .unwrap();
    assert_eq!(edited.name, "Ploy Two");
    assert_eq!(edited.brief, "Calm, brief and careful");
    assert_eq!(edited.icon, "chart");
    assert_eq!(edited.max_per_day, 12);
    let title: String = sqlx::query_scalar("SELECT title FROM core.chat WHERE id = $1")
        .bind(made.id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(title, "Ploy Two");
    let run_title: String = sqlx::query_scalar("SELECT title FROM core.chat WHERE id = $1")
        .bind(run_chat)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(run_title, "Ploy Two · Watch the site · run 1");
    assert!(
        fellows
            .update(
                other,
                made.id,
                Changes {
                    name: Some("Other"),
                    brief: None,
                    icon: None,
                    max_per_day: None
                }
            )
            .await
            .is_err()
    );
    assert!(fellows.delete(other, made.id).await.is_err());
    fellows.delete(owner, made.id).await.unwrap();
    assert!(fellows.read(owner, made.id).await.is_err());
    assert!(fellows.list(owner).await.unwrap().is_empty());
    let archived: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("SELECT archived_at FROM core.chat WHERE id = $1")
        .bind(made.id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(archived.is_some());
    let task_archived: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("SELECT archived_at FROM core.chat WHERE id = $1")
        .bind(first_chat)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(task_archived.is_some());
    let run_archived: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("SELECT archived_at FROM core.chat WHERE id = $1")
        .bind(run_chat)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(run_archived.is_some(), "retiring archives every task run session");
    assert!(
        fellows
            .add_task(
                owner,
                made.id,
                NewTask {
                    brief: "After delete",
                    schedule: every(300),
                    session_mode: SessionMode::Fresh,
                    may_act: false,
                },
                now
            )
            .await
            .is_err()
    );
}
