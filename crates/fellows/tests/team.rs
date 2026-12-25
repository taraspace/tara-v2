//! Fellows in a team over HTTP, against a real database: who may do what with the shared one and with members' own.
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_fellows::{Fellows, team_router};
use tara_notes::Notes;
use tara_people::People;
use tara_realtime::Realtime;
use tara_teams::{Open, Teams};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"team-fellows-test-secret";

/// Teams' own routes too: leaving is one of them.
fn app(teams: &Teams) -> axum::Router {
    team_router(teams.clone(), Fellows::new(teams.db.clone(), "test")).merge(tara_teams::router(teams.clone()))
}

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
    let response = app(teams).oneshot(request.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

struct Setup {
    teams: Teams,
    team: Uuid,
    owner: (Uuid, String),
    lee: (Uuid, String),
    kai: (Uuid, String),
}

impl Setup {
    async fn act(&self, who: &(Uuid, String), action: &str, body: Value) -> (StatusCode, Value) {
        call(
            &self.teams,
            "POST",
            &format!("/v1/teams/{}/fellows/{action}", self.team),
            Some(&who.1),
            Some(body),
        )
        .await
    }

    async fn list(&self, who: &(Uuid, String)) -> Value {
        let (status, body) = call(&self.teams, "GET", &format!("/v1/teams/{}/fellows", self.team), Some(&who.1), None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// Makes one and gives its id.
    async fn make(&self, who: &(Uuid, String), name: &str, shared: bool, tasks: Value) -> String {
        let (status, body) = self
            .act(who, "create", json!({"name": name, "brief": "Calm", "shared": shared, "tasks": tasks}))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["id"].as_str().unwrap().to_owned()
    }

    async fn control(&self, name: &str, value: Value) {
        sqlx::query(
            "INSERT INTO core.team_control (team_id, control, value, changed_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (team_id, control) DO UPDATE SET value = EXCLUDED.value",
        )
        .bind(self.team)
        .bind(name)
        .bind(value)
        .bind(self.owner.0)
        .execute(&self.teams.db)
        .await
        .unwrap();
    }
}

async fn setup() -> Option<Setup> {
    let db = tara_db::testing::fresh_pool().await?;
    let teams = teams(&db);
    let (owner, lee, kai) = (signed_in(&db, "Sam").await, signed_in(&db, "Lee").await, signed_in(&db, "Kai").await);
    let team = team(&db, owner.0).await;
    join(&db, team, lee.0, "member").await;
    join(&db, team, kai.0, "member").await;
    let s = Setup { teams, team, owner, lee, kai };
    s.control("fellows", json!(true)).await;
    Some(s)
}

fn every(seconds: u32) -> Value {
    json!({"rule": {"kind": "every", "seconds": seconds}})
}

fn once() -> Value {
    json!({"rule": {"kind": "at", "at": (chrono::Utc::now() + chrono::Duration::minutes(5)).to_rfc3339()}})
}

#[tokio::test]
async fn strangers_keys_and_the_signed_out_find_no_fellows() {
    let Some(s) = setup().await else { return };
    let id = s.make(&s.owner, "Bao", true, json!([])).await;
    let stranger = signed_in(&s.teams.db, "Eve").await;
    let list = format!("/v1/teams/{}/fellows", s.team);
    for action in ["create", "update", "pause", "resume", "delete", "add_task", "stop_task", "adopt", "list"] {
        let body = json!({"fellowId": id, "name": "x", "brief": "x"});
        assert_eq!(s.act(&stranger, action, body.clone()).await.0, StatusCode::NOT_FOUND, "{action}");
        let (status, _) = call(&s.teams, "POST", &format!("{list}/{action}"), None, Some(body)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{action}");
    }
    assert_eq!(call(&s.teams, "GET", &list, Some(&stranger.1), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(call(&s.teams, "GET", &list, None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(s.act(&s.owner, "no_such", json!({})).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn nothing_is_made_or_started_while_fellows_are_off() {
    let Some(s) = setup().await else { return };
    let id = s.make(&s.lee, "Mine", false, json!([])).await;
    s.control("fellows", json!(false)).await;
    let task = json!({"fellowId": id, "task": {"brief": "x", "schedule": every(3600)}});
    for (action, body) in [
        ("create", json!({"name": "Bao", "brief": "Calm"})),
        ("add_task", task),
        ("resume", json!({"fellowId": id})),
    ] {
        assert_eq!(s.act(&s.lee, action, body).await.0, StatusCode::FORBIDDEN, "{action}");
    }
    // What is there is still seen, and can be stopped.
    let seen = s.list(&s.lee).await;
    assert_eq!((seen["on"].clone(), seen["fellows"][0]["name"].clone()), (json!(false), json!("Mine")));
    assert_eq!(s.act(&s.lee, "pause", json!({"fellowId": id})).await.0, StatusCode::OK);
}

#[tokio::test]
async fn the_shared_fellow_is_changed_by_the_owner_and_asked_once_by_anyone() {
    let Some(s) = setup().await else { return };
    let new = json!({"name": "Bao", "brief": "Calm", "shared": true});
    assert_eq!(s.act(&s.lee, "create", new.clone()).await.0, StatusCode::FORBIDDEN);
    let id = s.make(&s.owner, "Bao", true, json!([{"brief": "Weekly notes", "schedule": every(3600)}])).await;
    assert_eq!(s.act(&s.owner, "create", new).await.0, StatusCode::BAD_REQUEST, "one only");
    let seen = s.list(&s.lee).await;
    assert_eq!((seen["shared"]["id"].clone(), seen["lead"].clone()), (json!(id), json!(false)));
    let task = seen["shared"]["tasks"][0]["id"].clone();
    for (action, body) in [
        ("update", json!({"fellowId": id, "name": "Mine now"})),
        ("pause", json!({"fellowId": id})),
        ("resume", json!({"fellowId": id})),
        ("delete", json!({"fellowId": id})),
        ("stop_task", json!({"taskId": task})),
        ("adopt", json!({"fellowId": id})),
        ("add_task", json!({"fellowId": id, "task": {"brief": "x", "schedule": every(3600)}})),
    ] {
        assert_eq!(s.act(&s.lee, action, body).await.0, StatusCode::FORBIDDEN, "{action}");
    }
    let (status, body) = s
        .act(&s.lee, "add_task", json!({"fellowId": id, "task": {"brief": "Once", "schedule": once()}}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Every member opens its channel and its tasks' sessions, and nobody else does.
    let opens: Vec<bool> = sqlx::query_scalar(
        "SELECT core.opens_chat(c.account_id, c.member_id, w.who) FROM core.chat c, unnest($2::uuid[]) WITH ORDINALITY AS w(who, n)
         WHERE c.account_id = $1 GROUP BY 1, w.n ORDER BY w.n",
    )
    .bind(s.team)
    .bind(vec![s.owner.0, s.lee.0, s.kai.0, signed_in(&s.teams.db, "Eve").await.0])
    .fetch_all(&s.teams.db)
    .await
    .unwrap();
    assert_eq!(opens, [true, true, true, false]);
}

#[tokio::test]
async fn a_members_fellow_is_theirs_and_an_admin_may_only_pause_it() {
    let Some(s) = setup().await else { return };
    s.control("fellowsEach", json!(1)).await;
    let id = s.make(&s.lee, "Scout", false, json!([])).await;
    let more = json!({"name": "Two", "brief": "Calm"});
    assert_eq!(s.act(&s.lee, "create", more.clone()).await.0, StatusCode::BAD_REQUEST, "past the team's number");
    s.make(&s.kai, "Kai's", false, json!([])).await;
    // Too often for a team, and just right.
    for (seconds, status) in [(60, StatusCode::BAD_REQUEST), (900, StatusCode::OK)] {
        let task = json!({"fellowId": id, "task": {"brief": "x", "schedule": every(seconds)}});
        assert_eq!(s.act(&s.lee, "add_task", task).await.0, status);
    }
    // To another member it is not there. The owner sees its name and who made it, not what it was told.
    for action in ["update", "pause", "delete", "add_task"] {
        let body = json!({"fellowId": id, "name": "x", "task": {"brief": "x", "schedule": every(3600)}});
        let body = match action {
            "add_task" => json!({"fellowId": id, "task": body["task"]}),
            "update" => json!({"fellowId": id, "name": "x"}),
            _ => json!({"fellowId": id}),
        };
        assert_eq!(s.act(&s.kai, action, body).await.0, StatusCode::NOT_FOUND, "{action}");
    }
    assert_eq!(s.list(&s.kai).await["others"], json!([]));
    let seen = s.list(&s.owner).await;
    assert_eq!(
        (seen["others"][0]["name"].clone(), seen["others"][0]["maker"].clone()),
        (json!("Scout"), json!("Lee"))
    );
    assert!(!seen.to_string().contains("Calm"), "{seen}");
    assert_eq!(s.act(&s.owner, "update", json!({"fellowId": id, "name": "x"})).await.0, StatusCode::FORBIDDEN);
    assert_eq!(s.act(&s.owner, "delete", json!({"fellowId": id})).await.0, StatusCode::FORBIDDEN);
    // An admin's pause holds until an admin ends it, even if its maker pauses it too.
    let pick = json!({"fellowId": id});
    assert_eq!(s.act(&s.owner, "pause", pick.clone()).await.0, StatusCode::OK);
    assert_eq!(s.act(&s.lee, "pause", pick.clone()).await.0, StatusCode::OK);
    assert_eq!(s.act(&s.lee, "resume", pick.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(s.list(&s.lee).await["fellows"][0]["pausedReason"], "Paused by an admin");
    assert_eq!(s.act(&s.owner, "resume", pick).await.0, StatusCode::OK);
    assert_eq!(s.list(&s.lee).await["fellows"][0]["enabled"], true);
    // The person's own fellows are another list: neither shows in the other.
    let own = Fellows::new(s.teams.db.clone(), "test");
    assert!(own.list(s.lee.0).await.unwrap().is_empty() && own.read(s.lee.0, id.parse().unwrap()).await.is_err());
}

#[tokio::test]
async fn when_the_maker_leaves_it_stops_and_its_tasks_can_be_handed_over() {
    let Some(s) = setup().await else { return };
    let tasks = json!([{"brief": "Prices", "schedule": every(3600)}, {"brief": "News", "schedule": every(7200)}]);
    let id = s.make(&s.lee, "Scout", false, tasks).await;
    let shared = s.make(&s.owner, "Bao", true, json!([])).await;
    let pick = json!({"fellowId": id});
    assert_eq!(s.act(&s.owner, "adopt", pick.clone()).await.0, StatusCode::BAD_REQUEST, "still here");
    let (status, _) = call(&s.teams, "POST", &format!("/v1/teams/{}/leave", s.team), Some(&s.lee.1), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let seen = s.list(&s.owner).await;
    let other = &seen["others"][0];
    assert_eq!((other["left"].clone(), other["enabled"].clone()), (json!(true), json!(false)));
    assert_eq!(s.act(&s.owner, "resume", pick.clone()).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(s.act(&s.kai, "adopt", pick.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(s.act(&s.owner, "adopt", pick.clone()).await, (StatusCode::OK, json!({"moved": 2})));
    assert_eq!(s.act(&s.owner, "adopt", pick).await.0, StatusCode::NOT_FOUND, "once");
    let seen = s.list(&s.kai).await;
    let briefs: Vec<&str> = seen["shared"]["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|task| task["brief"].as_str())
        .collect();
    assert_eq!((seen["shared"]["id"].clone(), briefs), (json!(shared), vec!["Prices", "News"]));
    assert_eq!(s.list(&s.owner).await["others"], json!([]));
}
