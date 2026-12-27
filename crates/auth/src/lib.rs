//! Who is calling. Two ways in: a signed-in person's short-lived token (apps), or an API key (programs).
//! The auth service owns sign-in; this crate only checks its tokens and owns `core.account` and `core.api_key`.
#![forbid(unsafe_code)]

mod jwt;
mod keys;

use std::sync::Arc;

use axum::http::{HeaderMap, header};
pub use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, encode};
pub use jwt::{Claims, Jwt};
pub use keys::{
    ApiKey, BUILTIN_NAME, NewApiKey, add_key, add_sandbox_key, add_scoped_key, builtin_key, list_keys, list_keys_made_by, open, reserve_spend, revoke_key,
    revoke_key_made_by, revoke_sandbox_keys, seal, settle_spend,
};

/// The header Taraspace sends with the built-in key, holding `CORE_API_KEY`: without it the built-in key is refused.
pub const SERVICE_HEADER: &str = "x-tara-service";
/// With `SERVICE_HEADER`: the member who caused a call on their team's built-in key.
pub const ACTOR_HEADER: &str = "x-tara-actor";

/// Taraspace's own secret, shared by the copies of the core and the auth service.
pub fn service_secret() -> Option<String> {
    std::env::var("CORE_API_KEY").ok().filter(|value| !value.is_empty())
}
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

/// Every API key starts with this, which is how the two kinds of credential are told apart.
/// v2 issues `tara_gw_` (gateway) and `tara_sp_` (taraspace); both start with `tara_` so old checks keep working.
pub const KEY_PREFIX: &str = "tara_";
pub const GATEWAY_PREFIX: &str = "tara_gw_";
pub const TARASPACE_PREFIX: &str = "tara_sp_";
/// New kinds. Old `models` reads as `gateway`, old `platform` reads as `taraspace`,
/// old built-in `taraspace` reads as `internal`.
pub const KIND_GATEWAY: &str = "gateway";
pub const KIND_TARASPACE: &str = "taraspace";
pub const KIND_INTERNAL: &str = "internal";

/// Gateway scopes. Empty scopes on a key = full gateway access (compat + Default key).
/// Non-empty = must contain the route's scope.
pub const SCOPE_MODELS_LIST: &str = "gateway.models.list";
pub const SCOPE_CHAT_CREATE: &str = "gateway.chat.create";
pub const SCOPE_EMBEDDINGS_CREATE: &str = "gateway.embeddings.create";
pub const SCOPE_RERANK_CREATE: &str = "gateway.rerank.create";
pub const SCOPE_IMAGES_CREATE: &str = "gateway.images.create";
pub const SCOPE_SPEECH_CREATE: &str = "gateway.speech.create";
pub const SCOPE_SEARCH_QUERY: &str = "gateway.search.query";
/// All gateway scopes, for UI + tests.
pub const ALL_GATEWAY_SCOPES: &[&str] = &[
    SCOPE_MODELS_LIST,
    SCOPE_CHAT_CREATE,
    SCOPE_EMBEDDINGS_CREATE,
    SCOPE_RERANK_CREATE,
    SCOPE_IMAGES_CREATE,
    SCOPE_SPEECH_CREATE,
    SCOPE_SEARCH_QUERY,
];

/// Orbit scopes. Same rule: empty = full access, non-empty must contain the route's scope.
pub const SCOPE_ORBITS_MANIFEST: &str = "orbits.manifest.read";
pub const SCOPE_ORBITS_DESKS_READ: &str = "orbits.desks.read";
pub const SCOPE_ORBITS_DESKS_WRITE: &str = "orbits.desks.write";
pub const SCOPE_ORBITS_ITEMS_READ: &str = "orbits.items.read";
pub const SCOPE_ORBITS_ITEMS_WRITE: &str = "orbits.items.write";
pub const SCOPE_ORBITS_WORKFLOWS_READ: &str = "orbits.workflows.read";
pub const SCOPE_ORBITS_WORKFLOWS_WRITE: &str = "orbits.workflows.write";
pub const SCOPE_ORBITS_WORKFLOWS_RUN: &str = "orbits.workflows.run";
pub const SCOPE_ORBITS_NOTES_LIST: &str = "orbits.notes.list";
pub const SCOPE_ORBITS_NOTES_CREATE: &str = "orbits.notes.create";
pub const SCOPE_ORBITS_NOTES_READ: &str = "orbits.notes.read";
pub const SCOPE_ORBITS_NOTES_UPDATE: &str = "orbits.notes.update";
pub const SCOPE_ORBITS_CALENDAR_EVENTS_LIST: &str = "orbits.calendar.events.list";
pub const SCOPE_ORBITS_CALENDAR_EVENTS_CREATE: &str = "orbits.calendar.events.create";
pub const SCOPE_ORBITS_CALENDAR_EVENTS_UPDATE: &str = "orbits.calendar.events.update";
pub const SCOPE_ORBITS_CALENDAR_EVENTS_ANSWER: &str = "orbits.calendar.events.answer";
pub const SCOPE_ORBITS_CALENDAR_TASKS_LIST: &str = "orbits.calendar.tasks.list";
pub const SCOPE_ORBITS_CALENDAR_TASKS_CREATE: &str = "orbits.calendar.tasks.create";
pub const SCOPE_ORBITS_CALENDAR_TASKS_UPDATE: &str = "orbits.calendar.tasks.update";
pub const SCOPE_ORBITS_REVIEWS_SEARCH: &str = "orbits.reviews.search";
pub const SCOPE_ORBITS_REVIEWS_READ: &str = "orbits.reviews.read";
pub const SCOPE_ORBITS_REVIEWS_MINE: &str = "orbits.reviews.mine";
pub const SCOPE_ORBITS_REVIEWS_CREATE: &str = "orbits.reviews.create";
pub const SCOPE_ORBITS_REVIEWS_UPDATE: &str = "orbits.reviews.update";
pub const SCOPE_ORBITS_REVIEWS_REPORT: &str = "orbits.reviews.report";
pub const SCOPE_ORBITS_LEADERBOARD_READ: &str = "orbits.leaderboard.read";
pub const SCOPE_ORBITS_LEADERBOARD_UPDATE: &str = "orbits.leaderboard.update";
pub const SCOPE_ORBITS_MESSAGES_LIST: &str = "orbits.messages.list";
pub const SCOPE_ORBITS_MESSAGES_READ: &str = "orbits.messages.read";
pub const SCOPE_ORBITS_MESSAGES_SEND: &str = "orbits.messages.send";
pub const SCOPE_ORBITS_MESSAGES_UPDATE: &str = "orbits.messages.update";
pub const SCOPE_ORBITS_MESSAGES_REPORT: &str = "orbits.messages.report";
pub const SCOPE_ORBITS_ARTIFACTS_LIST: &str = "orbits.artifacts.list";
pub const SCOPE_ORBITS_ARTIFACTS_READ: &str = "orbits.artifacts.read";
pub const SCOPE_ORBITS_ARTIFACTS_REVERT: &str = "orbits.artifacts.revert";
pub const SCOPE_ORBITS_GATHER_QUEUE: &str = "orbits.gather.queue";
pub const SCOPE_ORBITS_GATHER_MEETINGS: &str = "orbits.gather.meetings";
pub const SCOPE_ORBITS_GATHER_OPENS: &str = "orbits.gather.opens";
pub const SCOPE_ORBITS_GATHER_JOIN: &str = "orbits.gather.join";
pub const SCOPE_ORBITS_CODE_LIST: &str = "orbits.code.list";
pub const SCOPE_ORBITS_CODE_READ: &str = "orbits.code.read";
pub const SCOPE_ORBITS_CODE_CREATE: &str = "orbits.code.create";
pub const SCOPE_ORBITS_CODE_OPEN: &str = "orbits.code.open";
pub const SCOPE_ORBITS_CODE_WRITE: &str = "orbits.code.write";
pub const SCOPE_ORBITS_CODE_CLOSE: &str = "orbits.code.close";

/// Orbit scopes on Gateway keys. Paid apps (Code, sandboxes and the paid `orbits.apps.*`) need theirs named on the key.
pub const SCOPE_ORBITS_ARTIFACTS_UPDATE: &str = "orbits.artifacts.update";
pub const SCOPE_ORBITS_SPACES: &str = "orbits.spaces";
pub const SCOPE_ORBITS_LIVE: &str = "orbits.live";
pub const SCOPE_ORBITS_MARKETS: &str = "orbits.markets";
pub const SCOPE_ORBITS_SANDBOXES: &str = "orbits.sandboxes";
/// The one scope a Taraspace key may hold: it may make, list and revoke the Gateway keys it made itself.
pub const SCOPE_KEYS_GATEWAY: &str = "taraspace.keys.gateway";
/// `orbits.apps.<app>` lets a scoped Gateway key run that app's actions at `/v1/apps/<app>`.
pub const APPS_SCOPE_PREFIX: &str = "orbits.apps.";
/// Apps that spend credit: a Gateway key reaches them only when the scope is named on it.
pub const PAID_APPS: &[&str] = &[
    "servers",
    "code",
    "storage",
    "databases",
    "runners",
    "email",
    "tarafold",
    "design",
    "live",
    "argus",
    "interpreter",
    "ads",
    "video",
];
/// Apps no API key ever reaches.
pub const KEYLESS_APPS: &[&str] = &["secrets", "distributor"];

pub const ALL_ORBIT_SCOPES: &[&str] = &[
    SCOPE_ORBITS_MANIFEST,
    SCOPE_ORBITS_DESKS_READ,
    SCOPE_ORBITS_DESKS_WRITE,
    SCOPE_ORBITS_ITEMS_READ,
    SCOPE_ORBITS_ITEMS_WRITE,
    SCOPE_ORBITS_WORKFLOWS_READ,
    SCOPE_ORBITS_WORKFLOWS_WRITE,
    SCOPE_ORBITS_WORKFLOWS_RUN,
    SCOPE_ORBITS_NOTES_LIST,
    SCOPE_ORBITS_NOTES_CREATE,
    SCOPE_ORBITS_NOTES_READ,
    SCOPE_ORBITS_NOTES_UPDATE,
    SCOPE_ORBITS_CALENDAR_EVENTS_LIST,
    SCOPE_ORBITS_CALENDAR_EVENTS_CREATE,
    SCOPE_ORBITS_CALENDAR_EVENTS_UPDATE,
    SCOPE_ORBITS_CALENDAR_EVENTS_ANSWER,
    SCOPE_ORBITS_CALENDAR_TASKS_LIST,
    SCOPE_ORBITS_CALENDAR_TASKS_CREATE,
    SCOPE_ORBITS_CALENDAR_TASKS_UPDATE,
    SCOPE_ORBITS_REVIEWS_SEARCH,
    SCOPE_ORBITS_REVIEWS_READ,
    SCOPE_ORBITS_REVIEWS_MINE,
    SCOPE_ORBITS_REVIEWS_CREATE,
    SCOPE_ORBITS_REVIEWS_UPDATE,
    SCOPE_ORBITS_REVIEWS_REPORT,
    SCOPE_ORBITS_LEADERBOARD_READ,
    SCOPE_ORBITS_LEADERBOARD_UPDATE,
    SCOPE_ORBITS_MESSAGES_LIST,
    SCOPE_ORBITS_MESSAGES_READ,
    SCOPE_ORBITS_MESSAGES_SEND,
    SCOPE_ORBITS_MESSAGES_UPDATE,
    SCOPE_ORBITS_MESSAGES_REPORT,
    SCOPE_ORBITS_ARTIFACTS_LIST,
    SCOPE_ORBITS_ARTIFACTS_READ,
    SCOPE_ORBITS_ARTIFACTS_REVERT,
    SCOPE_ORBITS_GATHER_QUEUE,
    SCOPE_ORBITS_GATHER_MEETINGS,
    SCOPE_ORBITS_GATHER_OPENS,
    SCOPE_ORBITS_GATHER_JOIN,
    SCOPE_ORBITS_CODE_LIST,
    SCOPE_ORBITS_CODE_READ,
    SCOPE_ORBITS_CODE_CREATE,
    SCOPE_ORBITS_CODE_OPEN,
    SCOPE_ORBITS_CODE_WRITE,
    SCOPE_ORBITS_CODE_CLOSE,
    SCOPE_ORBITS_ARTIFACTS_UPDATE,
    SCOPE_ORBITS_SPACES,
    SCOPE_ORBITS_LIVE,
    SCOPE_ORBITS_MARKETS,
    SCOPE_ORBITS_SANDBOXES,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    /// A person using one of Tara's apps.
    Session,
    /// A program holding an API key. It cannot manage the account and cannot spend free credit.
    Key,
    /// Taraspace's own chat, with the person's built-in key: billed like their apps, and not held to the per-key
    /// limit on calls at once, because chat already limits its own replies.
    Service,
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: Uuid,
    pub role: String,
    pub via: Via,
    /// The API key's kind (`gateway`, `taraspace`, `internal`; old `models`, `platform` aliased)
    /// when `via` is `Key` or `Service`; `None` for sessions.
    pub key_kind: Option<String>,
    /// The API key's own id when `via` is `Key`; a call on it may be held to the key's spending cap.
    pub key_id: Option<Uuid>,
    /// Set when `id` is a team and one of its members caused the call: whose limit it counts toward. Only Taraspace
    /// itself can say so (`Via::Service`, `ACTOR_HEADER`); from anyone else the header means nothing.
    pub actor: Option<Uuid>,
    /// Scopes held by a `gateway` key (empty = full gateway access for compat).
    pub scopes: Vec<String>,
}

#[derive(Clone)]
pub struct Auth {
    db: PgPool,
    client: reqwest::Client,
    jwt: Arc<Jwt>,
    keys: Arc<keys::Cache>,
}

fn unauthorized() -> Error {
    Error(StatusCode::UNAUTHORIZED, "Sign in or send a valid API key".into())
}

fn token(headers: &HeaderMap) -> Result<&str> {
    // The Anthropic SDK sends a key as `x-api-key`; everything else sends a Bearer token.
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .or_else(|| headers.get("x-api-key").and_then(|value| value.to_str().ok()))
        .ok_or_else(unauthorized)
}

impl Auth {
    pub fn new(db: PgPool, client: reqwest::Client, jwt: Jwt) -> Self {
        Self {
            db,
            client,
            jwt: Arc::new(jwt),
            keys: Arc::default(),
        }
    }

    /// A session token or an API key.
    pub async fn caller(&self, headers: &HeaderMap) -> Result<User> {
        let token = token(headers)?;
        if token.starts_with(KEY_PREFIX) {
            let (mut user, kind, scopes) = self.keys.check(&self.db, token).await?;
            let kind = normalize_kind(&kind);
            if kind == KIND_INTERNAL {
                // The built-in key works only from Taraspace itself, which acts for the person as their apps do.
                let sent = headers.get(SERVICE_HEADER).and_then(|value| value.to_str().ok());
                match (sent, service_secret()) {
                    (Some(sent), Some(secret)) if sent.len() == secret.len() && sent.bytes().zip(secret.bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0 => {
                        user.via = Via::Service;
                        user.actor = headers
                            .get(ACTOR_HEADER)
                            .and_then(|value| value.to_str().ok())
                            .and_then(|value| Uuid::parse_str(value).ok());
                        user.key_kind = Some(kind.to_string());
                        user.scopes = scopes;
                    }
                    _ => return Err(unauthorized()),
                }
            } else {
                user.key_kind = Some(kind.to_string());
                user.scopes = scopes;
            }
            Ok(user)
        } else {
            self.check_session(token).await
        }
    }

    /// Who may manage Gateway keys: a signed-in person (`None`), or a Taraspace key holding `taraspace.keys.gateway`
    /// (`Some(its id)`), which reaches only the Gateway keys it made. Every other caller is refused.
    pub async fn key_manager(&self, headers: &HeaderMap) -> Result<(User, Option<Uuid>)> {
        let user = self.caller(headers).await?;
        match (&user.via, user.key_kind.as_deref()) {
            (Via::Session, _) => Ok((user, None)),
            (Via::Key, Some(KIND_TARASPACE)) if user.scopes.iter().any(|s| s == SCOPE_KEYS_GATEWAY) => {
                let id = keys::key_id(&self.db, token(headers)?).await?;
                Ok((user, Some(id)))
            }
            _ => Err(Error(
                StatusCode::FORBIDDEN,
                "Sign in, or use a Taraspace key with the taraspace.keys.gateway scope".into(),
            )),
        }
    }

    /// v2 data-plane: session, service/internal, `gateway` or `taraspace` keys.
    /// Old `models`/`platform` keys are aliased. Gateway scopes: empty = full access for compat;
    /// otherwise the required scope must be present.
    pub async fn gateway_caller(&self, headers: &HeaderMap) -> Result<User> {
        self.gateway_scoped(headers, None).await
    }

    /// A Gateway key with no scopes passes any `scope`; one with scopes must hold it. A route with no scope of its
    /// own (`None`) takes only unscoped Gateway keys, so a scoped key never reaches more than it names.
    pub async fn gateway_scoped(&self, headers: &HeaderMap, scope: Option<&str>) -> Result<User> {
        self.gateway_check(headers, scope, false).await
    }

    /// For what spends credit (Code, sandboxes, paid apps): a Gateway key must name `scope`; no scopes is not enough.
    pub async fn gateway_paid(&self, headers: &HeaderMap, scope: &str) -> Result<User> {
        self.gateway_check(headers, Some(scope), true).await
    }

    async fn gateway_check(&self, headers: &HeaderMap, scope: Option<&str>, explicit: bool) -> Result<User> {
        let user = self.caller(headers).await?;
        match (&user.via, &user.key_kind) {
            (Via::Key, Some(kind)) if kind != KIND_GATEWAY && kind != KIND_TARASPACE => {
                return Err(Error(StatusCode::FORBIDDEN, "This key cannot call the gateway".into()));
            }
            (Via::Key, Some(kind)) if kind == KIND_GATEWAY => {
                let allowed = match scope {
                    Some(want) if explicit => user.scopes.iter().any(|s| s == want),
                    Some(want) => user.scopes.is_empty() || user.scopes.iter().any(|s| s == want),
                    None => user.scopes.is_empty(),
                };
                if !allowed {
                    return Err(Error(StatusCode::FORBIDDEN, "This key lacks that scope".into()));
                }
            }
            _ => {}
        }
        Ok(user)
    }

    /// The whole of Taraspace (chat with Tara, and what Gateway keys cannot reach): a session, Taraspace's own
    /// chat, or a `taraspace` key (old `platform` aliased). Gateway keys are refused. Keys, the chat gateway and
    /// the vault stay sign-in only (`session`).
    pub async fn control_caller(&self, headers: &HeaderMap) -> Result<User> {
        let user = self.caller(headers).await?;
        match (&user.via, &user.key_kind) {
            (Via::Service, _) => Ok(user),
            (Via::Session, _) => Ok(user),
            (Via::Key, Some(kind)) if kind == KIND_TARASPACE => Ok(user),
            (Via::Key, _) => Err(Error(
                StatusCode::FORBIDDEN,
                "Sign in or use a Taraspace key to do this; Gateway keys cannot".into(),
            )),
        }
    }

    /// Models API: a session, a `models` key, or a `platform` key (superset). Other key kinds are refused.
    /// Deprecated alias of `gateway_caller` for one release.
    pub async fn models_caller(&self, headers: &HeaderMap) -> Result<User> {
        self.gateway_caller(headers).await
    }

    /// Platform API: a session or a `platform` key. `models` keys are refused.
    /// Deprecated alias: now allows session, service, `gateway` and `taraspace`.
    pub async fn platform_caller(&self, headers: &HeaderMap) -> Result<User> {
        self.gateway_caller(headers).await
    }

    /// Signed-in people only: account settings, keys and balances are out of an API key's reach.
    pub async fn session(&self, headers: &HeaderMap) -> Result<User> {
        let token = token(headers)?;
        if token.starts_with(KEY_PREFIX) {
            return Err(Error(StatusCode::FORBIDDEN, "Sign in to do this; API keys cannot".into()));
        }
        self.check_session(token).await
    }

    /// Another agent acting for a person: an access token for `audience` that carries `scope`, from an app the
    /// person still allows. Removing the app ends its access at once.
    pub async fn delegated(&self, headers: &HeaderMap, issuer: &str, audience: &str, scope: &str) -> Result<Uuid> {
        let token = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .ok_or_else(unauthorized)?;
        let claims = self
            .jwt
            .verify_delegated(&self.client, token, issuer, audience)
            .await
            .ok_or_else(unauthorized)?;
        if !claims.scope.split(' ').any(|held| held == scope) {
            return Err(unauthorized());
        }
        let user = Uuid::parse_str(&claims.sub).map_err(|_| unauthorized())?;
        let row = sqlx::query(
            "SELECT a.active FROM public.oauth_consent c LEFT JOIN core.account a ON a.id = c.user_id
             WHERE c.user_id = $1 AND c.client_id = $2 LIMIT 1",
        )
        .bind(user)
        .bind(&claims.azp)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(unauthorized)?;
        match row.get::<Option<bool>, _>("active") {
            Some(true) => {}
            Some(false) => return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into())),
            None => self.ensure_account(user).await?,
        }
        Ok(user)
    }

    /// Gives a brand-new person their account in the core and the one-time welcome gift, together or not at all.
    /// An account that already exists is left untouched, so nobody who joined earlier gets the gift.
    async fn ensure_account(&self, user: Uuid) -> Result<()> {
        let mut tx = self.db.begin().await?;
        let created = sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(user)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            == 1;
        if created {
            tara_wallet::grant_signup_in(&mut tx, user).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// The token must verify and its session must still exist, so signing out takes effect at once.
    async fn check_session(&self, token: &str) -> Result<User> {
        let claims = self.jwt.verify(&self.client, token).await.ok_or_else(unauthorized)?;
        let user = Uuid::parse_str(&claims.sub).map_err(|_| unauthorized())?;
        let session = Uuid::parse_str(&claims.sid).map_err(|_| unauthorized())?;
        let row = sqlx::query(
            "SELECT a.role, a.active FROM public.\"session\" s LEFT JOIN core.account a ON a.id = s.user_id
             WHERE s.id = $2 AND s.user_id = $1 AND s.expires_at > now()",
        )
        .bind(user)
        .bind(session)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(unauthorized)?;
        let role = match row.get::<Option<String>, _>("role") {
            Some(role) if row.get::<bool, _>("active") => role,
            Some(_) => return Err(Error(StatusCode::FORBIDDEN, "This account is turned off".into())),
            // First request from a new person: give them an account in the core.
            None => {
                self.ensure_account(user).await?;
                "member".into()
            }
        };
        Ok(User {
            id: user,
            role,
            via: Via::Session,
            key_kind: None,
            key_id: None,
            actor: None,
            scopes: Vec::new(),
        })
    }
}

/// Old kinds keep working for one release: `models` is `gateway`, `platform` is `taraspace`,
/// built-in `taraspace` is `internal`.
pub fn normalize_kind(kind: &str) -> &str {
    match kind {
        "models" => KIND_GATEWAY,
        "platform" => KIND_TARASPACE,
        _ => kind,
    }
}
