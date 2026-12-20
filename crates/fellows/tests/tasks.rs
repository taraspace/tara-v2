//! Against a real database: a fellow holds many tasks, each on its own schedule. Skipped without `TEST_DATABASE_URL`.
use chrono::Utc;
use tara_fellows::schedule::{Rule, Schedule};
use tara_fellows::{Fellows, New, NewTask};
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
    }];
    let made = fellows
        .create(
            owner,
            New {
                name: "Ploy",
                brief: "Calm and brief",
                model: None,
                tasks: first.into(),
                max_per_day: None,
            },
            now,
        )
        .await
        .unwrap();
    assert_eq!(made.tasks.len(), 1);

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
            },
            now,
        )
        .await
        .unwrap();
    let read = fellows.read(owner, made.id).await.unwrap();
    assert_eq!(read.tasks.len(), 2);
    assert!(read.next_run_at.is_some());

    // Someone else's fellow and task do not exist for them.
    assert!(
        fellows
            .add_task(
                other,
                made.id,
                NewTask {
                    brief: "x",
                    schedule: every(300)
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
}
