//! Shared notes against a real database: versions, the refusal of a stale change, restore, and what a team may not see.
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_notes::{Changed, Notes, SharedNote};

use uuid::Uuid;

async fn person(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn team(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id, account_kind) VALUES ($1, 'team')")
        .bind(id)
        .execute(db)
        .await
        .unwrap();
    id
}

async fn made(notes: &Notes, team: Uuid, who: Uuid, title: &str, markdown: &str) -> SharedNote {
    notes
        .write_shared(team, who, false, title, markdown, &Uuid::new_v4().to_string())
        .await
        .unwrap()
}

fn saved(changed: tara_db::Result<Changed>) -> SharedNote {
    match changed {
        Ok(Changed::Saved(note)) => note,
        other => panic!("expected a saved note, got {other:?}"),
    }
}

fn stale(changed: tara_db::Result<Changed>) -> SharedNote {
    match changed {
        Ok(Changed::Stale(note)) => note,
        other => panic!("expected a stale refusal, got {other:?}"),
    }
}

fn error(result: Result<impl std::fmt::Debug, tara_db::Error>) -> StatusCode {
    result.expect_err("expected an error").0
}

#[tokio::test]
async fn two_saves_from_one_version_one_wins_and_nothing_is_lost() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, sam, lee) = (team(&db).await, person(&db).await, person(&db).await);
    let first = made(&notes, team, sam, "Pricing", "Old text").await;
    assert_eq!((first.version, first.by, first.by_tara), (1, Some(sam), false));

    let sams = notes.change_shared(team, sam, false, first.id, 1, None, Some("Sam's text"), None).await;
    let lees = notes.change_shared(team, lee, false, first.id, 1, Some("Lee's title"), None, None).await;
    let winner = saved(sams);
    let refused = stale(lees);
    assert_eq!((winner.version, winner.markdown.as_str()), (2, "Sam's text"));
    assert_eq!(
        (refused.version, refused.markdown.as_str(), refused.title.as_str()),
        (2, "Sam's text", "Pricing")
    );

    // Lee retries from the current version: nothing of Sam's is lost.
    let retried = saved(notes.change_shared(team, lee, false, first.id, 2, Some("Lee's title"), None, None).await);
    assert_eq!(
        (retried.version, retried.title.as_str(), retried.markdown.as_str(), retried.by),
        (3, "Lee's title", "Sam's text", Some(lee))
    );
    let versions = notes.versions(team, first.id).await.unwrap();
    assert_eq!(versions.iter().map(|v| v.version).collect::<Vec<_>>(), vec![3, 2, 1]);
    assert_eq!(notes.version(team, first.id, 1).await.unwrap().markdown.as_deref(), Some("Old text"));
}

#[tokio::test]
async fn twenty_changes_from_one_version_exactly_one_wins() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, who) = (team(&db).await, person(&db).await);
    let note = made(&notes, team, who, "Race", "start").await;
    let mut tasks = Vec::new();
    for n in 0..20 {
        let notes = notes.clone();
        tasks.push(tokio::spawn(async move {
            let text = format!("write {n}");
            notes
                .change_shared(team, who, false, note.id, 1, None, Some(text.as_str()), None)
                .await
                .unwrap()
        }));
    }
    let mut winners = 0;
    for task in tasks {
        if let Changed::Saved(_) = task.await.unwrap() {
            winners += 1;
        }
    }
    assert_eq!(winners, 1);
    let now = notes.read_shared(team, note.id).await.unwrap();
    assert_eq!(now.version, 2);
    assert_eq!(notes.versions(team, note.id).await.unwrap().len(), 2);
}

#[tokio::test]
async fn a_change_that_changes_nothing_keeps_the_version_and_archiving_counts() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, who) = (team(&db).await, person(&db).await);
    let note = made(&notes, team, who, "Same", "same").await;
    let same = saved(notes.change_shared(team, who, false, note.id, 1, Some("Same"), Some("same"), Some(false)).await);
    assert_eq!((same.version, notes.versions(team, note.id).await.unwrap().len()), (1, 1));

    let archived = saved(notes.change_shared(team, who, true, note.id, 1, None, None, Some(true)).await);
    assert_eq!((archived.version, archived.archived, archived.by_tara), (2, true, true));
    assert_eq!(notes.list_shared(team, "", true).await.unwrap().len(), 1);
    assert!(notes.list_shared(team, "", false).await.unwrap().is_empty());
}

#[tokio::test]
async fn versions_and_restore_never_rewrite_history() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, who) = (team(&db).await, person(&db).await);
    let note = made(&notes, team, who, "Plan", "one").await;
    saved(notes.change_shared(team, who, false, note.id, 1, None, Some("two"), None).await);
    saved(notes.change_shared(team, who, true, note.id, 2, Some("Plan B"), Some("three"), None).await);

    let listed = notes.versions(team, note.id).await.unwrap();
    assert_eq!(
        listed.iter().map(|v| (v.version, v.by_tara)).collect::<Vec<_>>(),
        vec![(3, true), (2, false), (1, false)]
    );
    let old = notes.version(team, note.id, 1).await.unwrap();
    assert_eq!((old.title.as_str(), old.markdown.as_deref()), ("Plan", Some("one")));
    assert_eq!(notes.version(team, note.id, 3).await.unwrap().markdown.as_deref(), Some("three"));
    assert_eq!(error(notes.version(team, note.id, 9).await), StatusCode::NOT_FOUND);

    // Restoring from an old copy is refused, the same as any other stale change.
    let refused = stale(notes.restore(team, who, note.id, 2, 1).await);
    assert_eq!(refused.version, 3);
    let back = saved(notes.restore(team, who, note.id, 3, 1).await);
    assert_eq!(
        (back.version, back.title.as_str(), back.markdown.as_str(), back.by),
        (4, "Plan", "one", Some(who))
    );
    let all = notes.versions(team, note.id).await.unwrap();
    assert_eq!(all.len(), 4);
    assert_eq!(notes.version(team, note.id, 3).await.unwrap().markdown.as_deref(), Some("three"));
    assert_eq!(error(notes.restore(team, who, note.id, 4, 77).await), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn create_is_idempotent_per_team_and_has_a_daily_limit() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, other, who) = (team(&db).await, team(&db).await, person(&db).await);
    let key = Uuid::new_v4().to_string();
    let first = notes.write_shared(team, who, true, "Report", "text", &key).await.unwrap();
    let again = notes.write_shared(team, who, true, "Report", "text", &key).await.unwrap();
    assert_eq!(first.id, again.id);
    assert!(first.by_tara);
    let elsewhere = notes.write_shared(other, who, false, "Report", "text", &key).await.unwrap();
    assert_ne!(elsewhere.id, first.id);

    for n in 1..tara_notes::SHARED_PER_DAY {
        made(&notes, team, who, &format!("Note {n}"), "x").await;
    }
    let full = notes.write_shared(team, who, false, "One too many", "x", &Uuid::new_v4().to_string()).await;
    assert_eq!(error(full), StatusCode::TOO_MANY_REQUESTS);
    // A repeat of an earlier request still answers with its note.
    assert_eq!(notes.write_shared(team, who, true, "Report", "text", &key).await.unwrap().id, first.id);
}

#[tokio::test]
async fn bad_input_is_refused() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, who) = (team(&db).await, person(&db).await);
    let key = Uuid::new_v4().to_string();
    assert_eq!(error(notes.write_shared(team, who, false, " ", "x", &key).await), StatusCode::BAD_REQUEST);
    let long = "x".repeat(40_001);
    assert_eq!(error(notes.write_shared(team, who, false, "t", &long, &key).await), StatusCode::BAD_REQUEST);
    assert_eq!(error(notes.write_shared(team, who, false, "t", "x", "").await), StatusCode::BAD_REQUEST);
    let note = made(&notes, team, who, "t", "x").await;
    assert_eq!(
        error(notes.change_shared(team, who, false, note.id, 1, Some(""), None, None).await),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        error(notes.change_shared(team, who, false, note.id, 1, None, Some(long.as_str()), None).await),
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn a_team_and_personal_notes_never_reach_each_other() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let notes = Notes::new(db.clone());
    let (team, other_team, who) = (team(&db).await, team(&db).await, person(&db).await);
    let shared = made(&notes, team, who, "Team thing", "secret plan").await;
    let mine = notes.write(who, "Mine", "private", &Uuid::new_v4().to_string()).await.unwrap();

    // Through a team that is not the owner.
    assert_eq!(error(notes.read_shared(other_team, shared.id).await), StatusCode::NOT_FOUND);
    assert_eq!(error(notes.read_shared(team, mine).await), StatusCode::NOT_FOUND);
    assert_eq!(
        error(notes.change_shared(other_team, who, false, shared.id, 1, None, Some("x"), None).await),
        StatusCode::NOT_FOUND
    );
    assert_eq!(error(notes.versions(other_team, shared.id).await), StatusCode::NOT_FOUND);
    assert!(notes.list_shared(other_team, "", false).await.unwrap().is_empty());
    // Through personal notes.
    assert_eq!(error(notes.read(who, shared.id).await), StatusCode::NOT_FOUND);
    assert_eq!(error(notes.change(who, tara_notes_change(shared.id, "x")).await), StatusCode::NOT_FOUND);
    let personal = notes.list(who, "", false).await.unwrap();
    assert_eq!(personal.iter().map(|n| n.id).collect::<Vec<_>>(), vec![mine]);
    // The team's own list shows the team's note only.
    let listed = notes.list_shared(team, "", false).await.unwrap();
    assert_eq!(listed.iter().map(|n| n.id).collect::<Vec<_>>(), vec![shared.id]);
    assert_eq!(listed[0].preview, "secret plan");
}

fn tara_notes_change(id: Uuid, markdown: &str) -> tara_notes::Change {
    tara_notes::Change {
        note_id: id,
        title: None,
        markdown: Some(markdown.into()),
        archived: None,
    }
}
