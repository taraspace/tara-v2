//! TaraTeam's runs go through the real chat: a run is a turn in the agent's chat that cannot ask, and its outcome
//! comes back from that turn.
use sqlx::Row;
use tara_core::team_runner::ChatRunner;
use tara_team::{NewAgent, Team, Trigger};
use uuid::Uuid;

#[tokio::test]
async fn a_run_is_a_turn_in_the_agents_chat() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let account = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'T', $2, true)")
        .bind(account)
        .bind(format!("{account}@test.local"))
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(account)
        .execute(&db)
        .await
        .unwrap();
    tara_wallet::grant(&db, account, 10_000, "team-test", "test").await.unwrap();
    let team = Team::new(db.clone());
    let runner = ChatRunner::new(db.clone());
    let agent = NewAgent {
        name: "Inbox sweep".into(),
        brief: "List what came in today.".into(),
        model: "test-model".into(),
        trigger: Trigger::Every { seconds: 3600 },
        enabled: true,
    };
    let made = team.create(account, &agent, "make").await.unwrap();
    let id: Uuid = made["agentId"].as_str().unwrap().parse().unwrap();
    let run = team.run_now(account, id, "now").await.unwrap();
    let turn: Uuid = run["runId"].as_str().unwrap().parse().unwrap();
    assert_eq!(team.tick(&runner, true).await.unwrap().started, 1);

    let row = sqlx::query("SELECT chat_id, account_id, can_ask, status, max_steps FROM core.turn WHERE id = $1")
        .bind(turn)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(row.get::<Uuid, _>("chat_id").to_string(), made["chatId"].as_str().unwrap());
    assert_eq!(row.get::<Uuid, _>("account_id"), account);
    assert!(!row.get::<bool, _>("can_ask"), "a run cannot ask, so ask-first tools are never offered");
    assert_eq!(row.get::<Option<i32>, _>("max_steps"), Some(30), "a run's spend has a ceiling");
    let text: String = sqlx::query_scalar("SELECT body->>'content' FROM core.message WHERE turn_id = $1 ORDER BY id LIMIT 1")
        .bind(turn)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(text.contains("List what came in today."), "{text}");

    // Starting it again (a copy that lost its lease) changes nothing.
    let again = tara_team::Start {
        account,
        chat: row.get("chat_id"),
        turn,
        model: "test-model".into(),
        text: "other".into(),
        max_steps: 30,
    };
    tara_team::Runner::start(&runner, &again).await.unwrap();
    let turns: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE chat_id = $1")
        .bind(row.get::<Uuid, _>("chat_id"))
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(turns, 1);

    sqlx::query("UPDATE core.turn SET status = 'done' WHERE id = $1")
        .bind(turn)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("UPDATE core.team_job SET checked_at = NULL").execute(&db).await.unwrap();
    assert_eq!(team.tick(&runner, true).await.unwrap().finished, 1);
    let status: String = sqlx::query_scalar("SELECT status FROM core.team_job WHERE id = $1")
        .bind(turn)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(status, "done");
}
