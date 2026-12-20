//! Against a real database (`TEST_DATABASE_URL`), with a stand-in for the chat that records what it was asked to
//! start. Each test has a database of its own, since the scheduler takes any job it finds.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Error, StatusCode};
use tara_team::{Limits, NewAgent, Pending, Runner, Start, Team, Trigger, TurnState};
use uuid::Uuid;

/// The chat, as the scheduler sees it. Starting the same turn twice is counted, so a test can prove it never happens.
#[derive(Default)]
struct Chat {
    starts: Mutex<Vec<Start>>,
    states: Mutex<HashMap<Uuid, TurnState>>,
    refuse: Mutex<Option<(StatusCode, String)>>,
    slow: Mutex<Option<Duration>>,
}

impl Chat {
    fn started(&self) -> Vec<Start> {
        self.starts.lock().unwrap().clone()
    }
    fn end(&self, turn: Uuid, state: TurnState) {
        self.states.lock().unwrap().insert(turn, state);
    }
    fn refuse(&self, status: StatusCode, why: &str) {
        *self.refuse.lock().unwrap() = Some((status, why.into()));
    }
    fn accept(&self) {
        *self.refuse.lock().unwrap() = None;
    }
}

impl Runner for Chat {
    fn start<'a>(&'a self, run: &'a Start) -> Pending<'a, ()> {
        Box::pin(async move {
            let slow = *self.slow.lock().unwrap();
            if let Some(slow) = slow {
                tokio::time::sleep(slow).await;
            }
            if let Some((status, why)) = self.refuse.lock().unwrap().clone() {
                return Err(Error(status, why));
            }
            self.starts.lock().unwrap().push(run.clone());
            Ok(())
        })
    }

    fn state(&self, _account: Uuid, turn: Uuid) -> Pending<'_, TurnState> {
        let state = self.states.lock().unwrap().get(&turn).cloned().unwrap_or(TurnState::Active);
        Box::pin(async move { Ok(state) })
    }
}

async fn member(db: &PgPool, credit: i64) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'T', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    if credit > 0 {
        tara_wallet::grant(db, id, credit, &format!("test-{id}"), "test").await.unwrap();
    }
    id
}

fn agent(trigger: Trigger) -> NewAgent {
    NewAgent {
        name: "Morning brief".into(),
        brief: "Read my Space and tell me what changed.".into(),
        model: "test-model".into(),
        trigger,
        enabled: true,
    }
}

fn every(seconds: i64) -> Trigger {
    Trigger::Every { seconds }
}

fn id_of(agent: &Value) -> Uuid {
    agent["agentId"].as_str().unwrap().parse().unwrap()
}

async fn make(team: &Team, account: Uuid, trigger: Trigger) -> Uuid {
    id_of(&team.create(account, &agent(trigger), &Uuid::new_v4().to_string()).await.unwrap())
}

/// Makes the agent due now, as if its time had come.
async fn due(db: &PgPool, agent: Uuid, ago_secs: i64) {
    sqlx::query("UPDATE core.team_agent SET next_fire_at = now() - make_interval(secs => $2) WHERE id = $1")
        .bind(agent)
        .bind(ago_secs as f64)
        .execute(db)
        .await
        .unwrap();
}

async fn jobs(db: &PgPool, agent: Uuid) -> Vec<(String, String, Option<String>, i32)> {
    sqlx::query("SELECT key, status, reason, attempts FROM core.team_job WHERE agent_id = $1 ORDER BY created_at")
        .bind(agent)
        .fetch_all(db)
        .await
        .unwrap()
        .iter()
        .map(|row| (row.get("key"), row.get("status"), row.get("reason"), row.get("attempts")))
        .collect()
}

async fn setup() -> Option<(PgPool, Team)> {
    let db = tara_db::testing::fresh_pool().await?;
    Some((db.clone(), Team::new(db)))
}

#[tokio::test]
async fn only_the_owner_sees_or_changes_an_agent() {
    let Some((db, team)) = setup().await else { return };
    let (owner, other) = (member(&db, 0).await, member(&db, 0).await);
    let made = team.create(owner, &agent(every(3600)), "first").await.unwrap();
    // The same request again makes no second agent.
    assert_eq!(team.create(owner, &agent(every(3600)), "first").await.unwrap(), made);
    let id = id_of(&made);
    assert_eq!(made["trigger"], json!({"kind": "every", "seconds": 3600}));
    assert!(made["nextRunAt"].is_string());

    assert_eq!(team.list(owner).await.unwrap().len(), 1);
    assert!(team.list(other).await.unwrap().is_empty());
    for result in [
        team.read(other, id).await.map(|_| ()),
        team.change(other, id, &Default::default()).await.map(|_| ()),
        team.remove(other, id).await,
        team.run_now(other, id, "k").await.map(|_| ()),
        team.runs(other, id, 10).await.map(|_| ()),
    ] {
        assert_eq!(result.unwrap_err().0, StatusCode::NOT_FOUND);
    }
    team.remove(owner, id).await.unwrap();
    assert!(team.list(owner).await.unwrap().is_empty());
    assert_eq!(team.remove(owner, id).await.unwrap_err().0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn refuses_what_cannot_run() {
    let Some((db, team)) = setup().await else { return };
    let owner = member(&db, 0).await;
    let cron = |cron: &str, zone: &str| Trigger::Cron {
        cron: cron.into(),
        zone: zone.into(),
    };
    for trigger in [
        cron("*/5 * * * *", "UTC"),
        cron("0 8 * * *", "Mars/Olympus"),
        cron("0 0 30 2 *", "UTC"),
        every(60),
        Trigger::Once {
            at: "2001-01-01T00:00:00Z".into(),
        },
        Trigger::Once { at: "next tuesday-ish".into() },
        Trigger::Event { topic: "No Spaces".into() },
    ] {
        let error = team.create(owner, &agent(trigger.clone()), &Uuid::new_v4().to_string()).await.unwrap_err();
        assert_eq!(error.0, StatusCode::BAD_REQUEST, "{trigger:?}: {}", error.1);
    }
    let mut empty = agent(every(3600));
    empty.brief = "  ".into();
    assert_eq!(team.create(owner, &empty, "e").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    for n in 0..tara_team::MAX_AGENTS {
        team.create(owner, &agent(every(3600)), &format!("n{n}")).await.unwrap();
    }
    assert_eq!(team.create(owner, &agent(every(3600)), "one more").await.unwrap_err().0, StatusCode::CONFLICT);
    assert!(team.list(owner).await.unwrap().len() as i64 == tara_team::MAX_AGENTS);
}

#[tokio::test]
async fn cron_runs_on_the_wall_clock_of_its_zone() {
    let Some((db, team)) = setup().await else { return };
    let owner = member(&db, 0).await;
    for zone in ["Asia/Bangkok", "America/New_York", "Australia/Lord_Howe", "UTC"] {
        let id = make(
            &team,
            owner,
            Trigger::Cron {
                cron: "30 8 * * *".into(),
                zone: zone.into(),
            },
        )
        .await;
        let local: String = sqlx::query_scalar("SELECT to_char(next_fire_at AT TIME ZONE zone, 'HH24:MI') FROM core.team_agent WHERE id = $1")
            .bind(id)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(local, "08:30", "{zone}");
        let ahead: bool = sqlx::query_scalar("SELECT next_fire_at > now() AND next_fire_at <= now() + interval '25 hours' FROM core.team_agent WHERE id = $1")
            .bind(id)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(ahead, "{zone}");
    }
}

#[tokio::test]
async fn a_due_agent_runs_once_and_its_outcome_is_followed() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, every(3600)).await;
    due(&db, id, 5).await;

    let tick = team.tick(&chat, true).await.unwrap();
    assert_eq!((tick.planned, tick.started), (1, 1));
    // Again: the fire is not queued twice, and the run is not started twice.
    let tick = team.tick(&chat, true).await.unwrap();
    assert_eq!((tick.planned, tick.started, tick.finished), (0, 0, 0));
    let started = chat.started();
    assert_eq!(started.len(), 1);
    let run = &started[0];
    assert_eq!(run.account, owner);
    assert_eq!(run.model, "test-model");
    assert!(run.text.contains("Read my Space") && run.text.contains("Morning brief"));
    let job: Uuid = sqlx::query_scalar("SELECT id FROM core.team_job WHERE agent_id = $1")
        .bind(id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(run.turn, job, "the turn's id is the job's id");
    let agent = team.read(owner, id).await.unwrap();
    assert_eq!(run.chat.to_string(), agent["chatId"].as_str().unwrap());

    // The next time stays on the agent's grid, ahead of now.
    let next: f64 = sqlx::query_scalar("SELECT extract(epoch FROM next_fire_at - now())::float8 FROM core.team_agent WHERE id = $1")
        .bind(id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!((3590.0..=3600.0).contains(&next), "{next}");

    chat.end(job, TurnState::Done);
    sqlx::query("UPDATE core.team_job SET checked_at = NULL").execute(&db).await.unwrap();
    assert_eq!(team.tick(&chat, true).await.unwrap().finished, 1);
    let runs = team.runs(owner, id, 10).await.unwrap();
    assert_eq!(runs["runs"][0]["status"], "done");
    assert_eq!(runs["runs"][0]["kind"], "every");
    let stats = team.stats().await.unwrap();
    assert_eq!((stats.waiting, stats.started), (0, 0));
    assert_eq!(stats.last_hour["done"], 1);
}

#[tokio::test]
async fn no_credit_no_run() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 50).await;
    let id = make(&team, owner, every(3600)).await;
    due(&db, id, 1).await;
    assert_eq!(team.tick(&chat, false).await.unwrap().skipped, 1);
    assert!(chat.started().is_empty());
    assert_eq!(jobs(&db, id).await[0].1, "skipped");
    assert_eq!(jobs(&db, id).await[0].2.as_deref(), Some("Not enough credit"));
}

#[tokio::test]
async fn a_busy_chat_is_retried_with_backoff_and_a_bad_run_fails() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, every(3600)).await;
    due(&db, id, 1).await;
    chat.refuse(StatusCode::TOO_MANY_REQUESTS, "Too many messages are waiting for a reply");
    assert_eq!(team.tick(&chat, false).await.unwrap().retried, 1);
    let wait: f64 = sqlx::query_scalar("SELECT extract(epoch FROM not_before - now())::float8 FROM core.team_job WHERE agent_id = $1")
        .bind(id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!((5.0..=16.0).contains(&wait), "first wait is 7.5 to 15 s, was {wait}");
    // Not before its time.
    assert_eq!(team.tick(&chat, false).await.unwrap().retried, 0);

    // Its time comes; this time the chat refuses for good.
    sqlx::query("UPDATE core.team_job SET not_before = now()").execute(&db).await.unwrap();
    chat.refuse(StatusCode::BAD_REQUEST, "No such model");
    assert_eq!(team.tick(&chat, false).await.unwrap().failed, 1);
    let job = &jobs(&db, id).await[0];
    assert_eq!((job.1.as_str(), job.2.as_deref(), job.3), ("failed", Some("No such model"), 2));
    assert_eq!(team.read(owner, id).await.unwrap()["failures"], 1);
}

#[tokio::test]
async fn three_failures_in_a_row_pause_the_agent_and_turning_it_on_clears_them() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, every(3600)).await;
    chat.refuse(StatusCode::BAD_REQUEST, "No such model");
    for n in 0..3 {
        team.run_now(owner, id, &format!("try {n}")).await.unwrap();
        team.tick(&chat, false).await.unwrap();
    }
    let agent = team.read(owner, id).await.unwrap();
    assert_eq!(agent["enabled"], false);
    assert!(agent["pausedReason"].as_str().unwrap().starts_with("Paused after 3 failed runs"));
    assert!(agent["nextRunAt"].is_null());

    chat.accept();
    let agent = team
        .change(
            owner,
            id,
            &tara_team::AgentChange {
                enabled: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        (agent["enabled"].clone(), agent["failures"].clone(), agent["pausedReason"].clone()),
        (json!(true), json!(0), Value::Null)
    );
    assert!(agent["nextRunAt"].is_string());
}

#[tokio::test]
async fn missed_and_overlapping_fires_are_recorded_as_skipped() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let late = make(&team, owner, every(3600)).await;
    due(&db, late, tara_team::GRACE_SECS + 60).await;
    team.tick(&chat, false).await.unwrap();
    assert_eq!(jobs(&db, late).await[0].1, "skipped");
    assert!(chat.started().is_empty(), "a fire missed by hours is not run late");

    let busy = make(&team, owner, every(3600)).await;
    due(&db, busy, 1).await;
    team.tick(&chat, false).await.unwrap();
    // The first run is still going when the next fire comes.
    due(&db, busy, 1).await;
    team.tick(&chat, false).await.unwrap();
    let list = jobs(&db, busy).await;
    assert_eq!(list.len(), 2);
    assert_eq!((list[0].1.as_str(), list[1].1.as_str()), ("started", "skipped"));
    assert_eq!(list[1].2.as_deref(), Some("The last run was still going"));
    assert_eq!(chat.started().len(), 1);
}

#[tokio::test]
async fn run_now_is_idempotent_and_a_second_run_waits_for_the_first() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, Trigger::Event { topic: "spaces.upload".into() }).await;
    let first = team.run_now(owner, id, "click").await.unwrap();
    assert_eq!(team.run_now(owner, id, "click").await.unwrap(), first);
    team.run_now(owner, id, "another click").await.unwrap();
    let tick = team.tick(&chat, false).await.unwrap();
    assert_eq!((tick.started, tick.retried), (1, 0), "one starts, the other is not taken while it runs");
    let waiting = jobs(&db, id).await;
    assert_eq!(waiting[1].1, "queued");
    assert_eq!(waiting[1].3, 0, "waiting for the agent's own run uses no try");
    // Once the first ends, the second starts.
    chat.end(chat.started()[0].turn, TurnState::Done);
    assert_eq!(team.tick(&chat, true).await.unwrap().finished, 1);
    assert_eq!(team.tick(&chat, false).await.unwrap().started, 1);
}

#[tokio::test]
async fn events_reach_only_their_owners_listening_agents() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let (owner, other) = (member(&db, 10_000).await, member(&db, 10_000).await);
    let listening = make(&team, owner, Trigger::Event { topic: "spaces.upload".into() }).await;
    let elsewhere = make(
        &team,
        owner,
        Trigger::Event {
            topic: "calendar.invite".into(),
        },
    )
    .await;
    let theirs = make(&team, other, Trigger::Event { topic: "spaces.upload".into() }).await;
    assert_eq!(team.emit(owner, "spaces.upload", "upload-1", "A file was added: file f1").await.unwrap(), 1);
    assert_eq!(
        team.emit(owner, "spaces.upload", "upload-1", "").await.unwrap(),
        0,
        "the same event queues nothing more"
    );
    assert_eq!(team.emit(owner, "Bad Topic", "x", "").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(
        team.emit(owner, "spaces.upload", "y", &"d".repeat(501)).await.unwrap_err().0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(jobs(&db, listening).await.len(), 1);
    assert!(jobs(&db, elsewhere).await.is_empty() && jobs(&db, theirs).await.is_empty());
    team.tick(&chat, false).await.unwrap();
    let text = &chat.started()[0].text;
    assert!(
        text.contains("event spaces.upload") && text.contains("What happened: A file was added: file f1"),
        "{text}"
    );
}

#[tokio::test]
async fn a_one_off_agent_runs_and_turns_itself_off() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let at: String = sqlx::query_scalar("SELECT to_char(now() + interval '1 day', 'YYYY-MM-DD\"T\"HH24:MI:SSOF')")
        .fetch_one(&db)
        .await
        .unwrap();
    let id = make(&team, owner, Trigger::Once { at }).await;
    due(&db, id, 1).await;
    assert_eq!(team.tick(&chat, false).await.unwrap().started, 1);
    let agent = team.read(owner, id).await.unwrap();
    assert_eq!((agent["enabled"].clone(), agent["pausedReason"].clone()), (json!(false), json!("Ran once")));
    // Turning it back on needs a moment still ahead.
    let on = tara_team::AgentChange {
        enabled: Some(true),
        ..Default::default()
    };
    sqlx::query("UPDATE core.team_agent SET once_at = now() - interval '1 minute' WHERE id = $1")
        .bind(id)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(team.change(owner, id, &on).await.unwrap_err().0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_lease_that_ran_out_goes_to_another_copy() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, every(3600)).await;
    team.run_now(owner, id, "k").await.unwrap();
    // A copy took it and died: leased, epoch 1, lease over.
    sqlx::query("UPDATE core.team_job SET status = 'leased', epoch = 1, attempts = 1, lease_until = now() - interval '1 second'")
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(team.tick(&chat, false).await.unwrap().started, 1);
    let row = sqlx::query("SELECT status, epoch, attempts FROM core.team_job").fetch_one(&db).await.unwrap();
    assert_eq!(
        (row.get::<String, _>("status"), row.get::<i64, _>("epoch"), row.get::<i32, _>("attempts")),
        ("started".into(), 2, 2)
    );
    // A job that kept losing its lease stops after its tries.
    let other = make(&team, owner, every(3600)).await;
    team.run_now(owner, other, "k2").await.unwrap();
    sqlx::query("UPDATE core.team_job SET status = 'leased', attempts = $1, lease_until = now() - interval '1 second' WHERE key = 'manual:k2'")
        .bind(tara_team::MAX_TRIES)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(team.tick(&chat, false).await.unwrap().failed, 1);
}

#[tokio::test]
async fn many_copies_start_each_run_once_and_keep_each_account_to_its_limit() {
    let Some((db, team)) = setup().await else { return };
    let chat = Arc::new(Chat::default());
    *chat.slow.lock().unwrap() = Some(Duration::from_millis(20));
    let mut accounts = Vec::new();
    for _ in 0..4 {
        let account = member(&db, 10_000).await;
        for n in 0..3 {
            let id = make(&team, account, every(3600)).await;
            team.run_now(account, id, &format!("go {n}")).await.unwrap();
        }
        accounts.push(account);
    }
    let copies: Vec<Team> = (0..4)
        .map(|_| {
            Team::new(db.clone()).with_limits(Limits {
                at_once: 3,
                ..Limits::default()
            })
        })
        .collect();
    let mut work = tokio::task::JoinSet::new();
    for copy in copies {
        let chat = chat.clone();
        work.spawn(async move {
            for _ in 0..5 {
                copy.tick(chat.as_ref(), false).await.unwrap();
            }
        });
    }
    while let Some(done) = work.join_next().await {
        done.unwrap();
    }
    let started = chat.started();
    let mut per_turn: HashMap<Uuid, usize> = HashMap::new();
    let mut per_account: HashMap<Uuid, usize> = HashMap::new();
    for run in &started {
        *per_turn.entry(run.turn).or_default() += 1;
        *per_account.entry(run.account).or_default() += 1;
    }
    assert!(per_turn.values().all(|&n| n == 1), "a run was started twice: {per_turn:?}");
    // Nothing ends, so each account stays at its 2 runs at once.
    for account in &accounts {
        assert_eq!(per_account.get(account), Some(&2), "{per_account:?}");
    }
    let queued: i64 = sqlx::query_scalar("SELECT count(*) FROM core.team_job WHERE status = 'queued'")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(queued, 4, "one run of each account still waits for a free slot");
}

#[tokio::test]
async fn actions_work_through_the_app_contract() {
    let Some((db, team)) = setup().await else { return };
    let owner = member(&db, 0).await;
    let names: Vec<&str> = team.specs().iter().map(|spec| spec.name).collect();
    assert_eq!(
        names,
        [
            "team_list_agents",
            "team_create_agent",
            "team_update_agent",
            "team_remove_agent",
            "team_run_agent",
            "team_list_runs"
        ]
    );
    assert!(team.specs().iter().filter(|spec| spec.ask_first).count() == 4);
    let made = team
        .run(
            owner,
            "team_create_agent",
            json!({"name": "Weekly", "brief": "Sum up my week", "model": "m", "trigger": "cron", "cron": "@weekly", "zone": "Asia/Yangon"}),
            "a",
        )
        .await
        .unwrap();
    assert_eq!(made["trigger"], json!({"kind": "cron", "cron": "@weekly", "zone": "Asia/Yangon"}));
    let id = made["agentId"].clone();
    let changed = team
        .run(
            owner,
            "team_update_agent",
            json!({"agentId": id, "trigger": "every", "everySeconds": 7200}),
            "b",
        )
        .await
        .unwrap();
    assert_eq!(changed["trigger"], json!({"kind": "every", "seconds": 7200}));
    let refused = team
        .run(owner, "team_update_agent", json!({"agentId": id, "cron": "@daily"}), "c")
        .await
        .unwrap_err();
    assert_eq!(refused.0, StatusCode::BAD_REQUEST);
    let refused = team
        .run(
            owner,
            "team_create_agent",
            json!({"name": "x", "brief": "y", "model": "m", "trigger": "cron"}),
            "d",
        )
        .await;
    assert_eq!(refused.unwrap_err().0, StatusCode::BAD_REQUEST);
    let run = team.run(owner, "team_run_agent", json!({"agentId": id}), "e").await.unwrap();
    assert_eq!(run["status"], "queued");
    let runs = team.run(owner, "team_list_runs", json!({"agentId": id}), "f").await.unwrap();
    assert_eq!(runs["runs"][0]["kind"], "manual");
    team.run(owner, "team_remove_agent", json!({"agentId": id}), "g").await.unwrap();
    assert_eq!(
        jobs(&db, id.as_str().unwrap().parse().unwrap()).await[0].1,
        "skipped",
        "its queued run is dropped"
    );
    assert_eq!(team.run(owner, "team_list_agents", json!({}), "h").await.unwrap(), json!({"agents": []}));
}

#[tokio::test]
async fn a_turned_off_account_is_skipped_without_counting_against_its_agent() {
    let Some((db, team)) = setup().await else { return };
    let chat = Chat::default();
    let owner = member(&db, 10_000).await;
    let id = make(&team, owner, every(3600)).await;
    sqlx::query("UPDATE core.account SET active = false WHERE id = $1")
        .bind(owner)
        .execute(&db)
        .await
        .unwrap();
    team.run_now(owner, id, "k").await.unwrap();
    assert_eq!(team.tick(&chat, false).await.unwrap().skipped, 1);
    assert!(chat.started().is_empty());
    assert_eq!(jobs(&db, id).await[0].2.as_deref(), Some("The account is turned off"));
    assert_eq!(team.read(owner, id).await.unwrap()["failures"], 0);
}

#[tokio::test]
async fn only_finished_jobs_past_their_keep_are_pruned() {
    let Some((db, team)) = setup().await else { return };
    let owner = member(&db, 0).await;
    let id = make(&team, owner, every(3600)).await;
    let add = |key: &'static str, status: &'static str, days_ago: i32| {
        let db = db.clone();
        async move {
            sqlx::query(
                "INSERT INTO core.team_job (id, agent_id, account_id, key, status, due_at, created_at, finished_at)
                 VALUES ($1, $2, $3, $4, $5, now() - make_interval(days => $6), now() - make_interval(days => $6),
                         CASE WHEN $5 IN ('done', 'failed', 'skipped') THEN now() - make_interval(days => $6) END)",
            )
            .bind(Uuid::new_v4())
            .bind(id)
            .bind(owner)
            .bind(key)
            .bind(status)
            .bind(days_ago)
            .execute(&db)
            .await
            .unwrap();
        }
    };
    let keep = tara_team::KEEP_DAYS;
    add("old-done", "done", keep + 1).await;
    add("old-failed", "failed", keep + 5).await;
    add("old-skipped", "skipped", keep + 30).await;
    add("recent-done", "done", keep - 1).await;
    add("old-queued", "queued", keep + 30).await;
    add("old-started", "started", keep + 30).await;
    assert_eq!(team.prune().await.unwrap(), 3);
    assert_eq!(team.prune().await.unwrap(), 0, "nothing more to do");
    let left: Vec<String> = jobs(&db, id).await.into_iter().map(|job| job.0).collect();
    assert_eq!(left.len(), 3);
    for key in ["recent-done", "old-queued", "old-started"] {
        assert!(left.contains(&key.to_string()), "{key} kept: {left:?}");
    }
}
