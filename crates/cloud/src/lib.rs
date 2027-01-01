//! What Tara rents from a cloud provider and sells on. So far: Servers, Amazon Lightsail machines paid by
//! the hour. This crate owns `core.server`.
//!
//! Money: each hour is paid as it starts, from added credit, in the same transaction that records it, for as long
//! as the server exists (stopped too, as the provider bills it), and never more than the plan's price in a calendar
//! month. A server the provider never makes is refunded. Without credit the server is stopped, and after a few days
//! of grace it is deleted. Tara only ever acts on the instance names in its own table, so it
//! leaves everything else in the provider's account alone.
#![forbid(unsafe_code)]

mod access;
mod keys;
mod lightsail;
mod own;
mod rules;
mod tools;
mod traffic;
mod watch;

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use tara_secrets::Secrets;
use uuid::Uuid;

use lightsail::{AwsError, Lightsail};
mod ssh;
/// AWS request signing, for the other AWS services the core calls.
pub use lightsail::{amz_date, authorization};
pub use rules::PortRule;
pub use tools::Spec;

#[derive(Deserialize)]
pub struct Plan {
    pub id: String,
    bundle_id: String,
    pub vcpu: i64,
    pub ram_gb: i64,
    pub disk_gb: i64,
    pub transfer_gb: i64,
    #[cfg_attr(not(test), allow(dead_code))]
    aws_usd_per_month: String,
    /// Wallet units for a whole month, the most one can cost: 1000 = $1.
    pub price: i64,
}

#[derive(Deserialize, Serialize)]
pub struct Image {
    pub id: String,
    pub name: String,
    pub ssh_user: String,
}

#[derive(Deserialize)]
pub struct Catalog {
    pub region: String,
    pub region_name: String,
    /// Credit for this many hours must be there before a server starts.
    pub start_hours: i64,
    pub suspend_grace_days: i32,
    pub max_per_account: i64,
    #[cfg_attr(not(test), allow(dead_code))]
    extra_gb_aws_usd: String,
    /// Wallet units for each GB sent over a plan's monthly allowance.
    pub extra_gb_price: i64,
    pub plans: Vec<Plan>,
    pub images: Vec<Image>,
}

/// The plans and prices on sale, built into the program so a test can hold them to the provider's cost.
pub static CATALOG: LazyLock<Catalog> = LazyLock::new(|| serde_json::from_str(include_str!("../servers.json")).expect("servers.json"));

#[derive(Clone)]
pub struct Config {
    /// Without both keys no server can be bought or changed.
    pub access_key: Option<String>,
    pub secret_key: Option<String>,
    pub api_url: String,
    /// Marks the instances this core made, in the provider's console.
    pub environment: String,
}

impl Config {
    pub fn read(var: impl Fn(&str) -> Option<String>) -> Self {
        Self {
            access_key: var("LIGHTSAIL_ACCESS_KEY_ID"),
            secret_key: var("LIGHTSAIL_SECRET_ACCESS_KEY"),
            api_url: var("LIGHTSAIL_API_URL").unwrap_or_else(|| format!("https://lightsail.{}.amazonaws.com", CATALOG.region)),
            environment: var("SERVERS_ENV").unwrap_or_else(|| "dev".into()),
        }
    }
}

#[derive(Clone)]
pub struct Servers {
    db: PgPool,
    client: reqwest::Client,
    lightsail: Option<Arc<Lightsail>>,
    environment: Arc<str>,
    /// Where the keys Tara signs in with are kept.
    secrets: Option<Secrets>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: Uuid,
    pub name: String,
    pub plan: String,
    pub image: String,
    pub region: String,
    pub ssh_user: String,
    pub ssh_key_fingerprint: String,
    pub status: String,
    pub power: Option<String>,
    pub public_ip: Option<String>,
    /// The most it costs in a calendar month.
    pub price_usd: f64,
    pub hourly_usd: f64,
    /// Since the first of this month, UTC.
    pub month_usd: f64,
    /// Data in and out since the first of this month, what the plan includes, and what the data over it has cost.
    pub traffic_gb: f64,
    pub traffic_limit_gb: f64,
    pub extra_usd: f64,
    pub hours_paid: i64,
    pub paid_until: String,
    /// Whether the person lets Tara sign in.
    pub tara_access: bool,
    pub suspended_at: Option<String>,
    /// Theirs, from anywhere, not rented from Tara: it costs nothing here, and she only signs in to it.
    pub own: bool,
    pub ssh_port: u16,
    /// What the person runs on their own server to let Tara in, until she has been in once.
    pub setup: Option<String>,
    /// When a suspended server and its disk are deleted for good.
    pub delete_after: Option<String>,
    pub error: Option<String>,
    pub created_at: String,
}

macro_rules! iso {
    ($value:literal, $name:literal) => {
        concat!("to_char((", $value, ") AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS ", $name)
    };
}
/// `$1` in every query that uses these is the days of grace.
const COLUMNS: &str = concat!(
    "id, name, plan, image, region, instance_name, ssh_user, ssh_key_fingerprint, status, power, public_ip, price, hours_paid, tara_access, error, own, ssh_port, ",
    "CASE WHEN own AND connected_at IS NULL THEN tara_key END AS waiting_key, ",
    "CASE WHEN bill_month = date_trunc('month', now() AT TIME ZONE 'UTC')::date THEN month_charged ELSE 0 END AS month_now, ",
    "CASE WHEN traffic_month = date_trunc('month', now() AT TIME ZONE 'UTC')::date THEN traffic_in + traffic_out ELSE 0 END AS traffic_now, traffic_limit, ",
    "CASE WHEN traffic_month = date_trunc('month', now() AT TIME ZONE 'UTC')::date THEN traffic_charged ELSE 0 END AS extra_now, ",
    iso!("expires_at", "expires"),
    ", ",
    iso!("suspended_at", "suspended"),
    ", ",
    iso!("suspended_at + make_interval(days => $1)", "delete_after"),
    ", ",
    iso!("created_at", "created")
);

fn server(row: &PgRow) -> Server {
    let gb = |bytes: i64| (bytes as f64 / f64::from(1 << 30) * 100.0).round() / 100.0;
    let plan: String = row.get("plan");
    let included = CATALOG.plans.iter().find(|each| each.id == plan).map_or(0.0, |each| each.transfer_gb as f64);
    Server {
        id: row.get("id"),
        name: row.get("name"),
        plan,
        image: row.get("image"),
        region: row.get("region"),
        ssh_user: row.get("ssh_user"),
        ssh_key_fingerprint: row.get("ssh_key_fingerprint"),
        status: row.get("status"),
        power: row.get("power"),
        public_ip: row.get("public_ip"),
        price_usd: usd(row.get("price")),
        hourly_usd: (usd(row.get("price")) / rules::MONTH_HOURS as f64 * 10_000.0).round() / 10_000.0,
        month_usd: usd(row.get::<i64, _>("month_now") + row.get::<i64, _>("extra_now")),
        traffic_gb: gb(row.get("traffic_now")),
        traffic_limit_gb: row.get::<Option<i64>, _>("traffic_limit").map_or(included, gb),
        extra_usd: usd(row.get("extra_now")),
        hours_paid: row.get("hours_paid"),
        paid_until: row.get("expires"),
        tara_access: row.get("tara_access"),
        own: row.get("own"),
        ssh_port: u16::try_from(row.get::<i32, _>("ssh_port")).unwrap_or(22),
        setup: row.get::<Option<String>, _>("waiting_key").map(|key| own::setup(&key)),
        suspended_at: row.get("suspended"),
        delete_after: row.get("delete_after"),
        error: row.get("error"),
        created_at: row.get("created"),
    }
}

fn usd(units: i64) -> f64 {
    units as f64 / 1000.0
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "Server not found".into())
}

fn off() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Servers are not available right now".into())
}

fn upstream(error: AwsError) -> Error {
    tracing::warn!(code = %error.code, message = %error.message, "lightsail call failed");
    Error(
        StatusCode::BAD_GATEWAY,
        "The server provider did not accept the request. Try again shortly.".into(),
    )
}

/// The person agrees to a price, so what is charged must be that price.
fn agreed(price_usd: f64, price: i64) -> Result<()> {
    if (price_usd * 1000.0).round() == price as f64 {
        return Ok(());
    }
    Err(bad(&format!(
        "The price is at most ${:.2} a month, paid by the hour. Ask for that.",
        usd(price)
    )))
}

/// Takes the price of some hours, or says why added credit does not cover it.
async fn charge(tx: &mut Transaction<'_, Postgres>, account: Uuid, price: i64, key: &str) -> Result<bool> {
    tara_wallet::charge_in(tx, account, price, key, "server_hour")
        .await
        .map_err(|error| match error.0 {
            StatusCode::PAYMENT_REQUIRED => Error(StatusCode::PAYMENT_REQUIRED, format!("This needs ${:.2} of credit.", usd(price))),
            _ => error,
        })
}

/// What to buy. `price_usd` is the price the person saw.
pub struct NewServer<'a> {
    pub name: &'a str,
    pub plan: &'a str,
    pub image: &'a str,
    pub ssh_key: Option<&'a str>,
    /// The person lets Tara sign in, with a key of her own.
    pub tara_access: bool,
    pub price_usd: f64,
}

#[derive(Clone, Copy, PartialEq)]
enum Charged {
    Paid { restart: bool },
    NotDue,
}

impl Servers {
    pub fn new(db: PgPool, client: reqwest::Client, config: Config) -> Self {
        let lightsail = match (config.access_key, config.secret_key) {
            (Some(access_key), Some(secret_key)) => Some(Arc::new(Lightsail {
                region: CATALOG.region.clone(),
                url: config.api_url,
                access_key,
                secret_key,
            })),
            _ => None,
        };
        Self {
            db,
            client,
            lightsail,
            environment: config.environment.into(),
            secrets: None,
        }
    }

    /// With the vault Tara's own keys are kept in. Without it she cannot be let in to a server.
    pub fn with_secrets(mut self, secrets: Secrets) -> Self {
        self.secrets = Some(secrets);
        self
    }

    pub fn available(&self) -> bool {
        self.lightsail.is_some()
    }

    fn aws(&self) -> Result<&Lightsail> {
        self.lightsail.as_deref().ok_or_else(off)
    }

    /// The row, with its name at the provider. Another account's server does not exist.
    async fn owned(&self, account: Uuid, id: Uuid) -> Result<(Server, String)> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.server WHERE id = $2 AND account_id = $3 AND status <> 'deleted'"
        ))
        .bind(CATALOG.suspend_grace_days)
        .bind(id)
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(missing)?;
        Ok((server(&row), row.get("instance_name")))
    }

    /// The same, for what only works on a server rented from Tara.
    async fn rented(&self, account: Uuid, id: Uuid) -> Result<(Server, String)> {
        let found = self.owned(account, id).await?;
        if found.0.own {
            return Err(bad(
                "This is the person's own server, rented somewhere else. Its power, firewall, graphs and deletion are in that provider's panel; disconnect_server takes it off this list",
            ));
        }
        Ok(found)
    }

    pub async fn get(&self, account: Uuid, id: Uuid) -> Result<Server> {
        Ok(self.owned(account, id).await?.0)
    }

    /// Newest first. Failed ones stay a week, so the person can read why.
    pub async fn list(&self, account: Uuid) -> Result<Vec<Server>> {
        let query = format!(
            "SELECT {COLUMNS} FROM core.server
             WHERE account_id = $2 AND status <> 'deleted' AND (status <> 'failed' OR core.server.created_at > now() - interval '7 days')
             ORDER BY core.server.created_at DESC"
        );
        let read = || sqlx::query(&query).bind(CATALOG.suspend_grace_days).bind(account).fetch_all(&self.db);
        let mut rows = read().await?;
        // One that is starting or changing is looked up at the provider, so asking again shows it move.
        let busy = rows.iter().any(|row| {
            row.get::<String, _>("status") == "provisioning"
                || matches!(
                    row.get::<Option<String>, _>("power").as_deref(),
                    Some("pending" | "stopping" | "starting" | "rebooting")
                )
        });
        if busy
            && let Some(aws) = self.lightsail.as_deref()
            && let Ok(instances) = aws.instances(&self.client).await
        {
            self.sync(&instances, Some(account)).await?;
            rows = read().await?;
        }
        Ok(rows.iter().map(server).collect())
    }

    /// Makes a server and pays its first hour. The same `once` again returns what it bought the first time.
    pub async fn create(&self, account: Uuid, input: NewServer<'_>, once: &str) -> Result<Server> {
        let aws = self.aws()?;
        let name = input.name.trim();
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err(bad("The name must be 1 to 40 characters"));
        }
        let plan = CATALOG.plans.iter().find(|plan| plan.id == input.plan).ok_or_else(|| bad("Unknown plan"))?;
        let image = CATALOG
            .images
            .iter()
            .find(|image| image.id == input.image)
            .ok_or_else(|| bad("Unknown image"))?;
        let (key, fingerprint) = match input.ssh_key.map(str::trim).filter(|key| !key.is_empty()) {
            Some(key) => rules::parse_ssh_key(key).map_err(bad)?,
            None => (String::new(), String::new()),
        };
        if key.is_empty() && !input.tara_access {
            return Err(bad(
                "Nobody could sign in to it. Give an SSH public key, or let Tara sign in with a key of her own",
            ));
        }
        agreed(input.price_usd, plan.price)?;

        let id = Uuid::new_v4();
        let instance = format!("tara2-{}-{}", self.environment, &id.simple().to_string()[..16]);
        let mut tx = self.db.begin().await?;
        // One purchase at a time per account, so two cannot both take the last place.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('server:' || $1::text, 0))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let before: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.server WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(before) = before {
            tx.commit().await?;
            return self.get(account, before).await;
        }
        let have: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM core.server WHERE account_id = $1 AND NOT own AND status IN ('provisioning', 'active', 'suspended', 'deleting')",
        )
        .bind(account)
        .fetch_one(&mut *tx)
        .await?;
        if have >= CATALOG.max_per_account {
            return Err(bad(&format!("You can have up to {} servers. Delete one first.", CATALOG.max_per_account)));
        }
        self.can_start(account, plan.price).await?;
        let first = rules::month_cost(plan.price, 1);
        sqlx::query(
            "INSERT INTO core.server (id, account_id, name, plan, bundle_id, image, region, instance_name, ssh_user, ssh_key_fingerprint, status, price, once, expires_at,
                hours_paid, bill_month, month_hours, month_charged, tara_access)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'provisioning', $11, $12, now() + interval '1 hour',
                1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 1, $13, $14)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(&plan.id)
        .bind(&plan.bundle_id)
        .bind(&image.id)
        .bind(&CATALOG.region)
        .bind(&instance)
        .bind(&image.ssh_user)
        .bind(&fingerprint)
        .bind(plan.price)
        .bind(once)
        .bind(first)
        .bind(input.tara_access)
        .execute(&mut *tx)
        .await?;
        charge(&mut tx, account, first, &format!("server:{id}:hour:1")).await?;
        tx.commit().await?;

        let mut keys: Vec<String> = Some(key).filter(|key| !key.is_empty()).into_iter().collect();
        if input.tara_access {
            match self.new_key(account, id, name).await {
                Ok(public) => keys.push(public),
                Err(error) => {
                    self.fail_and_refund(id, "Tara's key could not be made").await?;
                    return Err(error);
                }
            }
        }

        let tags = [("tara2-server", id.to_string()), ("tara2-env", self.environment.to_string())];
        let tags: Vec<(&str, &str)> = tags.iter().map(|(key, value)| (*key, value.as_str())).collect();
        let created = aws
            .create_instance(
                &self.client,
                &instance,
                &plan.bundle_id,
                &image.id,
                &rules::user_data(&image.ssh_user, &keys),
                &tags,
            )
            .await;
        if let Err(error) = created {
            // With no clear answer the machine may exist. The maintenance job finds out either way.
            if !error.unsure {
                self.fail_and_refund(id, &error.code).await?;
                return Err(upstream(error));
            }
            tracing::warn!(server = %id, code = %error.code, "create outcome unknown; maintenance will settle it");
        }
        tracing::info!(server = %id, %account, plan = %plan.id, "server bought");
        self.get(account, id).await
    }

    /// For a server that never came up: marks it failed and gives its first hour back, once.
    async fn fail_and_refund(&self, id: Uuid, reason: &str) -> Result<()> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "UPDATE core.server SET status = 'failed', error = $2 WHERE id = $1 AND status = 'provisioning'
             RETURNING account_id, CASE WHEN hours_paid > 0 THEN month_charged ELSE price END AS paid",
        )
        .bind(id)
        .bind(format!("It could not be made ({reason}). Your credit was returned."))
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else { return Ok(()) };
        tara_wallet::grant_in(&mut tx, row.get("account_id"), row.get("paid"), &format!("server:{id}:refund"), "server_refund").await?;
        tx.commit().await?;
        tracing::warn!(server = %id, reason, "server failed; its first hour refunded");
        self.forget_key(id).await;
        Ok(())
    }

    /// `action` is start, stop or reboot. A stopped server is still paid for, as the provider bills it.
    pub async fn power(&self, account: Uuid, id: Uuid, action: &str) -> Result<Server> {
        let (server, instance) = self.rented(account, id).await?;
        let aws = self.aws()?;
        if server.status != "active" {
            return Err(bad(match server.status.as_str() {
                "suspended" => "This server was stopped because credit ran out. Add credit and it starts by itself within a few minutes.",
                "provisioning" => "This server is still being made.",
                _ => "This server cannot be changed now.",
            }));
        }
        let (call, next) = match action {
            "start" => ("StartInstance", "starting"),
            "stop" => ("StopInstance", "stopping"),
            "reboot" => ("RebootInstance", "rebooting"),
            _ => return Err(bad("action must be start, stop or reboot")),
        };
        aws.instance_action(&self.client, call, &instance).await.map_err(upstream)?;
        self.set_power(id, next).await?;
        self.get(account, id).await
    }

    async fn set_power(&self, id: Uuid, power: &str) -> Result<()> {
        sqlx::query("UPDATE core.server SET power = $2 WHERE id = $1")
            .bind(id)
            .bind(power)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// A server starts only with credit for a few days, so it is not stopped again within the hour.
    async fn can_start(&self, account: Uuid, price: i64) -> Result<()> {
        let needed = rules::month_cost(price, CATALOG.start_hours);
        if tara_wallet::balance(&self.db, account).await?.paid >= needed {
            return Ok(());
        }
        Err(Error(
            StatusCode::PAYMENT_REQUIRED,
            format!(
                "Starting this server needs ${:.2} of credit, enough for {} hours. It is then paid by the hour, at most ${:.2} a month.",
                usd(needed),
                CATALOG.start_hours,
                usd(price)
            ),
        ))
    }

    /// Pays every hour that has started and is not paid yet, as far as the end of its calendar month: call it again
    /// until nothing is due. A suspended server starts again with one new hour. The row stays locked until the charge
    /// and the new end are saved together, so an hour is never paid twice.
    async fn charge_hours(&self, id: Uuid) -> Result<Charged> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT account_id, status, price, hours_paid, CASE WHEN bill_month = month THEN month_hours ELSE 0 END AS month_hours,
                    CASE WHEN bill_month = month THEN month_charged ELSE 0 END AS month_charged, month::text AS month, start,
                    CASE WHEN status = 'suspended' THEN 1 WHEN expires_at > now() THEN 0
                         ELSE floor(extract(epoch FROM now() - expires_at) / 3600)::bigint + 1 END AS due,
                    ceil(extract(epoch FROM (month + interval '1 month') - (start AT TIME ZONE 'UTC')) / 3600)::bigint AS left_in_month
             FROM core.server,
                  LATERAL (SELECT CASE WHEN status = 'suspended' THEN now() ELSE expires_at END AS start) s,
                  LATERAL (SELECT date_trunc('month', start AT TIME ZONE 'UTC')::date AS month) m
             WHERE id = $1 FOR UPDATE OF server",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        let status: String = row.get("status");
        let suspended = status == "suspended";
        let hours = row.get::<i64, _>("due").min(row.get("left_in_month"));
        if !(suspended || status == "active") || hours < 1 {
            return Ok(Charged::NotDue);
        }
        let month_hours = row.get::<i64, _>("month_hours") + hours;
        let month_cost = rules::month_cost(row.get("price"), month_hours);
        let amount = month_cost - row.get::<i64, _>("month_charged");
        let paid = row.get::<i64, _>("hours_paid") + hours;
        // Nothing more once the month has reached its price.
        if amount > 0 {
            charge(&mut tx, row.get("account_id"), amount, &format!("server:{id}:hour:{paid}")).await?;
        }
        sqlx::query(
            "UPDATE core.server SET hours_paid = $2, bill_month = $3::text::date, month_hours = $4, month_charged = month_charged_now, status = 'active',
                    suspended_at = NULL, expires_at = CASE WHEN status = 'suspended' THEN now() ELSE expires_at END + make_interval(hours => $6)
             FROM (SELECT $5::bigint AS month_charged_now) n WHERE id = $1",
        )
        .bind(id)
        .bind(paid)
        .bind(row.get::<String, _>("month"))
        .bind(month_hours)
        .bind(month_cost)
        .bind(hours as i32)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(server = %id, hours, amount, "server hours paid");
        Ok(Charged::Paid { restart: suspended })
    }

    async fn restart(&self, id: Uuid, instance: &str) {
        let Ok(aws) = self.aws() else { return };
        match aws.instance_action(&self.client, "StartInstance", instance).await {
            Ok(()) => {
                let _ = self.set_power(id, "starting").await;
            }
            Err(error) => tracing::warn!(server = %id, code = %error.code, "start after renewal failed"),
        }
    }

    /// Deletes the server and its disk, and with it the charges. The hour that has started is not given back.
    pub async fn delete(&self, account: Uuid, id: Uuid) -> Result<()> {
        let (server, instance) = self.rented(account, id).await?;
        match server.status.as_str() {
            // The provider never made it, so there is nothing to ask it to delete.
            "failed" => self.mark_deleted(id).await,
            "provisioning" => Err(bad("Wait until the server has started, then delete it")),
            _ => {
                self.aws()?;
                // The last of its data is paid for before it goes. Not being able to read it does not keep the server.
                if let Err(error) = self.look_at_traffic(id, &instance).await {
                    tracing::warn!(server = %id, error = %error.1, "a deleted server's last traffic could not be read");
                }
                sqlx::query("UPDATE core.server SET status = 'deleting' WHERE id = $1")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
                self.destroy(id, &instance).await
            }
        }
    }

    async fn mark_deleted(&self, id: Uuid) -> Result<()> {
        sqlx::query("UPDATE core.server SET status = 'deleted', deleted_at = now(), power = NULL, public_ip = NULL WHERE id = $1")
            .bind(id)
            .execute(&self.db)
            .await?;
        self.forget_key(id).await;
        Ok(())
    }

    /// For a row marked `deleting`. An instance that is already gone counts as deleted.
    async fn destroy(&self, id: Uuid, instance: &str) -> Result<()> {
        match self.aws()?.instance_action(&self.client, "DeleteInstance", instance).await {
            Ok(()) => {}
            Err(error) if error.not_found() => {}
            Err(error) => return Err(upstream(error)),
        }
        self.mark_deleted(id).await
    }

    pub async fn firewall(&self, account: Uuid, id: Uuid) -> Result<Vec<Value>> {
        let (_, instance) = self.rented(account, id).await?;
        let aws = self.aws()?;
        let states = aws.port_states(&self.client, &instance).await.map_err(upstream)?;
        Ok(states
            .iter()
            .filter(|port| matches!(port.get("protocol").and_then(Value::as_str), Some("tcp" | "udp")))
            .map(|port| {
                json!({"protocol": port["protocol"], "fromPort": port["fromPort"], "toPort": port["toPort"], "sources": port.get("cidrs").cloned().unwrap_or_else(|| json!([]))})
            })
            .collect())
    }

    /// Replaces every rule.
    pub async fn set_firewall(&self, account: Uuid, id: Uuid, rules: &[PortRule]) -> Result<()> {
        let (server, instance) = self.rented(account, id).await?;
        let aws = self.aws()?;
        if server.status != "active" {
            return Err(bad("Firewall rules can be changed while the server is active"));
        }
        let ports = rules::port_infos(rules).map_err(|why| bad(&why))?;
        aws.put_ports(&self.client, &instance, &ports).await.map_err(upstream)
    }

    /// Copies what the provider says onto the rows. One that is running has arrived; one the provider has not
    /// heard of after 15 minutes failed, and is refunded.
    async fn sync(&self, instances: &[Value], only: Option<Uuid>) -> Result<()> {
        let found = by_name(instances);
        let rows = sqlx::query(
            "SELECT id, instance_name, status, created_at < now() - interval '15 minutes' AS late FROM core.server
             WHERE NOT own AND status IN ('provisioning', 'active', 'suspended') AND ($1::uuid IS NULL OR account_id = $1)",
        )
        .bind(only)
        .fetch_all(&self.db)
        .await?;
        for row in rows {
            let id: Uuid = row.get("id");
            match found.get(row.get::<String, _>("instance_name").as_str()) {
                Some(instance) => {
                    sqlx::query(
                        "UPDATE core.server SET power = $2, public_ip = $3,
                                status = CASE WHEN status = 'provisioning' AND $2 = 'running' THEN 'active' ELSE status END
                         WHERE id = $1",
                    )
                    .bind(id)
                    .bind(instance.pointer("/state/name").and_then(Value::as_str))
                    .bind(instance.get("publicIpAddress").and_then(Value::as_str))
                    .execute(&self.db)
                    .await?;
                }
                None if row.get::<String, _>("status") == "provisioning" && row.get::<bool, _>("late") => {
                    self.fail_and_refund(id, "the provider never made it").await?;
                }
                None => {}
            }
        }
        Ok(())
    }

    /// One round: look at the provider, pay the hours that have started or suspend what has no credit, delete what stayed unpaid. Several
    /// copies of the core may do this at once: every step checks its row again as it changes it.
    pub async fn maintain(&self) -> Result<()> {
        let aws = self.aws()?;
        // Without the provider's list, nothing is charged or deleted until the next round.
        let instances = aws.instances(&self.client).await.map_err(upstream)?;
        self.sync(&instances, None).await?;
        let found = by_name(&instances);
        self.settle_traffic().await?;
        self.pay_due(&found).await?;
        self.stop_unpaid(aws, &found).await?;
        self.delete_unpaid().await?;
        self.delete_leftovers(aws, &found).await?;
        Ok(())
    }

    /// Servers whose paid time has ended, and suspended ones, whose owner may have added credit since.
    async fn pay_due(&self, found: &HashMap<&str, &Value>) -> Result<()> {
        let rows = sqlx::query(
            "SELECT id, account_id, instance_name, status, price FROM core.server
             WHERE NOT own AND ((status = 'active' AND expires_at <= now()) OR status = 'suspended')",
        )
        .fetch_all(&self.db)
        .await?;
        for row in rows {
            let id: Uuid = row.get("id");
            let instance: String = row.get("instance_name");
            // Never charge for a machine that is not there.
            if !found.contains_key(instance.as_str()) {
                tracing::error!(server = %id, "server is missing at the provider; not charged");
                continue;
            }
            // Stopped ones first pay for the data they owe.
            if row.get::<String, _>("status") == "suspended"
                && (self.charge_traffic(id).await? > 0 || self.can_start(row.get("account_id"), row.get("price")).await.is_err())
            {
                continue;
            }
            loop {
                match self.charge_hours(id).await {
                    Ok(Charged::Paid { restart }) => {
                        if restart {
                            self.restart(id, &instance).await;
                        }
                    }
                    Ok(Charged::NotDue) => break,
                    Err(Error(StatusCode::PAYMENT_REQUIRED, _)) => {
                        self.suspend(id).await?;
                        break;
                    }
                    Err(error) => {
                        tracing::error!(server = %id, error = %error.1, "charging a server's hours failed");
                        break;
                    }
                }
            }
        }
        Ok(())
    }

    /// The check on the end keeps an hour paid just now safe.
    async fn suspend(&self, id: Uuid) -> Result<()> {
        let suspended =
            sqlx::query("UPDATE core.server SET status = 'suspended', suspended_at = now() WHERE id = $1 AND status = 'active' AND expires_at <= now()")
                .bind(id)
                .execute(&self.db)
                .await?
                .rows_affected();
        if suspended == 1 {
            tracing::info!(server = %id, "server suspended: credit ran out");
        }
        Ok(())
    }

    /// Every suspended server that still runs, so a stop that failed is tried again.
    async fn stop_unpaid(&self, aws: &Lightsail, found: &HashMap<&str, &Value>) -> Result<()> {
        let rows = sqlx::query("SELECT id, instance_name FROM core.server WHERE status = 'suspended'")
            .fetch_all(&self.db)
            .await?;
        for row in rows {
            let id: Uuid = row.get("id");
            let instance: String = row.get("instance_name");
            let state = found
                .get(instance.as_str())
                .and_then(|found| found.pointer("/state/name"))
                .and_then(Value::as_str);
            if !matches!(state, Some("running" | "pending")) {
                continue;
            }
            match aws.instance_action(&self.client, "StopInstance", &instance).await {
                Ok(()) => self.set_power(id, "stopping").await?,
                Err(error) => tracing::warn!(server = %id, code = %error.code, "suspend stop failed; will retry"),
            }
        }
        Ok(())
    }

    async fn delete_unpaid(&self) -> Result<()> {
        // Marked first, in one statement, so a renewal paid at this moment either wins or is refused.
        sqlx::query("UPDATE core.server SET status = 'deleting' WHERE status = 'suspended' AND suspended_at <= now() - make_interval(days => $1)")
            .bind(CATALOG.suspend_grace_days)
            .execute(&self.db)
            .await?;
        let rows = sqlx::query("SELECT id, instance_name FROM core.server WHERE status = 'deleting'")
            .fetch_all(&self.db)
            .await?;
        for row in rows {
            let id: Uuid = row.get("id");
            match self.destroy(id, &row.get::<String, _>("instance_name")).await {
                Ok(()) => tracing::info!(server = %id, "server deleted"),
                Err(error) => tracing::warn!(server = %id, error = %error.1, "server delete failed; will retry"),
            }
        }
        Ok(())
    }

    /// An instance that turns up after its row was refunded or deleted would be billed to Tara for ever.
    async fn delete_leftovers(&self, aws: &Lightsail, found: &HashMap<&str, &Value>) -> Result<()> {
        let names: Vec<&str> = found.keys().copied().collect();
        let leftovers: Vec<String> =
            sqlx::query_scalar("SELECT instance_name FROM core.server WHERE status IN ('failed', 'deleted') AND instance_name = ANY($1)")
                .bind(names)
                .fetch_all(&self.db)
                .await?;
        for instance in leftovers {
            match aws.instance_action(&self.client, "DeleteInstance", &instance).await {
                Ok(()) => tracing::warn!(%instance, "deleted an instance left behind"),
                Err(error) => tracing::warn!(%instance, code = %error.code, "could not delete an instance left behind"),
            }
        }
        Ok(())
    }

    /// Runs `maintain` every five minutes, for as long as the core runs.
    pub async fn watch(self) {
        if !self.available() {
            return;
        }
        let mut every = tokio::time::interval(Duration::from_secs(300));
        loop {
            every.tick().await;
            if let Err(error) = self.maintain().await {
                tracing::error!(error = %error.1, "server maintenance failed");
            }
        }
    }
}

fn by_name(instances: &[Value]) -> HashMap<&str, &Value> {
    instances
        .iter()
        .filter_map(|instance| Some((instance.get("name")?.as_str()?, instance)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_are_twice_the_providers_cost() {
        assert!(CATALOG.start_hours >= 1 && CATALOG.suspend_grace_days >= 0 && !CATALOG.images.is_empty());
        for plan in &CATALOG.plans {
            let cost: f64 = plan.aws_usd_per_month.parse().unwrap();
            assert_eq!(plan.price, (cost * 2000.0).round() as i64, "{}", plan.id);
        }
    }

    #[test]
    fn only_the_shown_price_is_agreed() {
        assert!(agreed(14.0, 14_000).is_ok());
        assert!(agreed(24.0, 24_000).is_ok());
        for wrong in [0.0, 9.0, 91.0, f64::NAN] {
            assert!(agreed(wrong, 14_000).is_err(), "{wrong}");
        }
    }
}
