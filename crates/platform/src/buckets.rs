//! Object storage: private S3-compatible buckets (Amazon Lightsail object storage) sold as prepaid 30-day
//! terms paid with credits. Same billing life cycle as servers:
//!
//! - Creating a bucket charges one term up front; if AWS refuses it, the term is refunded.
//! - Auto-renew charges the next term when one ends. Without it, or without credits, the bucket is suspended
//!   (its access keys are deleted, the data stays) and deleted with its objects after `GRACE_DAYS`. Paying
//!   during the grace period reactivates it with a new key.
//! - Deleting early is allowed and not refunded.
//!
//! Buckets live in the `tara-customer-vps` AWS account. Each access key reaches only its own bucket. The
//! secret key is returned once (create, new key, reactivation) and never stored or logged.
use super::*;
use crate::lightsail::{AwsError, Lightsail};
use std::sync::OnceLock;

pub const REGION: &str = "ap-southeast-1";
pub const REGION_NAME: &str = "Singapore";
pub const TERM_DAYS: i32 = 30;
pub const GRACE_DAYS: i32 = 3;

pub struct Plan {
    pub id: &'static str,
    pub bundle_id: &'static str,
    pub storage_gb: u32,
    pub transfer_gb: u32,
    /// AWS list price in Singapore, USD cents per month (checked 2026-12-01 with `get-bucket-bundles`).
    pub aws_cents: i64,
}
/// Customer price = AWS price x 1.30 (as servers), in millicredits per term.
pub fn price_millicredits(p: &Plan) -> i64 {
    p.aws_cents * 13
}
pub const PLANS: [Plan; 3] = [
    Plan {
        id: "small",
        bundle_id: "small_1_0",
        storage_gb: 5,
        transfer_gb: 25,
        aws_cents: 100,
    },
    Plan {
        id: "medium",
        bundle_id: "medium_1_0",
        storage_gb: 100,
        transfer_gb: 250,
        aws_cents: 300,
    },
    Plan {
        id: "large",
        bundle_id: "large_1_0",
        storage_gb: 250,
        transfer_gb: 500,
        aws_cents: 500,
    },
];
fn max_per_user() -> i64 {
    std::env::var("BUCKET_MAX_PER_USER").ok().and_then(|v| v.parse().ok()).unwrap_or(3)
}

static LIGHTSAIL: OnceLock<Option<Lightsail>> = OnceLock::new();
fn lightsail() -> Option<&'static Lightsail> {
    LIGHTSAIL.get_or_init(|| Lightsail::from_env(REGION)).as_ref()
}

/// Turns the feature on when the Lightsail credentials are set and starts the renewal job.
pub fn init(a: &App) {
    if lightsail().is_none() {
        tracing::info!("buckets disabled: LIGHTSAIL_ACCESS_KEY_ID / LIGHTSAIL_SECRET_ACCESS_KEY not set");
        return;
    }
    let a = a.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(90)).await;
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            if let Err(e) = maintain(&a).await {
                tracing::error!(error=%e.1, "bucket maintenance failed");
            }
        }
    });
}
fn service() -> Result<&'static Lightsail> {
    lightsail().ok_or_else(unavailable)
}
fn unavailable() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Object storage is not available right now".into())
}
fn upstream(e: &AwsError) -> Error {
    tracing::warn!(code=%e.code, message=%e.message, "lightsail bucket call failed");
    Error(
        StatusCode::BAD_GATEWAY,
        "The storage provider did not accept the request. Try again shortly.".into(),
    )
}
fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "Bucket not found".into())
}

/// Display names: 1-40 printable characters. The AWS bucket name is ours (`tara-<16 hex>`), never the user's.
pub fn clean_name(s: &str) -> Result<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > 40 || s.chars().any(char::is_control) {
        return Err(bad("Name must be 1-40 characters"));
    }
    Ok(s.to_owned())
}
pub fn bucket_name(id: Uuid) -> String {
    format!("tara-{}", &id.simple().to_string()[..16])
}
pub fn endpoint() -> String {
    format!("https://s3.{REGION}.amazonaws.com")
}
/// What a client needs to connect. Only built right after AWS hands out a key.
fn credentials(bucket: &str, key_id: &str, secret: &str) -> Value {
    json!({
        "bucket": bucket,
        "endpoint": endpoint(),
        "region": REGION,
        "access_key_id": key_id,
        "secret_access_key": secret,
    })
}

const COLUMNS: &str = "id,name,plan,region,bucket_name,url,access_key_id,status,price_millicredits,auto_renew,terms_paid,expires_at::text AS expires,suspended_at::text AS suspended,error,created_at::text AS created,(suspended_at + make_interval(days=>3))::text AS delete_after";
fn row_json(r: &sqlx::postgres::PgRow) -> Value {
    let plan: String = r.get("plan");
    let p = PLANS.iter().find(|p| p.id == plan);
    json!({
        "id": r.get::<Uuid,_>("id"),
        "name": r.get::<String,_>("name"),
        "plan": plan,
        "storage_gb": p.map(|p| p.storage_gb),
        "transfer_gb": p.map(|p| p.transfer_gb),
        "region": r.get::<String,_>("region"),
        "bucket": r.get::<String,_>("bucket_name"),
        "endpoint": endpoint(),
        "url": r.get::<Option<String>,_>("url"),
        "access_key_id": r.get::<Option<String>,_>("access_key_id"),
        "status": r.get::<String,_>("status"),
        "price": r.get::<i64,_>("price_millicredits"),
        "auto_renew": r.get::<bool,_>("auto_renew"),
        "terms_paid": r.get::<i32,_>("terms_paid"),
        "expires": r.get::<String,_>("expires"),
        "suspended": r.get::<Option<String>,_>("suspended"),
        "delete_after": r.get::<Option<String>,_>("delete_after"),
        "error": r.get::<Option<String>,_>("error"),
        "created": r.get::<String,_>("created"),
    })
}
async fn owned(a: &App, u: &User, id: Uuid) -> Result<sqlx::postgres::PgRow> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM core.akm_buckets WHERE id=$1 AND user_id=$2 AND status<>'deleted'"
    ))
    .bind(id)
    .bind(u.id)
    .fetch_optional(&a.db)
    .await?
    .ok_or_else(not_found)
}

pub async fn info(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    auth(&a, &h, false).await?;
    Ok(Json(catalog()))
}
pub fn catalog() -> Value {
    json!({
        "available": lightsail().is_some(),
        "region": REGION,
        "region_name": REGION_NAME,
        "endpoint": endpoint(),
        "term_days": TERM_DAYS,
        "grace_days": GRACE_DAYS,
        "max_per_user": max_per_user(),
        "plans": PLANS.iter().map(|p| json!({
            "id": p.id,
            "storage_gb": p.storage_gb,
            "transfer_gb": p.transfer_gb,
            "price": price_millicredits(p),
        })).collect::<Vec<_>>(),
    })
}

async fn list(a: &App, u: &User) -> Result<Json<Value>> {
    let rows = sqlx::query(&format!("SELECT {COLUMNS} FROM core.akm_buckets WHERE user_id=$1 AND status<>'deleted' AND (status<>'failed' OR created_at>now()-interval '7 days') ORDER BY created_at DESC LIMIT 50"))
        .bind(u.id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(rows.iter().map(row_json).collect::<Vec<_>>())))
}

#[derive(Deserialize)]
pub struct CreateBody {
    name: String,
    plan: String,
    /// Retrying with the same key never charges twice. Optional for API callers.
    idempotency_key: Option<String>,
}
async fn create(a: App, u: User, b: CreateBody) -> Result<Json<Value>> {
    let ls = service()?;
    let name = clean_name(&b.name)?;
    let plan = PLANS
        .iter()
        .find(|p| p.id == b.plan)
        .ok_or_else(|| bad("plan must be small, medium or large"))?;
    let price = price_millicredits(plan);
    let key = match b.idempotency_key.as_deref().map(str::trim) {
        Some(k) if !k.is_empty() && k.len() <= 100 => k.to_owned(),
        Some(_) => return Err(bad("idempotency_key must be 1-100 characters")),
        None => Uuid::new_v4().to_string(),
    };
    let id = Uuid::new_v4();
    let bucket = bucket_name(id);
    let mut tx = a.db.begin().await?;
    // One purchase at a time per account, so the per-account limit cannot be raced.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 21))")
        .bind(u.id)
        .execute(&mut *tx)
        .await?;
    let (op, new) = crate::credits::spend(&mut tx, u.id, &u.role, &format!("bucket:create:{}:{key}", u.id), "bucket_term", -price).await?;
    if !new {
        let done = crate::credits::get_result(&mut tx, op).await?;
        tx.commit().await?;
        let prev = done
            .get("bucket")
            .and_then(Value::as_str)
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or_else(|| bad("This purchase is still being processed"))?;
        return Ok(Json(row_json(&owned(&a, &u, prev).await?)));
    }
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM core.akm_buckets WHERE user_id=$1 AND status IN ('provisioning','active','suspended','deleting')")
            .bind(u.id)
            .fetch_one(&mut *tx)
            .await?;
    if count >= max_per_user() {
        return Err(bad(&format!("You can have up to {} buckets. Delete one first.", max_per_user())));
    }
    sqlx::query("INSERT INTO core.akm_buckets(id,user_id,name,plan,bundle_id,region,bucket_name,status,price_millicredits,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'provisioning',$8,now()+make_interval(days=>$9::int))")
        .bind(id).bind(u.id).bind(&name).bind(plan.id).bind(plan.bundle_id)
        .bind(REGION).bind(&bucket).bind(price).bind(TERM_DAYS)
        .execute(&mut *tx).await?;
    crate::credits::set_result(&mut tx, op, &json!({"bucket": id, "amount": price})).await?;
    tx.commit().await?;

    let env = std::env::var("SERVERS_ENV").unwrap_or_else(|_| "production".into());
    let created = ls
        .create_bucket(
            &a.client,
            &bucket,
            plan.bundle_id,
            &[("tara-bucket", &id.to_string()), ("tara-user", &u.id.to_string()), ("tara-env", &env)],
        )
        .await;
    match created {
        Ok(b) => {
            sqlx::query("UPDATE core.akm_buckets SET status='active',url=$2 WHERE id=$1 AND status='provisioning'")
                .bind(id)
                .bind(b.get("url").and_then(Value::as_str))
                .execute(&a.db)
                .await?;
        }
        // A network error may still have created the bucket; the maintenance job settles it either way.
        Err(e) if e.code == "NetworkError" => {
            tracing::warn!(bucket=%id, "lightsail bucket create outcome unknown; maintenance will reconcile");
            return Ok(Json(row_json(&owned(&a, &u, id).await?)));
        }
        Err(e) => {
            fail_and_refund(&a, id, &e.code).await?;
            return Err(upstream(&e));
        }
    }
    let mut out = row_json(&owned(&a, &u, id).await?);
    // A brand-new bucket can take a moment before it accepts keys.
    for attempt in 0..4 {
        match issue_key(&a, ls, id, &bucket).await {
            Ok(c) => {
                out = row_json(&owned(&a, &u, id).await?);
                out["credentials"] = c;
                break;
            }
            Err(e) if attempt < 3 => {
                tracing::info!(bucket=%id, code=%e.code, "bucket key not ready; retrying");
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
            Err(e) => tracing::warn!(bucket=%id, code=%e.code, "bucket created without a key"),
        }
    }
    Ok(Json(out))
}

/// Creates a key for the bucket, records its id, and deletes every other key. Returns the credentials.
async fn issue_key(a: &App, ls: &Lightsail, id: Uuid, bucket: &str) -> std::result::Result<Value, AwsError> {
    let mut existing = ls.bucket_keys(&a.client, bucket).await?;
    // Lightsail allows two keys per bucket: make room first if needed.
    if existing.len() >= 2 {
        for k in existing.drain(..) {
            ls.delete_bucket_key(&a.client, bucket, &k).await?;
        }
    }
    let (key_id, secret) = ls.create_bucket_key(&a.client, bucket).await?;
    let _ = sqlx::query("UPDATE core.akm_buckets SET access_key_id=$2 WHERE id=$1")
        .bind(id)
        .bind(&key_id)
        .execute(&a.db)
        .await;
    for k in existing {
        if let Err(e) = ls.delete_bucket_key(&a.client, bucket, &k).await
            && !e.not_found()
        {
            tracing::warn!(bucket=%id, code=%e.code, "old bucket key not deleted");
        }
    }
    Ok(credentials(bucket, &key_id, &secret))
}

/// Deletes every key of a bucket (suspension). The data stays.
async fn revoke_keys(a: &App, ls: &Lightsail, bucket: &str) -> std::result::Result<(), AwsError> {
    for k in ls.bucket_keys(&a.client, bucket).await? {
        match ls.delete_bucket_key(&a.client, bucket, &k).await {
            Ok(()) => {}
            Err(e) if e.not_found() => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// Marks a bucket that never came up as failed and refunds its first term. Idempotent.
async fn fail_and_refund(a: &App, id: Uuid, reason: &str) -> Result<()> {
    let mut tx = a.db.begin().await?;
    let row = sqlx::query("SELECT b.user_id,b.price_millicredits,u.role FROM core.akm_buckets b JOIN core.akm_users u ON u.id=b.user_id WHERE b.id=$1 AND b.status='provisioning' FOR UPDATE OF b")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(row) = row else { return Ok(()) };
    crate::credits::spend(
        &mut tx,
        row.get("user_id"),
        &row.get::<String, _>("role"),
        &format!("bucket:refund:{id}"),
        "bucket_refund",
        row.get::<i64, _>("price_millicredits"),
    )
    .await?;
    sqlx::query("UPDATE core.akm_buckets SET status='failed',error=$2 WHERE id=$1")
        .bind(id)
        .bind(format!("Not created ({reason}); your credits were refunded"))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    tracing::warn!(bucket=%id, reason, "bucket creation failed; term refunded");
    Ok(())
}

async fn new_key(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let ls = service()?;
    let row = owned(a, u, id).await?;
    if row.get::<String, _>("status") != "active" {
        return Err(Error(StatusCode::CONFLICT, "Only an active bucket can get a new key".into()));
    }
    let bucket: String = row.get("bucket_name");
    let c = issue_key(a, ls, id, &bucket).await.map_err(|e| upstream(&e))?;
    let mut out = row_json(&owned(a, u, id).await?);
    out["credentials"] = c;
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct AutoRenew {
    enabled: bool,
}
async fn auto_renew(a: &App, u: &User, id: Uuid, enabled: bool) -> Result<Json<Value>> {
    owned(a, u, id).await?;
    sqlx::query("UPDATE core.akm_buckets SET auto_renew=$2 WHERE id=$1 AND user_id=$3")
        .bind(id)
        .bind(enabled)
        .bind(u.id)
        .execute(&a.db)
        .await?;
    Ok(Json(row_json(&owned(a, u, id).await?)))
}

/// Pays the next term now: reactivates a suspended bucket (with a new key), or extends one whose term ends
/// within 7 days.
async fn renew(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let ls = service()?;
    owned(a, u, id).await?;
    let reactivated = match charge_term(a, id, true).await? {
        Charged::Renewed { reactivated } => reactivated,
        Charged::NotDue => {
            return Err(bad("You can renew during the last 7 days of a term or while the bucket is suspended"));
        }
    };
    let row = owned(a, u, id).await?;
    let mut out = row_json(&row);
    if reactivated {
        match issue_key(a, ls, id, &row.get::<String, _>("bucket_name")).await {
            Ok(c) => {
                out = row_json(&owned(a, u, id).await?);
                out["credentials"] = c;
            }
            Err(e) => tracing::warn!(bucket=%id, code=%e.code, "key after renewal failed"),
        }
    }
    Ok(Json(out))
}

enum Charged {
    Renewed { reactivated: bool },
    NotDue,
}
/// Charges one more term for an active-and-due or suspended bucket. A 402 means the account cannot pay.
/// Each term has its own idempotency key, so it is never charged twice.
async fn charge_term(a: &App, id: Uuid, manual: bool) -> Result<Charged> {
    let mut tx = a.db.begin().await?;
    let row = sqlx::query("SELECT b.user_id,b.status,b.price_millicredits,b.terms_paid,u.role,(b.expires_at <= now() + CASE WHEN $2 THEN interval '7 days' ELSE interval '0' END) AS due FROM core.akm_buckets b JOIN core.akm_users u ON u.id=b.user_id WHERE b.id=$1 FOR UPDATE OF b")
        .bind(id)
        .bind(manual)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(not_found)?;
    let status: String = row.get("status");
    let suspended = status == "suspended";
    if !(suspended || status == "active" && row.get::<bool, _>("due")) {
        return Ok(Charged::NotDue);
    }
    let terms: i32 = row.get("terms_paid");
    crate::credits::spend(
        &mut tx,
        row.get("user_id"),
        &row.get::<String, _>("role"),
        &format!("bucket:term:{id}:{}", terms + 1),
        "bucket_term",
        -row.get::<i64, _>("price_millicredits"),
    )
    .await?;
    // A suspended bucket's new term starts now; an active one's continues from its current end.
    sqlx::query("UPDATE core.akm_buckets SET terms_paid=terms_paid+1,status='active',suspended_at=NULL,error=NULL,expires_at=CASE WHEN status='suspended' THEN now() ELSE expires_at END + make_interval(days=>$2::int) WHERE id=$1")
        .bind(id)
        .bind(TERM_DAYS)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Charged::Renewed { reactivated: suspended })
}

async fn remove(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let ls = service()?;
    let row = owned(a, u, id).await?;
    match row.get::<String, _>("status").as_str() {
        "failed" => {
            sqlx::query("UPDATE core.akm_buckets SET status='deleted',deleted_at=now() WHERE id=$1")
                .bind(id)
                .execute(&a.db)
                .await?;
        }
        "provisioning" => {
            return Err(Error(StatusCode::CONFLICT, "The bucket is still being created. Try again shortly.".into()));
        }
        _ => destroy(a, ls, id, &row.get::<String, _>("bucket_name")).await?,
    }
    Ok(Json(json!({"ok": true})))
}
/// Deletes the bucket and its objects at AWS and marks the row; a missing bucket counts as deleted.
async fn destroy(a: &App, ls: &Lightsail, id: Uuid, bucket: &str) -> Result<()> {
    sqlx::query("UPDATE core.akm_buckets SET status='deleting' WHERE id=$1")
        .bind(id)
        .execute(&a.db)
        .await?;
    match ls.delete_bucket(&a.client, bucket).await {
        Ok(()) => {}
        Err(e) if e.not_found() => {}
        Err(e) => return Err(upstream(&e)),
    }
    sqlx::query("UPDATE core.akm_buckets SET status='deleted',deleted_at=now(),access_key_id=NULL WHERE id=$1")
        .bind(id)
        .execute(&a.db)
        .await?;
    Ok(())
}

/// Every few minutes: settle unknown creates, renew or suspend expired buckets, delete buckets suspended past
/// the grace period.
async fn maintain(a: &App) -> Result<()> {
    let ls = service()?;
    let mut lock = a.db.begin().await?;
    let mine: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(714702903221)")
        .fetch_one(&mut *lock)
        .await?;
    if !mine {
        return Ok(());
    }
    let pending = sqlx::query("SELECT id,bucket_name,(created_at < now()-interval '15 minutes') AS stale FROM core.akm_buckets WHERE status='provisioning'")
        .fetch_all(&a.db)
        .await?;
    if !pending.is_empty() {
        match ls.buckets(&a.client).await {
            Ok(all) => {
                let by_name: HashMap<&str, &Value> = all.iter().filter_map(|b| Some((b.get("name")?.as_str()?, b))).collect();
                for r in pending {
                    let id: Uuid = r.get("id");
                    match by_name.get(r.get::<String, _>("bucket_name").as_str()) {
                        Some(b) => {
                            sqlx::query("UPDATE core.akm_buckets SET status='active',url=$2,error='Created without a key: make a new key' WHERE id=$1 AND status='provisioning'")
                                .bind(id)
                                .bind(b.get("url").and_then(Value::as_str))
                                .execute(&a.db)
                                .await?;
                        }
                        None if r.get::<bool, _>("stale") => fail_and_refund(a, id, "bucket not created").await?,
                        None => {}
                    }
                }
            }
            Err(e) => tracing::warn!(code=%e.code, "lightsail bucket list failed"),
        }
    }
    // Terms that ended, and suspended buckets whose owner has auto-renew on (they may have topped up).
    let due = sqlx::query(
        "SELECT id,bucket_name,status,auto_renew FROM core.akm_buckets WHERE (status='active' AND expires_at<=now()) OR (status='suspended' AND auto_renew)",
    )
    .fetch_all(&a.db)
    .await?;
    for r in due {
        let id: Uuid = r.get("id");
        let status: String = r.get("status");
        let bucket: String = r.get("bucket_name");
        let renewed = if r.get::<bool, _>("auto_renew") {
            match charge_term(a, id, false).await {
                Ok(Charged::Renewed { reactivated }) => {
                    if reactivated {
                        // The old keys were deleted; the owner makes a new one from the dashboard or API.
                        let _ = sqlx::query("UPDATE core.akm_buckets SET error='Reactivated: make a new key' WHERE id=$1")
                            .bind(id)
                            .execute(&a.db)
                            .await;
                    }
                    tracing::info!(bucket=%id, "bucket renewed");
                    true
                }
                Ok(Charged::NotDue) => true,
                Err(Error(StatusCode::PAYMENT_REQUIRED, _)) => false,
                Err(e) => {
                    tracing::error!(bucket=%id, error=%e.1, "bucket renewal failed");
                    continue;
                }
            }
        } else {
            false
        };
        if !renewed && status == "active" {
            if let Err(e) = revoke_keys(a, ls, &bucket).await
                && !e.not_found()
            {
                tracing::warn!(bucket=%id, code=%e.code, "suspend key revoke failed; will retry");
                continue;
            }
            sqlx::query("UPDATE core.akm_buckets SET status='suspended',suspended_at=now(),access_key_id=NULL WHERE id=$1 AND status='active'")
                .bind(id)
                .execute(&a.db)
                .await?;
            tracing::info!(bucket=%id, "bucket suspended: term ended without payment");
        }
    }
    let expired = sqlx::query(
        "SELECT id,bucket_name FROM core.akm_buckets WHERE (status='suspended' AND suspended_at <= now()-make_interval(days=>$1::int)) OR status='deleting'",
    )
    .bind(GRACE_DAYS)
    .fetch_all(&a.db)
    .await?;
    for r in expired {
        let id: Uuid = r.get("id");
        if let Err(e) = destroy(a, ls, id, &r.get::<String, _>("bucket_name")).await {
            tracing::warn!(bucket=%id, error=%e.1, "bucket delete failed; will retry");
        } else {
            tracing::info!(bucket=%id, "bucket deleted after grace period");
        }
    }
    lock.commit().await?;
    Ok(())
}

fn parse_id(id: &str) -> Result<Uuid> {
    Uuid::parse_str(id).map_err(|_| not_found())
}

pub async fn dash_create(State(a): State<App>, h: HeaderMap, Json(b): Json<CreateBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    create(a, u, b).await
}

pub async fn dash_list(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    list(&a, &u).await
}

pub async fn dash_get(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    Ok(Json(row_json(&owned(&a, &u, parse_id(&id)?).await?)))
}

pub async fn dash_remove(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    remove(&a, &u, parse_id(&id)?).await
}

pub async fn dash_key(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    new_key(&a, &u, parse_id(&id)?).await
}

pub async fn dash_renew(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    renew(&a, &u, parse_id(&id)?).await
}

pub async fn dash_auto_renew(State(a): State<App>, h: HeaderMap, Path(id): Path<String>, Json(b): Json<AutoRenew>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    auto_renew(&a, &u, parse_id(&id)?, b.enabled).await
}
