//! Databases: managed Postgres created on demand through a database provider and billed from credits for
//! what it actually uses.
//!
//! Tara resells Neon here (provider `neon`): each customer database is one Neon project in a separate
//! Neon organization (`NEON_CUSTOMER_ORG_ID`, never the one that holds Tara's own database). Neon computes
//! sleep after 5 idle minutes, so an idle database costs only its storage.
//!
//! Billing: every 15 minutes a job reads each project's hourly usage from Neon's consumption API and charges
//! compute (CU-seconds), storage and restore history at Neon's price x 1.15, idempotently per window. Usage
//! is billed after the fact, so a database is suspended (connections refused) while its owner's balance is
//! below a few hours of its maximum compute, re-enabled when they top up, and deleted after
//! `GRACE_DAYS` suspended. Each size caps compute (max CU) and storage (a Neon quota), which bounds the
//! cost of one billing window. Public transfer is capped at Neon's included 100 GB per project.
//! Passwords are never stored or logged: the connection string is shown once, and again after a reset.
use super::*;

const MARKUP_PERCENT: i128 = 115;
/// Neon Launch/Agent list prices in nano-USD (neon.com/pricing, checked 2026-12-01): $0.106 per CU-hour,
/// $0.35 per GB-month of storage, $0.20 per GB-month of restore history.
const CU_HOUR_NANOUSD: i128 = 106_000_000;
const STORAGE_GB_MONTH_NANOUSD: i128 = 350_000_000;
const RESTORE_GB_MONTH_NANOUSD: i128 = 200_000_000;
/// Neon includes 100 GB of public transfer per project; the quota stops there so transfer is never billed.
const TRANSFER_QUOTA_BYTES: i64 = 100_000_000_000;
const GRACE_DAYS: i64 = 7;
const REGION: &str = "aws-ap-southeast-1";
const REGION_NAME: &str = "Singapore";
const PG_VERSION: i64 = 17;
const METRICS: &str = "compute_unit_seconds,root_branch_bytes_month,child_branch_bytes_month,instant_restore_bytes_month";

pub struct Size {
    pub id: &'static str,
    name: &'static str,
    pub max_cu_milli: i64,
    pub storage_gb: i64,
}
pub const SIZES: [Size; 3] = [
    Size {
        id: "small",
        name: "Small",
        max_cu_milli: 250,
        storage_gb: 1,
    },
    Size {
        id: "medium",
        name: "Medium",
        max_cu_milli: 1000,
        storage_gb: 5,
    },
    Size {
        id: "large",
        name: "Large",
        max_cu_milli: 2000,
        storage_gb: 10,
    },
];

/// Customer price in nanocredits (1 credit = 1 USD) for one window of usage.
pub fn cost_nanocredits(cu_seconds: f64, storage_byte_months: f64, restore_byte_months: f64) -> i128 {
    let up = |v: f64| v.max(0.0).ceil() as i128;
    let compute = up(cu_seconds) * CU_HOUR_NANOUSD * MARKUP_PERCENT / (100 * 3600);
    let storage = up(storage_byte_months) * STORAGE_GB_MONTH_NANOUSD * MARKUP_PERCENT / (100 * 1_000_000_000);
    let restore = up(restore_byte_months) * RESTORE_GB_MONTH_NANOUSD * MARKUP_PERCENT / (100 * 1_000_000_000);
    compute + storage + restore
}
/// Most a size can spend on compute in one hour, in millicredits (rounded up).
pub fn max_hourly_millicredits(max_cu_milli: i64) -> i64 {
    let nano = max_cu_milli as i128 * CU_HOUR_NANOUSD * MARKUP_PERCENT / 100 / 1000;
    ((nano + 999_999) / 1_000_000) as i64
}
/// Balance a database needs to be created and to keep running: three hours of its maximum compute (usage is
/// billed up to about two hours late), and at least 0.1 credit.
pub fn keep_running_millicredits(max_cu_milli: i64) -> i64 {
    (3 * max_hourly_millicredits(max_cu_milli)).max(100)
}
fn storage_gb_month_millicredits() -> i64 {
    (STORAGE_GB_MONTH_NANOUSD * MARKUP_PERCENT / 100 / 1_000_000) as i64
}

/// Point-in-time restore history: one day by default. Neon's Free plan allows at most 6 hours, so a Free test
/// org needs `NEON_HISTORY_SECONDS=21600`. (Computes sleep after Neon's default 5 idle minutes; Free cannot change it.)
fn history_seconds() -> i64 {
    std::env::var("NEON_HISTORY_SECONDS").ok().and_then(|v| v.parse().ok()).unwrap_or(86_400)
}
fn max_per_user() -> i64 {
    std::env::var("DATABASE_MAX_PER_USER").ok().and_then(|v| v.parse().ok()).unwrap_or(3)
}

struct Neon {
    base: String,
    key: String,
    org: String,
}
impl Neon {
    fn from_env() -> Option<Self> {
        let get = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        Some(Self {
            key: get("NEON_CUSTOMER_API_KEY")?,
            org: get("NEON_CUSTOMER_ORG_ID")?,
            base: get("NEON_API_URL").unwrap_or_else(|| "https://console.neon.tech/api/v2".into()),
        })
    }
    /// One Neon API call. Err(HTTP status, 0 = no answer).
    async fn call(&self, c: &reqwest::Client, method: reqwest::Method, path: &str, body: Option<Value>) -> std::result::Result<Value, u16> {
        let mut r = c
            .request(method, format!("{}{path}", self.base.trim_end_matches('/')))
            .bearer_auth(&self.key)
            .header("accept", "application/json")
            .timeout(Duration::from_secs(60));
        if let Some(b) = body {
            r = r.json(&b);
        }
        let r = r.send().await.map_err(|_| 0u16)?;
        let status = r.status();
        if !status.is_success() {
            return Err(status.as_u16());
        }
        Ok(r.json::<Value>().await.unwrap_or(Value::Null))
    }
}

fn unavailable() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Databases are not available right now".into())
}
fn not_found() -> Error {
    Error(StatusCode::NOT_FOUND, "Database not found".into())
}

/// Starts the billing and balance job.
pub fn init(a: &App) {
    let a = a.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(15 * 60));
        loop {
            tick.tick().await;
            if let Err(e) = maintain(&a).await {
                tracing::error!(error=%e.1, "database maintenance failed");
            }
        }
    });
}

async fn maintain(a: &App) -> Result<()> {
    let Some(neon) = Neon::from_env() else {
        return Ok(());
    };
    bill(a, &neon).await?;
    enforce_balance(a, &neon).await?;
    // A crash between the insert and Neon's answer leaves a row "creating".
    sqlx::query("UPDATE core.akm_databases SET status='failed', error='The database was not created' WHERE status='creating' AND created_at < now() - interval '15 minutes'")
        .execute(&a.db)
        .await?;
    Ok(())
}

fn owner(r: &sqlx::postgres::PgRow) -> User {
    User {
        id: r.get("user_id"),
        email: r.get("email"),
        role: r.get("role"),
    }
}

/// Charges the usage Neon reported since each database's `billed_through`, up to the last complete hour
/// that is at least 30 minutes old (Neon's data lags about 15 minutes).
async fn bill(a: &App, neon: &Neon) -> Result<()> {
    let until: String =
        sqlx::query_scalar("SELECT to_char(date_trunc('hour', now() - interval '30 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:00:00\"Z\"')")
            .fetch_one(&a.db)
            .await?;
    let rows = sqlx::query("SELECT d.id,d.user_id,d.provider_project_id,d.remainder_nanocredits,to_char(greatest(d.billed_through, date_trunc('hour', now()) - interval '160 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:00:00\"Z\"') AS since,u.email,u.role FROM core.akm_databases d JOIN core.akm_users u ON u.id=d.user_id WHERE d.provider='neon' AND d.provider_project_id IS NOT NULL AND (d.status IN ('active','suspended') OR (d.status='deleted' AND d.deleted_at > now() - interval '6 hours')) AND d.billed_through < date_trunc('hour', now() - interval '30 minutes') ORDER BY d.billed_through LIMIT 500")
        .fetch_all(&a.db)
        .await?;
    for chunk in rows.chunks(100) {
        let since = chunk.iter().map(|r| r.get::<String, _>("since")).min().unwrap_or_default();
        if since >= until {
            continue;
        }
        let ids: Vec<String> = chunk.iter().map(|r| r.get::<String, _>("provider_project_id")).collect();
        let Some(usage) = consumption(a, neon, &since, &until, &ids).await else {
            continue;
        };
        for r in chunk {
            let id: Uuid = r.get("id");
            let project: String = r.get("provider_project_id");
            let row_since: String = r.get("since");
            let (cu, storage, restore) = usage
                .get(&project)
                .map(|buckets| {
                    buckets
                        .iter()
                        .filter(|b| b.start >= row_since && b.end <= until)
                        .fold((0.0, 0.0, 0.0), |t, b| (t.0 + b.cu_seconds, t.1 + b.storage, t.2 + b.restore))
                })
                .unwrap_or_default();
            let carried: i64 = r.get("remainder_nanocredits");
            let total = carried as i128 + cost_nanocredits(cu, storage, restore);
            let charge = (total / 1_000_000) as i64;
            let remainder = (total % 1_000_000) as i64;
            // Advance the window first: if the charge below fails, usage is under-billed, never billed twice.
            let moved = sqlx::query(
                "UPDATE core.akm_databases SET billed_through=$2::timestamptz, remainder_nanocredits=$3 WHERE id=$1 AND billed_through < $2::timestamptz",
            )
            .bind(id)
            .bind(&until)
            .bind(remainder)
            .execute(&a.db)
            .await?
            .rows_affected();
            if moved != 1 || charge == 0 {
                continue;
            }
            let taken = credits::charge_usage(a, &owner(r), &format!("db:{id}:{until}"), "database_usage", charge).await?;
            sqlx::query("UPDATE core.akm_databases SET charged_millicredits=charged_millicredits+$2 WHERE id=$1")
                .bind(id)
                .bind(taken)
                .execute(&a.db)
                .await?;
            if taken < charge {
                tracing::warn!(database=%id, owed = charge - taken, "database usage exceeded the balance");
            }
        }
    }
    Ok(())
}

struct Bucket {
    start: String,
    end: String,
    cu_seconds: f64,
    storage: f64,
    restore: f64,
}
/// Hourly usage per Neon project id, or None if Neon did not answer (the window is retried next tick).
async fn consumption(a: &App, neon: &Neon, from: &str, to: &str, ids: &[String]) -> Option<HashMap<String, Vec<Bucket>>> {
    let mut out: HashMap<String, Vec<Bucket>> = HashMap::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut path = format!(
            "/consumption_history/v2/projects?from={from}&to={to}&granularity=hourly&org_id={}&metrics={METRICS}&project_ids={}&limit=100",
            neon.org,
            ids.join(",")
        );
        if let Some(c) = &cursor {
            path.push_str(&format!("&cursor={c}"));
        }
        let v = match neon.call(&a.client, reqwest::Method::GET, &path, None).await {
            Ok(v) => v,
            Err(status) => {
                tracing::warn!(status, "neon consumption query failed");
                return None;
            }
        };
        let projects = v["projects"].as_array().cloned().unwrap_or_default();
        for p in &projects {
            let Some(id) = p["project_id"].as_str() else {
                continue;
            };
            let list = out.entry(id.to_owned()).or_default();
            for period in p["periods"].as_array().into_iter().flatten() {
                for c in period["consumption"].as_array().into_iter().flatten() {
                    let metric = |name: &str| {
                        c["metrics"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter(|m| m["metric_name"] == name)
                            .filter_map(|m| m["value"].as_f64())
                            .sum::<f64>()
                    };
                    list.push(Bucket {
                        start: c["timeframe_start"].as_str().unwrap_or_default().to_owned(),
                        end: c["timeframe_end"].as_str().unwrap_or_default().to_owned(),
                        cu_seconds: metric("compute_unit_seconds"),
                        storage: metric("root_branch_bytes_month") + metric("child_branch_bytes_month"),
                        restore: metric("instant_restore_bytes_month"),
                    });
                }
            }
        }
        match v["pagination"]["cursor"].as_str() {
            Some(c) if !projects.is_empty() && cursor.as_deref() != Some(c) => cursor = Some(c.to_owned()),
            _ => return Some(out),
        }
    }
}

/// Suspends databases whose owner cannot cover a few hours of compute, re-enables them after a top-up and
/// deletes those suspended for longer than the grace period.
async fn enforce_balance(a: &App, neon: &Neon) -> Result<()> {
    let rows = sqlx::query("SELECT d.id,d.status,d.provider_project_id,d.provider_endpoint_id,d.max_cu_milli,(d.suspended_at < now() - make_interval(days => $1::int)) AS expired,coalesce(CASE WHEN u.role IN ('distributor','admin') THEN w.personal_available ELSE w.available END,0) AS spendable FROM core.akm_databases d JOIN core.akm_users u ON u.id=d.user_id LEFT JOIN core.akm_wallets w ON w.user_id=d.user_id WHERE d.provider='neon' AND d.status IN ('active','suspended') AND d.provider_project_id IS NOT NULL")
        .bind(GRACE_DAYS as i32)
        .fetch_all(&a.db)
        .await?;
    for r in rows {
        let id: Uuid = r.get("id");
        let status: String = r.get("status");
        let project: String = r.get("provider_project_id");
        let endpoint: Option<String> = r.get("provider_endpoint_id");
        let enough = r.get::<i64, _>("spendable") >= keep_running_millicredits(r.get::<i32, _>("max_cu_milli") as i64);
        if status == "active" && !enough {
            if let Some(ep) = &endpoint
                && set_disabled(a, neon, &project, ep, true).await
            {
                sqlx::query("UPDATE core.akm_databases SET status='suspended', suspended_at=now(), error='Suspended: not enough credits' WHERE id=$1 AND status='active'")
                    .bind(id)
                    .execute(&a.db)
                    .await?;
            }
        } else if status == "suspended" && enough {
            if let Some(ep) = &endpoint
                && set_disabled(a, neon, &project, ep, false).await
            {
                sqlx::query("UPDATE core.akm_databases SET status='active', suspended_at=NULL, error=NULL WHERE id=$1 AND status='suspended'")
                    .bind(id)
                    .execute(&a.db)
                    .await?;
            }
        } else if status == "suspended" && r.get::<Option<bool>, _>("expired") == Some(true) {
            destroy(a, neon, id, &project).await?;
        }
    }
    Ok(())
}

async fn set_disabled(a: &App, neon: &Neon, project: &str, endpoint: &str, disabled: bool) -> bool {
    let r = neon
        .call(
            &a.client,
            reqwest::Method::PATCH,
            &format!("/projects/{project}/endpoints/{endpoint}"),
            Some(json!({"endpoint": {"disabled": disabled}})),
        )
        .await;
    if let Err(status) = r {
        tracing::warn!(status, disabled, "neon endpoint update failed");
    }
    r.is_ok()
}

/// Deletes the Neon project (Neon keeps it recoverable for 7 days) and marks the row deleted. Usage up to
/// the deletion is still billed by the next runs of `bill`.
async fn destroy(a: &App, neon: &Neon, id: Uuid, project: &str) -> Result<()> {
    match neon.call(&a.client, reqwest::Method::DELETE, &format!("/projects/{project}"), None).await {
        Ok(_) | Err(404) => {}
        Err(status) => {
            tracing::warn!(status, "neon project delete failed");
            return Err(Error(StatusCode::BAD_GATEWAY, "The provider did not delete the database. Try again.".into()));
        }
    }
    sqlx::query("UPDATE core.akm_databases SET status='deleted', deleted_at=now() WHERE id=$1 AND status<>'deleted'")
        .bind(id)
        .execute(&a.db)
        .await?;
    Ok(())
}

const COLUMNS: &str = "id,provider,name,size,region,pg_version,max_cu_milli,storage_limit_gb,host,pooler_host,role_name,database_name,status,error,charged_millicredits,created_at::text AS created,suspended_at::text AS suspended,deleted_at::text AS deleted,(suspended_at + make_interval(days => 7))::text AS delete_after";
fn row_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<Uuid, _>("id"),
        "provider": r.get::<String, _>("provider"),
        "name": r.get::<String, _>("name"),
        "size": r.get::<String, _>("size"),
        "region": r.get::<String, _>("region"),
        "pg_version": r.get::<i32, _>("pg_version"),
        "max_cu": r.get::<i32, _>("max_cu_milli") as f64 / 1000.0,
        "storage_limit_gb": r.get::<i32, _>("storage_limit_gb"),
        "host": r.get::<Option<String>, _>("host"),
        "pooler_host": r.get::<Option<String>, _>("pooler_host"),
        "role": r.get::<Option<String>, _>("role_name"),
        "database": r.get::<Option<String>, _>("database_name"),
        "status": r.get::<String, _>("status"),
        "error": r.get::<Option<String>, _>("error"),
        "charged_millicredits": r.get::<i64, _>("charged_millicredits"),
        "created_at": r.get::<Option<String>, _>("created"),
        "suspended_at": r.get::<Option<String>, _>("suspended"),
        "deleted_at": r.get::<Option<String>, _>("deleted"),
        "delete_after": r.get::<Option<String>, _>("delete_after"),
    })
}

/// Percent-encodes a URL userinfo part (Neon passwords are alphanumeric, but do not rely on it).
fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
pub fn connection_strings(role: &str, password: &str, host: &str, pooler: Option<&str>, db: &str) -> Value {
    let uri = |h: &str| format!("postgresql://{}:{}@{h}/{db}?sslmode=require", encode(role), encode(password));
    json!({"direct": uri(host), "pooled": pooler.map(uri)})
}

async fn spendable(a: &App, u: &User) -> Result<i64> {
    let column = if u.role == "distributor" || u.role == "admin" {
        "personal_available"
    } else {
        "available"
    };
    Ok(
        sqlx::query_scalar::<_, Option<i64>>(&format!("SELECT {column} FROM core.akm_wallets WHERE user_id=$1"))
            .bind(u.id)
            .fetch_optional(&a.db)
            .await?
            .flatten()
            .unwrap_or(0),
    )
}

#[derive(Deserialize)]
pub struct CreateBody {
    name: Option<String>,
    size: Option<String>,
    provider: Option<String>,
}

async fn create(a: App, u: User, body: CreateBody, source: &'static str) -> Result<Json<Value>> {
    if body.provider.as_deref().is_some_and(|p| p != "neon") {
        return Err(bad("Unknown database provider. Use: neon"));
    }
    let name = body.name.unwrap_or_else(|| "my-database".into()).trim().to_owned();
    if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(bad("name must be 1-40 letters, digits, - or _"));
    }
    let size_id = body.size.as_deref().unwrap_or("small");
    let size = SIZES
        .iter()
        .find(|s| s.id == size_id)
        .ok_or_else(|| bad(&format!("Unknown size. Use one of: {}", SIZES.map(|s| s.id).join(", "))))?;
    let neon = Neon::from_env().ok_or_else(unavailable)?;
    let live: i64 = sqlx::query_scalar("SELECT count(*) FROM core.akm_databases WHERE user_id=$1 AND status IN ('creating','active','suspended')")
        .bind(u.id)
        .fetch_one(&a.db)
        .await?;
    if live >= max_per_user() {
        return Err(Error(
            StatusCode::TOO_MANY_REQUESTS,
            format!("You can have {} databases. Delete one first.", max_per_user()),
        ));
    }
    let need = keep_running_millicredits(size.max_cu_milli);
    if spendable(&a, &u).await? < need {
        return Err(Error(
            StatusCode::PAYMENT_REQUIRED,
            format!("A {} database needs at least {:.3} credits in your balance.", size.name, need as f64 / 1000.0),
        ));
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.akm_databases(id,user_id,provider,name,size,region,pg_version,max_cu_milli,storage_limit_gb,status,source) VALUES($1,$2,'neon',$3,$4,$5,$6,$7,$8,'creating',$9)")
        .bind(id).bind(u.id).bind(&name).bind(size.id).bind(REGION).bind(PG_VERSION as i32)
        .bind(size.max_cu_milli as i32).bind(size.storage_gb as i32).bind(source)
        .execute(&a.db).await?;
    let started = Instant::now();
    let cu = size.max_cu_milli as f64 / 1000.0;
    let created = neon
        .call(
            &a.client,
            reqwest::Method::POST,
            "/projects",
            Some(json!({"project": {
                "name": format!("tara-{}", &id.simple().to_string()[..12]),
                "region_id": REGION,
                "pg_version": PG_VERSION,
                "org_id": neon.org,
                "history_retention_seconds": history_seconds(),
                "default_endpoint_settings": {
                    "autoscaling_limit_min_cu": 0.25,
                    "autoscaling_limit_max_cu": cu,
                },
                "settings": {"quota": {
                    "logical_size_bytes": size.storage_gb * 1_000_000_000,
                    "data_transfer_bytes": TRANSFER_QUOTA_BYTES,
                }},
            }})),
        )
        .await;
    let v = match created {
        Ok(v) => v,
        Err(status) => {
            sqlx::query("UPDATE core.akm_databases SET status='failed', error='The provider refused to create the database' WHERE id=$1")
                .bind(id)
                .execute(&a.db)
                .await?;
            record(id, if status == 0 { 502 } else { status }, started, source);
            return Err(Error(
                StatusCode::BAD_GATEWAY,
                "The database provider did not create the database. You were not charged.".into(),
            ));
        }
    };
    let project = v["project"]["id"].as_str().map(str::to_owned);
    let params = &v["connection_uris"][0]["connection_parameters"];
    let parsed = (|| {
        Some((
            v["branch"]["id"].as_str()?.to_owned(),
            v["endpoints"][0]["id"].as_str()?.to_owned(),
            params["host"].as_str().or(v["endpoints"][0]["host"].as_str())?.to_owned(),
            params["pooler_host"].as_str().map(str::to_owned),
            params["role"].as_str()?.to_owned(),
            params["password"].as_str()?.to_owned(),
            params["database"].as_str()?.to_owned(),
        ))
    })();
    let (Some(project), Some((branch, endpoint, host, pooler, role, password, database))) = (project.clone(), parsed) else {
        if let Some(p) = &project {
            let _ = neon.call(&a.client, reqwest::Method::DELETE, &format!("/projects/{p}"), None).await;
        }
        sqlx::query("UPDATE core.akm_databases SET status='failed', error='Unexpected answer from the provider' WHERE id=$1")
            .bind(id)
            .execute(&a.db)
            .await?;
        record(id, 502, started, source);
        return Err(Error(
            StatusCode::BAD_GATEWAY,
            "The database provider gave an unexpected answer. You were not charged.".into(),
        ));
    };
    let row = sqlx::query(&format!("UPDATE core.akm_databases SET status='active', provider_project_id=$2, provider_branch_id=$3, provider_endpoint_id=$4, host=$5, pooler_host=$6, role_name=$7, database_name=$8, billed_through=date_trunc('hour', now()) WHERE id=$1 AND status='creating' RETURNING {COLUMNS}"))
        .bind(id).bind(&project).bind(&branch).bind(&endpoint).bind(&host).bind(&pooler).bind(&role).bind(&database)
        .fetch_optional(&a.db)
        .await?;
    let Some(row) = row else {
        let _ = neon.call(&a.client, reqwest::Method::DELETE, &format!("/projects/{project}"), None).await;
        return Err(Error(StatusCode::BAD_GATEWAY, "The database was not created. Try again.".into()));
    };
    record(id, 200, started, source);
    let mut out = row_json(&row);
    out["connection"] = connection_strings(&role, &password, &host, pooler.as_deref(), &database);
    Ok(Json(out))
}

/// Request log entry: metadata only, no cost (usage is billed hourly).
fn record(id: Uuid, status: u16, started: Instant, source: &str) {
    let elapsed = started.elapsed().as_millis() as i64;
    observe::call(id, "database", status, elapsed, source);
}

async fn list(a: &App, u: &User) -> Result<Json<Value>> {
    let rows = sqlx::query(&format!("SELECT {COLUMNS} FROM core.akm_databases WHERE user_id=$1 AND (status IN ('creating','active','suspended') OR created_at > now() - interval '7 days') ORDER BY created_at DESC LIMIT 50"))
        .bind(u.id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(rows.iter().map(row_json).collect::<Vec<_>>())))
}

async fn owned(a: &App, u: &User, id: Uuid) -> Result<sqlx::postgres::PgRow> {
    sqlx::query(&format!(
        "SELECT {COLUMNS},provider_project_id,provider_branch_id FROM core.akm_databases WHERE id=$1 AND user_id=$2"
    ))
    .bind(id)
    .bind(u.id)
    .fetch_optional(&a.db)
    .await?
    .ok_or_else(not_found)
}

async fn get_one(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    Ok(Json(row_json(&owned(a, u, id).await?)))
}

async fn remove(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let row = owned(a, u, id).await?;
    let status: String = row.get("status");
    if status == "deleted" || status == "failed" {
        return Ok(Json(row_json(&row)));
    }
    let neon = Neon::from_env().ok_or_else(unavailable)?;
    match row.get::<Option<String>, _>("provider_project_id") {
        Some(project) => destroy(a, &neon, id, &project).await?,
        None => {
            return Err(Error(StatusCode::CONFLICT, "The database is still being created. Try again shortly.".into()));
        }
    }
    get_one(a, u, id).await
}

async fn reset_password(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let row = owned(a, u, id).await?;
    if row.get::<String, _>("status") != "active" {
        return Err(Error(StatusCode::CONFLICT, "Only an active database can reset its password".into()));
    }
    let neon = Neon::from_env().ok_or_else(unavailable)?;
    let (Some(project), Some(branch), Some(role), Some(host), Some(db)) = (
        row.get::<Option<String>, _>("provider_project_id"),
        row.get::<Option<String>, _>("provider_branch_id"),
        row.get::<Option<String>, _>("role_name"),
        row.get::<Option<String>, _>("host"),
        row.get::<Option<String>, _>("database_name"),
    ) else {
        return Err(Error(StatusCode::CONFLICT, "The database is not ready".into()));
    };
    let v = neon
        .call(
            &a.client,
            reqwest::Method::POST,
            &format!("/projects/{project}/branches/{branch}/roles/{role}/reset_password"),
            None,
        )
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The provider did not reset the password. Try again.".into()))?;
    let password = v["role"]["password"]
        .as_str()
        .ok_or_else(|| Error(StatusCode::BAD_GATEWAY, "The provider returned no password".into()))?;
    let mut out = row_json(&row);
    out["connection"] = connection_strings(&role, password, &host, row.get::<Option<String>, _>("pooler_host").as_deref(), &db);
    Ok(Json(out))
}

pub async fn info(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    auth(&a, &h, false).await?;
    Ok(Json(catalog()))
}
pub fn catalog() -> Value {
    json!({
        "available": Neon::from_env().is_some(),
        "provider": "neon",
        "region": REGION,
        "region_name": REGION_NAME,
        "pg_version": PG_VERSION,
        "max_per_user": max_per_user(),
        "grace_days": GRACE_DAYS,
        "storage_gb_month_millicredits": storage_gb_month_millicredits(),
        "cu_hour_millicredits": max_hourly_millicredits(1000),
        "sizes": SIZES.iter().map(|s| json!({
            "id": s.id,
            "name": s.name,
            "max_cu": s.max_cu_milli as f64 / 1000.0,
            "storage_gb": s.storage_gb,
            "max_hourly_millicredits": max_hourly_millicredits(s.max_cu_milli),
            "min_balance_millicredits": keep_running_millicredits(s.max_cu_milli),
        })).collect::<Vec<_>>(),
    })
}

fn parse_id(id: &str) -> Result<Uuid> {
    Uuid::parse_str(id).map_err(|_| not_found())
}

pub async fn dash_create(State(a): State<App>, h: HeaderMap, Json(b): Json<CreateBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    create(a, u, b, "playground").await
}

pub async fn dash_list(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    list(&a, &u).await
}

pub async fn dash_get(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    get_one(&a, &u, parse_id(&id)?).await
}

pub async fn dash_remove(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    remove(&a, &u, parse_id(&id)?).await
}

pub async fn dash_reset(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    reset_password(&a, &u, parse_id(&id)?).await
}
