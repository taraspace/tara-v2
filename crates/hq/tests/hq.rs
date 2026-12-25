use std::sync::Arc;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_hq::{Hq, Permission, ROUTES, add_owner, router};
use tokio::sync::{Mutex, MutexGuard};
use tower::ServiceExt;
use uuid::Uuid;

const ORIGIN: &str = "http://hq.test";

/// Staff are shared state ("is there another owner?"), so these tests run one at a time.
static ONE_AT_A_TIME: Mutex<()> = Mutex::const_new(());

struct Test {
    db: PgPool,
    app: Router,
    _turn: MutexGuard<'static, ()>,
}

async fn setup() -> Option<Test> {
    let turn = ONE_AT_A_TIME.lock().await;
    let db = tara_db::testing::pool().await?;
    for sql in ["DELETE FROM core.hq_invite", "DELETE FROM core.staff"] {
        sqlx::query(sql).execute(&db).await.unwrap();
    }
    let app = router(Hq {
        db: db.clone(),
        origin: ORIGIN.into(),
        address_header: None,
        tools: Arc::new(|| json!({})),
        mail: None,
    });
    Some(Test { db, app, _turn: turn })
}

#[derive(Clone)]
struct Person {
    id: Uuid,
    email: String,
    token: String,
}

impl Person {
    fn cookie(&self) -> String {
        format!("tara-hq.session_token={}.signature", self.token)
    }
}

impl Test {
    async fn user(&self) -> (Uuid, String) {
        let id = Uuid::new_v4();
        let email = format!("{}@work.test", id.simple());
        sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
            .bind(id)
            .bind(&email)
            .execute(&self.db)
            .await
            .unwrap();
        (id, email)
    }

    /// A session as the auth service saves it, signed in `age` minutes ago. `table` is HQ's or the main site's.
    async fn session_in(&self, table: &str, user: Uuid, age: i32) -> String {
        let token = Uuid::new_v4().simple().to_string();
        let insert = format!(
            "INSERT INTO public.{table} (id, user_id, token, expires_at, created_at)
             VALUES ($1, $2, $3, now() + interval '1 hour', now() - make_interval(mins => $4))"
        );
        sqlx::query(&insert)
            .bind(Uuid::new_v4())
            .bind(user)
            .bind(&token)
            .bind(age)
            .execute(&self.db)
            .await
            .unwrap();
        token
    }

    async fn session(&self, user: Uuid, age: i32) -> String {
        self.session_in("hq_session", user, age).await
    }

    async fn role(&self, name: &str) -> Uuid {
        sqlx::query_scalar("SELECT id FROM core.role WHERE name = $1 AND archived_at IS NULL")
            .bind(name)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }

    async fn staff(&self, owner: bool, roles: &[Uuid]) -> Person {
        let (id, email) = self.user().await;
        sqlx::query("INSERT INTO core.staff (email, owner, roles, user_id) VALUES ($1, $2, $3, $4)")
            .bind(&email)
            .bind(owner)
            .bind(roles)
            .bind(id)
            .execute(&self.db)
            .await
            .unwrap();
        let token = self.session(id, 0).await;
        Person { id, email, token }
    }

    async fn send(&self, method: &str, path: &str, cookie: &str, origin: Option<&str>, body: Value) -> (StatusCode, Value) {
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header("cookie", cookie)
            .header("content-type", "application/json");
        if let Some(origin) = origin {
            request = request.header("origin", origin);
        }
        let response = self.app.clone().oneshot(request.body(Body::from(body.to_string())).unwrap()).await.unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 1_000_000).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn get(&self, who: &Person, path: &str) -> (StatusCode, Value) {
        self.send("GET", path, &who.cookie(), None, Value::Null).await
    }

    async fn post(&self, who: &Person, path: &str, body: Value) -> (StatusCode, Value) {
        self.send("POST", path, &who.cookie(), Some(ORIGIN), body).await
    }

    async fn paid(&self, account: Uuid) -> i64 {
        sqlx::query_scalar("SELECT coalesce((SELECT paid FROM core.wallet WHERE account_id = $1), 0)")
            .bind(account)
            .fetch_one(&self.db)
            .await
            .unwrap()
    }
}

fn grant(amount: i64) -> Value {
    json!({ "amount": amount, "reason": "paid by bank transfer", "key": Uuid::new_v4() })
}

#[tokio::test]
async fn every_route_allows_exactly_who_it_lists() {
    let Some(t) = setup().await else { return };
    let finance = t.role("Finance").await;
    let support = t.role("Support").await;
    let operations = t.role("Operations").await;
    use Permission::*;
    let people = [
        (t.staff(true, &[]).await, None),
        (t.staff(false, &[finance]).await, Some(vec![SeeAccounts, AddCredit, SeeMoneyLog])),
        (t.staff(false, &[support]).await, Some(vec![SeeAccounts, DisableAccounts])),
        (t.staff(false, &[operations]).await, Some(vec![SeeTraffic])),
        (t.staff(false, &[]).await, Some(vec![])),
    ];
    for access in ROUTES {
        let path = access.path.replace("{id}", &Uuid::new_v4().to_string());
        let body = json!({});
        let (anonymous, _) = t.send(access.method, &path, "", Some(ORIGIN), body.clone()).await;
        assert_eq!(anonymous, StatusCode::UNAUTHORIZED, "{} {path}", access.method);
        for (person, held) in &people {
            let allowed = match held {
                None => true,
                // The log is open to either kind of log permission.
                Some(held) if access.path == "/hq/audit" => held.contains(&SeeMoneyLog) || held.contains(&SeeAuditLog),
                Some(held) => access.permission == SignedIn || held.contains(&access.permission),
            };
            let (status, _) = t.send(access.method, &path, &person.cookie(), Some(ORIGIN), body.clone()).await;
            assert_eq!(status != StatusCode::FORBIDDEN, allowed, "{} {path} {held:?} -> {status}", access.method);
            assert_ne!(status, StatusCode::UNAUTHORIZED, "{} {path}", access.method);
            assert!(!status.is_server_error(), "{} {path} -> {status}", access.method);
        }
    }
}

#[tokio::test]
async fn only_a_staff_session_made_at_hq_gets_in() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    assert_eq!(t.get(&owner, "/hq/me").await.0, StatusCode::OK);

    let from_main_site = t.session_in("\"session\"", owner.id, 0).await;
    let main = Person {
        token: from_main_site,
        ..owner.clone()
    };
    assert_eq!(t.get(&main, "/hq/me").await.0, StatusCode::UNAUTHORIZED);
    let (bearer_only, _) = t
        .send("GET", "/hq/me", &format!("tara.session_token={}.x", owner.token), None, Value::Null)
        .await;
    assert_eq!(bearer_only, StatusCode::UNAUTHORIZED);

    let (id, _) = t.user().await;
    let stranger = Person {
        id,
        email: String::new(),
        token: t.session(id, 0).await,
    };
    assert_eq!(t.get(&stranger, "/hq/me").await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_change_needs_hqs_own_page_and_a_recent_passkey() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let (customer, _) = t.user().await;
    let path = format!("/hq/accounts/{customer}/credit");
    for origin in [None, Some("https://elsewhere.test")] {
        let (status, _) = t.send("POST", &path, &owner.cookie(), origin, grant(1000)).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let old = Person {
        token: t.session(owner.id, 20).await,
        ..owner.clone()
    };
    assert_eq!(t.get(&old, "/hq/me").await.0, StatusCode::OK);
    let (status, body) = t.post(&old, &path, grant(1000)).await;
    assert_eq!((status, body["error"]["type"].as_str()), (StatusCode::FORBIDDEN, Some("confirm_passkey")));
    assert_eq!(t.paid(customer).await, 0);
}

#[tokio::test]
async fn credit_is_added_once_with_an_audit_row_and_within_limits() {
    let Some(t) = setup().await else { return };
    let finance = t.role("Finance").await;
    let owner = t.staff(true, &[]).await;
    let clerk = t.staff(false, &[finance]).await;
    let (customer, _) = t.user().await;
    let path = format!("/hq/accounts/{customer}/credit");

    let once = grant(25_000);
    assert_eq!(t.post(&clerk, &path, once.clone()).await.1["added"], true);
    assert_eq!(t.post(&clerk, &path, once).await.1["added"], false);
    assert_eq!(t.paid(customer).await, 25_000);
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM core.audit WHERE action = 'credit.add' AND target = $1")
        .bind(customer.to_string())
        .fetch_one(&t.db)
        .await
        .unwrap();
    assert_eq!(rows, 1);

    let no_reason = json!({ "amount": 1000, "reason": " ", "key": Uuid::new_v4() });
    for body in [no_reason, grant(0), grant(100_001), grant(-5)] {
        assert_eq!(t.post(&clerk, &path, body).await.0, StatusCode::BAD_REQUEST);
    }
    // $1,000 a day: $25 so far, then nine of $100, and the tenth is over.
    for _ in 0..9 {
        assert_eq!(t.post(&clerk, &path, grant(100_000)).await.0, StatusCode::OK);
    }
    assert_eq!(t.post(&clerk, &path, grant(100_000)).await.0, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(t.paid(customer).await, 925_000);

    let themselves = format!("/hq/accounts/{}/credit", clerk.id);
    assert_eq!(t.post(&clerk, &themselves, grant(1000)).await.0, StatusCode::FORBIDDEN);
    let own = format!("/hq/accounts/{}/credit", owner.id);
    assert_eq!(t.post(&owner, &own, grant(1000)).await.0, StatusCode::OK);
    let (missing, _) = t.post(&clerk, &format!("/hq/accounts/{}/credit", Uuid::new_v4()), grant(1000)).await;
    assert_eq!(missing, StatusCode::NOT_FOUND);

    let (_, account) = t.get(&clerk, &format!("/hq/accounts/{customer}")).await;
    assert_eq!(account["balance"]["paid"], 925_000);
    let (_, log) = t.get(&clerk, "/hq/audit").await;
    assert!(log["entries"].as_array().unwrap().iter().all(|e| e["category"] == "money"));

    for sql in ["UPDATE core.audit SET reason = 'changed'", "DELETE FROM core.audit", "TRUNCATE core.audit"] {
        assert!(sqlx::query(sql).execute(&t.db).await.is_err(), "{sql}");
    }
}

#[tokio::test]
async fn turning_an_account_off_is_recorded() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let (customer, email) = t.user().await;
    let path = format!("/hq/accounts/{customer}/active");
    let (status, _) = t.post(&owner, &path, json!({ "active": false, "reason": "spam reports" })).await;
    assert_eq!(status, StatusCode::OK);
    let (_, found) = t.get(&owner, &format!("/hq/accounts?q={email}")).await;
    assert_eq!(found["accounts"][0]["active"], false);
    let (_, log) = t.get(&owner, "/hq/audit").await;
    assert_eq!(log["entries"][0]["action"], "account.disable");
    let own = format!("/hq/accounts/{}/active", owner.id);
    let (status, _) = t.post(&owner, &own, json!({ "active": false, "reason": "by mistake" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn removing_someone_ends_their_sessions_for_good() {
    let Some(t) = setup().await else { return };
    let support = t.role("Support").await;
    let owner = t.staff(true, &[]).await;
    let person = t.staff(false, &[support]).await;
    let remove = json!({ "email": person.email, "reason": "left the team" });
    assert_eq!(t.post(&owner, "/hq/staff/remove", remove).await.0, StatusCode::NO_CONTENT);
    assert_eq!(t.get(&person, "/hq/me").await.0, StatusCode::FORBIDDEN);

    let back = json!({ "email": person.email, "roles": [support], "reason": "came back" });
    assert_eq!(t.post(&owner, "/hq/staff", back).await.0, StatusCode::OK);
    assert_eq!(t.get(&person, "/hq/me").await.0, StatusCode::FORBIDDEN);
    let again = Person {
        token: t.session(person.id, 0).await,
        ..person
    };
    assert_eq!(t.get(&again, "/hq/me").await.0, StatusCode::OK);
}

#[tokio::test]
async fn roles_are_made_by_owners_and_nobody_gives_more_than_they_hold() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let name = format!("Lead {}", &Uuid::new_v4().simple().to_string()[..8]);
    let (status, made) = t
        .post(
            &owner,
            "/hq/roles",
            json!({ "name": name, "permissions": ["staff.manage", "accounts.see"], "reason": "team lead" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let lead_role = Uuid::parse_str(made["id"].as_str().unwrap()).unwrap();
    let lead = t.staff(false, &[lead_role]).await;

    let (status, _) = t
        .post(&lead, "/hq/roles", json!({ "name": "Mine", "permissions": [], "reason": "try it" }))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = t
        .post(&owner, "/hq/roles", json!({ "name": "Bad", "permissions": ["owner"], "reason": "try it" }))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let finance = t.role("Finance").await;
    for body in [
        json!({ "email": "new@work.test", "owner": true, "reason": "promotion" }),
        json!({ "email": "new@work.test", "roles": [finance], "reason": "more than I hold" }),
        json!({ "email": owner.email, "reason": "take the owner's access" }),
    ] {
        assert_eq!(t.post(&lead, "/hq/staff", body.clone()).await.0, StatusCode::FORBIDDEN, "{body}");
    }
    let own = json!({ "email": lead.email, "owner": true, "reason": "myself" });
    assert_eq!(t.post(&lead, "/hq/staff", own).await.0, StatusCode::BAD_REQUEST);
    let remove = json!({ "email": owner.email, "reason": "remove the owner" });
    assert_eq!(t.post(&lead, "/hq/staff/remove", remove).await.0, StatusCode::FORBIDDEN);

    let (status, saved) = t
        .post(
            &lead,
            "/hq/staff",
            json!({ "email": " New@Work.Test ", "roles": [lead_role], "reason": "second lead" }),
        )
        .await;
    assert_eq!((status, saved["invite"]["email"].as_str()), (StatusCode::OK, Some("new@work.test")));
    assert!(saved["invite"]["link"].as_str().unwrap().starts_with("http://hq.test/enroll#"));

    // Archiving a role takes its permissions away at once.
    let archive = json!({ "id": lead_role, "name": name, "permissions": [], "archived": true, "reason": "not needed" });
    assert_eq!(t.post(&owner, "/hq/roles", archive).await.0, StatusCode::OK);
    assert_eq!(t.get(&lead, "/hq/staff").await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn hq_keeps_an_owner_and_the_command_brings_one_back() {
    let Some(t) = setup().await else { return };
    let first = t.staff(true, &[]).await;
    let second = t.staff(true, &[]).await;
    let remove = |who: &Person| json!({ "email": who.email, "reason": "handing over" });
    assert_eq!(t.post(&first, "/hq/staff/remove", remove(&second)).await.0, StatusCode::NO_CONTENT);
    assert_eq!(t.get(&second, "/hq/me").await.0, StatusCode::FORBIDDEN);
    // Nobody removes themselves, so the last owner stays.
    assert_eq!(t.post(&first, "/hq/staff/remove", remove(&first)).await.0, StatusCode::BAD_REQUEST);

    let invite = add_owner(&t.db, ORIGIN, &second.email).await.unwrap();
    let token = invite.link.split_once('#').unwrap().1;
    let stored: String = sqlx::query_scalar("SELECT token_hash FROM core.hq_invite WHERE email = $1")
        .bind(&second.email)
        .fetch_one(&t.db)
        .await
        .unwrap();
    assert_eq!(stored.len(), 64);
    assert_ne!(stored, token);
    let again = Person {
        token: t.session(second.id, 0).await,
        ..second
    };
    assert_eq!(t.get(&again, "/hq/me").await.1["owner"], true);
}

#[tokio::test]
async fn model_routes_and_prices_are_changed_by_owners_and_recorded() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let operations = t.staff(false, &[t.role("Operations").await]).await;
    let alias = format!("m-{}", Uuid::new_v4().simple());
    sqlx::query("INSERT INTO core.model_route (alias, provider, upstream_model, kind) VALUES ($1, 'bedrock', 'x', 'image')")
        .bind(&alias)
        .execute(&t.db)
        .await
        .unwrap();
    let route = json!({"alias": alias, "provider": "bedrock", "upstream_model": "x", "enabled": false, "priority": 2,
        "reason": "provider is down"});
    let price = json!({"alias": alias, "request_units": 25, "reason": "new provider price"});

    assert_eq!(t.post(&operations, "/hq/models/route", route.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(t.post(&operations, "/hq/models/price", price.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(t.post(&owner, "/hq/models/route", route).await.0, StatusCode::NO_CONTENT);
    assert_eq!(t.post(&owner, "/hq/models/price", price).await.0, StatusCode::NO_CONTENT);
    // An image is priced per request, never per million tokens.
    let wrong = json!({"alias": alias, "input_usd_per_million": "1", "output_usd_per_million": "1", "reason": "wrong kind"});
    assert_eq!(t.post(&owner, "/hq/models/price", wrong).await.0, StatusCode::BAD_REQUEST);

    let (status, body) = t.get(&operations, "/hq/models").await;
    assert_eq!(status, StatusCode::OK);
    let found = body["routes"].as_array().unwrap().iter().find(|r| r["alias"] == json!(alias)).unwrap().clone();
    assert_eq!((&found["enabled"], &found["priority"]), (&json!(false), &json!(2)));
    let recorded: i64 = sqlx::query_scalar("SELECT count(*) FROM core.audit WHERE strpos(target, $1) = 1")
        .bind(&alias)
        .fetch_one(&t.db)
        .await
        .unwrap();
    assert_eq!(recorded, 2);

    // The history has HQ's change with its writer, and one made outside HQ without. Saving the same price adds nothing.
    for units in [40, 40] {
        sqlx::query("UPDATE core.model_price SET request_units = $2 WHERE alias = $1")
            .bind(&alias)
            .bind(units as i64)
            .execute(&t.db)
            .await
            .unwrap();
    }
    let path = format!("/hq/models/history?alias={alias}");
    assert_eq!(t.get(&operations, &path).await.0, StatusCode::FORBIDDEN);
    let (status, body) = t.get(&owner, &path).await;
    assert_eq!(status, StatusCode::OK);
    let seen = body["entries"].as_array().unwrap();
    assert_eq!(seen.len(), 2, "{body}");
    assert_eq!((&seen[0]["change"], &seen[0]["actor"]), (&json!("changed"), &Value::Null));
    assert_eq!(
        (&seen[0]["before"]["request_units"], &seen[0]["after"]["request_units"]),
        (&json!(25), &json!(40))
    );
    assert_eq!((&seen[1]["change"], &seen[1]["before"]), (&json!("added"), &Value::Null));
    assert_eq!(
        (&seen[1]["actor"], &seen[1]["reason"], &seen[1]["after"]["request_units"]),
        (&json!(owner.email), &json!("new provider price"), &json!(25))
    );
    let older = format!("{path}&before={}", seen[0]["id"]);
    assert_eq!(t.get(&owner, &older).await.1["entries"].as_array().unwrap().len(), 1);
    for sql in ["UPDATE core.model_price_history SET reason = 'x'", "DELETE FROM core.model_price_history"] {
        assert!(sqlx::query(sql).execute(&t.db).await.is_err(), "{sql}");
    }
}

/// A hold that is mostly given back is neither new credit nor spending beyond what was charged.
#[tokio::test]
async fn usage_counts_new_credit_and_real_charges_only() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let (member, _) = t.user().await;
    let (team, _) = t.user().await;
    for id in [member, team] {
        sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(id)
            .execute(&t.db)
            .await
            .unwrap();
    }
    let credit = async || {
        let (status, seen) = t.get(&owner, "/hq/usage?days=1").await;
        assert_eq!(status, StatusCode::OK);
        seen["credit"].clone()
    };
    let start = credit().await;
    let moved = |now: &Value| ["added", "spent"].map(|k| now[k].as_i64().unwrap() - start[k].as_i64().unwrap());

    // Large, so this member is among the top spenders whatever else is in the database.
    tara_wallet::grant(&t.db, member, 90_000_000, "g", "polar").await.unwrap();
    let cheap = tara_wallet::hold(&t.db, member, "a", "ai", 50_000_000, false).await.unwrap();
    // Still running, so not counted yet.
    assert_eq!(moved(&credit().await), [90_000_000, 0]);
    tara_wallet::settle(&t.db, cheap, 20_000_000).await.unwrap();
    let failed = tara_wallet::hold(&t.db, member, "b", "ai", 30_000_000, false).await.unwrap();
    tara_wallet::refund(&t.db, failed).await.unwrap();
    let mut tx = t.db.begin().await.unwrap();
    // A server that never came up: charged, then given back as a grant.
    tara_wallet::charge_in(&mut tx, member, 5_000, "s", "server_term").await.unwrap();
    tara_wallet::grant_in(&mut tx, member, 5_000, "s:refund", "server_refund").await.unwrap();
    // Credit given to a team only moves.
    tara_wallet::charge_in(&mut tx, member, 7_000, "t", "team_gift").await.unwrap();
    tara_wallet::grant_in(&mut tx, team, 7_000, "t", "team_gift").await.unwrap();
    // What is left of an ended promotion is taken back out of what was added.
    tara_wallet::grant_in(&mut tx, member, 9_000, "p", "promotion").await.unwrap();
    tara_wallet::take_back_in(&mut tx, member, 9_000, "p", "p:end", "promotion_end").await.unwrap();
    tx.commit().await.unwrap();

    let now = credit().await;
    assert_eq!(moved(&now), [90_000_000, 20_000_000]);
    let top = now["top"].as_array().unwrap().iter().find(|r| r["id"] == json!(member.to_string())).unwrap();
    assert_eq!((&top["spent"], &top["balance"]), (&json!(20_000_000), &json!(69_993_000)));
}

#[tokio::test]
async fn usage_names_people_and_shows_credit_only_to_who_may_see_them() {
    let Some(t) = setup().await else { return };
    let (member, _) = t.user().await;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(member)
        .execute(&t.db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO core.generation (id, account_id, source, model, status, latency_ms, attempts, streamed, input_tokens, output_tokens, cost)
         VALUES ($1, $2, 'chat', 'test-model', 200, 10, 1, false, 100, 50, 7)",
    )
    .bind(Uuid::new_v4())
    .bind(member)
    .execute(&t.db)
    .await
    .unwrap();
    let owner = t.staff(true, &[]).await;
    let operations = t.staff(false, &[t.role("Operations").await]).await;

    let (status, seen) = t.get(&owner, "/hq/usage?days=1").await;
    assert_eq!(status, StatusCode::OK);
    let row = seen["top_ai"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(member.to_string()))
        .unwrap()
        .clone();
    assert!(row["email"].is_string() && row["cost"].as_i64().unwrap() >= 7);
    assert!(seen["credit"].is_object());

    let (status, seen) = t.get(&operations, "/hq/usage?days=1").await;
    assert_eq!(status, StatusCode::OK);
    let row = seen["top_ai"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(member.to_string()))
        .unwrap()
        .clone();
    assert!(row.get("email").is_none() && row.get("name").is_none());
    assert!(seen.get("credit").is_none());
}

#[tokio::test]
async fn announcements_are_posted_and_ended_with_audit_rows_and_never_deleted() {
    let Some(t) = setup().await else { return };
    let owner = t.staff(true, &[]).await;
    let (status, made) = t
        .post(
            &owner,
            "/hq/announcements",
            json!({ "title": "Maintenance tonight", "body": "Chat pauses at 02:00 UTC.", "kind": "maintenance", "days": 2 }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{made}");
    let id = made["id"].as_str().unwrap().to_string();
    let (status, _) = t.post(&owner, "/hq/announcements", json!({ "title": "x", "body": "y", "kind": "ads" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (_, list) = t.get(&owner, "/hq/announcements").await;
    let row = list["announcements"].as_array().unwrap().iter().find(|a| a["id"] == json!(id)).unwrap().clone();
    assert_eq!(row["live"], json!(true));

    let (status, _) = t.post(&owner, &format!("/hq/announcements/{id}/end"), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = t.post(&owner, &format!("/hq/announcements/{id}/end"), json!({})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, list) = t.get(&owner, "/hq/announcements").await;
    let row = list["announcements"].as_array().unwrap().iter().find(|a| a["id"] == json!(id)).unwrap().clone();
    assert_eq!(row["live"], json!(false));

    let actions: Vec<String> = sqlx::query_scalar("SELECT action FROM core.audit WHERE target = $1 AND category = 'content' ORDER BY id")
        .bind(&id)
        .fetch_all(&t.db)
        .await
        .unwrap();
    assert_eq!(actions, ["announcement.post", "announcement.end"]);
}

#[tokio::test]
async fn moderators_hide_restore_and_clear_reports_and_others_may_not() {
    let Some(t) = setup().await else { return };
    let (writer, _) = t.user().await;
    let (reporter, _) = t.user().await;
    for id in [writer, reporter] {
        sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(id)
            .execute(&t.db)
            .await
            .unwrap();
    }
    let review = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.review (id, author_id, kind, item_name, item, title, body, stars, once)
         VALUES ($1, $2, 'food', 'Noodles', 'food:noodles', 'Rude words', 'Something reported.', 1, $3)",
    )
    .bind(review)
    .bind(writer)
    .bind(review.to_string())
    .execute(&t.db)
    .await
    .unwrap();
    let project = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.project (id, account_id, url, title, summary, tags, once)
         VALUES ($1, $2, $3, 'A project', 'A project that someone made and shared with the members.', '{tools}', $4)",
    )
    .bind(project)
    .bind(writer)
    .bind(format!("https://example.com/{project}"))
    .bind(project.to_string())
    .execute(&t.db)
    .await
    .unwrap();
    sqlx::query("INSERT INTO core.review_report (review_id, account_id, reason) VALUES ($1, $2, 'spam')")
        .bind(review)
        .bind(reporter)
        .execute(&t.db)
        .await
        .unwrap();

    let owner = t.staff(true, &[]).await;
    let support = t.staff(false, &[t.role("Support").await]).await;
    let (status, _) = t.get(&support, "/hq/moderation").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = t
        .post(&support, &format!("/hq/moderation/review/{review}/hide"), json!({ "reason": "spam review" }))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, seen) = t.get(&owner, "/hq/moderation").await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    let row = seen["items"].as_array().unwrap().iter().find(|i| i["id"] == json!(review)).unwrap().clone();
    assert_eq!((row["reports"].clone(), row["reasons"].clone()), (json!(1), json!(["spam"])));
    assert!(row["author"]["email"].is_string());

    let path = format!("/hq/moderation/review/{review}/hide");
    let (status, _) = t.post(&owner, &path, json!({ "reason": "" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = t.post(&owner, &path, json!({ "reason": "spam review" })).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = t.post(&owner, &path, json!({ "reason": "spam review" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, hidden) = t.get(&owner, "/hq/moderation?show=hidden").await;
    assert!(hidden["items"].as_array().unwrap().iter().any(|i| i["id"] == json!(review)));

    let (status, _) = t
        .post(&owner, &format!("/hq/moderation/review/{review}/restore"), json!({ "reason": "it was fine" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, seen) = t.get(&owner, "/hq/moderation").await;
    assert!(
        !seen["items"].as_array().unwrap().iter().any(|i| i["id"] == json!(review)),
        "old reports no longer count"
    );

    let (status, _) = t
        .post(&owner, &format!("/hq/moderation/project/{project}/hide"), json!({ "reason": "broken link" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = t
        .post(&owner, &format!("/hq/moderation/project/{project}/delete"), json!({ "reason": "broken link" }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let actions: Vec<String> = sqlx::query_scalar("SELECT action FROM core.audit WHERE category = 'content' AND target = ANY($1) ORDER BY id")
        .bind(vec![review.to_string(), project.to_string()])
        .fetch_all(&t.db)
        .await
        .unwrap();
    assert_eq!(actions, ["review.hide", "review.restore", "project.hide"]);
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM core.review WHERE id = $1")
        .bind(review)
        .fetch_one(&t.db)
        .await
        .unwrap();
    assert_eq!(rows, 1);
}

#[tokio::test]
async fn staff_approve_distributors_and_their_stock_and_others_may_not() {
    let Some(t) = setup().await else { return };
    let (member, _) = t.user().await;
    let shop = tara_distributors::Distributors::new(t.db.clone());
    shop.apply(member, "Corner shop", "@corner", "Phone top-ups in my town", "$500 a month")
        .await
        .unwrap();
    let application: Uuid = sqlx::query_scalar("SELECT id FROM core.distributor_application WHERE account_id = $1")
        .bind(member)
        .fetch_one(&t.db)
        .await
        .unwrap();

    let owner = t.staff(true, &[]).await;
    let support = t.staff(false, &[t.role("Support").await]).await;
    let (status, _) = t.get(&support, "/hq/distributors").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let approve = json!({ "approve": true, "discount_bps": 500, "reason": "known reseller" });
    let (status, _) = t.post(&support, &format!("/hq/distributors/applications/{application}"), approve.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Over the cap is refused, and nothing is decided.
    let (status, _) = t
        .post(
            &owner,
            &format!("/hq/distributors/applications/{application}"),
            json!({ "approve": true, "discount_bps": 900, "reason": "known reseller" }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, body) = t.post(&owner, &format!("/hq/distributors/applications/{application}"), approve.clone()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _) = t.post(&owner, &format!("/hq/distributors/applications/{application}"), approve).await;
    assert_eq!(status, StatusCode::CONFLICT);

    let reference = format!("tx-{}", Uuid::new_v4().simple());
    let bought = shop.buy(member, 10_000, "KBZPay", &reference.to_uppercase(), "buy-1").await.unwrap();
    assert_eq!(bought["price"], json!(9_500));
    let purchase = bought["purchaseId"].as_str().unwrap().to_string();
    let (status, _) = t
        .post(
            &support,
            &format!("/hq/distributors/purchases/{purchase}"),
            json!({ "approve": true, "reason": "payment seen" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = t
        .post(
            &owner,
            &format!("/hq/distributors/purchases/{purchase}"),
            json!({ "approve": true, "reason": "payment seen" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(tara_wallet::stock(&t.db, member).await.unwrap(), 10_000);
    // Stock is not the distributor's balance.
    assert_eq!(tara_wallet::balance(&t.db, member).await.unwrap().paid, 0);

    // The same payment cannot pay twice.
    let again = shop.buy(member, 5_000, "kbzpay", &reference, "buy-2").await.unwrap();
    let (status, _) = t
        .post(
            &owner,
            &format!("/hq/distributors/purchases/{}", again["purchaseId"].as_str().unwrap()),
            json!({ "approve": true, "reason": "payment seen" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // A paused distributor cannot move stock.
    let (status, _) = t
        .post(
            &owner,
            &format!("/hq/distributors/{member}"),
            json!({ "active": false, "reason": "checking a complaint" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(shop.make_voucher(member, 1_000, "", "v-1").await.unwrap_err().0, StatusCode::FORBIDDEN);

    let (status, seen) = t.get(&owner, "/hq/distributors").await;
    assert_eq!(status, StatusCode::OK);
    let row = seen["distributors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["account"] == json!(member))
        .unwrap()
        .clone();
    assert_eq!(
        (row["stock"].clone(), row["active"].clone(), row["discountBps"].clone()),
        (json!(10_000), json!(false), json!(500))
    );
}

#[tokio::test]
async fn polar_orders_are_visible_to_money_staff_and_name_members_only_when_allowed() {
    let Some(t) = setup().await else { return };
    let (member, email) = t.user().await;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(member)
        .execute(&t.db)
        .await
        .unwrap();
    let order = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.polar_order
            (order_id, account_id, product_id, units, tara_units, amount_cents, currency, status, checkout_id, paid_at)
         VALUES ($1, $2, '11111111-1111-4111-8111-111111111111', 10, 10000, 1000, 'usd', 'paid', $3, now())",
    )
    .bind(order)
    .bind(member)
    .bind(Uuid::new_v4())
    .execute(&t.db)
    .await
    .unwrap();
    let owner = t.staff(true, &[]).await;
    let finance = t.staff(false, &[t.role("Finance").await]).await;
    let operations = t.staff(false, &[t.role("Operations").await]).await;
    let money_role = Uuid::new_v4();
    let money_name = format!("Money only {}", &money_role.simple().to_string()[..8]);
    sqlx::query("INSERT INTO core.role (id, name, permissions) VALUES ($1, $2, $3)")
        .bind(money_role)
        .bind(money_name)
        .bind(vec!["audit.money"])
        .execute(&t.db)
        .await
        .unwrap();
    let money_only = t.staff(false, &[money_role]).await;

    let (status, _) = t.get(&operations, "/hq/polar").await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, seen) = t.get(&money_only, "/hq/polar").await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    let row = seen["orders"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["order_id"] == json!(order.to_string()))
        .unwrap();
    assert!(row.get("email").is_none() && row.get("name").is_none());

    let (status, seen) = t.get(&owner, "/hq/polar").await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    let row = seen["orders"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["order_id"] == json!(order.to_string()))
        .unwrap();
    assert_eq!(row["account"], json!(member.to_string()));
    assert_eq!(row["email"], json!(email));
    assert_eq!(row["tara_units"], json!(10_000));
    assert!(seen["totals"]["orders"].as_i64().unwrap() >= 1);

    let (status, seen) = t.get(&finance, "/hq/polar").await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    let row = seen["orders"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["order_id"] == json!(order.to_string()))
        .unwrap();
    assert_eq!(row["email"], json!(email));
    sqlx::query("DELETE FROM core.role WHERE id = $1")
        .bind(money_role)
        .execute(&t.db)
        .await
        .unwrap();
}

#[tokio::test]
async fn cloud_counts_what_is_live_and_flags_what_has_gone_off() {
    let Some(t) = setup().await else { return };
    let (member, _) = t.user().await;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(member)
        .execute(&t.db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO core.sandbox (id, account_id, provider, cpu_count, memory_mb, rate, reserved, status, source, started_at, expires_at)
         VALUES ($1, $2, 'e2b', 2, 512, 10, 100, 'running', 'app', now() - interval '3 hours', now() - interval '2 hours')",
    )
    .bind(Uuid::new_v4())
    .bind(member)
    .execute(&t.db)
    .await
    .unwrap();

    let owner = t.staff(true, &[]).await;
    let support = t.staff(false, &[t.role("Support").await]).await;
    let (status, _) = t.get(&support, "/hq/cloud").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, seen) = t.get(&owner, "/hq/cloud").await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    assert_eq!(seen["kinds"].as_array().unwrap().len(), 6);
    let sandboxes = seen["kinds"].as_array().unwrap().iter().find(|k| k["key"] == "sandboxes").unwrap().clone();
    assert!(sandboxes["working"].as_i64().unwrap() >= 1);
    assert_eq!(sandboxes["daily"].as_array().unwrap().len(), 14);
    assert!(
        seen["alerts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["kind"] == "sandboxes" && a["severity"] == "bad")
    );
}
