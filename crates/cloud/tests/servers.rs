//! Against a stand-in for Lightsail: what a server costs, when money comes back, and who may reach it.
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

use axum::{Json, Router, http::HeaderMap, http::StatusCode as Http, routing::post};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_cloud::{Config, NewServer, Server, Servers};
use tara_db::StatusCode;
use tara_wallet::FREE_WEEKLY;
use uuid::Uuid;

const KEY: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl me@laptop";
const PRICE: i64 = 14_000;
/// The first hour of the smallest plan, and what must be there to start it (72 hours).
const HOUR: i64 = (PRICE + 743) / 744;
const START: i64 = (PRICE * 72 + 743) / 744;

#[derive(Default)]
struct Aws {
    /// Instance name to its state.
    instances: BTreeMap<String, String>,
    calls: Vec<String>,
    /// What the next create answers instead of making a machine.
    refuse: Option<Http>,
    /// GB in and out this month, of every instance.
    traffic: (i64, i64),
}

type Shared = Arc<Mutex<Aws>>;

async fn lightsail() -> (String, Shared) {
    let aws = Shared::default();
    let state = aws.clone();
    let app = Router::new().route(
        "/",
        post(move |headers: HeaderMap, text: String| {
            let state = state.clone();
            async move {
                // Amazon's content type is not one axum reads as JSON by itself.
                let body: Value = serde_json::from_str(&text).unwrap();
                assert!(headers["authorization"].to_str().unwrap().starts_with("AWS4-HMAC-SHA256 Credential=AKIDTEST/"));
                let action = headers["x-amz-target"].to_str().unwrap().rsplit('.').next().unwrap().to_owned();
                let mut aws = state.lock().unwrap();
                aws.calls.push(action.clone());
                let name = body["instanceName"].as_str().unwrap_or_default().to_owned();
                let gone = || (Http::BAD_REQUEST, Json(json!({"__type": "NotFoundException"})));
                let done = |value: Value| (Http::OK, Json(value));
                match action.as_str() {
                    "CreateInstances" => {
                        if let Some(status) = aws.refuse.take() {
                            return (status, Json(json!({"__type": "ServiceException", "message": "no"})));
                        }
                        // First boot gets the customer's key and no comment from it.
                        let script = body["userData"].as_str().unwrap();
                        assert!(script.contains("ssh-ed25519 AAAA") && !script.contains("me@laptop"));
                        let name = body["instanceNames"][0].as_str().unwrap();
                        assert!(name.starts_with("tara2-test-"), "{name}");
                        aws.instances.insert(name.into(), "running".into());
                        done(json!({}))
                    }
                    "GetInstances" => done(json!({"instances": aws.instances.iter().map(|(name, state)| {
                        json!({"name": name, "state": {"name": state}, "publicIpAddress": "203.0.113.7"})
                    }).collect::<Vec<_>>()})),
                    "StartInstance" | "StopInstance" | "RebootInstance" => match aws.instances.get_mut(&name) {
                        Some(state) => {
                            *state = if action == "StopInstance" { "stopped" } else { "running" }.into();
                            done(json!({}))
                        }
                        None => gone(),
                    },
                    "DeleteInstance" => match aws.instances.remove(&name) {
                        Some(_) => done(json!({})),
                        None => gone(),
                    },
                    "GetInstancePortStates" => done(json!({"portStates": [{"protocol": "tcp", "fromPort": 22, "toPort": 22, "cidrs": ["0.0.0.0/0"]}]})),
                    "GetInstanceMetricData" => {
                        let gb = if body["metricName"] == "NetworkIn" { aws.traffic.0 } else { aws.traffic.1 };
                        done(json!({"metricData": [{"timestamp": 1, "sum": (gb << 30) as f64}]}))
                    }
                    "PutInstancePublicPorts" => done(json!({})),
                    _ => gone(),
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, aws)
}

/// A database of its own: maintenance looks at every server there is.
async fn setup() -> Option<(PgPool, Servers, Shared)> {
    let db = tara_db::testing::fresh_pool().await?;
    let (url, aws) = lightsail().await;
    let config = Config {
        access_key: Some("AKIDTEST".into()),
        secret_key: Some("secret".into()),
        api_url: url,
        environment: "test".into(),
    };
    Some((db.clone(), Servers::new(db, reqwest::Client::new(), config), aws))
}

async fn account(db: &PgPool, paid: i64) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    if paid > 0 {
        add(db, id, paid).await;
    }
    id
}

async fn add(db: &PgPool, account: Uuid, amount: i64) {
    tara_wallet::grant(db, account, amount, &Uuid::new_v4().to_string(), "test").await.unwrap();
}

async fn paid(db: &PgPool, account: Uuid) -> i64 {
    let balance = tara_wallet::balance(db, account).await.unwrap();
    assert_eq!(balance.free, FREE_WEEKLY, "free credit never pays for a server");
    balance.paid
}

async fn buy(servers: &Servers, account: Uuid, once: &str) -> Result<Server, (StatusCode, String)> {
    let new = NewServer {
        name: "Blog",
        plan: "micro",
        image: "ubuntu_24_04",
        ssh_key: Some(KEY),
        tara_access: false,
        price_usd: 14.0,
    };
    servers.create(account, new, once).await.map_err(|error| (error.0, error.1))
}

/// Moves a server's times into the past.
async fn pass(db: &PgPool, id: Uuid, change: &str) {
    sqlx::query(&format!("UPDATE core.server SET {change} WHERE id = $1"))
        .bind(id)
        .execute(db)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_server_pays_its_first_hour_once_from_added_credit() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, 0).await;
    assert_eq!(buy(&servers, user, "a").await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);
    assert!(servers.list(user).await.unwrap().is_empty() && aws.lock().unwrap().calls.is_empty());

    // Less than three days of credit does not start one.
    add(&db, user, START - 1).await;
    assert_eq!(buy(&servers, user, "a").await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);
    add(&db, user, 1).await;
    let wrong = NewServer {
        name: "Blog",
        plan: "micro",
        image: "ubuntu_24_04",
        ssh_key: Some(KEY),
        tara_access: false,
        price_usd: 1.0,
    };
    assert_eq!(servers.create(user, wrong, "w").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    let made = buy(&servers, user, "a").await.unwrap();
    assert_eq!(
        (made.status.as_str(), made.ssh_user.as_str(), paid(&db, user).await),
        ("provisioning", "ubuntu", START - HOUR)
    );
    // The same request again buys nothing.
    assert_eq!(buy(&servers, user, "a").await.unwrap().id, made.id);
    let listed = servers.list(user).await.unwrap();
    assert_eq!(
        (listed.len(), listed[0].status.as_str(), listed[0].public_ip.as_deref()),
        (1, "active", Some("203.0.113.7"))
    );
    assert_eq!(aws.lock().unwrap().instances.len(), 1);

    // Someone else's server is not theirs to see or touch.
    let other = account(&db, PRICE).await;
    assert!(servers.list(other).await.unwrap().is_empty());
    for status in [
        servers.get(other, made.id).await.unwrap_err().0,
        servers.power(other, made.id, "stop").await.unwrap_err().0,
        servers.exec(other, made.id, "true", 5).await.unwrap_err().0,
        servers.live(other, made.id).await.unwrap_err().0,
        servers.logs(other, made.id, "web", 5).await.unwrap_err().0,
        servers.metrics(other, made.id, 24).await.unwrap_err().0,
        servers.set_access(other, made.id, true).await.unwrap_err().0,
        servers.firewall(other, made.id).await.unwrap_err().0,
        servers.set_firewall(other, made.id, &[]).await.unwrap_err().0,
        servers.delete(other, made.id).await.unwrap_err().0,
    ] {
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    assert_eq!(servers.power(user, made.id, "stop").await.unwrap().power.as_deref(), Some("stopping"));
    assert_eq!(servers.firewall(user, made.id).await.unwrap()[0]["fromPort"], 22);
    // Tara was not let in, so she runs nothing there.
    assert_eq!(servers.exec(user, made.id, "true", 5).await.unwrap_err().0, StatusCode::FORBIDDEN);
    servers.delete(user, made.id).await.unwrap();
    assert!(servers.list(user).await.unwrap().is_empty() && aws.lock().unwrap().instances.is_empty());
    servers.maintain().await.unwrap();
    assert_eq!(paid(&db, user).await, START - HOUR, "deleting ends the charges");
}

#[tokio::test]
async fn a_server_that_is_never_made_is_refunded() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE).await;
    aws.lock().unwrap().refuse = Some(Http::BAD_REQUEST);
    assert_eq!(buy(&servers, user, "a").await.unwrap_err().0, StatusCode::BAD_GATEWAY);
    assert_eq!(paid(&db, user).await, PRICE);
    assert_eq!(servers.list(user).await.unwrap()[0].status, "failed");

    // No clear answer: the money stays until the provider's list says what happened.
    aws.lock().unwrap().refuse = Some(Http::INTERNAL_SERVER_ERROR);
    let made = buy(&servers, user, "b").await.unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("provisioning", PRICE - HOUR)
    );
    pass(&db, made.id, "created_at = now() - interval '16 minutes'").await;
    servers.maintain().await.unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("failed", PRICE)
    );

    // If it turns up after all, it is deleted: nobody is paying for it.
    let name: String = sqlx::query_scalar("SELECT instance_name FROM core.server WHERE id = $1")
        .bind(made.id)
        .fetch_one(&db)
        .await
        .unwrap();
    aws.lock().unwrap().instances.insert(name, "running".into());
    aws.lock().unwrap().instances.insert("someone-elses".into(), "running".into());
    servers.maintain().await.unwrap();
    assert_eq!(aws.lock().unwrap().instances.keys().collect::<Vec<_>>(), ["someone-elses"]);
}

#[tokio::test]
async fn hours_are_paid_up_to_the_months_price_and_unpaid_servers_stop_then_go() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE * 2).await;
    let made = buy(&servers, user, "a").await.unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(paid(&db, user).await, PRICE * 2 - HOUR, "an hour paid for is not paid again");
    let state = || aws.lock().unwrap().instances.values().next().cloned();

    // Two copies of the core at once charge one hour.
    pass(&db, made.id, "expires_at = now()").await;
    let (one, two) = tokio::join!(servers.maintain(), servers.maintain());
    one.unwrap();
    two.unwrap();
    let now = servers.get(user, made.id).await.unwrap();
    assert_eq!(
        (now.status.as_str(), now.hours_paid, paid(&db, user).await),
        ("active", 2, PRICE * 2 - (PRICE * 2 + 743) / 744)
    );

    // Hours missed while the core was away are paid together, in the month each was in, and no month over its price.
    let month = "date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";
    pass(
        &db,
        made.id,
        &format!("expires_at = {month} - interval '2 hours', bill_month = (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month')::date, month_hours = 800, month_charged = {PRICE}"),
    )
    .await;
    let before = paid(&db, user).await;
    servers.maintain().await.unwrap();
    let now = servers.get(user, made.id).await.unwrap();
    let hours: i64 = sqlx::query_scalar("SELECT month_hours FROM core.server WHERE id = $1")
        .bind(made.id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(
        before - paid(&db, user).await,
        (PRICE * hours.min(744) + 743) / 744,
        "only this month's hours cost"
    );
    assert!(now.month_usd <= 14.0 && now.hours_paid == 4 + hours);

    // Out of credit: stopped, with a date for deletion.
    let left = paid(&db, user).await;
    let mut tx = db.begin().await.unwrap();
    tara_wallet::charge_in(&mut tx, user, left, "spent", "test").await.unwrap();
    tx.commit().await.unwrap();
    pass(&db, made.id, "expires_at = now(), bill_month = NULL").await;
    servers.maintain().await.unwrap();
    let stopped = servers.get(user, made.id).await.unwrap();
    assert_eq!((stopped.status.as_str(), state().as_deref()), ("suspended", Some("stopped")));
    assert!(stopped.delete_after.is_some());
    assert_eq!(servers.power(user, made.id, "start").await.unwrap_err().0, StatusCode::BAD_REQUEST);

    // A little credit does not start it for an hour; enough does, by itself.
    add(&db, user, START - 1).await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, made.id).await.unwrap().status.as_str(), paid(&db, user).await),
        ("suspended", START - 1)
    );
    add(&db, user, 1).await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (
            servers.get(user, made.id).await.unwrap().status.as_str(),
            state().as_deref(),
            paid(&db, user).await
        ),
        ("active", Some("running"), START - HOUR)
    );

    // Unpaid past the grace: deleted.
    pass(&db, made.id, "status = 'suspended', suspended_at = now() - interval '4 days'").await;
    sqlx::query("UPDATE core.server SET price = 900000 WHERE id = $1")
        .bind(made.id)
        .execute(&db)
        .await
        .unwrap();
    servers.maintain().await.unwrap();
    assert_eq!(servers.get(user, made.id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(state(), None);
}

/// With no key from the person and Tara not let in, a server nobody can enter is not sold. Letting her in needs a vault.
#[tokio::test]
async fn someone_can_always_sign_in() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE).await;
    let new = |tara_access| NewServer {
        name: "Blog",
        plan: "micro",
        image: "ubuntu_24_04",
        ssh_key: None,
        tara_access,
        price_usd: 14.0,
    };
    assert_eq!(servers.create(user, new(false), "1").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(servers.create(user, new(true), "2").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(paid(&db, user).await, PRICE, "given back");
    assert!(aws.lock().unwrap().instances.is_empty());
}

#[tokio::test]
async fn limits_missing_machines_and_no_keys() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE * 5).await;
    let first = buy(&servers, user, "1").await.unwrap();
    buy(&servers, user, "2").await.unwrap();
    buy(&servers, user, "3").await.unwrap();
    assert_eq!(buy(&servers, user, "4").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    servers.maintain().await.unwrap();

    // A machine that vanished at the provider is not charged for again.
    aws.lock().unwrap().instances.clear();
    pass(&db, first.id, "expires_at = now()").await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (servers.get(user, first.id).await.unwrap().hours_paid, paid(&db, user).await),
        (1, PRICE * 5 - HOUR * 3)
    );

    let off = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    assert_eq!(buy(&off, user, "5").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(off.delete(user, first.id).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(off.list(user).await.unwrap().len(), 3);
}

#[tokio::test]
async fn a_kept_key_is_its_owners_and_never_a_private_one() {
    let Some((db, servers, _)) = setup().await else { return };
    let (user, other) = (account(&db, 0).await, account(&db, 0).await);
    let made = servers.save_ssh_key(user, "Laptop", KEY).await.unwrap();
    assert!(!made["publicKey"].as_str().unwrap().contains("me@laptop"));
    // The same key again is the same one, renamed.
    assert_eq!(servers.save_ssh_key(user, "Work", KEY).await.unwrap()["id"], made["id"]);
    assert_eq!(servers.ssh_keys(user).await.unwrap().len(), 1);
    let private = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc";
    assert_eq!(servers.save_ssh_key(user, "Oops", private).await.unwrap_err().0, StatusCode::BAD_REQUEST);
    let id: Uuid = made["id"].as_str().unwrap().parse().unwrap();
    assert!(servers.ssh_keys(other).await.unwrap().is_empty());
    assert_eq!(servers.forget_ssh_key(other, id).await.unwrap_err().0, StatusCode::NOT_FOUND);
    servers.forget_ssh_key(user, id).await.unwrap();
    assert!(servers.ssh_keys(user).await.unwrap().is_empty());
}

#[tokio::test]
async fn data_over_the_plan_is_paid_for_and_unpaid_stops_the_server() {
    let Some((db, servers, aws)) = setup().await else { return };
    let user = account(&db, PRICE * 10).await;
    let made = buy(&servers, user, "a").await.unwrap();
    servers.maintain().await.unwrap();
    let start = paid(&db, user).await;
    let look = || pass(&db, made.id, "traffic_at = now() - interval '2 hours'");

    // The micro plan has 2,048 GB. Within it nothing costs; 100 GB sent over it costs $24, once.
    aws.lock().unwrap().traffic = (1000, 1000);
    look().await;
    servers.maintain().await.unwrap();
    assert_eq!(paid(&db, user).await, start);
    aws.lock().unwrap().traffic = (1000, 1148);
    for _ in 0..2 {
        look().await;
        servers.maintain().await.unwrap();
    }
    let now = servers.get(user, made.id).await.unwrap();
    assert_eq!((start - paid(&db, user).await, now.extra_usd, now.traffic_gb), (24_000, 24.0, 2148.0));

    // More than there is credit for: all of it is taken, the server stops, and it stays so until the rest is paid.
    aws.lock().unwrap().traffic = (1000, 2148);
    look().await;
    servers.maintain().await.unwrap();
    let state = || aws.lock().unwrap().instances.values().next().cloned();
    assert_eq!((paid(&db, user).await, state().as_deref()), (0, Some("stopped")));
    assert_eq!(servers.get(user, made.id).await.unwrap().status, "suspended");
    add(&db, user, START).await;
    servers.maintain().await.unwrap();
    assert_eq!(
        (paid(&db, user).await, servers.get(user, made.id).await.unwrap().status.as_str()),
        (0, "suspended")
    );
    add(&db, user, 264_000).await;
    servers.maintain().await.unwrap();
    assert_eq!(servers.get(user, made.id).await.unwrap().status, "active");

    // Deleting it and making another does not give the allowance again.
    servers.delete(user, made.id).await.unwrap();
    aws.lock().unwrap().traffic = (0, 10);
    let second = buy(&servers, user, "b").await.unwrap();
    servers.maintain().await.unwrap();
    servers.maintain().await.unwrap();
    let now = servers.get(user, second.id).await.unwrap();
    assert_eq!((now.traffic_limit_gb, now.extra_usd), (0.0, 2.4));
}

/// With a vault, so Tara can have a key of her own.
async fn with_vault(db: &PgPool, servers: Servers) -> Servers {
    let auth = tara_auth::Auth::new(db.clone(), reqwest::Client::new(), tara_auth::Jwt::remote("http://127.0.0.1:1/jwks".into()));
    let var = |name: &str| (name == "SECRETS_KEY").then(|| "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".to_owned());
    servers.with_secrets(tara_secrets::Secrets::new(db.clone(), auth, var))
}

#[tokio::test]
async fn a_server_of_their_own_is_free_and_never_touched_at_the_provider() {
    let Some((db, servers, aws)) = setup().await else { return };
    let servers = with_vault(&db, servers).await;
    let user = account(&db, 0).await;
    let made = servers.connect(user, "Hetzner", "1.1.1.1", "root", 2222, "a").await.unwrap();
    assert!(made.own && made.tara_access && made.price_usd == 0.0);
    assert_eq!((made.ssh_port, made.public_ip.as_deref()), (2222, Some("1.1.1.1")));
    let setup = made.setup.unwrap();
    assert!(
        setup.contains("ssh-ed25519 ") && setup.contains(" tara-access'") && !setup.contains("PRIVATE"),
        "{setup}"
    );
    // The same address again is the same server, with the same key.
    let again = servers.connect(user, "Other", "1.1.1.1", "root", 2222, "b").await.unwrap();
    assert_eq!((again.id, again.setup.as_deref()), (made.id, Some(setup.as_str())));

    // Nothing here is paid, looked for, stopped or deleted at the provider, however late it gets.
    pass(&db, made.id, "expires_at = now() - interval '9 days'").await;
    servers.maintain().await.unwrap();
    let after = servers.get(user, made.id).await.unwrap();
    assert_eq!(
        (after.status.as_str(), after.month_usd, servers.credit_hours(user).await.unwrap()),
        ("active", 0.0, None)
    );
    for refused in [
        servers.delete(user, made.id).await.unwrap_err(),
        servers.power(user, made.id, "stop").await.unwrap_err(),
        servers.firewall(user, made.id).await.unwrap_err(),
        servers.set_firewall(user, made.id, &[]).await.unwrap_err(),
        servers.metrics(user, made.id, 24).await.unwrap_err(),
    ] {
        assert!(
            refused.0 == StatusCode::BAD_REQUEST && refused.1.contains("person's own server"),
            "{}",
            refused.1
        );
    }
    assert!(aws.lock().unwrap().calls.iter().all(|call| call == "GetInstances"));

    // Another account can neither see it, nor use it, nor take it away.
    let other = account(&db, 0).await;
    for refused in [
        servers.exec(other, made.id, "true", 5).await.map(|_| ()).unwrap_err(),
        servers.disconnect(other, made.id).await.map(|_| ()).unwrap_err(),
        servers.put_file(other, made.id, "x", "x".into()).await.map(|_| ()).unwrap_err(),
        servers.read_file(other, made.id, "x", 10).await.map(|_| ()).unwrap_err(),
    ] {
        assert_eq!(refused.0, StatusCode::NOT_FOUND);
    }
    assert_eq!(servers.disconnect(user, made.id).await.unwrap()["keyRemoved"], false);
    assert!(servers.list(user).await.unwrap().is_empty());
}

#[tokio::test]
async fn only_a_public_address_can_be_connected() {
    let Some((db, servers, _)) = setup().await else { return };
    let user = account(&db, 0).await;
    assert_eq!(
        servers.connect(user, "x", "1.1.1.1", "root", 22, "a").await.unwrap_err().0,
        StatusCode::SERVICE_UNAVAILABLE,
        "no vault, no key"
    );
    let servers = with_vault(&db, servers).await;
    for address in [
        "127.0.0.1",
        "10.0.0.4",
        "169.254.169.254",
        "[::1]",
        "localhost",
        "::ffff:10.0.0.4",
        "a b",
        "1.1.1.1;id",
        "",
    ] {
        assert_eq!(
            servers.connect(user, "x", address, "root", 22, address).await.unwrap_err().0,
            StatusCode::BAD_REQUEST,
            "{address}"
        );
    }
    for user_name in ["", "-oProxyCommand=x", "a b", "$(id)"] {
        assert_eq!(
            servers.connect(user, "x", "1.1.1.1", user_name, 22, "u").await.unwrap_err().0,
            StatusCode::BAD_REQUEST,
            "{user_name}"
        );
    }
    assert!(servers.list(user).await.unwrap().is_empty());
}
