//! What akmrouter sold, carried over as it was so v2 has it in one codebase: support tickets, announcements,
//! object storage (Lightsail buckets), managed Postgres (Neon), CI runners (EC2 and a GitHub App), email (SES) and
//! recommendations. Raw on purpose: the modules are akmrouter's own, and this file gives them the few things they
//! took from akmrouter's `main.rs` (`App`, `User`, `auth`, credits) on top of tara's sign-in and wallet.
//!
//! Each feature should become its own crate with rules of its own; until then they share this one.
//! Screens reach them as Orbit apps (`actions.rs`); webhooks and API-key routes are in `router`.

use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

pub use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
pub use tara_db::{Error, Result, bad};
pub use uuid::Uuid;

pub mod actions;
mod announcements;
mod buckets;
mod databases;
mod ec2;
mod emails;
mod github;
mod lightsail;
mod recs;
mod runners;
mod ses;
mod support;

pub use actions::Spec;

/// What akmrouter's handlers were given. `prices` names only the embedding model, which recommendations look for.
#[derive(Clone)]
pub struct App {
    pub db: PgPool,
    pub client: reqwest::Client,
    auth: tara_auth::Auth,
    /// Recommendations embed text through the gateway, billed there.
    gateway: Option<Arc<tara_gateway::Gateway>>,
    pub prices: Arc<HashMap<String, ()>>,
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: Uuid,
    pub email: String,
    /// `admin` for active staff (as `core.akm_users` says), else the account's role.
    pub role: String,
}

/// The features, ready to answer.
#[derive(Clone)]
pub struct Platform {
    app: App,
}

impl Platform {
    pub fn new(db: PgPool, client: reqwest::Client, auth: tara_auth::Auth, gateway: Arc<tara_gateway::Gateway>) -> Self {
        let prices = Arc::new(HashMap::from([(recs::MODEL.to_owned(), ())]));
        Self {
            app: App {
                db,
                client,
                auth,
                gateway: Some(gateway),
                prices,
            },
        }
    }

    /// Runs an action for `account`, as Tara does in their chat.
    pub async fn run_as(&self, account: Uuid, tool: &str, args: Value, once: &str) -> Result<Value> {
        ACTING_FOR.scope(account, self.run(&HeaderMap::new(), tool, args, once)).await
    }

    /// What Tara is offered in chat: everything but staff switches and the GitHub install step, which needs a browser.
    pub fn chat_specs(&self) -> Vec<Spec> {
        const NOT_IN_CHAT: [&str; 6] = [
            "announcements_create",
            "announcements_remove",
            "email_admin_domains",
            "email_unsuspend",
            "runners_link",
            "recs_toggle",
        ];
        actions::APPS
            .iter()
            .flat_map(|app| self.specs(app))
            .filter(|spec| !NOT_IN_CHAT.contains(&spec.name) && !spec.name.ends_with("_toggle"))
            .collect()
    }

    /// Starts the background jobs each feature had (renewals, usage billing, queues). Off where keys are missing.
    pub fn start(&self) {
        databases::init(&self.app);
        buckets::init(&self.app);
        runners::init(&self.app);
        emails::init(&self.app);
    }

    /// Routes callers outside Orbit need: GitHub's and SES's webhooks, and akmrouter's API-key routes.
    pub fn router(&self) -> Router {
        Router::new()
            .route("/github/webhook", post(runners::webhook))
            .layer(DefaultBodyLimit::max(4 << 20))
            .with_state(self.app.clone())
    }
}

tokio::task_local! {
    /// Set while Tara acts for the person whose chat it is: they are the caller, without headers.
    static ACTING_FOR: Uuid;
}

/// Who is calling: a signed-in session, or an API key when `api` is true, or the chat's owner when Tara acts.
async fn auth(app: &App, headers: &HeaderMap, api: bool) -> Result<User> {
    let id = match ACTING_FOR.try_with(|id| *id) {
        Ok(id) => id,
        Err(_) => {
            if api {
                app.auth.caller(headers).await?
            } else {
                app.auth.session(headers).await?
            }
            .id
        }
    };
    let row = sqlx::query("SELECT id, email, role FROM core.akm_users WHERE id = $1")
        .bind(id)
        .fetch_optional(&app.db)
        .await?
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Invalid or expired token".into()))?;
    Ok(User {
        id: row.get("id"),
        email: row.get("email"),
        role: row.get("role"),
    })
}

async fn admin(app: &App, h: &HeaderMap) -> Result<User> {
    let u = auth(app, h, false).await?;
    if u.role != "admin" {
        return Err(Error(StatusCode::FORBIDDEN, "Administrator access required".into()));
    }
    Ok(u)
}

fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}

/// akmrouter's credit helpers, on tara_wallet. Its millicredits are tara's units (1,000 = $1).
mod credits {
    use super::*;

    async fn operation_id(tx: &mut Transaction<'_, Postgres>, user: Uuid, key: &str) -> Result<Uuid> {
        Ok(
            sqlx::query_scalar("SELECT id FROM core.operation WHERE account_id = $1 AND idempotency_key = $2")
                .bind(user)
                .bind(key)
                .fetch_one(&mut **tx)
                .await?,
        )
    }

    /// A negative `delta` charges added credit; a positive one gives it back. Returns the operation and whether it
    /// is new (an old key takes nothing again).
    pub async fn spend(tx: &mut Transaction<'_, Postgres>, user: Uuid, _role: &str, key: &str, kind: &str, delta: i64) -> Result<(Uuid, bool)> {
        let fresh = if delta < 0 {
            tara_wallet::charge_in(tx, user, -delta, key, kind).await?
        } else {
            tara_wallet::grant_in(tx, user, delta.max(1), key, kind).await?
        };
        Ok((operation_id(tx, user, key).await?, fresh))
    }

    pub async fn set_result(tx: &mut Transaction<'_, Postgres>, op: Uuid, v: &Value) -> Result<()> {
        sqlx::query(
            "INSERT INTO core.akm_operation_result (operation_id, result) VALUES ($1, $2) ON CONFLICT (operation_id) DO UPDATE SET result = EXCLUDED.result",
        )
        .bind(op)
        .bind(v)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    pub async fn get_result(tx: &mut Transaction<'_, Postgres>, op: Uuid) -> Result<Value> {
        Ok(
            sqlx::query_scalar::<_, Value>("SELECT result FROM core.akm_operation_result WHERE operation_id = $1")
                .bind(op)
                .fetch_optional(&mut **tx)
                .await?
                .unwrap_or(Value::Null),
        )
    }

    pub async fn reserve_credits(a: &App, u: &User, id: Uuid, reserve: i64) -> Result<Uuid> {
        tara_wallet::hold(&a.db, u.id, &format!("akm:{id}"), "runner", reserve, false).await
    }

    pub async fn refund_reservation(a: &App, _u: &User, _id: Uuid, op: Uuid, _reserve: i64) -> Result<()> {
        tara_wallet::refund(&a.db, op).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn settle_reservation(a: &App, _u: &User, _id: Uuid, op: Uuid, _reserve: i64, actual: i64, _input: i64, _output: i64) -> Result<()> {
        tara_wallet::settle(&a.db, op, actual).await.map(drop)
    }

    /// Usage that already happened: takes what it can, at most what the wallet holds. Idempotent on `key`.
    pub async fn charge_usage(a: &App, u: &User, key: &str, kind: &str, amount: i64) -> Result<i64> {
        if amount <= 0 {
            return Ok(0);
        }
        let left = tara_wallet::balance(&a.db, u.id).await?.paid;
        let take = left.min(amount).max(0);
        if take == 0 {
            return Ok(0);
        }
        let mut tx = a.db.begin().await?;
        let fresh = tara_wallet::charge_in(&mut tx, u.id, take, key, kind).await?;
        tx.commit().await?;
        Ok(if fresh { take } else { 0 })
    }
}

/// akmrouter kept a request log per call; v2 logs only that it happened.
mod observe {
    use super::*;

    pub fn call(id: Uuid, model: &str, status: u16, latency_ms: i64, source: &str) {
        tracing::info!(%id, model, status, latency_ms, source, "platform call");
    }

    pub fn settled(id: Uuid, source: &str, cost: i64) {
        tracing::info!(%id, source, cost, "platform call settled");
    }
}

/// Staff actions: who and what, never the arguments.
mod audit {
    use super::*;

    pub async fn record(_a: &App, actor: Option<&User>, action: &str, method: &str, path: &str, status: StatusCode, _metadata: &Value) {
        tracing::info!(actor = ?actor.map(|u| u.id), action, method, path, status = status.as_u16(), "platform staff action");
    }
}
