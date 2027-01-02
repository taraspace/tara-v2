//! Runners: GitHub Actions jobs on a fresh EC2 machine per job, billed per minute from credits.
//!
//! A customer installs the `tara-runners` GitHub App and links the installation to their Tara account
//! (OAuth during install proves they can access it). A job with `runs-on: tara-<size>` sends a
//! `workflow_job` webhook; we queue it, reserve credits for the longest allowed run, ask GitHub for a
//! just-in-time runner (one job, then it deregisters) and launch a machine from the `tara-runner` launch
//! template with that config in user data. The machine powers off when the runner exits, and power-off
//! terminates it. A job every minute settles finished machines, kills idle, over-time and orphaned ones,
//! refunds launches that never finished and starts queued jobs when there is room.
//!
//! Off switch: the `runners` row in `akm_feature_flags` (admins flip it on the Runners page). Off means new
//! jobs are ignored; machines already running still finish and are billed. Metadata only: job logs,
//! secrets and code are never stored or logged.
use super::*;
use crate::{ec2::Ec2, github::GitHub};
use base64::Engine;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

pub const REGION: &str = "ap-southeast-1";
/// Customer price = AWS on-demand price x 1.30, as for servers.
const MARKUP_PERCENT: i64 = 130;
const MAINTENANCE_LOCK: i64 = 714_702_903_222;
/// A queued job that finds no room for this long is given up (GitHub itself waits 24 hours).
const QUEUE_HOURS: i64 = 6;
/// A runner that has not been handed a job after this long is stopped.
const IDLE_MINUTES: i64 = 20;
/// Runner version used when the latest release cannot be looked up at boot.
const FALLBACK_RUNNER_VERSION: &str = "2.329.0";

pub struct Size {
    pub label: &'static str,
    pub instance_type: &'static str,
    pub vcpu: i64,
    pub memory_gb: i64,
    /// AWS on-demand Linux price in ap-southeast-1, in millionths of a dollar per hour (Price List API,
    /// checked 2026-12-01).
    pub aws_microdollars_per_hour: i64,
}

pub const SIZES: [Size; 3] = [
    Size {
        label: "tara-2vcpu",
        instance_type: "c7i.large",
        vcpu: 2,
        memory_gb: 4,
        aws_microdollars_per_hour: 102_900,
    },
    Size {
        label: "tara-4vcpu",
        instance_type: "c7i.xlarge",
        vcpu: 4,
        memory_gb: 8,
        aws_microdollars_per_hour: 205_800,
    },
    Size {
        label: "tara-8vcpu",
        instance_type: "c7i.2xlarge",
        vcpu: 8,
        memory_gb: 16,
        aws_microdollars_per_hour: 411_600,
    },
];

/// Customer price in millicredits per hour (1 credit = 1 USD), rounded up.
pub fn rate_per_hour(s: &Size) -> i64 {
    let micro = s.aws_microdollars_per_hour * MARKUP_PERCENT / 100;
    (micro + 999) / 1000
}
/// Millicredits for a machine that ran `seconds`: every started minute counts, at least one.
pub fn charge(rate_per_hour: i64, seconds: i64) -> i64 {
    let minutes = ((seconds.max(1) + 59) / 60).max(1);
    (minutes * rate_per_hour + 59) / 60
}

fn max_minutes() -> i64 {
    std::env::var("RUNNER_MAX_MINUTES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(60_i64)
        .clamp(10, 360)
}
fn max_per_user() -> i64 {
    std::env::var("RUNNER_MAX_PER_USER").ok().and_then(|v| v.parse().ok()).unwrap_or(2)
}
fn launch_template() -> String {
    std::env::var("RUNNER_LAUNCH_TEMPLATE").unwrap_or_else(|_| "tara-runner".into())
}
fn app_slug() -> String {
    std::env::var("RUNNER_GH_APP_SLUG").unwrap_or_else(|_| "tara-runners".into())
}

fn github() -> Option<&'static GitHub> {
    static G: OnceLock<Option<GitHub>> = OnceLock::new();
    G.get_or_init(GitHub::from_env).as_ref()
}
fn ec2() -> Option<&'static Ec2> {
    static E: OnceLock<Option<Ec2>> = OnceLock::new();
    E.get_or_init(|| Ec2::from_env(REGION)).as_ref()
}
fn configured() -> bool {
    github().is_some() && ec2().is_some()
}
async fn enabled(a: &App) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT enabled FROM core.akm_feature_flags WHERE name='runners'")
        .fetch_optional(&a.db)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}
fn unavailable() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Runners are not available right now".into())
}

/// Starts the maintenance job.
pub fn init(a: &App) {
    if ec2().is_none() {
        return;
    }
    let a = a.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            if let Err(e) = maintain(&a).await {
                tracing::error!(error=%e.1, "runner maintenance failed");
            }
        }
    });
}

// ---------- webhook ----------

pub async fn webhook(State(a): State<App>, h: HeaderMap, body: bytes::Bytes) -> Result<Json<Value>> {
    let gh = github().ok_or_else(unavailable)?;
    let sig = h.get("x-hub-signature-256").and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !github::valid_signature(gh.webhook_secret(), &body, sig) {
        return Err(Error(StatusCode::UNAUTHORIZED, "Bad signature".into()));
    }
    let event = h.get("x-github-event").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
    let v: Value = serde_json::from_slice(&body).map_err(|_| bad("Invalid JSON"))?;
    match event.as_str() {
        "installation" => {
            let id = v["installation"]["id"].as_i64().unwrap_or(0);
            let removed = match v["action"].as_str() {
                Some("deleted" | "suspend") => Some(true),
                Some("unsuspend") => Some(false),
                _ => None,
            };
            if let Some(removed) = removed {
                sqlx::query("UPDATE core.akm_github_installations SET removed_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE installation_id=$1")
                    .bind(id)
                    .bind(removed)
                    .execute(&a.db)
                    .await?;
            }
        }
        "workflow_job" => {
            // Answer GitHub quickly; launching takes seconds.
            tokio::spawn(async move {
                if let Err(e) = on_job(&a, &v).await {
                    tracing::error!(error=%e.1, "runner webhook handling failed");
                }
            });
        }
        _ => {}
    }
    Ok(Json(json!({"ok": true})))
}

/// The row id from a runner name we gave (`tara-<uuid>`).
fn our_runner(name: Option<&str>) -> Option<Uuid> {
    name?.strip_prefix("tara-").and_then(|s| Uuid::parse_str(s).ok())
}
/// Our size for a job's labels, if it asks for one. Other labels (`self-hosted`, `linux`, `x64`) are fine.
pub fn size_for(labels: &[&str]) -> Option<&'static Size> {
    SIZES.iter().find(|s| labels.iter().any(|l| l.eq_ignore_ascii_case(s.label)))
}

async fn on_job(a: &App, v: &Value) -> Result<()> {
    let job = &v["workflow_job"];
    let job_id = job["id"].as_i64().unwrap_or(0);
    let runner = our_runner(job["runner_name"].as_str());
    match v["action"].as_str() {
        Some("queued") => {
            let labels: Vec<&str> = job["labels"]
                .as_array()
                .map(|l| l.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let Some(size) = size_for(&labels) else {
                return Ok(());
            };
            if !enabled(a).await {
                return Ok(());
            }
            queue(a, v, job_id, size).await
        }
        Some("in_progress") => {
            if let Some(id) = runner {
                sqlx::query("UPDATE core.akm_runner_jobs SET assigned_job_id=$2, assigned_at=now(), workflow=COALESCE($3,workflow), job_name=COALESCE($4,job_name) WHERE id=$1")
                    .bind(id)
                    .bind(job_id)
                    .bind(job["workflow_name"].as_str())
                    .bind(job["name"].as_str())
                    .execute(&a.db)
                    .await?;
            }
            Ok(())
        }
        Some("completed") => {
            let conclusion = job["conclusion"].as_str();
            // Which of our runners does this free? The one that ran it, or, for a job cancelled before any
            // runner took it, an idle runner started for it (or for its repo and label).
            let id = match runner {
                Some(id) => Some(id),
                None => sqlx::query_scalar("SELECT id FROM core.akm_runner_jobs WHERE status IN ('queued','starting','running') AND assigned_job_id IS NULL AND repo=$1 AND label=(SELECT label FROM core.akm_runner_jobs WHERE github_job_id=$2) ORDER BY (github_job_id=$2) DESC, created_at LIMIT 1")
                    .bind(v["repository"]["full_name"].as_str().unwrap_or_default())
                    .bind(job_id)
                    .fetch_optional(&a.db)
                    .await?,
            };
            let Some(id) = id else { return Ok(()) };
            let status: Option<String> =
                sqlx::query_scalar("UPDATE core.akm_runner_jobs SET job_done=true, conclusion=COALESCE(conclusion,$2) WHERE id=$1 RETURNING status")
                    .bind(id)
                    .bind(conclusion)
                    .fetch_optional(&a.db)
                    .await?;
            match status.as_deref() {
                Some("queued") => {
                    close_queued(a, id, "finished", None).await?;
                }
                Some("running") => {
                    finish(a, id).await?;
                }
                // `starting`: the launcher sees `job_done` and stops the machine.
                _ => {}
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

async fn queue(a: &App, v: &Value, job_id: i64, size: &Size) -> Result<()> {
    let installation = v["installation"]["id"].as_i64().unwrap_or(0);
    let Some(user): Option<Uuid> = sqlx::query_scalar("SELECT user_id FROM core.akm_github_installations WHERE installation_id=$1 AND removed_at IS NULL")
        .bind(installation)
        .fetch_optional(&a.db)
        .await?
    else {
        return Ok(());
    };
    let repo = v["repository"]["full_name"].as_str().unwrap_or_default();
    let id = Uuid::new_v4();
    let inserted = sqlx::query("INSERT INTO core.akm_runner_jobs(id,github_job_id,installation_id,user_id,repo,workflow,job_name,label,instance_type,rate_millicredits_per_hour,max_minutes,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued') ON CONFLICT (github_job_id) DO NOTHING")
        .bind(id)
        .bind(job_id)
        .bind(installation)
        .bind(user)
        .bind(repo)
        .bind(v["workflow_job"]["workflow_name"].as_str())
        .bind(v["workflow_job"]["name"].as_str())
        .bind(size.label)
        .bind(size.instance_type)
        .bind(rate_per_hour(size))
        .bind(max_minutes() as i32)
        .execute(&a.db)
        .await?
        .rows_affected();
    if inserted == 0 {
        return Ok(()); // a webhook retry
    }
    if !v["repository"]["private"].as_bool().unwrap_or(false) {
        return refuse(a, id, "Tara runs jobs for private repositories only").await;
    }
    launch(a, id).await
}

async fn refuse(a: &App, id: Uuid, why: &str) -> Result<()> {
    close_queued(a, id, "refused", Some(why)).await
}

/// Ends a job that never got a machine, refunding a reservation it may hold from an earlier attempt.
async fn close_queued(a: &App, id: Uuid, status: &str, why: Option<&str>) -> Result<()> {
    let row = sqlx::query("UPDATE core.akm_runner_jobs SET status=$2, error=COALESCE($3,error), charged_millicredits=0, ended_at=now() WHERE id=$1 AND status='queued' RETURNING user_id,operation_id,reserved_millicredits")
        .bind(id)
        .bind(status)
        .bind(why)
        .fetch_optional(&a.db)
        .await?;
    if let Some(r) = row
        && let Some(op) = r.get::<Option<Uuid>, _>("operation_id")
    {
        let u = user_of(a, r.get("user_id")).await?;
        credits::refund_reservation(a, &u, id, op, r.get("reserved_millicredits")).await?;
    }
    Ok(())
}

async fn user_of(a: &App, id: Uuid) -> Result<User> {
    let r = sqlx::query("SELECT id,email,role FROM core.akm_users WHERE id=$1")
        .bind(id)
        .fetch_one(&a.db)
        .await?;
    Ok(User {
        id: r.get("id"),
        email: r.get("email"),
        role: r.get("role"),
    })
}

/// Starts a queued job's machine if the owner has room. Leaves it queued when they do not, or when AWS has
/// no capacity right now; maintenance tries again every minute.
async fn launch(a: &App, id: Uuid) -> Result<()> {
    let (Some(gh), Some(ec2)) = (github(), ec2()) else {
        return Ok(());
    };
    let row = sqlx::query("SELECT user_id,installation_id,repo,label,instance_type,rate_millicredits_per_hour,max_minutes,operation_id,reserved_millicredits FROM core.akm_runner_jobs WHERE id=$1 AND status='queued'")
        .bind(id)
        .fetch_optional(&a.db)
        .await?;
    let Some(row) = row else { return Ok(()) };
    let user_id: Uuid = row.get("user_id");
    let installation: i64 = row.get("installation_id");
    let repo: String = row.get("repo");
    let label: String = row.get("label");
    let instance_type: String = row.get("instance_type");
    let rate: i64 = row.get("rate_millicredits_per_hour");
    let minutes = i64::from(row.get::<i32, _>("max_minutes"));

    // Claim a slot under a per-user lock so parallel webhooks cannot exceed the limit.
    let mut tx = a.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 22))")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    let busy: i64 = sqlx::query_scalar("SELECT count(*) FROM core.akm_runner_jobs WHERE user_id=$1 AND status IN ('starting','running')")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await?;
    if busy >= max_per_user() {
        return Ok(());
    }
    let attempt: Option<i32> = sqlx::query_scalar(
        "UPDATE core.akm_runner_jobs SET status='starting', launched_at=now(), attempts=attempts+1 WHERE id=$1 AND status='queued' RETURNING attempts",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    let Some(attempt) = attempt else {
        return Ok(());
    };

    let u = user_of(a, user_id).await?;
    // A job sent back to the queue keeps its reservation; billing keys are per job, so reserve once.
    let (op, reserve) = match row.get::<Option<Uuid>, _>("operation_id") {
        Some(op) => (op, row.get::<i64, _>("reserved_millicredits")),
        None => {
            let reserve = charge(rate, minutes * 60);
            match credits::reserve_credits(a, &u, id, reserve).await {
                Ok(op) => {
                    sqlx::query("UPDATE core.akm_runner_jobs SET operation_id=$2, reserved_millicredits=$3 WHERE id=$1")
                        .bind(id)
                        .bind(op)
                        .bind(reserve)
                        .execute(&a.db)
                        .await?;
                    (op, reserve)
                }
                Err(e) => {
                    let why = if e.0 == StatusCode::PAYMENT_REQUIRED {
                        "Not enough credits for this job"
                    } else {
                        "Could not reserve credits"
                    };
                    sqlx::query(
                        "UPDATE core.akm_runner_jobs SET status='refused', error=$2, charged_millicredits=0, ended_at=now() WHERE id=$1 AND status='starting'",
                    )
                    .bind(id)
                    .bind(why)
                    .execute(&a.db)
                    .await?;
                    return Ok(());
                }
            }
        }
    };

    let started = Instant::now();
    let name = format!("tara-{id}");
    let (runner_id, jit) = match gh.jit_config(&a.client, installation, &repo, &name, &label).await {
        Ok(x) => x,
        Err(e) => {
            tracing::warn!(status = ?e.status, message = %e.message, "runner jit config failed");
            // A runner with this name may be left from an earlier attempt; GitHub answers 409 then.
            let retry = e.status.is_none_or(|s| s >= 500 || s == 429);
            return give_back(a, &u, id, op, reserve, "GitHub refused to register a runner", retry).await;
        }
    };
    let user_data = user_data(&jit, minutes);
    let token = format!("{id}-{attempt}");
    let instance = ec2
        .run_instance(&a.client, &launch_template(), &instance_type, &user_data, &id.to_string(), &token)
        .await;
    let instance = match instance {
        Ok(i) => i,
        Err(e) => {
            gh.delete_runner(&a.client, installation, &repo, runner_id).await;
            tracing::warn!(code = %e.code, "runner launch failed");
            // No room at AWS right now: put it back in the queue rather than failing the job.
            let retry = matches!(
                e.code.as_str(),
                "VcpuLimitExceeded" | "InsufficientInstanceCapacity" | "RequestLimitExceeded" | "NetworkError"
            );
            return give_back(a, &u, id, op, reserve, "AWS did not start the machine", retry).await;
        }
    };
    let done: Option<bool> = sqlx::query_scalar(
        "UPDATE core.akm_runner_jobs SET status='running', instance_id=$2, runner_id=$3, started_at=now() WHERE id=$1 AND status='starting' RETURNING job_done",
    )
    .bind(id)
    .bind(&instance.id)
    .bind(runner_id)
    .fetch_optional(&a.db)
    .await?;
    record(id, 200, started);
    match done {
        Some(true) => {
            finish(a, id).await?;
        }
        Some(false) => {}
        // Maintenance gave up on it meanwhile; do not leave a machine running.
        None => {
            let _ = ec2.terminate(&a.client, &instance.id).await;
        }
    }
    Ok(())
}

/// After a failed launch: back to the queue (the reservation is kept for the next attempt), or failed and
/// refunded.
async fn give_back(a: &App, u: &User, id: Uuid, op: Uuid, reserve: i64, why: &str, retry: bool) -> Result<()> {
    if retry {
        let requeued = sqlx::query("UPDATE core.akm_runner_jobs SET status='queued', error=$2 WHERE id=$1 AND status='starting' AND NOT job_done")
            .bind(id)
            .bind(why)
            .execute(&a.db)
            .await?
            .rows_affected();
        if requeued == 1 {
            return Ok(());
        }
        // Cancelled on GitHub meanwhile: fail and refund below.
    }
    let failed =
        sqlx::query("UPDATE core.akm_runner_jobs SET status='failed', error=$2, charged_millicredits=0, ended_at=now() WHERE id=$1 AND status='starting'")
            .bind(id)
            .bind(why)
            .execute(&a.db)
            .await?
            .rows_affected();
    if failed == 1 {
        credits::refund_reservation(a, u, id, op, reserve).await?;
    }
    Ok(())
}

/// Boot script: one job, then power off (the launch template turns power-off into termination). A
/// `shutdown` scheduled first caps the machine's life even if the runner hangs.
pub fn user_data(jit: &str, minutes: i64) -> String {
    let script = r#"#!/bin/bash
# Tara runner: runs exactly one GitHub Actions job, then powers off and is terminated.
shutdown -h +__MINUTES__
export DEBIAN_FRONTEND=noninteractive
useradd -m -s /bin/bash runner
echo 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/runner
apt-get update -q >/dev/null && apt-get install -yq docker.io jq unzip zip build-essential >/dev/null
usermod -aG docker runner
V=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')
case "$V" in [0-9]*) ;; *) V=__FALLBACK__ ;; esac
mkdir -p /home/runner/actions-runner && cd /home/runner/actions-runner
curl -fsSL -o runner.tgz "https://github.com/actions/runner/releases/download/v$V/actions-runner-linux-x64-$V.tar.gz" && tar xzf runner.tgz && rm runner.tgz
./bin/installdependencies.sh >/dev/null 2>&1
chown -R runner:runner /home/runner
sudo -u runner -H ./run.sh --jitconfig '__JIT__'
shutdown -h now
"#;
    let script = script
        .replace("__MINUTES__", &minutes.to_string())
        .replace("__FALLBACK__", FALLBACK_RUNNER_VERSION)
        .replace("__JIT__", jit);
    base64::engine::general_purpose::STANDARD.encode(script)
}

/// Stops billing a running job: terminates its machine (best effort; maintenance kills orphans), removes an
/// unused runner registration and settles the minutes the machine ran. Safe to call twice.
async fn finish(a: &App, id: Uuid) -> Result<Option<i64>> {
    let row = sqlx::query("UPDATE core.akm_runner_jobs SET status='finished', ended_at=now() WHERE id=$1 AND status='running' RETURNING user_id,installation_id,repo,instance_id,runner_id,assigned_job_id,operation_id,reserved_millicredits,rate_millicredits_per_hour,EXTRACT(EPOCH FROM (ended_at - started_at))::bigint AS seconds")
        .bind(id)
        .fetch_optional(&a.db)
        .await?;
    let Some(row) = row else { return Ok(None) };
    if let (Some(ec2), Some(instance)) = (ec2(), row.get::<Option<String>, _>("instance_id"))
        && let Err(e) = ec2.terminate(&a.client, &instance).await
    {
        tracing::warn!(code = %e.code, "runner terminate failed; maintenance will retry");
    }
    if row.get::<Option<i64>, _>("assigned_job_id").is_none()
        && let (Some(gh), Some(runner)) = (github(), row.get::<Option<i64>, _>("runner_id"))
    {
        let repo: String = row.get("repo");
        gh.delete_runner(&a.client, row.get("installation_id"), &repo, runner).await;
    }
    let u = user_of(a, row.get("user_id")).await?;
    let seconds = row.get::<Option<i64>, _>("seconds").unwrap_or(0).max(0);
    let cost = charge(row.get("rate_millicredits_per_hour"), seconds);
    let reserved: i64 = row.get("reserved_millicredits");
    if let Some(op) = row.get::<Option<Uuid>, _>("operation_id") {
        credits::settle_reservation(a, &u, id, op, reserved, cost, 0, 0).await?;
    }
    sqlx::query("UPDATE core.akm_runner_jobs SET charged_millicredits=$2 WHERE id=$1")
        .bind(id)
        .bind(cost)
        .execute(&a.db)
        .await?;
    observe::settled(id, "runner", cost);
    Ok(Some(cost))
}

/// Request log entry: metadata only. The cost is filled in when the job is settled.
fn record(id: Uuid, status: u16, started: Instant) {
    let elapsed = started.elapsed().as_millis() as i64;
    observe::call(id, "runner", status, elapsed, "runner");
}

async fn maintain(a: &App) -> Result<()> {
    let Some(ec2) = ec2() else { return Ok(()) };
    let mut lock = a.db.begin().await?;
    let mine: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock($1)")
        .bind(MAINTENANCE_LOCK)
        .fetch_one(&mut *lock)
        .await?;
    if !mine {
        return Ok(());
    }
    let machines = ec2
        .runners(&a.client)
        .await
        .map_err(|e| Error(StatusCode::BAD_GATEWAY, format!("DescribeInstances failed: {}", e.code)))?;
    let alive: HashMap<String, &ec2::Instance> = machines
        .iter()
        .filter(|m| m.state == "pending" || m.state == "running")
        .filter_map(|m| m.job.clone().map(|j| (j, m)))
        .collect();

    // Running jobs: settle machines that powered themselves off, ran too long or never got a job.
    let running = sqlx::query("SELECT id, (started_at < now() - interval '2 minutes') AS settled_in, (started_at < now() - make_interval(mins => max_minutes)) AS over, (assigned_job_id IS NULL AND started_at < now() - make_interval(mins => $1)) AS idle FROM core.akm_runner_jobs WHERE status='running'")
        .bind(IDLE_MINUTES as i32)
        .fetch_all(&a.db)
        .await?;
    for r in &running {
        let id: Uuid = r.get("id");
        let gone = r.get::<Option<bool>, _>("settled_in").unwrap_or(false) && !alive.contains_key(&id.to_string());
        if gone || r.get::<Option<bool>, _>("over").unwrap_or(false) || r.get::<Option<bool>, _>("idle").unwrap_or(false) {
            finish(a, id).await?;
        }
    }

    // Launches that crashed half way: refund (a machine left behind is killed below as an orphan).
    let stuck = sqlx::query("SELECT id,user_id,operation_id,reserved_millicredits FROM core.akm_runner_jobs WHERE status='starting' AND launched_at < now() - interval '10 minutes'")
        .fetch_all(&a.db)
        .await?;
    for r in &stuck {
        let id: Uuid = r.get("id");
        let failed = sqlx::query("UPDATE core.akm_runner_jobs SET status='failed', error='The machine did not start', charged_millicredits=0, ended_at=now() WHERE id=$1 AND status='starting'")
            .bind(id)
            .execute(&a.db)
            .await?
            .rows_affected();
        if failed == 1
            && let Some(op) = r.get::<Option<Uuid>, _>("operation_id")
        {
            let u = user_of(a, r.get("user_id")).await?;
            credits::refund_reservation(a, &u, id, op, r.get("reserved_millicredits")).await?;
        }
    }

    // Orphans: tagged machines whose job is not starting or running.
    let open: HashSet<String> = sqlx::query_scalar::<_, Uuid>("SELECT id FROM core.akm_runner_jobs WHERE status IN ('starting','running')")
        .fetch_all(&a.db)
        .await?
        .into_iter()
        .map(|u| u.to_string())
        .collect();
    for m in &machines {
        let owned = m.job.as_ref().is_some_and(|j| open.contains(j));
        if !owned && m.state != "shutting-down" {
            tracing::warn!(instance = %m.id, "terminating orphan runner machine");
            let _ = ec2.terminate(&a.client, &m.id).await;
        }
    }

    // Queue: give up on old jobs (refunding any reservation), start the rest in order while there is room.
    let expired: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM core.akm_runner_jobs WHERE status='queued' AND created_at < now() - make_interval(hours => $1)")
            .bind(QUEUE_HOURS as i32)
            .fetch_all(&a.db)
            .await?;
    for id in expired {
        close_queued(a, id, "refused", Some("No runner capacity became free in time")).await?;
    }
    if enabled(a).await {
        let queued: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM core.akm_runner_jobs WHERE status='queued' ORDER BY created_at LIMIT 20")
            .fetch_all(&a.db)
            .await?;
        for id in queued {
            if let Err(e) = launch(a, id).await {
                tracing::warn!(error=%e.1, "queued runner launch failed");
            }
        }
    }
    Ok(())
}

// ---------- dashboard ----------

fn sizes_json() -> Value {
    json!(
        SIZES
            .iter()
            .map(|s| json!({
                "label": s.label,
                "vcpu": s.vcpu,
                "memory_gb": s.memory_gb,
                "millicredits_per_hour": rate_per_hour(s),
                "millicredits_per_minute": charge(rate_per_hour(s), 60),
            }))
            .collect::<Vec<_>>()
    )
}

pub async fn info(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let on = enabled(&a).await;
    Ok(Json(json!({
        "configured": configured(),
        "enabled": on,
        "available": configured() && on,
        "is_admin": u.role == "admin",
        "sizes": sizes_json(),
        "max_minutes": max_minutes(),
        "max_per_user": max_per_user(),
        "app_url": format!("https://github.com/apps/{}", app_slug()),
    })))
}

/// `state` for the install link: `<user>.<expiry>.<hmac>`, so the redirect back can only link an
/// installation to the Tara account that started it.
fn state_mac(secret: &str, user: Uuid, exp: i64) -> String {
    use hmac::{Hmac, Mac};
    let mut m = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
    m.update(format!("runner-link:{user}:{exp}").as_bytes());
    m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}
fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}
pub fn make_state(secret: &str, user: Uuid, now: i64) -> String {
    let exp = now + 1800;
    format!("{user}.{exp}.{}", state_mac(secret, user, exp))
}
pub fn check_state(secret: &str, user: Uuid, state: &str, now: i64) -> bool {
    let mut parts = state.splitn(3, '.');
    let (Some(u), Some(exp), Some(mac)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let Ok(exp) = exp.parse::<i64>() else {
        return false;
    };
    u == user.to_string() && exp >= now && {
        use hmac::{Hmac, Mac};
        let mut m = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
        m.update(format!("runner-link:{user}:{exp}").as_bytes());
        let want: Vec<u8> = (0..mac.len() / 2)
            .filter_map(|i| u8::from_str_radix(mac.get(i * 2..i * 2 + 2)?, 16).ok())
            .collect();
        mac.len() == 64 && m.verify_slice(&want).is_ok()
    }
}

pub async fn install_url(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let gh = github().ok_or_else(unavailable)?;
    let state = make_state(gh.webhook_secret(), u.id, now_secs());
    Ok(Json(json!({
        "url": format!("https://github.com/apps/{}/installations/new?state={state}", app_slug())
    })))
}

#[derive(Deserialize)]
pub struct LinkBody {
    installation_id: i64,
    code: String,
    state: String,
}

pub async fn link(State(a): State<App>, h: HeaderMap, Json(b): Json<LinkBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let gh = github().ok_or_else(unavailable)?;
    if !check_state(gh.webhook_secret(), u.id, &b.state, now_secs()) {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "This install link expired or belongs to another account. Start again from the Runners page.".into(),
        ));
    }
    if b.code.is_empty() || b.code.len() > 100 {
        return Err(bad("Missing GitHub sign-in code"));
    }
    let mine = gh.user_installations(&a.client, &b.code).await.map_err(|e| {
        tracing::warn!(status = ?e.status, message = %e.message, "runner link: user installations failed");
        Error(StatusCode::BAD_GATEWAY, "GitHub did not confirm the installation. Try again.".into())
    })?;
    if !mine.contains(&b.installation_id) {
        return Err(Error(StatusCode::FORBIDDEN, "Your GitHub account cannot access that installation".into()));
    }
    let inst = gh
        .installation(&a.client, b.installation_id)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "GitHub did not answer".into()))?;
    let login = inst["account"]["login"].as_str().unwrap_or("unknown");
    let kind = inst["account"]["type"].as_str().unwrap_or("User");
    let owner: Option<Uuid> = sqlx::query_scalar("INSERT INTO core.akm_github_installations(installation_id,user_id,account_login,account_type) VALUES($1,$2,$3,$4) ON CONFLICT (installation_id) DO UPDATE SET user_id=EXCLUDED.user_id, account_login=EXCLUDED.account_login, account_type=EXCLUDED.account_type, removed_at=NULL WHERE akm_github_installations.removed_at IS NOT NULL OR akm_github_installations.user_id=EXCLUDED.user_id RETURNING user_id")
        .bind(b.installation_id)
        .bind(u.id)
        .bind(login)
        .bind(kind)
        .fetch_optional(&a.db)
        .await?;
    if owner.is_none() {
        return Err(Error(
            StatusCode::CONFLICT,
            "This GitHub installation is linked to another Tara account. Unlink it there first.".into(),
        ));
    }
    Ok(Json(json!({"installation_id": b.installation_id, "account_login": login})))
}

pub async fn installations(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let rows = sqlx::query("SELECT installation_id,account_login,account_type,created_at::text AS created FROM core.akm_github_installations WHERE user_id=$1 AND removed_at IS NULL ORDER BY created_at")
        .bind(u.id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(
        rows.iter()
            .map(|r| json!({
                "installation_id": r.get::<i64, _>("installation_id"),
                "account_login": r.get::<String, _>("account_login"),
                "account_type": r.get::<String, _>("account_type"),
                "created_at": r.get::<Option<String>, _>("created"),
            }))
            .collect::<Vec<_>>()
    )))
}

pub async fn unlink(State(a): State<App>, h: HeaderMap, Path(id): Path<i64>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let n = sqlx::query("UPDATE core.akm_github_installations SET removed_at=now() WHERE installation_id=$1 AND user_id=$2 AND removed_at IS NULL")
        .bind(id)
        .bind(u.id)
        .execute(&a.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(Error(StatusCode::NOT_FOUND, "Installation not found".into()));
    }
    Ok(Json(json!({"ok": true})))
}

pub async fn jobs(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let rows = sqlx::query("SELECT id,repo,workflow,job_name,label,status,conclusion,error,reserved_millicredits,charged_millicredits,created_at::text AS created,started_at::text AS started,ended_at::text AS ended,EXTRACT(EPOCH FROM (COALESCE(ended_at,now()) - started_at))::bigint AS seconds FROM core.akm_runner_jobs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50")
        .bind(u.id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!(
        rows.iter()
            .map(|r| json!({
                "id": r.get::<Uuid, _>("id").to_string(),
                "repo": r.get::<String, _>("repo"),
                "workflow": r.get::<Option<String>, _>("workflow"),
                "job_name": r.get::<Option<String>, _>("job_name"),
                "label": r.get::<String, _>("label"),
                "status": r.get::<String, _>("status"),
                "conclusion": r.get::<Option<String>, _>("conclusion"),
                "error": r.get::<Option<String>, _>("error"),
                "charged_millicredits": r.get::<Option<i64>, _>("charged_millicredits"),
                "seconds": r.get::<Option<i64>, _>("seconds"),
                "created_at": r.get::<Option<String>, _>("created"),
                "started_at": r.get::<Option<String>, _>("started"),
                "ended_at": r.get::<Option<String>, _>("ended"),
            }))
            .collect::<Vec<_>>()
    )))
}

#[derive(Deserialize)]
pub struct Toggle {
    enabled: bool,
}

/// Admin switch. Off: new jobs are ignored; running machines still finish and are billed.
pub async fn toggle(State(a): State<App>, h: HeaderMap, Json(t): Json<Toggle>) -> Result<Json<Value>> {
    let u = admin(&a, &h).await?;
    sqlx::query("INSERT INTO core.akm_feature_flags(name,enabled,updated_by) VALUES('runners',$1,$2) ON CONFLICT (name) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()")
        .bind(t.enabled)
        .bind(u.id)
        .execute(&a.db)
        .await?;
    Ok(Json(json!({"enabled": t.enabled})))
}
