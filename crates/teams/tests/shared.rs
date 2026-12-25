//! Shared notes and the Brain over HTTP, against a real database: who may see a note, two saves from one version, keys
//! refused, and what the Brain shows.
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_notes::Notes;
use tara_people::People;
use tara_realtime::Realtime;
use tara_teams::{Open, Teams, router};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"teams-shared-test-secret";
const SECRET_WORD: &str = "zebra-harbour-7731";

fn teams(db: &PgPool) -> Teams {
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    Teams {
        db: db.clone(),
        auth,
        realtime: Realtime::off(),
        notes: Notes::new(db.clone()),
        people: People::new(db.clone()),
        open: Open::Everyone,
    }
}

/// A person signed in with a real session row and a token signed the way sign-in signs it.
async fn signed_in(db: &PgPool, name: &str) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
        .bind(user)
        .bind(name)
        .bind(format!("{user}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(user).execute(db).await.unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(Uuid::new_v4().to_string())
        .execute(db)
        .await
        .unwrap();
    let exp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() + 3600;
    let mut header = Header::new(Algorithm::HS256);
    header.kid = Some("test".into());
    let claims = json!({"sub": user, "sid": session, "iss": "tara", "aud": "tara-core", "exp": exp});
    let token = encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap();
    (user, token)
}

/// A team with `owner` as its owner.
async fn team(db: &PgPool, owner: Uuid) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id, account_kind) VALUES ($1, 'team')")
        .bind(id)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.team (id, name, colour, created_by) VALUES ($1, 'Studio', 'blue', $2)")
        .bind(id)
        .bind(owner)
        .execute(db)
        .await
        .unwrap();
    join(db, id, owner, "owner").await;
    id
}

async fn join(db: &PgPool, team: Uuid, who: Uuid, role: &str) {
    sqlx::query("INSERT INTO core.team_member (team_id, account_id, role) VALUES ($1, $2, $3)")
        .bind(team)
        .bind(who)
        .bind(role)
        .execute(db)
        .await
        .unwrap();
}

async fn call(teams: &Teams, method: &str, uri: &str, token: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let body = match body {
        Some(value) => {
            request = request.header(header::CONTENT_TYPE, "application/json");
            Body::from(value.to_string())
        }
        None => Body::empty(),
    };
    let response = router(teams.clone()).oneshot(request.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn key() -> String {
    Uuid::new_v4().to_string()
}

async fn make_note(teams: &Teams, team: Uuid, token: &str, title: &str, markdown: &str) -> String {
    let (status, body) = call(
        teams,
        "POST",
        &format!("/v1/teams/{team}/notes"),
        Some(token),
        Some(json!({"title": title, "markdown": markdown, "key": key()})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["id"].as_str().unwrap().to_owned()
}

/// Every route, with a body that parses, so the refusal comes from the handler and not from the request's shape.
fn routes(team: Uuid, note: &str) -> Vec<(&'static str, String, Option<Value>)> {
    let edit = json!({"version": 1, "markdown": "x"});
    vec![
        ("GET", format!("/v1/teams/{team}/notes"), None),
        (
            "POST",
            format!("/v1/teams/{team}/notes"),
            Some(json!({"title": "t", "markdown": "x", "key": key()})),
        ),
        ("GET", format!("/v1/teams/{team}/notes/{note}"), None),
        ("PUT", format!("/v1/teams/{team}/notes/{note}"), Some(edit)),
        ("GET", format!("/v1/teams/{team}/notes/{note}/versions"), None),
        ("GET", format!("/v1/teams/{team}/notes/{note}/versions/1"), None),
        ("POST", format!("/v1/teams/{team}/notes/{note}/restore"), Some(json!({"version": 1, "from": 1}))),
        ("GET", format!("/v1/teams/{team}/brain"), None),
    ]
}

#[tokio::test]
async fn two_members_saving_from_one_version_one_wins_and_nothing_is_lost() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, sam_token) = signed_in(&db, "Sam").await;
    let (lee, lee_token) = signed_in(&db, "Lee").await;
    let team = team(&db, sam).await;
    join(&db, team, lee, "member").await;
    let note = make_note(&teams, team, &sam_token, "Pricing", "Old text").await;
    let uri = format!("/v1/teams/{team}/notes/{note}");

    let (status, sams) = call(&teams, "PUT", &uri, Some(&sam_token), Some(json!({"version": 1, "markdown": "Sam's text"}))).await;
    assert_eq!((status, sams["version"].clone()), (StatusCode::OK, json!(2)), "{sams}");
    assert_eq!(sams["by"], json!({"id": sam, "name": "Sam"}));

    let (status, refused) = call(&teams, "PUT", &uri, Some(&lee_token), Some(json!({"version": 1, "title": "Lee's title"}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert!(refused["error"]["message"].as_str().is_some_and(|text| !text.is_empty()));
    assert_eq!(
        (refused["note"]["version"].clone(), refused["note"]["markdown"].clone()),
        (json!(2), json!("Sam's text"))
    );
    assert_eq!(refused["note"]["title"], "Pricing");

    // Lee saves again from the version shown in the refusal: Sam's text is still there.
    let (status, lees) = call(&teams, "PUT", &uri, Some(&lee_token), Some(json!({"version": 2, "title": "Lee's title"}))).await;
    assert_eq!(status, StatusCode::OK, "{lees}");
    assert_eq!(
        (lees["version"].clone(), lees["markdown"].clone(), lees["title"].clone()),
        (json!(3), json!("Sam's text"), json!("Lee's title"))
    );
    let (status, listed) = call(&teams, "GET", &format!("{uri}/versions"), Some(&lee_token), None).await;
    assert_eq!(status, StatusCode::OK);
    let versions: Vec<Value> = listed["versions"].as_array().unwrap().iter().map(|v| v["version"].clone()).collect();
    assert_eq!(versions, vec![json!(3), json!(2), json!(1)]);
}

#[tokio::test]
async fn twenty_saves_from_one_version_exactly_one_wins() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, token) = signed_in(&db, "Sam").await;
    let team = team(&db, sam).await;
    let note = make_note(&teams, team, &token, "Race", "start").await;
    let uri = format!("/v1/teams/{team}/notes/{note}");
    let mut tasks = Vec::new();
    for n in 0..20 {
        let (teams, token, uri) = (teams.clone(), token.clone(), uri.clone());
        tasks.push(tokio::spawn(async move {
            call(&teams, "PUT", &uri, Some(&token), Some(json!({"version": 1, "markdown": format!("write {n}")})))
                .await
                .0
        }));
    }
    let mut statuses = Vec::new();
    for task in tasks {
        statuses.push(task.await.unwrap());
    }
    assert_eq!(statuses.iter().filter(|s| **s == StatusCode::OK).count(), 1, "{statuses:?}");
    assert_eq!(statuses.iter().filter(|s| **s == StatusCode::CONFLICT).count(), 19);
    let (_, now) = call(&teams, "GET", &uri, Some(&token), None).await;
    assert_eq!(now["version"], 2);
}

#[tokio::test]
async fn versions_restore_and_archive_leave_a_trail() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, token) = signed_in(&db, "Sam").await;
    let team = team(&db, sam).await;
    let note = make_note(&teams, team, &token, "Plan", "one").await;
    let uri = format!("/v1/teams/{team}/notes/{note}");
    call(&teams, "PUT", &uri, Some(&token), Some(json!({"version": 1, "markdown": "two"}))).await;
    call(&teams, "PUT", &uri, Some(&token), Some(json!({"version": 2, "markdown": "three"}))).await;

    let (status, old) = call(&teams, "GET", &format!("{uri}/versions/1"), Some(&token), None).await;
    assert_eq!(
        (status, old["markdown"].clone(), old["version"].clone()),
        (StatusCode::OK, json!("one"), json!(1))
    );
    let (status, _) = call(&teams, "GET", &format!("{uri}/versions/9"), Some(&token), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, stale) = call(&teams, "POST", &format!("{uri}/restore"), Some(&token), Some(json!({"version": 2, "from": 1}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{stale}");
    let (status, back) = call(&teams, "POST", &format!("{uri}/restore"), Some(&token), Some(json!({"version": 3, "from": 1}))).await;
    assert_eq!(
        (status, back["version"].clone(), back["markdown"].clone()),
        (StatusCode::OK, json!(4), json!("one")),
        "{back}"
    );
    let (_, now) = call(&teams, "GET", &format!("{uri}/versions/3"), Some(&token), None).await;
    assert_eq!(now["markdown"], "three", "history is kept");

    call(&teams, "PUT", &uri, Some(&token), Some(json!({"version": 4, "archived": true}))).await;
    call(&teams, "PUT", &uri, Some(&token), Some(json!({"version": 5, "archived": false}))).await;
    let kinds: Vec<String> = sqlx::query_scalar("SELECT kind FROM core.team_event WHERE team_id = $1 AND kind LIKE 'note%' ORDER BY id")
        .bind(team)
        .fetch_all(&db)
        .await
        .unwrap();
    assert_eq!(kinds, vec!["note_restored", "note_archived", "note_restored"]);
    let (_, listed) = call(&teams, "GET", &format!("/v1/teams/{team}/notes"), Some(&token), None).await;
    assert_eq!(listed["notes"][0]["byTara"], false);
    assert_eq!(listed["notes"][0]["by"], json!({"id": sam, "name": "Sam"}));
    assert!(listed["notes"][0].get("markdown").is_none(), "a list shows a preview only");
    let (_, archived) = call(&teams, "GET", &format!("/v1/teams/{team}/notes?archived=true"), Some(&token), None).await;
    assert_eq!(archived["notes"], json!([]));
}

#[tokio::test]
async fn another_team_and_personal_notes_are_404_through_a_team() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, token) = signed_in(&db, "Sam").await;
    let ours = team(&db, sam).await;
    let (other, other_token) = signed_in(&db, "Other").await;
    let theirs = team(&db, other).await;
    let note = make_note(&teams, ours, &token, "Ours", "text").await;
    let theirs_note = make_note(&teams, theirs, &other_token, "Theirs", "text").await;
    let personal = teams.notes.write(sam, "Mine", "private", &key()).await.unwrap().to_string();
    // Sam is not in `theirs`: its note is not there through `ours`, and `ours` notes are not there through `theirs`.
    // A personal note is not there through a team either.
    let cases = [(theirs, note.clone()), (ours, theirs_note.clone()), (ours, personal.clone())];
    for (through, id) in cases {
        for (method, uri, body) in routes(through, &id).into_iter().filter(|(_, uri, _)| uri.contains(&id)) {
            let (status, _) = call(&teams, method, &uri, Some(token.as_str()), body).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
        }
    }
    // And a team note is not a personal one.
    assert_eq!(teams.notes.read(sam, note.parse().unwrap()).await.unwrap_err().0, StatusCode::NOT_FOUND);
    let (_, listed) = call(&teams, "GET", &format!("/v1/teams/{ours}/notes"), Some(token.as_str()), None).await;
    assert_eq!(listed["notes"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn outsiders_removed_members_and_closed_teams_see_nothing() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, sam_token) = signed_in(&db, "Sam").await;
    let (gone, gone_token) = signed_in(&db, "Gone").await;
    let (_, outsider_token) = signed_in(&db, "Outsider").await;
    let team = team(&db, sam).await;
    join(&db, team, gone, "member").await;
    let note = make_note(&teams, team, &sam_token, "Shared", "text").await;
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE team_id = $1 AND account_id = $2")
        .bind(team)
        .bind(gone)
        .execute(&db)
        .await
        .unwrap();
    for token in [&outsider_token, &gone_token] {
        for (method, uri, body) in routes(team, &note) {
            let (status, _) = call(&teams, method, &uri, Some(token.as_str()), body).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
        }
    }
    // Closed: the owner gets the same answer too.
    sqlx::query("UPDATE core.team SET closed_at = now() WHERE id = $1")
        .bind(team)
        .execute(&db)
        .await
        .unwrap();
    for (method, uri, body) in routes(team, &note) {
        let (status, _) = call(&teams, method, &uri, Some(sam_token.as_str()), body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
    }
}

#[tokio::test]
async fn api_keys_and_bad_tokens_are_refused() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, token) = signed_in(&db, "Sam").await;
    let team = team(&db, sam).await;
    let note = make_note(&teams, team, &token, "Keys", "text").await;
    for (method, path, body) in routes(team, &note) {
        assert_eq!(
            call(&teams, method, &path, None, body.clone()).await.0,
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
        assert_eq!(
            call(&teams, method, &path, Some("not-a-token"), body.clone()).await.0,
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
        for key in ["tara_gw_0123456789abcdef", "tara_sp_0123456789abcdef"] {
            assert_eq!(
                call(&teams, method, &path, Some(key), body.clone()).await.0,
                StatusCode::FORBIDDEN,
                "{method} {path} {key}"
            );
        }
    }
}

#[tokio::test]
async fn create_is_idempotent_and_refuses_bad_input() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, token) = signed_in(&db, "Sam").await;
    let team = team(&db, sam).await;
    let uri = format!("/v1/teams/{team}/notes");
    let body = json!({"title": "Once", "markdown": "text", "key": "req-1"});
    let (status, first) = call(&teams, "POST", &uri, Some(&token), Some(body.clone())).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, again) = call(&teams, "POST", &uri, Some(&token), Some(body)).await;
    assert_eq!((status, &again["id"]), (StatusCode::CREATED, &first["id"]));
    assert_eq!(again["version"], 1);

    // Tara's copy of the same request, made for Sam, is the same note too.
    let by_tara = teams.notes.write_shared(team, sam, true, "Once", "text", "req-1").await.unwrap();
    assert_eq!(by_tara.id.to_string(), first["id"].as_str().unwrap());
    let fresh = teams.notes.write_shared(team, sam, true, "Report", "text", "req-2").await.unwrap();
    assert!(fresh.by_tara);
    assert_eq!(fresh.by, Some(sam));

    for bad in [
        json!({"title": " ", "markdown": "x", "key": "k"}),
        json!({"title": "t", "markdown": "x", "key": ""}),
    ] {
        let (status, _) = call(&teams, "POST", &uri, Some(&token), Some(bad.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    // A field it does not know is refused by the request parser before the handler runs.
    let (status, _) = call(
        &teams,
        "POST",
        &uri,
        Some(&token),
        Some(json!({"title": "t", "markdown": "x", "key": "k", "extra": 1})),
    )
    .await;
    assert!(status.is_client_error(), "{status}");
}

#[tokio::test]
async fn the_brain_shows_titles_and_summaries_never_the_words() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, sam_token) = signed_in(&db, "Sam").await;
    let (lee, lee_token) = signed_in(&db, "Lee").await;
    let team = team(&db, sam).await;
    join(&db, team, lee, "member").await;
    let note = make_note(&teams, team, &sam_token, "Pricing notes", "text").await;
    let note_id: Uuid = note.parse().unwrap();

    // Sam's session: running, a summary, a message with the secret word, and a note it touched.
    let sams_chat = Uuid::new_v4();
    sqlx::query("INSERT INTO core.chat (id, account_id, member_id, title) VALUES ($1, $2, $3, 'Pricing with Tara')")
        .bind(sams_chat)
        .bind(team)
        .bind(sam)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.chat_brain (chat_id, account_id, title, summary) VALUES ($1, $2, 'Pricing', 'Works out the tiers.')")
        .bind(sams_chat)
        .bind(team)
        .execute(&db)
        .await
        .unwrap();
    let turn = Uuid::new_v4();
    sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status) VALUES ($1, $2, $3, 'm', 'running')")
        .bind(turn)
        .bind(sams_chat)
        .bind(team)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)")
        .bind(turn)
        .bind(json!({"text": format!("the code is {SECRET_WORD}")}))
        .execute(&db)
        .await
        .unwrap();
    tara_teams::touch(&db, team, sams_chat, "note", note_id, true).await.unwrap();

    // Lee's session: finished, and archived sessions and personal chats stay out.
    let lees_chat = Uuid::new_v4();
    sqlx::query("INSERT INTO core.chat (id, account_id, member_id, title) VALUES ($1, $2, $3, 'My salary is private')")
        .bind(lees_chat)
        .bind(team)
        .bind(lee)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.chat (id, account_id, member_id, title, archived_at) VALUES ($1, $2, $3, 'Old', now())")
        .bind(Uuid::new_v4())
        .bind(team)
        .bind(lee)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 'Personal')")
        .bind(Uuid::new_v4())
        .bind(sam)
        .execute(&db)
        .await
        .unwrap();

    let (status, brain) = call(&teams, "GET", &format!("/v1/teams/{team}/brain"), Some(&sam_token), None).await;
    assert_eq!(status, StatusCode::OK, "{brain}");
    let sessions = brain["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 2, "{brain}");
    let mine = sessions.iter().find(|s| s["id"] == json!(sams_chat)).unwrap();
    assert_eq!(
        (mine["title"].clone(), mine["summary"].clone()),
        (json!("Pricing with Tara"), json!("Works out the tiers."))
    );
    assert_eq!((mine["working"].clone(), mine["mine"].clone()), (json!(true), json!(true)));
    assert_eq!(mine["who"], json!(sam));
    assert_eq!(mine["touched"], json!([note_id]));
    let theirs = sessions.iter().find(|s| s["id"] != json!(sams_chat)).unwrap();
    assert_eq!(
        (theirs["working"].clone(), theirs["mine"].clone(), theirs["summary"].clone()),
        (json!(false), json!(false), json!(""))
    );
    assert_eq!(brain["notes"], json!([{"id": note_id, "title": "Pricing notes"}]));
    // A new session's title is the first words its member wrote: nobody else reads them.
    assert_eq!(theirs["title"], json!("Private session"));
    assert!(!brain.to_string().contains("salary"), "{brain}");
    assert!(!brain.to_string().contains(SECRET_WORD), "the Brain never shows the words of a session");

    // Seen from Lee's side the same, and still no words.
    let (_, from_lee) = call(&teams, "GET", &format!("/v1/teams/{team}/brain"), Some(&lee_token), None).await;
    assert!(!from_lee.to_string().contains(SECRET_WORD));
    assert!(from_lee.to_string().contains("My salary is private") && !from_lee.to_string().contains("Pricing with Tara"));
    assert_eq!(from_lee["sessions"].as_array().unwrap().iter().filter(|s| s["mine"] == json!(true)).count(), 1);

    // Lee leaves: the session stays with the name, and the person is listed as left.
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE team_id = $1 AND account_id = $2")
        .bind(team)
        .bind(lee)
        .execute(&db)
        .await
        .unwrap();
    let (_, after) = call(&teams, "GET", &format!("/v1/teams/{team}/brain"), Some(&sam_token), None).await;
    assert_eq!(after["sessions"].as_array().unwrap().len(), 2);
    let people = after["people"].as_array().unwrap();
    let lee_row = people.iter().find(|p| p["id"] == json!(lee)).unwrap();
    assert_eq!((lee_row["role"].clone(), lee_row["name"].clone()), (json!("left"), json!("Lee")));
    assert!(!after.to_string().contains(SECRET_WORD));
}

#[tokio::test]
async fn a_member_edits_a_note_but_only_the_owner_or_an_admin_archives_it() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let teams = teams(&db);
    let (sam, sam_token) = signed_in(&db, "Sam").await;
    let (lee, lee_token) = signed_in(&db, "Lee").await;
    let team = team(&db, sam).await;
    join(&db, team, lee, "member").await;
    let note = make_note(&teams, team, &lee_token, "Plan", "text").await;
    let at = format!("/v1/teams/{team}/notes/{note}");
    let archive = |version: i32, archived: bool| Some(json!({"version": version, "archived": archived}));
    assert_eq!(call(&teams, "PUT", &at, Some(&lee_token), archive(1, true)).await.0, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &teams,
        "PUT",
        &at,
        Some(&lee_token),
        Some(json!({"version": 1, "markdown": "more", "archived": false})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(call(&teams, "PUT", &at, Some(&sam_token), archive(2, true)).await.0, StatusCode::OK);
    assert_eq!(call(&teams, "PUT", &at, Some(&lee_token), archive(3, false)).await.0, StatusCode::FORBIDDEN);
}
