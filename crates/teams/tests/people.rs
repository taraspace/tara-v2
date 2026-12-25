//! Members, invitations, roles, leaving and handing over, through HTTP.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_teams::{Open, Teams, router};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-secret";

fn app(db: &PgPool, open: Open) -> Router {
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    router(Teams {
        db: db.clone(),
        auth,
        realtime: tara_realtime::Realtime::off(),
        notes: tara_notes::Notes::new(db.clone()),
        people: tara_people::People::new(db.clone()),
        open,
    })
}

struct Setup {
    db: PgPool,
    app: Router,
}

async fn setup() -> Option<Setup> {
    let db = tara_db::testing::fresh_pool_of(8).await?;
    Some(Setup {
        app: app(&db, Open::Everyone),
        db,
    })
}

#[derive(Clone)]
struct Person {
    id: Uuid,
    email: String,
    token: String,
}

impl Setup {
    async fn person(&self, name: &str) -> Person {
        self.person_with(name, true).await
    }

    async fn person_with(&self, name: &str, verified: bool) -> Person {
        let (id, session) = (Uuid::new_v4(), Uuid::new_v4());
        let email = format!("{name}-{}@test.local", id.simple());
        sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, $4)")
            .bind(id)
            .bind(name)
            // Stored as typed: matching is not by case.
            .bind(email.to_uppercase())
            .bind(verified)
            .execute(&self.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
            .bind(session)
            .bind(id)
            .bind(session.to_string())
            .execute(&self.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(id)
            .execute(&self.db)
            .await
            .unwrap();
        let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
        let claims = json!({"iss": "tara", "aud": "tara-core", "sub": id, "sid": session, "exp": exp});
        let header = Header {
            kid: Some("test".into()),
            ..Header::new(Algorithm::HS256)
        };
        let token = encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap();
        Person { id, email, token }
    }

    async fn ask(&self, who: &Person, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        ask(&self.app, &who.token, method, path, body).await
    }

    async fn status(&self, who: &Person, method: &str, path: &str, body: Option<Value>) -> StatusCode {
        self.ask(who, method, path, body).await.0
    }

    async fn team(&self, owner: &Person) -> String {
        let (status, team) = self.ask(owner, "POST", "/v1/teams", Some(json!({"name": "Bakery", "colour": "blue"}))).await;
        assert_eq!(status, StatusCode::CREATED, "{team}");
        team["id"].as_str().unwrap().into()
    }

    async fn invite(&self, by: &Person, team: &str, email: &str) -> String {
        let (status, invite) = self.ask(by, "POST", &format!("/v1/teams/{team}/invites"), Some(json!({"email": email}))).await;
        assert_eq!(status, StatusCode::CREATED, "{invite}");
        invite["id"].as_str().unwrap().into()
    }

    async fn join(&self, owner: &Person, team: &str, who: &Person) {
        let invite = self.invite(owner, team, &who.email).await;
        let (status, joined) = self.ask(who, "POST", &format!("/v1/teams/invites/{invite}/accept"), None).await;
        assert_eq!(status, StatusCode::OK, "{joined}");
    }

    async fn admin(&self, owner: &Person, team: &str, who: &Person) {
        let path = format!("/v1/teams/{team}/members/{}", who.id);
        assert_eq!(self.status(owner, "PATCH", &path, Some(json!({"role": "admin"}))).await, StatusCode::NO_CONTENT);
    }

    async fn show(&self, who: &Person, team: &str) -> Value {
        let (status, team) = self.ask(who, "GET", &format!("/v1/teams/{team}"), None).await;
        assert_eq!(status, StatusCode::OK, "{team}");
        team
    }

    async fn home(&self, who: &Person) -> Value {
        let (status, home) = self.ask(who, "GET", "/v1/teams", None).await;
        assert_eq!(status, StatusCode::OK, "{home}");
        home
    }

    async fn owners(&self, team: &str) -> Vec<Uuid> {
        sqlx::query_scalar("SELECT account_id FROM core.team_member WHERE team_id = $1 AND role = 'owner' AND removed_at IS NULL")
            .bind(Uuid::parse_str(team).unwrap())
            .fetch_all(&self.db)
            .await
            .unwrap()
    }

    async fn run(&self, sql: &str) {
        sqlx::query(sql).execute(&self.db).await.unwrap();
    }
}

async fn ask(app: &Router, token: &str, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

/// Every route of this file that names a team.
fn routes(team: &str, someone: Uuid) -> Vec<(&'static str, String, Option<Value>)> {
    let at = |rest: &str| format!("/v1/teams/{team}{rest}");
    vec![
        ("GET", at(""), None),
        ("PATCH", at(""), Some(json!({"name": "x"}))),
        ("POST", at("/close"), None),
        ("POST", at("/open"), None),
        ("POST", at("/invites"), Some(json!({"email": "a@b.co"}))),
        ("DELETE", at(&format!("/invites/{}", Uuid::new_v4())), None),
        ("POST", at("/leave"), None),
        ("PATCH", at(&format!("/members/{someone}")), Some(json!({"role": "admin"}))),
        ("DELETE", at(&format!("/members/{someone}")), None),
        ("POST", at("/handover"), Some(json!({"to": someone}))),
        ("POST", at("/takeover"), None),
        ("POST", at("/handover/answer"), Some(json!({"accept": true}))),
        ("DELETE", at("/handover"), None),
    ]
}

#[tokio::test]
async fn keys_outsiders_and_the_removed_are_refused() {
    let Some(s) = setup().await else { return };
    let (owner, outsider, gone) = (s.person("owner").await, s.person("outsider").await, s.person("gone").await);
    let team = s.team(&owner).await;
    s.join(&owner, &team, &gone).await;
    assert_eq!(
        s.status(&owner, "DELETE", &format!("/v1/teams/{team}/members/{}", gone.id), None).await,
        StatusCode::NO_CONTENT
    );
    let mut all = routes(&team, owner.id);
    for (method, path, body) in &all {
        for who in [&outsider, &gone] {
            assert_eq!(s.status(who, method, path, body.clone()).await, StatusCode::NOT_FOUND, "{method} {path}");
        }
    }
    all.extend([
        ("GET", "/v1/teams".into(), None),
        ("POST", "/v1/teams".into(), Some(json!({"name": "x", "colour": "red"}))),
        ("POST", format!("/v1/teams/invites/{}/accept", Uuid::new_v4()), None),
        ("POST", format!("/v1/teams/invites/{}/decline", Uuid::new_v4()), None),
        ("POST", "/v1/teams/notices/seen".into(), Some(json!({"ids": []}))),
    ]);
    for (method, path, body) in &all {
        for key in ["tara_gw_0123456789abcdef", "tara_sp_0123456789abcdef"] {
            assert_eq!(ask(&s.app, key, method, path, body.clone()).await.0, StatusCode::FORBIDDEN, "{method} {path}");
        }
        assert_eq!(
            ask(&s.app, "not-a-token", method, path, body.clone()).await.0,
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
    }
}

#[tokio::test]
async fn while_teams_are_for_staff_nobody_else_finds_them() {
    let Some(s) = setup().await else { return };
    let owner = s.person("owner").await;
    let team = s.team(&owner).await;
    for open in [Open::Staff, Open::Nobody] {
        let shut = app(&s.db, open);
        let (status, home) = ask(&shut, &owner.token, "GET", "/v1/teams", None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(home, json!({"open": false, "teams": [], "waiting": [], "closed": []}));
        let mut all = routes(&team, owner.id);
        all.extend([
            ("POST", "/v1/teams".into(), Some(json!({"name": "x", "colour": "red"}))),
            ("POST", format!("/v1/teams/invites/{}/accept", Uuid::new_v4()), None),
            ("POST", "/v1/teams/notices/seen".into(), Some(json!({"ids": []}))),
        ]);
        for (method, path, body) in all {
            assert_eq!(ask(&shut, &owner.token, method, &path, body).await.0, StatusCode::NOT_FOUND, "{method} {path}");
        }
    }
}

#[tokio::test]
async fn while_teams_are_for_staff_only_active_staff_get_in() {
    let Some(s) = setup().await else { return };
    let staff = s.person("staff").await;
    sqlx::query("INSERT INTO core.staff (email, user_id) VALUES ($1, $2)")
        .bind(&staff.email)
        .bind(staff.id)
        .execute(&s.db)
        .await
        .unwrap();
    let shut = app(&s.db, Open::Staff);
    let new = || Some(json!({"name": "Ours", "colour": "red"}));
    assert_eq!(ask(&shut, &staff.token, "GET", "/v1/teams", None).await.1["open"], true);
    assert_eq!(ask(&shut, &staff.token, "POST", "/v1/teams", new()).await.0, StatusCode::CREATED);
    sqlx::query("UPDATE core.staff SET active = false WHERE user_id = $1")
        .bind(staff.id)
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(ask(&shut, &staff.token, "GET", "/v1/teams", None).await.1["open"], false);
    assert_eq!(ask(&shut, &staff.token, "POST", "/v1/teams", new()).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn nobody_is_handed_a_sixth_team() {
    let Some(s) = setup().await else { return };
    let (owner, busy) = (s.person("o").await, s.person("b").await);
    let team = s.team(&owner).await;
    s.join(&owner, &team, &busy).await;
    for _ in 0..5 {
        s.team(&busy).await;
    }
    let at = |rest: &str| format!("/v1/teams/{team}{rest}");
    assert_eq!(
        ask(&s.app, &owner.token, "POST", &at("/handover"), Some(json!({"to": busy.id}))).await.0,
        StatusCode::NO_CONTENT
    );
    let answer = |accept: bool| Some(json!({"accept": accept}));
    assert_eq!(
        ask(&s.app, &busy.token, "POST", &at("/handover/answer"), answer(true)).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        ask(&s.app, &busy.token, "POST", &at("/handover/answer"), answer(false)).await.0,
        StatusCode::NO_CONTENT
    );
    s.admin(&owner, &team, &busy).await;
    assert_eq!(ask(&s.app, &busy.token, "POST", &at("/takeover"), None).await.0, StatusCode::CONFLICT);
}

#[tokio::test]
async fn roles_limit_what_each_may_do() {
    let Some(s) = setup().await else { return };
    let (owner, admin, member, other) = (s.person("o").await, s.person("a").await, s.person("m").await, s.person("x").await);
    let team = s.team(&owner).await;
    for who in [&admin, &member, &other] {
        s.join(&owner, &team, who).await;
    }
    s.admin(&owner, &team, &admin).await;
    let at = |rest: &str| format!("/v1/teams/{team}{rest}");
    let of = |who: &Person| format!("/v1/teams/{team}/members/{}", who.id);

    for (method, path, body) in [
        ("PATCH", at(""), Some(json!({"name": "x"}))),
        ("POST", at("/close"), None),
        ("POST", at("/open"), None),
        ("POST", at("/invites"), Some(json!({"email": "a@b.co"}))),
        ("DELETE", at(&format!("/invites/{}", Uuid::new_v4())), None),
        ("PATCH", of(&other), Some(json!({"role": "admin"}))),
        ("DELETE", of(&other), None),
        ("POST", at("/handover"), Some(json!({"to": other.id}))),
        ("POST", at("/takeover"), None),
    ] {
        assert_eq!(s.status(&member, method, &path, body).await, StatusCode::FORBIDDEN, "{method} {path}");
    }
    for (method, path, body) in [
        ("PATCH", at(""), Some(json!({"name": "x"}))),
        ("POST", at("/close"), None),
        ("PATCH", of(&other), Some(json!({"role": "admin"}))),
        ("DELETE", of(&owner), None),
        ("DELETE", of(&admin), None),
        ("POST", at("/handover"), Some(json!({"to": other.id}))),
    ] {
        assert_eq!(s.status(&admin, method, &path, body).await, StatusCode::FORBIDDEN, "{method} {path}");
    }
    assert_eq!(s.status(&owner, "DELETE", &of(&owner), None).await, StatusCode::FORBIDDEN);
    assert_eq!(
        s.status(&owner, "PATCH", &of(&owner), Some(json!({"role": "member"}))).await,
        StatusCode::FORBIDDEN
    );
    assert!(s.status(&owner, "PATCH", &of(&other), Some(json!({"role": "owner"}))).await.is_client_error());
    assert_eq!(s.status(&owner, "POST", &at("/takeover"), None).await, StatusCode::FORBIDDEN);
    assert_eq!(s.status(&owner, "POST", &at("/leave"), None).await, StatusCode::CONFLICT);
    assert_eq!(
        s.status(&owner, "DELETE", &format!("/v1/teams/{team}/members/{}", Uuid::new_v4()), None).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(s.owners(&team).await, [owner.id]);

    // Invitations are seen by those who may make them.
    s.invite(&admin, &team, "new@test.local").await;
    assert_eq!(s.show(&admin, &team).await["invites"].as_array().unwrap().len(), 1);
    let seen = s.show(&member, &team).await;
    assert_eq!((seen["invites"].clone(), seen["role"].clone()), (json!([]), json!("member")));
    assert_eq!(seen["me"], json!(member.id));
    assert_eq!(seen["members"].as_array().unwrap().len(), 4);

    assert_eq!(s.status(&admin, "DELETE", &of(&other), None).await, StatusCode::NO_CONTENT);
    let home = s.home(&other).await;
    assert_eq!(home["teams"], json!([]));
    assert_eq!(home["waiting"][0]["kind"], "removed");
    // Only their own notices can be put away.
    let id = home["waiting"][0]["id"].clone();
    assert_eq!(
        s.status(&member, "POST", "/v1/teams/notices/seen", Some(json!({"ids": [id]}))).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(s.home(&other).await["waiting"].as_array().unwrap().len(), 1);
    assert_eq!(
        s.status(&other, "POST", "/v1/teams/notices/seen", Some(json!({"ids": [id]}))).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(s.home(&other).await["waiting"], json!([]));

    // Back again, as a plain member with no limit.
    s.run("UPDATE core.team_member SET role = 'admin', monthly_limit = 5 WHERE removed_at IS NOT NULL")
        .await;
    s.join(&owner, &team, &other).await;
    let limit: Option<i64> = sqlx::query_scalar("SELECT monthly_limit FROM core.team_member WHERE account_id = $1")
        .bind(other.id)
        .fetch_one(&s.db)
        .await
        .unwrap();
    assert_eq!((limit, s.show(&other, &team).await["role"].clone()), (None, json!("member")));
}

#[tokio::test]
async fn only_the_verified_address_takes_an_invitation_and_only_while_it_stands() {
    let Some(s) = setup().await else { return };
    let (owner, guest, wrong, unproven) = (s.person("o").await, s.person("g").await, s.person("w").await, s.person_with("u", false).await);
    let team = s.team(&owner).await;
    let invites = format!("/v1/teams/{team}/invites");

    // The answer is the same shape whether or not anyone has the address, blocked or not.
    sqlx::query("INSERT INTO core.block (blocker_id, blocked_id) VALUES ($1, $2)")
        .bind(wrong.id)
        .bind(owner.id)
        .execute(&s.db)
        .await
        .unwrap();
    let mut shapes = Vec::new();
    for email in ["  Nobody@Test.Local ", &wrong.email] {
        let (status, answer) = s.ask(&owner, "POST", &invites, Some(json!({"email": email}))).await;
        assert_eq!(status, StatusCode::CREATED);
        shapes.push(answer.as_object().unwrap().keys().cloned().collect::<Vec<_>>());
    }
    assert_eq!(shapes[0], shapes[1]);
    assert_eq!(s.home(&wrong).await["waiting"], json!([]));

    for bad in ["", "no-at", "a@b", "a b@c.de", "a@@c.de", "<a>@c.de"] {
        assert_eq!(
            s.status(&owner, "POST", &invites, Some(json!({"email": bad}))).await,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    assert_eq!(
        s.status(&owner, "POST", &invites, Some(json!({"email": owner.email}))).await,
        StatusCode::CONFLICT
    );

    let invite = s.invite(&owner, &team, &guest.email).await;
    let again = Some(json!({"email": guest.email.to_uppercase()}));
    assert_eq!(s.status(&owner, "POST", &invites, again).await, StatusCode::CONFLICT);
    let unverified = s.invite(&owner, &team, &unproven.email).await;
    let waiting = s.home(&guest).await["waiting"].clone();
    assert_eq!(
        (waiting[0]["type"].clone(), waiting[0]["id"].clone(), waiting[0]["from"].clone()),
        (json!("invite"), json!(invite), json!("o"))
    );
    assert_eq!(s.home(&unproven).await["waiting"], json!([]));

    let accept = |id: &str| format!("/v1/teams/invites/{id}/accept");
    let decline = |id: &str| format!("/v1/teams/invites/{id}/decline");
    for (who, path) in [
        (&wrong, accept(&invite)),
        (&wrong, decline(&invite)),
        (&unproven, accept(&unverified)),
        (&unproven, decline(&unverified)),
    ] {
        assert_eq!(s.status(who, "POST", &path, None).await, StatusCode::NOT_FOUND, "{path}");
    }

    // Run out, then cancelled.
    s.run("UPDATE core.team_invite SET expires_at = now() - interval '1 minute' WHERE status = 'open'")
        .await;
    assert_eq!(s.status(&guest, "POST", &accept(&invite), None).await, StatusCode::NOT_FOUND);
    assert_eq!(s.home(&guest).await["waiting"], json!([]));
    assert_eq!(s.show(&owner, &team).await["invites"], json!([]));
    // A run-out invitation does not stand in the way of a new one.
    let fresh = s.invite(&owner, &team, &guest.email).await;
    assert_eq!(s.status(&owner, "DELETE", &format!("{invites}/{fresh}"), None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&owner, "DELETE", &format!("{invites}/{fresh}"), None).await, StatusCode::NOT_FOUND);
    assert_eq!(s.status(&guest, "POST", &accept(&fresh), None).await, StatusCode::NOT_FOUND);

    let declined = s.invite(&owner, &team, &guest.email).await;
    assert_eq!(s.status(&guest, "POST", &decline(&declined), None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&guest, "POST", &accept(&declined), None).await, StatusCode::NOT_FOUND);

    // Another team's id in the path reaches nothing.
    let other = s.team(&guest).await;
    let theirs = s.invite(&owner, &team, &guest.email).await;
    assert_eq!(
        s.status(&guest, "DELETE", &format!("/v1/teams/{other}/invites/{theirs}"), None).await,
        StatusCode::NOT_FOUND
    );
    let (status, joined) = s.ask(&guest, "POST", &accept(&theirs), None).await;
    assert_eq!(
        (status, joined["members"].clone(), joined["role"].clone()),
        (StatusCode::OK, json!(2), json!("member"))
    );
    assert_eq!(s.home(&guest).await["teams"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn ten_is_the_most_even_when_they_all_accept_at_once() {
    let Some(s) = setup().await else { return };
    let owner = s.person("o").await;
    let team = s.team(&owner).await;
    let id = Uuid::parse_str(&team).unwrap();
    let mut guests = Vec::new();
    for n in 0..12 {
        guests.push(s.person(&format!("g{n}")).await);
    }
    // More open invitations than a team may make, so that accepting is what has to hold the line.
    let mut invites = Vec::new();
    for guest in &guests {
        let invite = Uuid::new_v4();
        sqlx::query("INSERT INTO core.team_invite (id, team_id, email, invited_by) VALUES ($1, $2, $3, $4)")
            .bind(invite)
            .bind(id)
            .bind(&guest.email)
            .bind(owner.id)
            .execute(&s.db)
            .await
            .unwrap();
        invites.push(invite);
    }
    let tasks: Vec<_> = guests
        .iter()
        .zip(&invites)
        .map(|(guest, invite)| {
            let (app, token) = (s.app.clone(), guest.token.clone());
            let path = format!("/v1/teams/invites/{invite}/accept");
            tokio::spawn(async move { ask(&app, &token, "POST", &path, None).await.0 })
        })
        .collect();
    let mut answers = Vec::new();
    for task in tasks {
        answers.push(task.await.unwrap());
    }
    assert_eq!(answers.iter().filter(|a| **a == StatusCode::OK).count(), 9, "{answers:?}");
    assert_eq!(answers.iter().filter(|a| **a == StatusCode::CONFLICT).count(), 3, "{answers:?}");
    assert_eq!(s.show(&owner, &team).await["members"].as_array().unwrap().len(), 10);
    let full = Some(json!({"email": "one-more@test.local"}));
    assert_eq!(s.status(&owner, "POST", &format!("/v1/teams/{team}/invites"), full).await, StatusCode::CONFLICT);
}

#[tokio::test]
async fn five_owned_teams_and_twenty_invitations_a_day() {
    let Some(s) = setup().await else { return };
    let owner = s.person("o").await;
    for (name, colour) in [("", "blue"), ("x".repeat(41).as_str(), "blue"), ("x", "black")] {
        let body = Some(json!({"name": name, "colour": colour}));
        assert_eq!(s.status(&owner, "POST", "/v1/teams", body).await, StatusCode::BAD_REQUEST);
    }
    let tasks: Vec<_> = (0..8)
        .map(|_| {
            let (app, token) = (s.app.clone(), owner.token.clone());
            tokio::spawn(async move { ask(&app, &token, "POST", "/v1/teams", Some(json!({"name": "T", "colour": "red"}))).await.0 })
        })
        .collect();
    let mut made = 0;
    for task in tasks {
        let status = task.await.unwrap();
        assert!(status == StatusCode::CREATED || status == StatusCode::CONFLICT, "{status}");
        made += i32::from(status == StatusCode::CREATED);
    }
    assert_eq!(made, 5);
    let teams: Vec<String> = s.home(&owner).await["teams"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["id"].as_str().unwrap().into())
        .collect();
    assert_eq!(teams.len(), 5);
    let kind: String = sqlx::query_scalar("SELECT account_kind FROM core.account WHERE id = $1")
        .bind(Uuid::parse_str(&teams[0]).unwrap())
        .fetch_one(&s.db)
        .await
        .unwrap();
    assert_eq!(kind, "team");

    // Closing makes room, and then opening again has none.
    let close = format!("/v1/teams/{}/close", teams[0]);
    let open = format!("/v1/teams/{}/open", teams[0]);
    assert_eq!(s.status(&owner, "POST", &close, None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&owner, "GET", &format!("/v1/teams/{}", teams[0]), None).await, StatusCode::NOT_FOUND);
    assert_eq!(s.home(&owner).await["closed"][0]["id"], json!(teams[0]));
    let sixth = s.team(&owner).await;
    assert_eq!(s.status(&owner, "POST", &open, None).await, StatusCode::CONFLICT);
    assert_eq!(
        s.status(&owner, "POST", &format!("/v1/teams/{sixth}/close"), None).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(s.status(&owner, "POST", &open, None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.home(&owner).await["teams"].as_array().unwrap().len(), 5);

    let send = |team: &str, n: usize| (format!("/v1/teams/{team}/invites"), Some(json!({"email": format!("p{n}@test.local")})));
    for n in 0..20 {
        let (path, body) = send(&teams[n / 9], n);
        assert_eq!(s.status(&owner, "POST", &path, body).await, StatusCode::CREATED, "{n}");
    }
    let (path, body) = send(&teams[3], 20);
    assert_eq!(s.status(&owner, "POST", &path, body).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn leaving_stops_their_running_replies_and_closing_stops_all() {
    let Some(s) = setup().await else { return };
    let (owner, a, b) = (s.person("o").await, s.person("a").await, s.person("b").await);
    let team = s.team(&owner).await;
    s.join(&owner, &team, &a).await;
    s.join(&owner, &team, &b).await;
    let id = Uuid::parse_str(&team).unwrap();
    let turn = async |member: Uuid, status: &str| {
        let (chat, turn) = (Uuid::new_v4(), Uuid::new_v4());
        sqlx::query("INSERT INTO core.chat (id, account_id, member_id, title) VALUES ($1, $2, $3, 'c')")
            .bind(chat)
            .bind(id)
            .bind(member)
            .execute(&s.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status) VALUES ($1, $2, $3, 'm', $4)")
            .bind(turn)
            .bind(chat)
            .bind(id)
            .bind(status)
            .execute(&s.db)
            .await
            .unwrap();
        turn
    };
    let (running, queued, others) = (turn(a.id, "running").await, turn(a.id, "queued").await, turn(b.id, "running").await);
    let state = async |turn: Uuid| -> (String, bool) {
        sqlx::query_as("SELECT status, stop_requested FROM core.turn WHERE id = $1")
            .bind(turn)
            .fetch_one(&s.db)
            .await
            .unwrap()
    };
    assert_eq!(s.status(&a, "POST", &format!("/v1/teams/{team}/leave"), None).await, StatusCode::NO_CONTENT);
    assert_eq!(state(running).await, ("running".into(), true));
    assert_eq!(state(queued).await, ("stopped".into(), true));
    assert_eq!(state(others).await, ("running".into(), false));
    assert_eq!(s.status(&owner, "POST", &format!("/v1/teams/{team}/close"), None).await, StatusCode::NO_CONTENT);
    assert_eq!(state(others).await, ("running".into(), true));
    assert_eq!(s.status(&b, "GET", &format!("/v1/teams/{team}"), None).await, StatusCode::NOT_FOUND);
    assert_eq!(s.status(&b, "POST", &format!("/v1/teams/{team}/open"), None).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_owner_gives_the_team_and_the_one_asked_answers_once() {
    let Some(s) = setup().await else { return };
    let (owner, next, other) = (s.person("o").await, s.person("n").await, s.person("x").await);
    let team = s.team(&owner).await;
    s.join(&owner, &team, &next).await;
    s.join(&owner, &team, &other).await;
    let handover = format!("/v1/teams/{team}/handover");
    let answer = format!("{handover}/answer");
    let yes = Some(json!({"accept": true}));
    let no = Some(json!({"accept": false}));

    assert_eq!(s.status(&owner, "POST", &answer, yes.clone()).await, StatusCode::NOT_FOUND);
    assert_eq!(s.status(&owner, "DELETE", &handover, None).await, StatusCode::NOT_FOUND);
    assert_eq!(
        s.status(&owner, "POST", &handover, Some(json!({"to": owner.id}))).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        s.status(&owner, "POST", &handover, Some(json!({"to": Uuid::new_v4()}))).await,
        StatusCode::NOT_FOUND
    );
    let to = Some(json!({"to": next.id}));
    assert_eq!(s.status(&owner, "POST", &handover, to.clone()).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&owner, "POST", &handover, to.clone()).await, StatusCode::CONFLICT);
    let shown = s.show(&other, &team).await["handover"].clone();
    assert_eq!(
        (shown["kind"].clone(), shown["from"]["id"].clone(), shown["to"]["id"].clone()),
        (json!("give"), json!(owner.id), json!(next.id))
    );
    assert_eq!(s.home(&next).await["waiting"][0]["type"], "handover");
    assert_eq!(s.home(&owner).await["waiting"], json!([]));
    for who in [&owner, &other] {
        assert_eq!(s.status(who, "POST", &answer, yes.clone()).await, StatusCode::FORBIDDEN);
    }
    for who in [&next, &other] {
        assert_eq!(s.status(who, "DELETE", &handover, None).await, StatusCode::FORBIDDEN);
    }

    assert_eq!(s.status(&next, "POST", &answer, no).await, StatusCode::NO_CONTENT);
    assert_eq!(s.owners(&team).await, [owner.id]);
    assert_eq!(s.home(&owner).await["waiting"][0]["kind"], "handover_refused");

    // Run out: nothing to answer, and a new one may be made.
    assert_eq!(s.status(&owner, "POST", &handover, to.clone()).await, StatusCode::NO_CONTENT);
    s.run("UPDATE core.team_handover SET ends_at = now() - interval '1 minute' WHERE status = 'open'")
        .await;
    assert_eq!(s.status(&next, "POST", &answer, yes.clone()).await, StatusCode::NOT_FOUND);
    assert_eq!(s.owners(&team).await, [owner.id]);

    // Leaving, and being made a plain member, end a handover that names the person.
    assert_eq!(s.status(&owner, "POST", &handover, Some(json!({"to": other.id}))).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&other, "POST", &format!("/v1/teams/{team}/leave"), None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.show(&owner, &team).await["handover"], Value::Null);
    s.admin(&owner, &team, &next).await;
    assert_eq!(s.status(&owner, "POST", &handover, to.clone()).await, StatusCode::NO_CONTENT);
    let role = format!("/v1/teams/{team}/members/{}", next.id);
    assert_eq!(s.status(&owner, "PATCH", &role, Some(json!({"role": "member"}))).await, StatusCode::NO_CONTENT);
    assert_eq!(s.show(&owner, &team).await["handover"], Value::Null);

    // Two answers at once: one is taken.
    assert_eq!(s.status(&owner, "POST", &handover, to).await, StatusCode::NO_CONTENT);
    let both: Vec<_> = [true, false]
        .map(|accept| {
            let (app, token, path) = (s.app.clone(), next.token.clone(), answer.clone());
            tokio::spawn(async move { ask(&app, &token, "POST", &path, Some(json!({"accept": accept}))).await.0 })
        })
        .into_iter()
        .collect();
    let mut answers = Vec::new();
    for task in both {
        answers.push(task.await.unwrap());
    }
    assert_eq!(answers.iter().filter(|a| **a == StatusCode::NO_CONTENT).count(), 1, "{answers:?}");
    assert_eq!(answers.iter().filter(|a| **a == StatusCode::NOT_FOUND).count(), 1, "{answers:?}");
    let owners = s.owners(&team).await;
    assert!(owners == [owner.id] || owners == [next.id], "{owners:?}");
}

#[tokio::test]
async fn an_admin_takes_over_only_from_an_owner_who_is_gone() {
    let Some(s) = setup().await else { return };
    let (owner, admin, member) = (s.person("o").await, s.person("a").await, s.person("m").await);
    let team = s.team(&owner).await;
    s.join(&owner, &team, &admin).await;
    s.join(&owner, &team, &member).await;
    s.admin(&owner, &team, &admin).await;
    let takeover = format!("/v1/teams/{team}/takeover");
    let handover = format!("/v1/teams/{team}/handover");
    let answer = format!("{handover}/answer");
    let past = "UPDATE core.team_handover SET ends_at = now() - interval '1 minute' WHERE status = 'open'";

    assert_eq!(s.status(&admin, "POST", &takeover, None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&admin, "POST", &takeover, None).await, StatusCode::CONFLICT);
    // Not yet due: nothing changes.
    assert_eq!(s.show(&admin, &team).await["handover"]["paused"], false);
    assert_eq!(s.owners(&team).await, [owner.id]);
    for who in [&admin, &member] {
        assert_eq!(s.status(who, "POST", &answer, Some(json!({"accept": true}))).await, StatusCode::FORBIDDEN);
    }
    for who in [&owner, &member] {
        assert_eq!(s.status(who, "DELETE", &handover, None).await, StatusCode::FORBIDDEN);
    }

    // The owner looks: it is asked of them, and time no longer decides.
    let home = s.home(&owner).await;
    assert_eq!(
        (home["waiting"][0]["kind"].clone(), home["waiting"][0]["from"].clone()),
        (json!("take"), json!("a"))
    );
    s.run(past).await;
    s.home(&admin).await;
    assert_eq!(s.show(&admin, &team).await["handover"]["paused"], true);
    assert_eq!(s.owners(&team).await, [owner.id]);
    assert_eq!(s.status(&owner, "POST", &answer, Some(json!({"accept": false}))).await, StatusCode::NO_CONTENT);
    assert_eq!(
        s.home(&admin).await["waiting"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|w| w["kind"] == "handover_refused")
            .count(),
        1
    );

    // Coming back after the time has passed, but before anyone else looked, still pauses it.
    assert_eq!(s.status(&admin, "POST", &takeover, None).await, StatusCode::NO_CONTENT);
    s.run(past).await;
    s.home(&owner).await;
    assert_eq!(s.owners(&team).await, [owner.id]);
    assert_eq!(s.status(&admin, "DELETE", &handover, None).await, StatusCode::NO_CONTENT);

    // The owner is gone: it completes the next time anyone looks.
    assert_eq!(s.status(&admin, "POST", &takeover, None).await, StatusCode::NO_CONTENT);
    s.run(past).await;
    let home = s.home(&admin).await;
    assert_eq!(home["teams"][0]["role"], "owner");
    assert_eq!(s.owners(&team).await, [admin.id]);
    assert_eq!(s.show(&owner, &team).await["role"], "admin");
    assert!(s.home(&owner).await["waiting"].as_array().unwrap().iter().any(|w| w["kind"] == "handover_done"));

    // And the owner may say yes. The team page settles too.
    assert_eq!(s.status(&owner, "POST", &takeover, None).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&admin, "POST", &answer, Some(json!({"accept": true}))).await, StatusCode::NO_CONTENT);
    assert_eq!(s.owners(&team).await, [owner.id]);
    assert_eq!(s.status(&admin, "POST", &takeover, None).await, StatusCode::NO_CONTENT);
    s.run(past).await;
    assert_eq!(s.show(&member, &team).await["handover"], Value::Null);
    assert_eq!(s.owners(&team).await, [admin.id]);
}
