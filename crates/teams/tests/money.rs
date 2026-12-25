//! The team's credit, limits, controls and activity list, through HTTP.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_teams::{Controls, Open, Teams, router};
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

#[derive(Clone)]
struct Person {
    id: Uuid,
    token: String,
}

/// A team with an owner, an admin and a member, put in place directly: joining has its own tests.
struct Setup {
    db: PgPool,
    app: Router,
    team: Uuid,
    owner: Person,
    admin: Person,
    member: Person,
}

async fn person(db: &PgPool, name: &str) -> Person {
    let (id, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
        .bind(id)
        .bind(name)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(id)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(id)
        .execute(db)
        .await
        .unwrap();
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": id, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    Person {
        id,
        token: encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap(),
    }
}

async fn add(db: &PgPool, team: Uuid, who: Uuid, role: &str) {
    sqlx::query("INSERT INTO core.team_member (team_id, account_id, role) VALUES ($1, $2, $3)")
        .bind(team)
        .bind(who)
        .bind(role)
        .execute(db)
        .await
        .unwrap();
}

async fn setup() -> Option<Setup> {
    let db = tara_db::testing::fresh_pool_of(8).await?;
    let (owner, admin, member) = (person(&db, "Olive").await, person(&db, "Ada").await, person(&db, "Mo").await);
    let team = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id, account_kind) VALUES ($1, 'team')")
        .bind(team)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.team (id, name, colour, created_by) VALUES ($1, 'Bakery', 'blue', $2)")
        .bind(team)
        .bind(owner.id)
        .execute(&db)
        .await
        .unwrap();
    add(&db, team, owner.id, "owner").await;
    add(&db, team, admin.id, "admin").await;
    add(&db, team, member.id, "member").await;
    Some(Setup {
        app: app(&db, Open::Everyone),
        db,
        team,
        owner,
        admin,
        member,
    })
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

impl Setup {
    fn path(&self, rest: &str) -> String {
        format!("/v1/teams/{}{rest}", self.team)
    }

    async fn ask(&self, who: &Person, method: &str, rest: &str, body: Option<Value>) -> (StatusCode, Value) {
        ask(&self.app, &who.token, method, &self.path(rest), body).await
    }

    async fn status(&self, who: &Person, method: &str, rest: &str, body: Option<Value>) -> StatusCode {
        self.ask(who, method, rest, body).await.0
    }

    async fn paid(&self, account: Uuid) -> i64 {
        tara_wallet::balance(&self.db, account).await.unwrap().paid
    }

    async fn credit(&self, who: &Person) -> Value {
        let (status, credit) = self.ask(who, "GET", "/credit", None).await;
        assert_eq!(status, StatusCode::OK, "{credit}");
        credit
    }

    async fn events(&self, kind: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM core.team_event WHERE team_id = $1 AND kind = $2")
            .bind(self.team)
            .bind(kind)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }
}

fn routes(member: Uuid) -> Vec<(&'static str, String, Option<Value>)> {
    vec![
        ("GET", "/credit".into(), None),
        ("POST", "/credit".into(), Some(json!({"amount": 1, "key": "k"}))),
        ("PUT", "/limit".into(), Some(json!({"limit": 1}))),
        ("PUT", format!("/members/{member}/limit"), Some(json!({"limit": 1}))),
        ("GET", "/controls".into(), None),
        ("PUT", "/controls".into(), Some(controls(json!({"webSearch": false})))),
        ("GET", "/activity".into(), None),
    ]
}

#[tokio::test]
async fn outsiders_the_removed_keys_and_closed_teams_are_refused() {
    let Some(s) = setup().await else { return };
    let (outsider, gone) = (person(&s.db, "Out").await, person(&s.db, "Gone").await);
    tara_wallet::grant(&s.db, outsider.id, 100, "g", "test").await.unwrap();
    add(&s.db, s.team, gone.id, "admin").await;
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE account_id = $1")
        .bind(gone.id)
        .execute(&s.db)
        .await
        .unwrap();
    let shut = app(&s.db, Open::Staff);
    for (method, rest, body) in routes(s.member.id) {
        for who in [&outsider, &gone] {
            assert_eq!(s.status(who, method, &rest, body.clone()).await, StatusCode::NOT_FOUND, "{method} {rest}");
        }
        let path = s.path(&rest);
        for key in ["tara_gw_0123456789abcdef", "tara_sp_0123456789abcdef"] {
            assert_eq!(ask(&s.app, key, method, &path, body.clone()).await.0, StatusCode::FORBIDDEN, "{method} {rest}");
        }
        assert_eq!(
            ask(&s.app, "no", method, &path, body.clone()).await.0,
            StatusCode::UNAUTHORIZED,
            "{method} {rest}"
        );
        assert_eq!(
            ask(&shut, &s.owner.token, method, &path, body).await.0,
            StatusCode::NOT_FOUND,
            "{method} {rest}"
        );
    }
    assert_eq!(s.paid(outsider.id).await, 100);
    sqlx::query("UPDATE core.team SET closed_at = now()").execute(&s.db).await.unwrap();
    for (method, rest, body) in routes(s.member.id) {
        assert_eq!(s.status(&s.owner, method, &rest, body).await, StatusCode::NOT_FOUND, "{method} {rest}");
    }
}

#[tokio::test]
async fn a_plain_member_adds_credit_and_looks_but_changes_nothing() {
    let Some(s) = setup().await else { return };
    for (method, rest, body) in [
        ("PUT", "/limit".to_string(), Some(json!({"limit": 1}))),
        ("PUT", format!("/members/{}/limit", s.member.id), Some(json!({"limit": null}))),
        ("PUT", "/controls".into(), Some(controls(json!({"webSearch": false})))),
        ("GET", "/activity".into(), None),
    ] {
        assert_eq!(s.status(&s.member, method, &rest, body).await, StatusCode::FORBIDDEN, "{method} {rest}");
    }
    let limit = |who: &Person| format!("/members/{}/limit", who.id);
    let some = Some(json!({"limit": 5}));
    // An admin limits members only, never themself or the owner.
    assert_eq!(s.status(&s.admin, "PUT", &limit(&s.admin), some.clone()).await, StatusCode::FORBIDDEN);
    assert_eq!(s.status(&s.admin, "PUT", &limit(&s.owner), some.clone()).await, StatusCode::FORBIDDEN);
    assert_eq!(s.status(&s.admin, "PUT", &limit(&s.member), some.clone()).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&s.owner, "PUT", &limit(&s.admin), some.clone()).await, StatusCode::NO_CONTENT);
    let nobody = format!("/members/{}/limit", Uuid::new_v4());
    assert_eq!(s.status(&s.owner, "PUT", &nobody, some).await, StatusCode::NOT_FOUND);
    for bad in [json!({"limit": -1}), json!({"limit": 1.5}), json!({"limit": "5"})] {
        assert_eq!(s.status(&s.owner, "PUT", "/limit", Some(bad.clone())).await, StatusCode::BAD_REQUEST, "{bad}");
    }
    assert!(s.status(&s.owner, "PUT", "/limit", Some(json!({}))).await.is_client_error());

    assert_eq!(s.status(&s.admin, "PUT", "/limit", Some(json!({"limit": 0}))).await, StatusCode::NO_CONTENT);
    let credit = s.credit(&s.member).await;
    assert_eq!(
        credit,
        json!({"balance": 0, "spent": 0, "limit": 0, "mine": {"spent": 0, "limit": 5}, "fellow": {"spent": 0, "limit": null}, "members": []})
    );
    assert_eq!(s.status(&s.owner, "PUT", "/limit", Some(json!({"limit": null}))).await, StatusCode::NO_CONTENT);

    tara_wallet::grant(&s.db, s.team, 100, "g", "test").await.unwrap();
    let held = tara_wallet::hold_as(&s.db, s.team, Some(s.member.id), "a", "ai", 4, false, None).await.unwrap();
    tara_wallet::hold_as(&s.db, s.team, Some(s.owner.id), "b", "ai", 10, false, None).await.unwrap();
    tara_wallet::settle(&s.db, held, 3).await.unwrap();
    let credit = s.credit(&s.owner).await;
    assert_eq!(
        (credit["balance"].clone(), credit["spent"].clone(), credit["limit"].clone()),
        (json!(87), json!(13), Value::Null)
    );
    assert_eq!(credit["mine"], json!({"spent": 10, "limit": null}));
    let members = credit["members"].as_array().unwrap();
    assert_eq!(members.len(), 3);
    let mo = members.iter().find(|m| m["name"] == "Mo").unwrap();
    assert_eq!((mo["spent"].clone(), mo["limit"].clone()), (json!(3), json!(5)));
}

#[tokio::test]
async fn a_gift_moves_once_per_key_and_never_more_than_there_is() {
    let Some(s) = setup().await else { return };
    let mo = &s.member;
    tara_wallet::grant(&s.db, mo.id, 1_000, "g", "test").await.unwrap();
    for bad in [
        json!({"amount": 0, "key": "k"}),
        json!({"amount": -5, "key": "k"}),
        json!({"amount": 1_000_001, "key": "k"}),
        json!({"amount": 1, "key": ""}),
        json!({"amount": 1, "key": "x".repeat(101)}),
    ] {
        assert_eq!(s.status(mo, "POST", "/credit", Some(bad.clone())).await, StatusCode::BAD_REQUEST, "{bad}");
    }
    assert_eq!(
        s.status(mo, "POST", "/credit", Some(json!({"amount": 1_001, "key": "big"}))).await,
        StatusCode::PAYMENT_REQUIRED
    );
    assert_eq!((s.paid(mo.id).await, s.paid(s.team).await), (1_000, 0));

    // The same request many times at once.
    let tasks: Vec<_> = (0..10)
        .map(|_| {
            let (app, token, path) = (s.app.clone(), mo.token.clone(), s.path("/credit"));
            tokio::spawn(async move { ask(&app, &token, "POST", &path, Some(json!({"amount": 300, "key": "one"}))).await })
        })
        .collect();
    for task in tasks {
        assert_eq!(task.await.unwrap(), (StatusCode::OK, json!({"balance": 300})));
    }
    let (status, again) = s.ask(mo, "POST", "/credit", Some(json!({"amount": 999, "key": "one"}))).await;
    assert_eq!((status, again), (StatusCode::OK, json!({"balance": 300})));
    assert_eq!((s.paid(mo.id).await, s.events("credit").await), (700, 1));

    // Different keys at once take no more than is there.
    let tasks: Vec<_> = (0..10)
        .map(|n| {
            let (app, token, path) = (s.app.clone(), mo.token.clone(), s.path("/credit"));
            tokio::spawn(async move { ask(&app, &token, "POST", &path, Some(json!({"amount": 200, "key": format!("k{n}")}))).await.0 })
        })
        .collect();
    let mut moved = 0;
    for task in tasks {
        let status = task.await.unwrap();
        assert!(status == StatusCode::OK || status == StatusCode::PAYMENT_REQUIRED, "{status}");
        moved += i32::from(status == StatusCode::OK);
    }
    assert_eq!((moved, s.paid(mo.id).await, s.paid(s.team).await), (3, 100, 900));

    // Another person may use the same key: it is theirs.
    tara_wallet::grant(&s.db, s.owner.id, 100, "g", "test").await.unwrap();
    assert_eq!(
        s.status(&s.owner, "POST", "/credit", Some(json!({"amount": 100, "key": "one"}))).await,
        StatusCode::OK
    );
    assert_eq!((s.paid(s.owner.id).await, s.paid(s.team).await), (0, 1_000));
}

#[tokio::test]
async fn limits_set_here_hold_under_many_spends_at_once() {
    let Some(s) = setup().await else { return };
    tara_wallet::grant(&s.db, s.team, 10_000, "g", "test").await.unwrap();
    let mine = format!("/members/{}/limit", s.member.id);
    assert_eq!(s.status(&s.owner, "PUT", &mine, Some(json!({"limit": 250}))).await, StatusCode::NO_CONTENT);
    assert_eq!(s.status(&s.owner, "PUT", "/limit", Some(json!({"limit": 500}))).await, StatusCode::NO_CONTENT);
    let spend = |who: Uuid, tag: &'static str| {
        (0..10)
            .map(|n| {
                let (db, team) = (s.db.clone(), s.team);
                tokio::spawn(async move { tara_wallet::hold_as(&db, team, Some(who), &format!("{tag}{n}"), "ai", 100, false, None).await })
            })
            .collect::<Vec<_>>()
    };
    let (mo, ada) = (spend(s.member.id, "m"), spend(s.admin.id, "a"));
    let mut done = [0, 0];
    for (n, tasks) in [mo, ada].into_iter().enumerate() {
        for task in tasks {
            match task.await.unwrap() {
                Ok(_) => done[n] += 1,
                Err(error) => assert_eq!(error.0, StatusCode::PAYMENT_REQUIRED),
            }
        }
    }
    assert!(done[0] <= 2, "the member's own limit: {done:?}");
    assert_eq!(done[0] + done[1], 5, "the team's limit: {done:?}");
    assert_eq!(s.credit(&s.owner).await["spent"], 500);
}

/// The defaults with some changed: a set is always sent whole.
fn controls(changes: Value) -> Value {
    let mut all = json!({"models": null, "webSearch": true, "fellows": false, "fellowsEach": 3, "fellowsEvery": 15});
    all.as_object_mut().unwrap().extend(changes.as_object().unwrap().clone());
    all
}

#[tokio::test]
async fn the_shared_fellow_has_its_own_limit() {
    let Some(s) = setup().await else { return };
    tara_wallet::grant(&s.db, s.team, 10_000, "more", "test").await.unwrap();
    let limit = Some(json!({"limit": 300}));
    assert_eq!(s.status(&s.member, "PUT", "/fellow-limit", limit.clone()).await, StatusCode::FORBIDDEN);
    assert_eq!(
        s.status(&s.admin, "PUT", "/fellow-limit", Some(json!({}))).await,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(s.status(&s.admin, "PUT", "/fellow-limit", limit).await, StatusCode::NO_CONTENT);
    let hold = async |who: Uuid, key: &str, amount: i64| tara_wallet::hold_as(&s.db, s.team, Some(who), key, "ai", amount, false, None).await;
    hold(s.team, "one", 300).await.unwrap();
    let past = hold(s.team, "two", 1).await.unwrap_err();
    assert!(past.0 == StatusCode::PAYMENT_REQUIRED && past.1.contains("Fellow"), "{}", past.1);
    // Members go on, and what it spent is not theirs.
    hold(s.member.id, "three", 50).await.unwrap();
    let credit = s.credit(&s.member).await;
    assert_eq!(
        (credit["fellow"].clone(), credit["mine"]["spent"].clone()),
        (json!({"spent": 300, "limit": 300}), json!(50))
    );
    assert_eq!(credit["spent"], 350);
    assert_eq!(s.events("fellow_limit").await, 1);
    // A closed team's Fellow spends nothing.
    sqlx::query("UPDATE core.team SET closed_at = now(), fellow_limit = NULL WHERE id = $1")
        .bind(s.team)
        .execute(&s.db)
        .await
        .unwrap();
    assert_eq!(hold(s.team, "four", 1).await.unwrap_err().0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn controls_are_saved_whole_and_each_change_is_listed() {
    let Some(s) = setup().await else { return };
    let get = async |who: &Person| s.ask(who, "GET", "/controls", None).await.1;
    assert_eq!(get(&s.member).await, controls(json!({})));
    for bad in [
        json!({}),
        json!({"webSearch": false}),
        json!({"models": null, "webSearch": true}),
        json!({"models": null}),
        controls(json!({"models": [], "webSearch": true})),
        controls(json!({"models": [""], "webSearch": true})),
        controls(json!({"models": null, "webSearch": "yes"})),
        controls(json!({"models": null, "webSearch": true, "more": 1})),
        controls(json!({"fellows": 1})),
        controls(json!({"fellowsEach": 4})),
        controls(json!({"fellowsEvery": 1})),
    ] {
        assert_eq!(
            s.status(&s.owner, "PUT", "/controls", Some(bad.clone())).await,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    // The defaults sent back change nothing.
    let same = Some(controls(json!({})));
    assert_eq!(s.status(&s.admin, "PUT", "/controls", same).await, StatusCode::NO_CONTENT);
    assert_eq!(s.events("control").await, 0);
    let set = controls(json!({"models": ["a"], "webSearch": false}));
    assert_eq!(s.status(&s.admin, "PUT", "/controls", Some(set.clone())).await, StatusCode::NO_CONTENT);
    assert_eq!((get(&s.member).await, s.events("control").await), (set, 2));
    let stored = tara_teams::controls::load(&s.db, s.team).await.unwrap();
    assert!(stored.allows_model("a") && !stored.allows_model("b") && !stored.web_search);
    assert_eq!(tara_teams::place(&s.db, s.team, s.member.id).await.unwrap().controls, stored);
    let back = Some(controls(json!({"webSearch": false})));
    assert_eq!(s.status(&s.owner, "PUT", "/controls", back).await, StatusCode::NO_CONTENT);
    assert_eq!(
        tara_teams::controls::load(&s.db, s.team).await.unwrap(),
        Controls {
            models: None,
            web_search: false,
            ..Controls::default()
        }
    );
    assert_eq!(s.events("control").await, 3);
}

#[tokio::test]
async fn activity_comes_newest_first_fifty_at_a_time() {
    let Some(s) = setup().await else { return };
    for n in 0..60 {
        sqlx::query("INSERT INTO core.team_event (team_id, actor_id, kind, detail) VALUES ($1, $2, 'credit', $3)")
            .bind(s.team)
            .bind((n > 0).then_some(s.member.id))
            .bind(json!({"amount": n}))
            .execute(&s.db)
            .await
            .unwrap();
    }
    let (status, first) = s.ask(&s.admin, "GET", "/activity", None).await;
    assert_eq!((status, first["more"].clone()), (StatusCode::OK, json!(true)));
    let events = first["events"].as_array().unwrap();
    assert_eq!(
        (events.len(), events[0]["detail"]["amount"].clone(), events[0]["by"].clone()),
        (50, json!(59), json!("Mo"))
    );
    assert!(events[0]["at"].as_str().unwrap().ends_with('Z'));
    let last = events[49]["id"].as_i64().unwrap();
    let (_, rest) = s.ask(&s.owner, "GET", &format!("/activity?before={last}"), None).await;
    let events = rest["events"].as_array().unwrap();
    assert_eq!((events.len(), rest["more"].clone(), events[9]["by"].clone()), (10, json!(false), Value::Null));
}
