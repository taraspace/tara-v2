//! Sandboxes: short-lived Linux machines at a sandbox provider (E2B), where a person or Tara can write files
//! and run code in any language. This crate owns `core.sandbox`.
//!
//! Money: starting one holds credit for its whole requested lifetime. When it is stopped or expires, the
//! seconds it ran (at least 60) are settled and the rest goes back. Commands, output and files are never
//! logged or stored here.
#![forbid(unsafe_code)]

mod e2b;
mod jobs;
mod places;
mod routes;
mod tools;

use std::{sync::Arc, time::Duration};

use serde::Serialize;
use sqlx::{PgPool, Row, postgres::PgRow};
use tara_auth::{Auth, Via};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use e2b::Output;
pub use jobs::Job;
pub use routes::router;
pub use tools::{Spec, job_of, quote, worked};

/// The smallest machine, E2B's own `base` template.
pub const CPU_COUNT: i64 = 2;
pub const MEMORY_MB: i64 = 512;
/// The most a snapshot of a project may be, packed.
pub const MAX_ARCHIVE: usize = 50 << 20;

/// A machine size. E2B fixes CPU and memory per template when it is built (`scripts/e2b-templates.ts`), so each size
/// is a template of ours; one is offered only when its template is set.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Size {
    pub name: &'static str,
    pub cpu_count: i64,
    pub memory_mb: i64,
}

pub const SIZES: [Size; 4] = [
    Size {
        name: "small",
        cpu_count: CPU_COUNT,
        memory_mb: MEMORY_MB,
    },
    Size {
        name: "medium",
        cpu_count: 4,
        memory_mb: 4096,
    },
    Size {
        name: "large",
        cpu_count: 8,
        memory_mb: 8192,
    },
    // For websites: its template has a site's packages installed and its dev server running (`crates/code`).
    Size {
        name: "web",
        cpu_count: 2,
        memory_mb: 2048,
    },
];
pub const MIN_SECONDS: i64 = 60;
pub const MAX_SECONDS: i64 = 3600;
pub const DEFAULT_SECONDS: i64 = 300;
/// The longest a sandbox may live when the free weekly credit is paying for it.
pub const FREE_MAX_SECONDS: i64 = 600;
/// Under the web pass-through's 180 seconds, so an answer is not cut off on the way back.
pub const MAX_COMMAND_SECONDS: u64 = 170;
pub const MAX_FILE: usize = 5 << 20;
/// Price = provider cost x 1.15, as for models.
const MARKUP_PERCENT: i64 = 115;

/// Millionths of a dollar per second, rounded up. E2B's price (checked 2026-12-01): $0.000014 per vCPU-second and
/// $0.0000045 per GiB-second.
pub fn rate() -> i64 {
    rate_of(&SIZES[0])
}

/// The same, for any size.
pub fn rate_of(size: &Size) -> i64 {
    let nano_x1024 = (size.cpu_count * 14_000 * 1024 + size.memory_mb * 4_500) * MARKUP_PERCENT / 100;
    let per = 1024 * 1000;
    (nano_x1024 + per - 1) / per
}

/// Wallet units (1000 = $1) for `seconds`, rounded up. At least a minute is billed.
pub fn charge(rate: i64, seconds: i64) -> i64 {
    (seconds.max(MIN_SECONDS) * rate + 999) / 1000
}

#[derive(Clone)]
pub struct Config {
    /// Without a key sandboxes are off.
    pub api_key: Option<String>,
    pub api_url: String,
    pub envd_url: String,
    /// Where ports answer when the provider does not say.
    pub domain: String,
    pub max_per_account: i64,
    /// Where code inside a sandbox reaches Tara (`SANDBOX_TARA_URL`, else `WEB_ORIGIN`); without it no sandbox gets a key.
    pub tara_url: Option<String>,
    /// The template of each size, in the order of `SIZES`. Small is `base` unless set.
    pub templates: [Option<String>; 4],
}

impl Config {
    pub fn read(var: impl Fn(&str) -> Option<String>) -> Self {
        Self {
            api_key: var("E2B_API_KEY"),
            api_url: var("E2B_API_URL").unwrap_or_else(|| "https://api.e2b.app".into()),
            envd_url: var("E2B_ENVD_URL").unwrap_or_else(|| "https://sandbox.e2b.app".into()),
            domain: var("E2B_DOMAIN").unwrap_or_else(|| "e2b.app".into()),
            tara_url: var("SANDBOX_TARA_URL")
                .or_else(|| var("WEB_ORIGIN"))
                .filter(|url| url.starts_with("https://"))
                .map(|url| url.trim_end_matches('/').to_owned()),
            max_per_account: var("SANDBOX_MAX_PER_ACCOUNT").and_then(|value| value.parse().ok()).unwrap_or(3),
            templates: [
                Some(var("E2B_TEMPLATE_SMALL").unwrap_or_else(|| "base".into())),
                var("E2B_TEMPLATE_MEDIUM").filter(|name| !name.is_empty()),
                var("E2B_TEMPLATE_LARGE").filter(|name| !name.is_empty()),
                var("E2B_TEMPLATE_WEB").filter(|name| !name.is_empty()),
            ],
        }
    }
}

/// What a sandbox's own key may spend, in wallet units.
pub const MIN_AI_CAP: i64 = 50;
pub const MAX_AI_CAP: i64 = 20_000;

#[derive(Clone)]
pub struct Sandboxes {
    db: PgPool,
    auth: Auth,
    client: reqwest::Client,
    config: Arc<Config>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Sandbox {
    pub id: Uuid,
    pub status: String,
    pub cpu_count: i32,
    pub memory_mb: i32,
    /// Millionths of a dollar per second.
    pub rate: i64,
    /// Wallet units: 1000 = $1. `charged` is null until it has stopped and been settled.
    pub reserved: i64,
    pub charged: Option<i64>,
    pub created_at: String,
    pub expires_at: Option<String>,
    pub ended_at: Option<String>,
}

macro_rules! iso {
    ($column:literal) => {
        concat!("to_char(", $column, " AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS ", $column)
    };
}
const COLUMNS: &str = concat!(
    "id, status, cpu_count, memory_mb, rate, reserved, charged, ",
    iso!("created_at"),
    ", ",
    iso!("expires_at"),
    ", ",
    iso!("ended_at")
);

fn sandbox(row: &PgRow) -> Sandbox {
    Sandbox {
        id: row.get("id"),
        status: row.get("status"),
        cpu_count: row.get("cpu_count"),
        memory_mb: row.get("memory_mb"),
        rate: row.get("rate"),
        reserved: row.get("reserved"),
        charged: row.get("charged"),
        created_at: row.get("created_at"),
        expires_at: row.get("expires_at"),
        ended_at: row.get("ended_at"),
    }
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "Sandbox not found".into())
}

fn off() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Sandboxes are not available right now".into())
}

/// Who is starting one, which decides what may pay.
#[derive(Clone, Copy)]
pub enum Source<'a> {
    /// A person in one of Tara's apps.
    App,
    /// A program with an API key. It cannot spend free credit.
    Key,
    /// Tara, for the person whose chat it is. `once` names the tool call.
    Chat { once: &'a str },
}

impl<'a> From<Via> for Source<'a> {
    fn from(via: Via) -> Self {
        match via {
            Via::Session | Via::Service => Source::App,
            Via::Key => Source::Key,
        }
    }
}

impl Sandboxes {
    pub fn new(db: PgPool, auth: Auth, client: reqwest::Client, config: Config) -> Self {
        Self {
            db,
            auth,
            client,
            config: Arc::new(config),
        }
    }

    pub fn available(&self) -> bool {
        self.config.api_key.is_some()
    }

    pub async fn get(&self, account: Uuid, id: Uuid) -> Result<Sandbox> {
        let row = sqlx::query(&format!("SELECT {COLUMNS} FROM core.sandbox WHERE id = $1 AND account_id = $2"))
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        Ok(sandbox(&row))
    }

    /// The running ones and the last week's, newest first.
    pub async fn list(&self, account: Uuid) -> Result<Vec<Sandbox>> {
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.sandbox
             WHERE account_id = $1 AND (status IN ('starting', 'running') OR core.sandbox.created_at > now() - interval '7 days')
             ORDER BY core.sandbox.created_at DESC LIMIT 50"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(sandbox).collect())
    }

    /// The sizes that can be started here, with their price.
    pub fn sizes(&self) -> Vec<serde_json::Value> {
        SIZES
            .iter()
            .zip(&self.config.templates)
            .filter(|(_, template)| template.is_some())
            .map(|(size, _)| serde_json::json!({"name": size.name, "cpuCount": size.cpu_count, "memoryMb": size.memory_mb, "rate": rate_of(size), "usdPerHour": rate_of(size) as f64 * 3600.0 / 1_000_000.0}))
            .collect()
    }

    /// A size and its template, or why it cannot be had.
    fn size(&self, name: Option<&str>) -> Result<(Size, String)> {
        let name = name.unwrap_or("small");
        let at = SIZES
            .iter()
            .position(|size| size.name == name)
            .ok_or_else(|| bad("size is small, medium, large or web"))?;
        let template = self.config.templates[at]
            .clone()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, format!("The {name} size is not offered yet")))?;
        Ok((SIZES[at], template))
    }

    pub async fn start(&self, account: Uuid, source: Source<'_>, seconds: Option<i64>, size: Option<&str>) -> Result<Sandbox> {
        let (size, template) = self.size(size)?;
        self.launch(account, source, seconds, size, Launch::New(template)).await
    }

    /// Wakes a paused one, as a new sandbox with its own hold; its files and running programs are as they were.
    pub async fn resume(&self, account: Uuid, source: Source<'_>, paused: Uuid, seconds: Option<i64>) -> Result<Sandbox> {
        let row = sqlx::query("SELECT cpu_count, memory_mb, provider_id FROM core.sandbox WHERE id = $1 AND account_id = $2 AND status = 'paused'")
            .bind(paused)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| Error(StatusCode::CONFLICT, "That sandbox is not paused".into()))?;
        let (cpu, memory): (i32, i32) = (row.get("cpu_count"), row.get("memory_mb"));
        let size = SIZES
            .into_iter()
            .find(|size| size.cpu_count == cpu as i64 && size.memory_mb == memory as i64)
            .unwrap_or(SIZES[0]);
        let machine: Option<String> = row.get("provider_id");
        let machine = machine.ok_or_else(missing)?;
        self.launch(account, source, seconds, size, Launch::Resume { paused, machine }).await
    }

    async fn launch(&self, account: Uuid, source: Source<'_>, seconds: Option<i64>, size: Size, how: Launch) -> Result<Sandbox> {
        let seconds = seconds.unwrap_or(DEFAULT_SECONDS);
        if !(MIN_SECONDS..=MAX_SECONDS).contains(&seconds) {
            return Err(bad(&format!("timeout_seconds must be between {MIN_SECONDS} and {MAX_SECONDS}")));
        }
        let key = self.config.api_key.as_deref().ok_or_else(off)?;
        let (name, use_free, once) = match source {
            // No free credit any more (see tara_wallet::FREE_WEEKLY): every start spends added credit.
            Source::App => ("app", false, None),
            Source::Key => ("key", false, None),
            Source::Chat { once } => ("chat", false, Some(once)),
        };
        let rate = rate_of(&size);
        let reserve = charge(rate, seconds);
        let paid = tara_wallet::balance(&self.db, account).await?.paid;
        // Until paid credit could cover it alone, it is one machine for a short while. The wallet still spends
        // the free weekly credit first either way.
        let on_free = use_free && paid < reserve;

        let id = Uuid::new_v4();
        let mut tx = self.db.begin().await?;
        // One start at a time per account, so two cannot both take the last place.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('sandbox:' || $1::text, 0))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        if let Some(once) = once {
            let before = sqlx::query(&format!("SELECT {COLUMNS} FROM core.sandbox WHERE account_id = $1 AND once = $2"))
                .bind(account)
                .bind(once)
                .fetch_optional(&mut *tx)
                .await?;
            if let Some(row) = before {
                return Ok(sandbox(&row));
            }
        }
        if on_free && seconds > FREE_MAX_SECONDS {
            return Err(Error(
                StatusCode::PAYMENT_REQUIRED,
                format!(
                    "On free credit a sandbox runs for at most {} minutes. Ask for less time or add credit.",
                    FREE_MAX_SECONDS / 60
                ),
            ));
        }
        let most = if on_free { 1 } else { self.config.max_per_account };
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.sandbox WHERE account_id = $1 AND status IN ('starting', 'running')")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if open >= most {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                format!("You can run {most} at once here. Stop one first."),
            ));
        }
        sqlx::query(
            "INSERT INTO core.sandbox (id, account_id, provider, cpu_count, memory_mb, rate, reserved, status, source, once)
             VALUES ($1, $2, 'e2b', $3, $4, $5, $6, 'starting', $7, $8)",
        )
        .bind(id)
        .bind(account)
        .bind(size.cpu_count as i32)
        .bind(size.memory_mb as i32)
        .bind(rate)
        .bind(reserve)
        .bind(name)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;

        // Held past the lifetime, so the wallet's clean-up does not give it back while the machine still runs.
        let held = tara_wallet::hold_for(
            &self.db,
            account,
            &format!("sandbox:{id}"),
            "sandbox",
            reserve,
            use_free,
            Some(seconds as i32 + 1800),
        )
        .await;
        let operation = match held {
            Ok(operation) => operation,
            Err(error) => {
                // Nothing started and nothing was taken: it never happened.
                sqlx::query("DELETE FROM core.sandbox WHERE id = $1 AND operation_id IS NULL")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
                return Err(error);
            }
        };
        sqlx::query("UPDATE core.sandbox SET operation_id = $2 WHERE id = $1")
            .bind(id)
            .bind(operation)
            .execute(&self.db)
            .await?;

        let made = match &how {
            Launch::New(template) => e2b::create(&self.client, &self.config, key, template, id, seconds).await,
            Launch::Resume { paused, machine } => {
                // Taken first, so two tries cannot both wake it.
                let taken = sqlx::query("UPDATE core.sandbox SET status = 'resumed' WHERE id = $1 AND status = 'paused'")
                    .bind(paused)
                    .execute(&self.db)
                    .await?
                    .rows_affected();
                if taken == 0 {
                    Err(Error(StatusCode::CONFLICT, "That sandbox is not paused".into()))
                } else {
                    let woken = e2b::resume(&self.client, &self.config, key, machine, seconds).await;
                    if woken.is_err() {
                        // Still asleep at the provider, or gone: either way it can be tried or let go later.
                        sqlx::query("UPDATE core.sandbox SET status = 'paused' WHERE id = $1 AND status = 'resumed'")
                            .bind(paused)
                            .execute(&self.db)
                            .await?;
                    }
                    woken
                }
            }
        };
        let machine = match made {
            Ok(machine) => machine,
            Err(error) => {
                self.give_up(id).await?;
                return Err(error);
            }
        };
        let row = sqlx::query(&format!(
            "UPDATE core.sandbox SET status = 'running', provider_id = $2, domain = $3, started_at = now(),
                    expires_at = now() + make_interval(secs => $4)
             WHERE id = $1 AND status = 'starting' RETURNING {COLUMNS}"
        ))
        .bind(id)
        .bind(&machine.id)
        .bind(&machine.domain)
        .bind(seconds as f64)
        .fetch_optional(&self.db)
        .await?;
        let Some(row) = row else {
            // The clean-up gave up on it meanwhile; do not leave it running.
            e2b::kill(&self.client, &self.config, &machine.id).await;
            return Err(e2b::refused(None));
        };
        tracing::info!(sandbox = %id, %account, source = name, seconds, "sandbox started");
        Ok(sandbox(&row))
    }

    /// Stops one and settles what it ran. Stopping a stopped one changes nothing.
    pub async fn stop(&self, account: Uuid, id: Uuid) -> Result<Sandbox> {
        self.get(account, id).await?;
        self.finish(id).await?;
        self.get(account, id).await
    }

    async fn finish(&self, id: Uuid) -> Result<()> {
        let stopped: Option<Option<String>> = sqlx::query_scalar(
            "UPDATE core.sandbox SET status = 'stopped', ended_at = least(now(), expires_at)
             WHERE id = $1 AND status = 'running' RETURNING provider_id",
        )
        .bind(id)
        .fetch_optional(&self.db)
        .await?;
        let Some(machine) = stopped else { return Ok(()) };
        self.take_keys(id).await;
        if let Some(machine) = machine {
            e2b::kill(&self.client, &self.config, &machine).await;
        }
        tracing::info!(sandbox = %id, "sandbox stopped");
        self.settle(id).await
    }

    /// Puts a running one to sleep: what it ran is settled now, and while paused it costs nothing here. Its files and
    /// programs stay at the provider until it is resumed or discarded. If the provider cannot pause it, it is stopped.
    pub async fn pause(&self, account: Uuid, id: Uuid) -> Result<Sandbox> {
        self.get(account, id).await?;
        let machine: Option<Option<String>> = sqlx::query_scalar(
            "UPDATE core.sandbox SET status = 'paused', ended_at = least(now(), expires_at)
             WHERE id = $1 AND status = 'running' AND expires_at > now() RETURNING provider_id",
        )
        .bind(id)
        .fetch_optional(&self.db)
        .await?;
        let Some(Some(machine)) = machine else {
            return Err(Error(StatusCode::CONFLICT, "This sandbox is not running".into()));
        };
        self.take_keys(id).await;
        let key = self.config.api_key.as_deref().ok_or_else(off)?;
        if let Err(error) = e2b::pause(&self.client, &self.config, key, &machine).await {
            sqlx::query("UPDATE core.sandbox SET status = 'stopped' WHERE id = $1 AND status = 'paused'")
                .bind(id)
                .execute(&self.db)
                .await?;
            e2b::kill(&self.client, &self.config, &machine).await;
            self.settle(id).await?;
            return Err(error);
        }
        tracing::info!(sandbox = %id, "sandbox paused");
        self.settle(id).await?;
        self.get(account, id).await
    }

    /// Revokes the keys made for a sandbox. Logged, never fatal: the key also expires with the sandbox.
    async fn take_keys(&self, id: Uuid) {
        if let Err(error) = tara_auth::revoke_sandbox_keys(&self.auth, id).await {
            tracing::error!(sandbox = %id, error = %error.1, "could not revoke a sandbox's keys");
        }
    }

    /// Gives a running sandbox its own short-lived Tara key, so code in it can call Tara's models in parallel and
    /// bill the person. The key may spend `cap` units at most (1,000 = $1), works for models only, ends with the
    /// sandbox, and is written only to `/home/user/.tara/env` (mode 600) in it. Any earlier key of the sandbox is
    /// revoked first. Anything running in the sandbox can read it, so the cap is the limit of what a leak costs.
    pub async fn give_ai(&self, account: Uuid, id: Uuid, cap: i64) -> Result<serde_json::Value> {
        if !(MIN_AI_CAP..=MAX_AI_CAP).contains(&cap) {
            return Err(Error(
                StatusCode::BAD_REQUEST,
                format!("The most a sandbox may spend must be {MIN_AI_CAP} to {MAX_AI_CAP} units"),
            ));
        }
        let url = self
            .config
            .tara_url
            .clone()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Tara has no public address set for sandboxes".into()))?;
        let expires: Option<String> = sqlx::query_scalar(
            "SELECT to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM core.sandbox WHERE id = $1 AND account_id = $2 AND status = 'running'",
        )
        .bind(id)
        .bind(account)
        .fetch_one(&self.db)
        .await
        .map_err(|_| missing())?;
        let expires = expires.ok_or_else(|| Error(StatusCode::CONFLICT, "This sandbox is not running".into()))?;
        // Checked before a key is made: a stopped sandbox must not get one.
        let envd = self.envd(account, id).await?;
        tara_auth::revoke_sandbox_keys(&self.auth, id).await?;
        let made = tara_auth::add_sandbox_key(&self.auth, account, id, expires.clone(), cap).await?;
        let file = format!("TARA_API_KEY={}\nTARA_URL={url}/v1\nTARA_SANDBOX_ID={id}\nTARA_SPEND_CAP={cap}\n", made.key);
        let written = envd.write("/home/user/.tara/env", file.into()).await;
        if written.is_err() {
            self.take_keys(id).await;
        }
        written?;
        let locked = self
            .run(account, id, "chmod 700 /home/user/.tara && chmod 600 /home/user/.tara/env", None, Some(10))
            .await;
        if locked.map(|out| out.exit_code != Some(0)).unwrap_or(true) {
            self.take_keys(id).await;
            return Err(Error(
                StatusCode::BAD_GATEWAY,
                "Could not protect the key file, so no key was left in the sandbox".into(),
            ));
        }
        tracing::info!(sandbox = %id, %account, cap, "sandbox given a Tara key");
        Ok(serde_json::json!({"envFile": "/home/user/.tara/env", "url": format!("{url}/v1"), "spendCap": cap, "expiresAt": expires}))
    }

    /// Lets a paused one go for good, files and all.
    pub async fn discard(&self, account: Uuid, id: Uuid) -> Result<()> {
        let machine: Option<Option<String>> =
            sqlx::query_scalar("UPDATE core.sandbox SET status = 'stopped' WHERE id = $1 AND account_id = $2 AND status = 'paused' RETURNING provider_id")
                .bind(id)
                .bind(account)
                .fetch_optional(&self.db)
                .await?;
        self.take_keys(id).await;
        if let Some(Some(machine)) = machine {
            e2b::kill(&self.client, &self.config, &machine).await;
        }
        Ok(())
    }

    /// A start that did not work: marked failed, and the held credit goes back.
    async fn give_up(&self, id: Uuid) -> Result<()> {
        sqlx::query("UPDATE core.sandbox SET status = 'failed', ended_at = now() WHERE id = $1 AND status = 'starting'")
            .bind(id)
            .execute(&self.db)
            .await?;
        self.settle(id).await
    }

    /// The money for one that has ended. Safe to repeat: a hold settles once.
    async fn settle(&self, id: Uuid) -> Result<()> {
        let row = sqlx::query(
            "SELECT status, rate, operation_id, extract(epoch FROM ended_at - started_at)::bigint AS seconds
             FROM core.sandbox WHERE id = $1 AND status IN ('stopped', 'paused', 'resumed', 'failed') AND charged IS NULL",
        )
        .bind(id)
        .fetch_optional(&self.db)
        .await?;
        let Some(row) = row else { return Ok(()) };
        let operation: Option<Uuid> = row.get("operation_id");
        let charged = match operation {
            Some(operation) if row.get::<String, _>("status") != "failed" => {
                let ran = row.get::<Option<i64>, _>("seconds").unwrap_or(0);
                tara_wallet::settle(&self.db, operation, charge(row.get("rate"), ran)).await?
            }
            Some(operation) => {
                tara_wallet::refund(&self.db, operation).await?;
                0
            }
            None => 0,
        };
        sqlx::query("UPDATE core.sandbox SET charged = $2 WHERE id = $1")
            .bind(id)
            .bind(charged)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// Settles expired sandboxes and finishes what a crash left half done. Any copy may run it.
    pub async fn maintain(&self) -> Result<()> {
        let expired: Vec<Uuid> =
            sqlx::query_scalar("SELECT id FROM core.sandbox WHERE charged IS NULL AND status = 'running' AND expires_at <= now() LIMIT 100")
                .fetch_all(&self.db)
                .await?;
        for id in expired {
            self.finish(id).await?;
        }
        // A crash between the hold and the provider's answer leaves one "starting".
        let stuck: Vec<Uuid> = sqlx::query_scalar(
            "SELECT id FROM core.sandbox WHERE charged IS NULL AND status = 'starting' AND created_at < now() - interval '10 minutes' LIMIT 100",
        )
        .fetch_all(&self.db)
        .await?;
        for id in stuck {
            self.give_up(id).await?;
        }
        let unsettled: Vec<Uuid> =
            sqlx::query_scalar("SELECT id FROM core.sandbox WHERE charged IS NULL AND status IN ('stopped', 'paused', 'resumed', 'failed') LIMIT 100")
                .fetch_all(&self.db)
                .await?;
        for id in unsettled {
            self.settle(id).await?;
        }
        Ok(())
    }

    /// Runs `maintain` every half minute until the process ends.
    pub async fn watch(self) {
        let mut every = tokio::time::interval(Duration::from_secs(30));
        loop {
            every.tick().await;
            if let Err(error) = self.maintain().await {
                tracing::error!(error = %error.1, "sandbox clean-up failed");
            }
        }
    }

    /// The machine behind a running sandbox of this person's.
    async fn machine(&self, account: Uuid, id: Uuid) -> Result<(String, String)> {
        let row =
            sqlx::query("SELECT provider_id, domain, status, coalesce(expires_at > now(), false) AS live FROM core.sandbox WHERE id = $1 AND account_id = $2")
                .bind(id)
                .bind(account)
                .fetch_optional(&self.db)
                .await?
                .ok_or_else(missing)?;
        match row.get::<Option<String>, _>("provider_id") {
            Some(machine) if row.get::<String, _>("status") == "running" && row.get("live") => {
                Ok((machine, row.get::<Option<String>, _>("domain").unwrap_or_else(|| self.config.domain.clone())))
            }
            _ => Err(Error(StatusCode::CONFLICT, "This sandbox is not running".into())),
        }
    }

    async fn envd(&self, account: Uuid, id: Uuid) -> Result<e2b::Envd<'_>> {
        let (machine, _) = self.machine(account, id).await?;
        let key = self.config.api_key.as_deref().ok_or_else(off)?;
        e2b::connect(&self.client, &self.config, key, machine).await
    }

    /// Runs a command in bash and waits for it.
    pub async fn run(&self, account: Uuid, id: Uuid, command: &str, cwd: Option<&str>, seconds: Option<u64>) -> Result<Output> {
        if command.trim().is_empty() || command.len() > 100_000 {
            return Err(bad("command must be 1 to 100000 characters"));
        }
        let seconds = seconds.unwrap_or(60).clamp(1, MAX_COMMAND_SECONDS);
        self.envd(account, id).await?.run(command, cwd, seconds).await
    }

    /// Runs a command that may take as long as the sandbox lives: it goes on by itself, and this waits up to `seconds` for
    /// its end. The same `job` again joins the one that runs, so a step tried twice never runs its command twice.
    pub async fn run_job(&self, account: Uuid, id: Uuid, job: &str, command: &str, cwd: Option<&str>, seconds: u64) -> Result<Job> {
        if command.trim().is_empty() || command.len() > 100_000 {
            return Err(bad("command must be 1 to 100000 characters"));
        }
        self.job(account, id, &jobs::start(job, command, seconds), cwd, seconds).await
    }

    /// Waits up to `seconds` more for a job, or ends it.
    pub async fn wait_job(&self, account: Uuid, id: Uuid, job: &str, stop: bool, seconds: u64) -> Result<Job> {
        self.job(account, id, &jobs::again(job, stop, seconds), None, seconds).await
    }

    async fn job(&self, account: Uuid, id: Uuid, script: &str, cwd: Option<&str>, seconds: u64) -> Result<Job> {
        let output = self.envd(account, id).await?.run(script, cwd, seconds + 15).await?;
        jobs::read(output)
    }

    pub async fn read_file(&self, account: Uuid, id: Uuid, path: &str) -> Result<bytes::Bytes> {
        check_path(path)?;
        self.envd(account, id).await?.read(path).await
    }

    /// A file of any kind, up to `most` bytes, to be kept somewhere else (the person's Spaces). Not offered to people directly.
    pub async fn read_file_up_to(&self, account: Uuid, id: Uuid, path: &str, most: usize) -> Result<bytes::Bytes> {
        check_path(path)?;
        self.envd(account, id).await?.read_up_to(path, most).await
    }

    /// Returns the path that was written.
    pub async fn write_file(&self, account: Uuid, id: Uuid, path: &str, body: bytes::Bytes) -> Result<String> {
        check_path(path)?;
        if body.len() > MAX_FILE {
            return Err(bad("File is larger than 5 MB"));
        }
        self.envd(account, id).await?.write(path, body).await
    }

    /// A packed project, up to `MAX_ARCHIVE`, for the code projects. Not offered to people directly.
    pub async fn read_archive(&self, account: Uuid, id: Uuid, path: &str) -> Result<bytes::Bytes> {
        check_path(path)?;
        self.envd(account, id).await?.read_up_to(path, MAX_ARCHIVE).await
    }

    pub async fn write_archive(&self, account: Uuid, id: Uuid, path: &str, body: bytes::Bytes) -> Result<String> {
        check_path(path)?;
        if body.len() > MAX_ARCHIVE {
            return Err(bad("The project is larger than 50 MB packed"));
        }
        self.envd(account, id).await?.write(path, body).await
    }

    /// A terminal on the machine: a new shell, or the one with this pid. The answer is the open stream.
    pub async fn terminal(&self, account: Uuid, id: Uuid, pid: Option<u32>, cols: u16, rows: u16) -> Result<reqwest::Response> {
        self.envd(account, id).await?.terminal(pid, cols, rows, "/home/user").await
    }

    pub async fn type_into(&self, account: Uuid, id: Uuid, pid: u32, bytes: &[u8]) -> Result<()> {
        if bytes.is_empty() || bytes.len() > 64 * 1024 {
            return Err(bad("Type 1 to 65536 bytes at a time"));
        }
        self.envd(account, id).await?.type_into(pid, bytes).await
    }

    pub async fn fit_terminal(&self, account: Uuid, id: Uuid, pid: u32, cols: u16, rows: u16) -> Result<()> {
        self.envd(account, id).await?.fit(pid, cols, rows).await
    }

    /// The public address of a server listening on `port`. Whoever has the address can open it while the
    /// sandbox runs.
    pub async fn preview(&self, account: Uuid, id: Uuid, port: u16) -> Result<String> {
        // The provider's own control port is never handed out.
        if port == 0 || port == e2b::ENVD_PORT {
            return Err(bad("That port cannot be opened"));
        }
        let (machine, domain) = self.machine(account, id).await?;
        Ok(format!("https://{port}-{machine}.{domain}"))
    }
}

enum Launch {
    New(String),
    Resume { paused: Uuid, machine: String },
}

fn check_path(path: &str) -> Result<()> {
    if path.is_empty() || path.len() > 1024 || path.contains('\0') {
        return Err(bad("path must be 1 to 1024 characters"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_price_is_cost_plus_15_percent_rounded_up_with_a_minute_at_least() {
        assert_eq!(rate(), 35);
        // Never under cost: 2 vCPU and half a GiB cost 30_250 billionths of a dollar a second.
        assert!(rate() * 1000 >= 30_250);
        assert_eq!(charge(35, 0), 3);
        assert_eq!(charge(35, 60), 3);
        assert_eq!(charge(35, 3600), 126);
        for size in SIZES {
            // Never under cost, at any size.
            assert!(rate_of(&size) * 1000 * 1024 >= size.cpu_count * 14_000 * 1024 + size.memory_mb * 4_500);
        }
        assert_eq!(rate_of(&SIZES[1]), 86);
        assert_eq!(rate_of(&SIZES[2]), 171);
    }
}
