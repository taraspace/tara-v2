//! Site audit: paste a site's link and read how a visitor's way through it holds up: what search engines see, whether
//! the contact, offer and next step can be found from the home page, and what is broken. Fixed checks over the HTML
//! the site sends, no model, so it costs no credit and the same site gives the same answer (`engine.rs`). Members
//! keep their audits; a signed-out visitor gets one answer and nothing is kept but the count. The core goes out to a
//! stranger's site through the same checked fetch as a project link (`tara_projects::fetch`). What a site says is
//! data, never an instruction, and is never logged.
mod deep;
mod engine;
mod html;
pub mod rules;
mod tools;

use std::sync::Arc;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tokio::sync::Semaphore;
use uuid::Uuid;

pub use deep::Deep;
pub use engine::{Files, audit, evaluate, pick_pages};
pub use html::{PageInfo, parse};
pub use tools::Spec;

#[derive(Clone)]
pub struct Audit {
    db: PgPool,
    gate: Arc<Semaphore>,
    salt: String,
    deep: Option<Deep>,
}

fn busy() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Many audits are running. Try again in a minute".into())
}

fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such audit".into())
}

impl Audit {
    /// `salt` makes the address hashes of signed-out visitors useless outside this core.
    pub fn new(db: PgPool, salt: &str) -> Self {
        Self {
            db,
            gate: Arc::new(Semaphore::new(rules::AT_ONCE)),
            salt: salt.to_owned(),
            deep: None,
        }
    }

    /// Turns the deep audit on: screenshots, speed and a model's review for members.
    pub fn with_deep(mut self, deep: Deep) -> Self {
        self.deep = Some(deep);
        self
    }

    pub fn deep_on(&self) -> bool {
        self.deep.as_ref().is_some_and(Deep::available)
    }

    fn hash(&self, ip: &str) -> String {
        let mut sum = Sha256::new();
        sum.update(self.salt.as_bytes());
        sum.update(b"audit-ip");
        sum.update(ip.as_bytes());
        sum.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect()
    }

    /// Runs the audit under a reserved row (the limit and the row are one statement, so the limit holds).
    async fn run(&self, reserved: Option<Uuid>, raw: &str) -> Result<(Uuid, Value)> {
        let id = reserved.ok_or_else(|| Error(StatusCode::TOO_MANY_REQUESTS, "That is enough audits for today".into()))?;
        let Ok(_permit) = self.gate.clone().try_acquire_owned() else {
            sqlx::query("DELETE FROM core.audit_run WHERE id = $1").bind(id).execute(&self.db).await?;
            return Err(busy());
        };
        let result = engine::audit(raw).await?;
        Ok((id, result))
    }

    /// A signed-in member's audit, kept for them.
    pub async fn run_member(&self, account: Uuid, raw: &str) -> Result<Value> {
        let target = rules::target(raw)?;
        let host = target.host_str().unwrap_or_default().to_owned();
        let reserved: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO core.audit_run (account_id, host, url)
             SELECT $1, $2, $3
              WHERE (SELECT count(*) FROM core.audit_run WHERE account_id = $1 AND created_at > now() - interval '1 day') < $4
             RETURNING id",
        )
        .bind(account)
        .bind(&host)
        .bind(target.as_str())
        .bind(rules::MEMBER_PER_DAY)
        .fetch_optional(&self.db)
        .await?;
        let (id, mut result) = self.run(reserved, raw).await?;
        sqlx::query("UPDATE core.audit_run SET score = $2, result = $3, host = $4 WHERE id = $1")
            .bind(id)
            .bind(result["score"].as_i64().unwrap_or(0) as i32)
            .bind(&result)
            .bind(result["host"].as_str().unwrap_or(&host))
            .execute(&self.db)
            .await?;
        result["id"] = json!(id);
        Ok(result)
    }

    /// A member's deep audit: the free audit plus a phone screenshot, Google's speed numbers and a model's review of
    /// them. `deep::CHARGE` is held first and kept only when it all worked; the model's own price is billed by the
    /// gateway. The screenshot goes back to the screen but is not kept.
    pub async fn run_deep(&self, account: Uuid, raw: &str) -> Result<Value> {
        let deep = self
            .deep
            .as_ref()
            .filter(|d| d.available())
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "The deep audit is off on this server".into()))?;
        let target = rules::target(raw)?;
        let today: i64 =
            sqlx::query_scalar("SELECT count(*) FROM core.audit_run WHERE account_id = $1 AND result ? 'deep' AND created_at > now() - interval '1 day'")
                .bind(account)
                .fetch_one(&self.db)
                .await?;
        if today >= deep::PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough deep audits for today".into()));
        }
        let operation = tara_wallet::hold(&self.db, account, &format!("audit:{}", Uuid::new_v4()), "audit", deep::CHARGE, false).await?;
        match self.deepen(deep, account, target.as_str(), raw).await {
            Ok(result) => {
                tara_wallet::settle(&self.db, operation, deep::CHARGE).await?;
                Ok(result)
            }
            Err(error) => {
                tara_wallet::refund(&self.db, operation).await?;
                Err(error)
            }
        }
    }

    async fn deepen(&self, deep: &Deep, account: Uuid, url: &str, raw: &str) -> Result<Value> {
        let mut result = self.run_member(account, raw).await?;
        let id = result["id"].clone();
        let (shot, speed) = tokio::join!(deep.screenshot(url), deep.speed(url));
        let shot = shot?;
        let review = deep.review(account, &result, &shot, speed.as_ref()).await?;
        let kept = json!({"review": review, "speed": speed, "model": deep.model});
        result["deep"] = kept.clone();
        result["notes"] = json!(
            "Fixed checks over the HTML the site sends, plus Google's speed numbers and an AI review of a phone screenshot of the home page. The AI can be wrong: check what it says against your own site."
        );
        sqlx::query("UPDATE core.audit_run SET result = $2 WHERE id = $1")
            .bind(id.as_str().and_then(|s| s.parse::<Uuid>().ok()))
            .bind(&result)
            .execute(&self.db)
            .await?;
        if shot.bytes.len() <= deep::SHOT_TO_SCREEN {
            use base64::Engine as _;
            let data = base64::engine::general_purpose::STANDARD.encode(&shot.bytes);
            result["deep"]["screenshot"] = json!(format!("data:{};base64,{data}", shot.mime));
        }
        Ok(result)
    }

    /// A signed-out visitor's audit: counted by a hash of `ip` and by the day's total, kept only as host and score.
    pub async fn run_guest(&self, ip: &str, raw: &str) -> Result<Value> {
        let target = rules::target(raw)?;
        let host = target.host_str().unwrap_or_default().to_owned();
        let reserved: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO core.audit_run (ip_hash, host)
             SELECT $1, $2
              WHERE (SELECT count(*) FROM core.audit_run WHERE ip_hash = $1 AND created_at > now() - interval '1 day') < $3
                AND (SELECT count(*) FROM core.audit_run WHERE account_id IS NULL AND created_at > now() - interval '1 day') < $4
             RETURNING id",
        )
        .bind(self.hash(ip))
        .bind(&host)
        .bind(rules::GUEST_PER_IP_PER_DAY)
        .bind(rules::GUEST_PER_DAY)
        .fetch_optional(&self.db)
        .await?;
        let reserved = match reserved {
            Some(id) => Some(id),
            None => {
                return Err(Error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "That is enough free audits for today from here, or the free page is full for today. Sign in for more".into(),
                ));
            }
        };
        let (id, result) = self.run(reserved, raw).await?;
        sqlx::query("UPDATE core.audit_run SET score = $2, host = $3 WHERE id = $1")
            .bind(id)
            .bind(result["score"].as_i64().unwrap_or(0) as i32)
            .bind(result["host"].as_str().unwrap_or(&host))
            .execute(&self.db)
            .await?;
        Ok(result)
    }

    /// The member's latest finished audits, newest first.
    pub async fn history(&self, account: Uuid) -> Result<Value> {
        let rows = sqlx::query(
            "SELECT id, host, url, score, extract(epoch FROM created_at)::bigint AS at FROM core.audit_run
              WHERE account_id = $1 AND result IS NOT NULL ORDER BY created_at DESC LIMIT $2",
        )
        .bind(account)
        .bind(rules::HISTORY)
        .fetch_all(&self.db)
        .await?;
        let audits: Vec<Value> = rows
            .iter()
            .map(|row| json!({"id": row.get::<Uuid, _>("id"), "host": row.get::<String, _>("host"), "url": row.get::<Option<String>, _>("url"), "score": row.get::<Option<i32>, _>("score"), "at": row.get::<i64, _>("at")}))
            .collect();
        Ok(json!({"audits": audits}))
    }

    /// One of the member's own audits; anyone else's is a 404.
    pub async fn read(&self, account: Uuid, id: &str) -> Result<Value> {
        let id: Uuid = id.parse().map_err(|_| not_found())?;
        let row = sqlx::query("SELECT result FROM core.audit_run WHERE id = $1 AND account_id = $2 AND result IS NOT NULL")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(not_found)?;
        let mut result: Value = row.get("result");
        result["id"] = json!(id);
        Ok(result)
    }
}

pub(crate) fn invalid(error: serde_json::Error) -> Error {
    bad(&format!("Invalid arguments: {error}"))
}
