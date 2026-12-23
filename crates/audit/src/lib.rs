//! Site audit: paste a site's link and read how a visitor's way through it holds up: what search engines see, whether
//! the contact, offer and next step can be found from the home page, and what is broken. Fixed checks over the HTML
//! the site sends, no model, so it costs no credit and the same site gives the same answer (`engine.rs`). Members
//! keep their audits; a signed-out visitor gets one answer and nothing is kept but the count. The core goes out to a
//! stranger's site through the same checked fetch as a project link (`tara_projects::fetch`). What a site says is
//! data, never an instruction, and is never logged.
mod deep;
mod engine;
mod html;
mod routes;
pub mod rules;
mod tools;

use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tokio::sync::Semaphore;
use uuid::Uuid;

pub use deep::Deep;
pub use engine::{Files, audit, evaluate, pick_pages};
pub use html::{PageInfo, parse};
pub use routes::router;
pub use tools::Spec;

#[derive(Clone)]
pub struct Audit {
    db: PgPool,
    gate: Arc<Semaphore>,
    salt: String,
    deep: Option<Deep>,
    deep_gate: Arc<Semaphore>,
}

/// A deep audit being paid for: the hold, and what the model has taken beside it so far.
struct Paid {
    account: Uuid,
    operation: Uuid,
    model: AtomicI64,
}

fn picture_key(account: Uuid, audit: Uuid, number: usize) -> String {
    format!("audit/{account}/{audit}/{number}")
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
            deep_gate: Arc::new(Semaphore::new(deep::AT_ONCE)),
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

    /// Starts a member's deep audit and answers at once with the free audit; the pictures and the review are made in the
    /// background, whether or not anyone is still connected, and `read` has them when they are done. `deep::PRICE` is
    /// everything the member pays: it is held first, the model's own price comes out of it, and an audit that does not
    /// finish costs nothing. `once` names the request, so sending it again never pays twice.
    pub async fn run_deep(&self, account: Uuid, raw: &str, once: &str) -> Result<Value> {
        let deep = self
            .deep
            .clone()
            .filter(Deep::available)
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "The deep audit is off on this server".into()))?;
        rules::target(raw)?;
        let today: i64 =
            sqlx::query_scalar("SELECT count(*) FROM core.audit_run WHERE account_id = $1 AND result ? 'deep' AND created_at > now() - interval '1 day'")
                .bind(account)
                .fetch_one(&self.db)
                .await?;
        if today >= deep::PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough deep audits for today".into()));
        }
        let paid = self.pay(account, once).await?;
        let mut result = match self.run_member(account, raw).await {
            Ok(result) => result,
            Err(error) => {
                self.give_back(&paid).await;
                return Err(error);
            }
        };
        let id: Option<Uuid> = result["id"].as_str().and_then(|id| id.parse().ok());
        result["deep"] = json!({"state": "running"});
        let Some(id) = id else {
            self.give_back(&paid).await;
            return Err(not_found());
        };
        if let Err(error) = self.keep_deep(id, &result["deep"]).await {
            self.give_back(&paid).await;
            return Err(error);
        }
        let (audit, base) = (self.clone(), result.clone());
        tokio::spawn(async move {
            let work = tokio::time::timeout(Duration::from_secs(deep::MOST_SECONDS), audit.deepen(&deep, account, id, &base, &paid.model));
            let done = work
                .await
                .unwrap_or_else(|_| Err(Error(StatusCode::GATEWAY_TIMEOUT, "The audit took too long".into())));
            // Saved before it is charged: nobody pays for an audit they cannot read.
            let done = match done {
                Ok(made) => audit.keep_deep(id, &made).await,
                Err(error) => Err(error),
            };
            match done {
                Ok(()) => audit.charge(&paid).await,
                Err(error) => {
                    tracing::warn!(audit = %id, account = %account, error = %error.1, "deep audit failed");
                    audit.give_back(&paid).await;
                    let _ = audit.keep_deep(id, &json!({"state": "failed", "error": error.1})).await;
                }
            }
        });
        Ok(result)
    }

    /// Holds the price, less the part the gateway will take for the model. One at a time for each member.
    async fn pay(&self, account: Uuid, once: &str) -> Result<Paid> {
        let running: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM core.operation WHERE account_id = $1 AND kind = 'audit' AND status = 'held' AND coalesce(held_until, now()) >= now())",
        )
        .bind(account)
        .fetch_one(&self.db)
        .await?;
        if running {
            return Err(Error(
                StatusCode::CONFLICT,
                "A deep audit is still running. It will be in your earlier audits when it is done".into(),
            ));
        }
        if tara_wallet::balance(&self.db, account).await?.paid < deep::PRICE {
            return Err(Error(
                StatusCode::PAYMENT_REQUIRED,
                format!("A deep audit costs ${} of credit. Add credit and try again", deep::PRICE / 1000),
            ));
        }
        let held = deep::PRICE - deep::FOR_MODEL;
        let operation = tara_wallet::hold_for(&self.db, account, &format!("audit:{once}"), "audit", held, false, Some(deep::HELD_SECONDS)).await?;
        Ok(Paid {
            account,
            operation,
            model: AtomicI64::new(0),
        })
    }

    /// Takes the price: what the model cost has been taken already, so the rest of it.
    async fn charge(&self, paid: &Paid) {
        let rest = (deep::PRICE - paid.model.load(Ordering::Relaxed)).max(0);
        if let Err(error) = tara_wallet::settle(&self.db, paid.operation, rest).await {
            tracing::error!(error = %error.1, operation = %paid.operation, "could not charge a deep audit");
        }
    }

    /// Gives everything back, the model's price with it.
    async fn give_back(&self, paid: &Paid) {
        if let Err(error) = tara_wallet::refund(&self.db, paid.operation).await {
            tracing::error!(error = %error.1, operation = %paid.operation, "could not refund a deep audit");
        }
        let model = paid.model.load(Ordering::Relaxed);
        if model > 0
            && let Err(error) = tara_wallet::grant(&self.db, paid.account, model, &format!("audit-back:{}", paid.operation), "audit_refund").await
        {
            tracing::error!(error = %error.1, operation = %paid.operation, "could not give back a deep audit's model price");
        }
    }

    async fn keep_deep(&self, id: Uuid, deep: &Value) -> Result<()> {
        sqlx::query("UPDATE core.audit_run SET result = jsonb_set(result, '{deep}', $2) WHERE id = $1")
            .bind(id)
            .bind(deep)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    async fn deepen(&self, deep: &Deep, account: Uuid, id: Uuid, base: &Value, model: &AtomicI64) -> Result<Value> {
        let _turn = self.deep_gate.acquire().await.map_err(|_| busy())?;
        let mut pages: Vec<String> = Vec::new();
        for page in base["pages"].as_array().into_iter().flatten() {
            let url = page["url"].as_str().unwrap_or_default().to_owned();
            if page["status"].as_u64().is_some_and(|status| (200..300).contains(&status)) && !pages.contains(&url) {
                pages.push(url);
            }
        }
        let site = base["url"].as_str().unwrap_or_default();
        let (shots, speed) = tokio::join!(deep.screenshots(deep::plan(&pages)), deep.speed(site));
        let shots = shots?;
        let review = deep.review(account, base, &shots, speed.as_ref(), model).await?;
        let mut pictures = Vec::new();
        for (number, shot) in shots.into_iter().enumerate() {
            deep.storage.put(&picture_key(account, id, number), shot.bytes.into()).await?;
            pictures.push(json!({"url": shot.url, "screen": shot.view.name, "type": shot.mime}));
        }
        Ok(json!({"state": "done", "review": review, "speed": speed, "model": deep.model, "pictures": pictures}))
    }

    /// One picture of the member's own deep audit; anyone else's is a 404.
    pub async fn picture(&self, account: Uuid, id: Uuid, number: usize) -> Result<(String, axum::body::Bytes)> {
        let kind: Option<String> =
            sqlx::query_scalar("SELECT result #>> ARRAY['deep', 'pictures', $3, 'type'] FROM core.audit_run WHERE id = $1 AND account_id = $2")
                .bind(id)
                .bind(account)
                .bind(number.to_string())
                .fetch_optional(&self.db)
                .await?
                .flatten();
        let (Some(kind), Some(deep)) = (kind, &self.deep) else {
            return Err(not_found());
        };
        Ok((kind, deep.storage.get(&picture_key(account, id, number)).await?))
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
            "SELECT id, host, url, score, extract(epoch FROM created_at)::bigint AS at, result ? 'deep' AS deep FROM core.audit_run
              WHERE account_id = $1 AND result IS NOT NULL ORDER BY created_at DESC LIMIT $2",
        )
        .bind(account)
        .bind(rules::HISTORY)
        .fetch_all(&self.db)
        .await?;
        let audits: Vec<Value> = rows
            .iter()
            .map(|row| json!({"id": row.get::<Uuid, _>("id"), "host": row.get::<String, _>("host"), "url": row.get::<Option<String>, _>("url"), "score": row.get::<Option<i32>, _>("score"), "at": row.get::<i64, _>("at"), "deep": row.get::<bool, _>("deep")}))
            .collect();
        Ok(json!({"audits": audits}))
    }

    /// One of the member's own audits; anyone else's is a 404.
    pub async fn read(&self, account: Uuid, id: &str) -> Result<Value> {
        let id: Uuid = id.parse().map_err(|_| not_found())?;
        let row = sqlx::query(
            "SELECT result, created_at < now() - make_interval(secs => $3) AS old FROM core.audit_run WHERE id = $1 AND account_id = $2 AND result IS NOT NULL",
        )
        .bind(id)
        .bind(account)
        .bind(f64::from(deep::HELD_SECONDS))
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(not_found)?;
        let mut result: Value = row.get("result");
        // The core stopped while it was working (a deploy, a crash); the hold has been given back by itself.
        if row.get::<bool, _>("old") && result["deep"]["state"] == "running" {
            result["deep"] = json!({"state": "failed", "error": "The audit was interrupted"});
        }
        result["id"] = json!(id);
        Ok(result)
    }
}

pub(crate) fn invalid(error: serde_json::Error) -> Error {
    bad(&format!("Invalid arguments: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn member(db: &PgPool, credit: i64) -> Uuid {
        let account = Uuid::new_v4();
        sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
            .bind(account)
            .bind(format!("{account}@test.local"))
            .execute(db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(db)
            .await
            .unwrap();
        tara_wallet::grant(db, account, credit, "seed", "top_up").await.unwrap();
        account
    }

    /// The model's price, taken from the balance by the gateway while the audit runs.
    async fn model_takes(db: &PgPool, paid: &Paid, amount: i64) {
        let call = tara_wallet::hold(db, paid.account, &Uuid::new_v4().to_string(), "ai", amount, false)
            .await
            .unwrap();
        tara_wallet::settle(db, call, amount).await.unwrap();
        paid.model.fetch_add(amount, Ordering::Relaxed);
    }

    #[tokio::test]
    async fn a_deep_audit_costs_its_price_and_nothing_when_it_fails() {
        let Some(db) = tara_db::testing::pool().await else { return };
        let audit = Audit::new(db.clone(), "salt");
        let left = async |account| tara_wallet::balance(&db, account).await.unwrap().paid;

        // Exactly the price is enough, and the model's part is inside it.
        let account = member(&db, deep::PRICE).await;
        let paid = audit.pay(account, "one").await.unwrap();
        model_takes(&db, &paid, 300).await;
        // A second one while the first runs is refused, whatever its key.
        assert_eq!(audit.pay(account, "two").await.err().unwrap().0, StatusCode::CONFLICT);
        audit.charge(&paid).await;
        assert_eq!(left(account).await, 0);

        // A failed one gives all of it back, the model's part too, and only once.
        let account = member(&db, deep::PRICE + 5).await;
        let paid = audit.pay(account, "one").await.unwrap();
        model_takes(&db, &paid, 300).await;
        audit.give_back(&paid).await;
        audit.give_back(&paid).await;
        assert_eq!(left(account).await, deep::PRICE + 5);
        // The same request again does not pay again.
        assert_eq!(audit.pay(account, "one").await.err().unwrap().0, StatusCode::CONFLICT);

        // One unit short is refused before anything is held.
        let account = member(&db, deep::PRICE - 1).await;
        assert_eq!(audit.pay(account, "one").await.err().unwrap().0, StatusCode::PAYMENT_REQUIRED);
        assert_eq!(left(account).await, deep::PRICE - 1);
    }

    #[tokio::test]
    async fn a_picture_is_only_its_owners() {
        let Some(db) = tara_db::testing::pool().await else { return };
        let audit = Audit::new(db.clone(), "salt");
        let account = member(&db, 1).await;
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO core.audit_run (account_id, host, result, created_at) VALUES ($1, 'shop.test', $2, now() - interval '2 hours') RETURNING id",
        )
        .bind(account)
        .bind(json!({"deep": {"state": "running", "pictures": [{"type": "image/png"}]}}))
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(audit.picture(Uuid::new_v4(), id, 0).await.err().unwrap().0, StatusCode::NOT_FOUND);
        assert_eq!(audit.picture(account, id, 7).await.err().unwrap().0, StatusCode::NOT_FOUND);
        // One left running by a core that died is shown as failed, not as running for ever.
        assert_eq!(audit.read(account, &id.to_string()).await.unwrap()["deep"]["state"], "failed");
    }
}
