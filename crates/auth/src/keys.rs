//! API keys (from akmrouter): only a hash is stored, the key itself is shown once.
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    ALL_GATEWAY_SCOPES, ALL_ORBIT_SCOPES, APPS_SCOPE_PREFIX, GATEWAY_PREFIX, KEY_PREFIX, KIND_GATEWAY, KIND_INTERNAL, KIND_TARASPACE, TARASPACE_PREFIX, User,
    Via, unauthorized,
};

/// The name of the hidden built-in key. No key a person makes may take it.
pub const BUILTIN_NAME: &str = "Taraspace (built in)";

const MAX_KEYS: i64 = 50;
const MAX_TARASPACE_KEYS: i64 = 5;
/// A key revoked on another copy of the core stops working there within this time.
const CACHE_TTL: Duration = Duration::from_secs(30);
const REJECTED_TTL: Duration = Duration::from_secs(60);
const CACHE_MAX: usize = 4096;
/// New bad keys looked up per minute. Past it, guessing floods stop reaching the database.
const MISS_BUDGET: usize = 600;

#[derive(Default)]
pub(crate) struct Cache(Mutex<Entries>);

#[derive(Default)]
struct Entries {
    good: HashMap<String, (User, String, Vec<String>, Instant)>,
    bad: HashMap<String, Instant>,
    misses: Vec<Instant>,
}

/// The id of the live key behind `secret`.
pub(crate) async fn key_id(db: &PgPool, secret: &str) -> Result<Uuid> {
    sqlx::query_scalar("SELECT id FROM core.api_key WHERE token_hash = $1 AND revoked_at IS NULL")
        .bind(hash(secret))
        .fetch_optional(db)
        .await?
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "This key was revoked".into()))
}

fn hash(secret: &str) -> String {
    format!("{:x}", Sha256::digest(secret.as_bytes()))
}

fn issue_secret(kind: &str) -> String {
    let body = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    if kind == KIND_GATEWAY {
        format!("{GATEWAY_PREFIX}{body}")
    } else if kind == KIND_TARASPACE {
        format!("{TARASPACE_PREFIX}{body}")
    } else {
        format!("{KEY_PREFIX}{body}")
    }
}

impl Cache {
    fn entries(&self) -> std::sync::MutexGuard<'_, Entries> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The key's account, its kind and its scopes.
    pub(crate) async fn check(&self, db: &PgPool, secret: &str) -> Result<(User, String, Vec<String>)> {
        let key = hash(secret);
        {
            let mut entries = self.entries();
            if let Some((user, kind, scopes, at)) = entries.good.get(&key)
                && at.elapsed() < CACHE_TTL
            {
                return Ok((user.clone(), kind.clone(), scopes.clone()));
            }
            if entries.bad.get(&key).is_some_and(|at| at.elapsed() < REJECTED_TTL) {
                return Err(unauthorized());
            }
            entries.misses.retain(|at| at.elapsed() < Duration::from_secs(60));
            if entries.misses.len() >= MISS_BUDGET {
                return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Too many invalid API keys; try again shortly".into()));
            }
        }
        let row = sqlx::query(
            "SELECT a.id, a.role, k.id AS key_id, k.kind, k.name, k.scopes, k.expires_at FROM core.account a JOIN core.api_key k ON k.account_id = a.id
             WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND a.active AND (k.expires_at IS NULL OR k.expires_at > now())",
        )
        .bind(&key)
        .fetch_optional(db)
        .await?;
        let mut entries = self.entries();
        let Some(row) = row else {
            if entries.bad.len() >= CACHE_MAX {
                entries.bad.clear();
            }
            entries.bad.insert(key, Instant::now());
            entries.misses.push(Instant::now());
            return Err(unauthorized());
        };
        let user = User {
            id: row.get("id"),
            role: row.get("role"),
            via: Via::Key,
            key_kind: None,
            key_id: Some(row.get("key_id")),
            actor: None,
            scopes: Vec::new(),
        };
        if entries.good.len() >= CACHE_MAX {
            entries.good.clear();
        }
        let mut kind: String = row.get("kind");
        // The built-in key as older code writes it (`taraspace`) is still the service-only internal key.
        if kind == KIND_TARASPACE && row.get::<String, _>("name") == BUILTIN_NAME {
            kind = KIND_INTERNAL.into();
        }
        let scopes: Vec<String> = row.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default();
        // Touch last use in the background; a slow update never blocks auth.
        let touch = key.clone();
        let pool = db.clone();
        tokio::spawn(async move {
            let _ = sqlx::query("UPDATE core.api_key SET last_used_at = now() WHERE token_hash = $1")
                .bind(touch)
                .execute(&pool)
                .await;
        });
        entries.good.insert(key, (user.clone(), kind.clone(), scopes.clone(), Instant::now()));
        Ok((user, kind, scopes))
    }

    fn forget(&self) {
        let mut entries = self.entries();
        entries.good.clear();
        entries.bad.clear();
    }
}

#[derive(Serialize)]
pub struct ApiKey {
    pub id: Uuid,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    /// `gateway`, `taraspace`, or `internal` (the hidden service key). Old `models`/`platform` read back aliased.
    pub kind: String,
    pub scopes: Vec<String>,
    /// The internal key: shown so its use is visible, never changed or revoked by the person.
    pub locked: bool,
}

#[derive(Serialize)]
pub struct NewApiKey {
    pub id: Uuid,
    pub name: String,
    pub prefix: String,
    /// Shown this once.
    pub key: String,
    pub kind: String,
    pub scopes: Vec<String>,
}

/// Every scope must be one Tara knows; a typo is refused rather than dropped, because no scopes means full access.
fn clean_scopes(scopes: &[String]) -> Result<Vec<String>> {
    let mut out = Vec::new();
    for scope in scopes {
        let scope = scope.trim().to_lowercase();
        let app = scope.strip_prefix(APPS_SCOPE_PREFIX);
        let known = ALL_GATEWAY_SCOPES.contains(&scope.as_str())
            || ALL_ORBIT_SCOPES.contains(&scope.as_str())
            || app.is_some_and(|app| !app.is_empty() && app.len() <= 32 && app.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
        if !known {
            return Err(bad(&format!("Unknown scope: {}", scope.chars().take(64).collect::<String>())));
        }
        out.push(scope);
    }
    out.sort();
    out.dedup();
    if out.len() > 64 {
        return Err(bad("A key holds at most 64 scopes"));
    }
    Ok(out)
}

pub async fn add_key(auth: &crate::Auth, account: Uuid, name: &str, kind: &str) -> Result<NewApiKey> {
    add_scoped_key(auth, account, name, kind, &[], None, None).await
}

pub async fn add_scoped_key(
    auth: &crate::Auth,
    account: Uuid,
    name: &str,
    kind: &str,
    scopes: &[String],
    expires_at: Option<String>,
    created_by: Option<Uuid>,
) -> Result<NewApiKey> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(bad("Give the key a name of 1 to 100 characters"));
    }
    if name.eq_ignore_ascii_case(BUILTIN_NAME) {
        return Err(bad("That name is kept for Taraspace's own key"));
    }
    // v2 names with old aliases for one release.
    let kind = match kind {
        "models" => KIND_GATEWAY,
        "platform" => KIND_TARASPACE,
        k if k == KIND_GATEWAY || k == KIND_TARASPACE => k,
        _ => return Err(bad("kind is gateway or taraspace")),
    };
    let scopes = if kind == KIND_TARASPACE {
        // A Taraspace key reaches everything already; its only scope lets it hand out Gateway keys.
        let mut out: Vec<String> = scopes.iter().map(|s| s.trim().to_lowercase()).collect();
        out.dedup();
        if out.iter().any(|s| s != crate::SCOPE_KEYS_GATEWAY) {
            return Err(bad("A Taraspace key holds only the taraspace.keys.gateway scope"));
        }
        out
    } else {
        clean_scopes(scopes)?
    };
    if created_by.is_some() && kind != KIND_GATEWAY {
        return Err(bad("A key may make Gateway keys only"));
    }
    let mut expires_at = expires_at;
    if let Some(parent) = created_by {
        // A key made by a key never outlives it.
        let limit: Option<Option<String>> =
            sqlx::query_scalar("SELECT expires_at::text FROM core.api_key WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL")
                .bind(parent)
                .bind(account)
                .fetch_optional(&auth.db)
                .await?;
        let Some(limit) = limit else {
            return Err(Error(StatusCode::UNAUTHORIZED, "This key was revoked".into()));
        };
        if let Some(limit) = limit {
            match &expires_at {
                None => expires_at = Some(limit),
                Some(at) => {
                    let within: Option<bool> = sqlx::query_scalar("SELECT $1::text::timestamptz <= $2::timestamptz")
                        .bind(at)
                        .bind(&limit)
                        .fetch_one(&auth.db)
                        .await
                        .map_err(|_| bad("expires_at must be a date and time with an offset, like 2027-01-31T00:00:00Z"))?;
                    if within != Some(true) {
                        return Err(bad("A key cannot make a key that outlives it"));
                    }
                }
            }
        }
    }
    if let Some(at) = &expires_at {
        let future: Option<bool> = sqlx::query_scalar("SELECT $1::text::timestamptz > now() + interval '1 minute'")
            .bind(at)
            .fetch_one(&auth.db)
            .await
            .map_err(|_| bad("expires_at must be a date and time with an offset, like 2027-01-31T00:00:00Z"))?;
        if future != Some(true) {
            return Err(bad("expires_at must be in the future"));
        }
    }
    let mut tx = auth.db.begin().await?;
    // Lock the account so parallel requests cannot pass the limit together.
    sqlx::query("SELECT id FROM core.account WHERE id = $1 FOR UPDATE")
        .bind(account)
        .execute(&mut *tx)
        .await?;
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND kind IN ('gateway','models')")
        .bind(account)
        .fetch_one(&mut *tx)
        .await?;
    let held_control: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND kind IN ('taraspace','platform') AND name <> 'Taraspace (built in)'",
    )
    .bind(account)
    .fetch_one(&mut *tx)
    .await?;
    if kind == KIND_GATEWAY && held >= MAX_KEYS {
        return Err(bad("You have 50 gateway keys already; revoke one first"));
    }
    if kind == KIND_TARASPACE && held_control >= MAX_TARASPACE_KEYS {
        return Err(bad("You have 5 Taraspace keys already; revoke one first"));
    }
    let secret = issue_secret(kind);
    let prefix = secret[..13.min(secret.len())].to_string();
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.api_key (id, account_id, name, prefix, token_hash, kind, scopes, expires_at, created_by_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9)")
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(&prefix)
        .bind(hash(&secret))
        .bind(kind)
        .bind(&scopes)
        .bind(expires_at)
        .bind(created_by)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    auth.keys.forget();
    Ok(NewApiKey {
        id,
        name: name.into(),
        prefix,
        key: secret,
        kind: kind.into(),
        scopes,
    })
}

pub async fn list_keys(auth: &crate::Auth, account: Uuid) -> Result<Vec<ApiKey>> {
    list_keys_made_by(auth, account, None).await
}

/// With `made_by`, only the keys that key made.
pub async fn list_keys_made_by(auth: &crate::Auth, account: Uuid, made_by: Option<Uuid>) -> Result<Vec<ApiKey>> {
    let rows = sqlx::query(
        "SELECT id, name, prefix, kind, COALESCE(scopes,'{}') AS scopes, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM core.api_key WHERE account_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR created_by_key = $2)
         ORDER BY (kind IN ('internal','taraspace') AND name = 'Taraspace (built in)') DESC, api_key.created_at DESC",
    )
    .bind(account)
    .bind(made_by)
    .fetch_all(&auth.db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| {
            let raw: String = row.get("kind");
            let kind = crate::normalize_kind(&raw).to_string();
            let internal = kind == KIND_INTERNAL || (raw == KIND_TARASPACE && row.get::<String, _>("name") == "Taraspace (built in)");
            ApiKey {
                id: row.get("id"),
                name: row.get("name"),
                // Nothing of the internal key's secret is shown, not even its start.
                prefix: if internal { String::new() } else { row.get("prefix") },
                created_at: row.get("created_at"),
                locked: internal,
                kind,
                scopes: row.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default(),
            }
        })
        .collect())
}

/// Revoked keys are kept, so old request records still point at something.
pub async fn revoke_key(auth: &crate::Auth, account: Uuid, id: Uuid) -> Result<()> {
    revoke_key_made_by(auth, account, id, None).await
}

/// With `made_by`, only a key that key made. Revoking a key also revokes every key it made, so a leaked key's
/// children die with it.
pub async fn revoke_key_made_by(auth: &crate::Auth, account: Uuid, id: Uuid, made_by: Option<Uuid>) -> Result<()> {
    let revoked = sqlx::query(
        "WITH gone AS (
           UPDATE core.api_key SET revoked_at = now()
           WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL AND kind NOT IN ('internal')
             AND NOT (kind = 'taraspace' AND name = 'Taraspace (built in)') AND ($3::uuid IS NULL OR created_by_key = $3)
           RETURNING id)
         , children AS (
           UPDATE core.api_key SET revoked_at = now()
           WHERE created_by_key IN (SELECT id FROM gone) AND account_id = $2 AND revoked_at IS NULL)
         SELECT count(*) FROM gone",
    )
    .bind(id)
    .bind(account)
    .bind(made_by)
    .fetch_one(&auth.db)
    .await
    .map(|row| row.get::<i64, _>(0) as u64)?;
    if revoked == 0 {
        return Err(Error(StatusCode::NOT_FOUND, "No such key".into()));
    }
    auth.keys.forget();
    Ok(())
}

// ---------- the built-in Taraspace key ----------

/// What seals the built-in keys and other secrets the core must read back: derived from `CORE_API_KEY`. If that
/// changes, sealed built-in keys no longer open and are simply replaced.
fn sealer() -> Result<aes_gcm::Aes256Gcm> {
    use aes_gcm::KeyInit;
    let secret = crate::service_secret().ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "CORE_API_KEY is not set".into()))?;
    let key = Sha256::digest(format!("tara-seal:{secret}").as_bytes());
    Ok(aes_gcm::Aes256Gcm::new_from_slice(&key).expect("32 bytes"))
}

/// Seals a secret the core keeps and must read back (the built-in key, a person's other-gateway key).
pub fn seal(text: &str) -> Result<Vec<u8>> {
    use aes_gcm::aead::{Aead, AeadCore, OsRng};
    let cipher = sealer()?;
    let nonce = aes_gcm::Aes256Gcm::generate_nonce(&mut OsRng);
    let mut out = nonce.to_vec();
    out.extend(
        cipher
            .encrypt(&nonce, text.as_bytes())
            .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "could not seal".into()))?,
    );
    Ok(out)
}

pub fn open(sealed: &[u8]) -> Result<String> {
    use aes_gcm::aead::Aead;
    let failed = || Error(StatusCode::INTERNAL_SERVER_ERROR, "could not open a sealed secret".into());
    if sealed.len() < 13 {
        return Err(failed());
    }
    let (nonce, body) = sealed.split_at(12);
    let plain = sealer()?.decrypt(aes_gcm::Nonce::from_slice(nonce), body).map_err(|_| failed())?;
    String::from_utf8(plain).map_err(|_| failed())
}

/// The person's internal service key, made the first time Taraspace needs it. Its secret never leaves the core.
/// Accepts the old `taraspace` built-in row for one release.
pub async fn builtin_key(auth: &crate::Auth, account: Uuid) -> Result<String> {
    let row = sqlx::query("SELECT id, sealed FROM core.api_key WHERE account_id = $1 AND kind IN ('internal','taraspace') AND name = 'Taraspace (built in)' AND revoked_at IS NULL")
        .bind(account)
        .fetch_optional(&auth.db)
        .await?;
    if let Some(row) = &row {
        if let Some(secret) = row.get::<Option<Vec<u8>>, _>("sealed").and_then(|sealed| open(&sealed).ok()) {
            return Ok(secret);
        }
        // Sealed with an old CORE_API_KEY: replace it.
        sqlx::query("UPDATE core.api_key SET revoked_at = now() WHERE id = $1")
            .bind(row.get::<Uuid, _>("id"))
            .execute(&auth.db)
            .await?;
        auth.keys.forget();
    }
    let secret = issue_secret(KIND_INTERNAL);
    let inserted = sqlx::query(
        "INSERT INTO core.api_key (id, account_id, name, prefix, token_hash, kind, sealed) VALUES ($1, $2, 'Taraspace (built in)', $3, $4, 'internal', $5)
         ON CONFLICT DO NOTHING",
    )
    .bind(Uuid::new_v4())
    .bind(account)
    .bind(&secret[..13.min(secret.len())])
    .bind(hash(&secret))
    .bind(seal(&secret)?)
    .execute(&auth.db)
    .await?
    .rows_affected();
    if inserted == 0 {
        // Another copy made it at the same moment.
        return Box::pin(builtin_key(auth, account)).await;
    }
    tracing::info!(%account, "built-in Taraspace key made");
    Ok(secret)
}

/// A key for one sandbox's own use: models and free apps only, ends with the sandbox (`expires_at`) or when it is
/// revoked, and may spend at most `cap` units in all. Its secret is given once and goes only into that machine.
pub async fn add_sandbox_key(auth: &crate::Auth, account: Uuid, sandbox: Uuid, expires_at: String, cap: i64) -> Result<NewApiKey> {
    if cap < 1 {
        return Err(bad("The most a sandbox key may spend must be at least 1"));
    }
    // Only models: a call to any other route is refused for this key.
    let scopes: Vec<String> = [
        crate::SCOPE_MODELS_LIST,
        crate::SCOPE_CHAT_CREATE,
        crate::SCOPE_EMBEDDINGS_CREATE,
        crate::SCOPE_IMAGES_CREATE,
    ]
    .iter()
    .map(|scope| scope.to_string())
    .collect();
    let name = format!("Sandbox {}", &sandbox.to_string()[..8]);
    let made = add_scoped_key(auth, account, &name, KIND_GATEWAY, &scopes, Some(expires_at), None).await?;
    sqlx::query("UPDATE core.api_key SET spend_cap = $2, sandbox_id = $3 WHERE id = $1")
        .bind(made.id)
        .bind(cap)
        .bind(sandbox)
        .execute(&auth.db)
        .await?;
    Ok(made)
}

/// Revokes every key made for a sandbox. Nothing is left over when it stops, pauses or is discarded.
pub async fn revoke_sandbox_keys(auth: &crate::Auth, sandbox: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.api_key SET revoked_at = now() WHERE sandbox_id = $1 AND revoked_at IS NULL")
        .bind(sandbox)
        .execute(&auth.db)
        .await?;
    auth.keys.forget();
    Ok(())
}

/// Holds `held` units against a key's cap, or refuses with 402 when that would pass it. A key with no cap is not held.
pub async fn reserve_spend(db: &PgPool, key: Uuid, held: i64) -> Result<()> {
    let taken = sqlx::query("UPDATE core.api_key SET spent = spent + $2 WHERE id = $1 AND (spend_cap IS NULL OR spent + $2 <= spend_cap)")
        .bind(key)
        .bind(held)
        .execute(db)
        .await?
        .rows_affected();
    if taken == 0 {
        return Err(Error(StatusCode::PAYMENT_REQUIRED, "This key has reached the most it may spend".into()));
    }
    Ok(())
}

/// After a call: the held units are given back and what was charged is counted instead (`charged` 0 for a refund).
pub async fn settle_spend(db: &PgPool, key: Uuid, held: i64, charged: i64) {
    if let Err(error) = sqlx::query("UPDATE core.api_key SET spent = greatest(0, spent - $2 + $3) WHERE id = $1")
        .bind(key)
        .bind(held)
        .bind(charged)
        .execute(db)
        .await
    {
        tracing::error!(%error, "could not settle a key's spend");
    }
}
