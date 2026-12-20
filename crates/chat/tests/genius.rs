//! Genius Mode's referee against a real database (skipped without `TEST_DATABASE_URL`).
use sqlx::PgPool;
use uuid::Uuid;

async fn parent(db: &PgPool, genius: bool) -> (Uuid, Uuid, Uuid) {
    let (account, chat, turn) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(account)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 't')")
        .bind(chat)
        .bind(account)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status, genius) VALUES ($1, $2, $3, 'm', 'waiting', $4)")
        .bind(turn)
        .bind(chat)
        .bind(account)
        .bind(genius)
        .execute(db)
        .await
        .unwrap();
    (account, chat, turn)
}

async fn helper(db: &PgPool, ids: (Uuid, Uuid, Uuid), call: &str, genius: bool, late: bool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.turn (id, chat_id, account_id, model, parent_id, parent_call, genius, task, budget_secs, max_steps, deadline_at)
         VALUES ($1, $2, $3, 'm', $4, $5, $6, 'do the thing', 60, 5, now() + CASE WHEN $7 THEN interval '-10 seconds' ELSE interval '1 hour' END)",
    )
    .bind(id)
    .bind(ids.1)
    .bind(ids.0)
    .bind(ids.2)
    .bind(call)
    .bind(genius)
    .bind(late)
    .execute(db)
    .await
    .unwrap();
    id
}

#[tokio::test]
async fn a_helper_past_its_deadline_is_stopped_and_replaced_a_limited_number_of_times() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let ids = parent(&db, true).await;
    let late = helper(&db, ids, "c1", true, true).await;
    let on_time = helper(&db, ids, "c2", true, false).await;
    let plain = helper(&db, ids, "c3", false, true).await;

    assert_eq!(tara_chat::genius_referee(&db).await.unwrap(), 1, "only the late Genius helper is acted on");
    let row = |id| {
        sqlx::query_as::<_, (String, Option<String>)>("SELECT status, fired FROM core.turn WHERE id = $1")
            .bind(id)
            .fetch_one(&db)
    };
    assert_eq!(row(late).await.unwrap(), ("stopped".into(), Some("deadline_passed".into())));
    assert_eq!(row(on_time).await.unwrap().0, "queued");
    assert_eq!(row(plain).await.unwrap(), ("queued".into(), None), "a normal helper is never touched");

    // A replacement exists, told why, with a fresh deadline.
    let (id, tries, call): (Uuid, i32, String) = sqlx::query_as("SELECT id, tries, parent_call FROM core.turn WHERE replaces = $1")
        .bind(late)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!((tries, call.as_str()), (1, "c1#1"));
    let note = sqlx::query_scalar::<_, String>("SELECT body->>'content' FROM core.message WHERE turn_id = $1")
        .bind(id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(note.contains("ran out of time"), "told why");

    // Nothing is done twice, and the chain ends after MAX_TRIES.
    assert_eq!(tara_chat::genius_referee(&db).await.unwrap(), 0);
    for _ in 0..5 {
        sqlx::query("UPDATE core.turn SET deadline_at = now() - interval '1 second' WHERE genius AND fired IS NULL AND parent_call LIKE 'c1#%'")
            .execute(&db)
            .await
            .unwrap();
        tara_chat::genius_referee(&db).await.unwrap();
    }
    let made: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE parent_call LIKE 'c1%'")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(made, 3, "the first helper and two replacements, then it stops");
}
