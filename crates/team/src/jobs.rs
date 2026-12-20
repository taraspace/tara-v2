//! Jobs: one row per fire. The planner turns due agents into queued jobs, a claim leases one job to one core copy,
//! the dispatcher starts its turn (or skips, waits or retries it), and the follower reads a started turn's outcome.
//! Every step is safe to run on many copies at once and to stop half way.
use futures_util::future::join_all;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    EVENTS_PER_HOUR, GRACE_SECS, MAX_TRIES, PAUSE_AFTER_FAILURES, Runner, Start, Team, TurnState,
    agents::{ISO, missing, next_cron},
    backoff,
    cron::Cron,
    trigger::is_topic,
};

/// Taken by every claim, so per-account limits hold across copies (as chat's claim does with its own key).
const CLAIM_LOCK: i64 = 714_702_903_190;
/// Agents planned per tick.
const PLAN_BATCH: i64 = 200;
/// Started jobs looked at per tick.
const FOLLOW_BATCH: i64 = 100;
/// A job whose agent already has a run going waits this long and tries again, without using a try.
const OVERLAP_WAIT_SECS: f64 = 30.0;

/// What one pass of the scheduler did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Tick {
    /// Jobs queued (or recorded as skipped) by the planner.
    pub planned: u64,
    pub started: u64,
    /// Put back to try again later.
    pub retried: u64,
    pub skipped: u64,
    pub failed: u64,
    /// Started jobs whose turn ended.
    pub finished: u64,
}

/// How the scheduler is doing, for HQ and alerts. A long `oldest_wait_secs` means it is behind or not running.
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Stats {
    pub waiting: i64,
    pub oldest_wait_secs: i64,
    pub started: i64,
    pub last_hour: Value,
}

struct Claimed {
    id: Uuid,
    agent: Uuid,
    account: Uuid,
    key: String,
    epoch: i64,
    attempts: i32,
    lag_ms: i64,
}

enum Outcome {
    Started,
    Waiting,
    Retry(String),
    Skipped(String),
    Failed(String),
}

fn retryable(status: StatusCode) -> bool {
    status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

fn kind_of(key: &str) -> &str {
    key.split_once(':').map_or(key, |(kind, _)| kind)
}

impl Team {
    /// One pass: plan due agents, start what may start, and, when `follow`, read the outcome of started runs.
    pub async fn tick(&self, runner: &dyn Runner, follow: bool) -> Result<Tick> {
        let mut tick = Tick {
            planned: self.plan().await?,
            ..Tick::default()
        };
        let mut claimed = Vec::new();
        for _ in 0..self.limits.at_once {
            match self.claim().await? {
                Some(job) => claimed.push(job),
                None => break,
            }
        }
        for outcome in join_all(claimed.iter().map(|job| self.dispatch(runner, job))).await {
            match outcome? {
                Outcome::Started => tick.started += 1,
                Outcome::Waiting | Outcome::Retry(_) => tick.retried += 1,
                Outcome::Skipped(_) => tick.skipped += 1,
                Outcome::Failed(_) => tick.failed += 1,
            }
        }
        if follow {
            tick.finished = self.follow(runner).await?;
        }
        Ok(tick)
    }

    /// Queues one job for each agent that is due and moves the agent to its next time, in one transaction per batch.
    /// A fire missed by more than [`GRACE_SECS`] and a fire while the last run is still going are recorded as
    /// skipped, so the member sees why nothing ran.
    async fn plan(&self) -> Result<u64> {
        let mut tx = self.db.begin().await?;
        let due = sqlx::query(&format!(
            "SELECT a.id, a.account_id, a.trigger_kind, a.cron, a.zone, a.every_secs,
                    to_char(a.next_fire_at AT TIME ZONE 'UTC', '{ISO}') AS due,
                    extract(epoch FROM now() - a.next_fire_at)::bigint AS late,
                    EXISTS (SELECT 1 FROM core.team_job j WHERE j.agent_id = a.id
                            AND j.status IN ('queued', 'leased', 'started')) AS busy
             FROM core.team_agent a
             WHERE a.enabled AND a.deleted_at IS NULL AND a.next_fire_at <= now()
             ORDER BY a.next_fire_at LIMIT $1 FOR UPDATE OF a SKIP LOCKED"
        ))
        .bind(PLAN_BATCH)
        .fetch_all(&mut *tx)
        .await?;
        let mut planned = 0;
        for row in &due {
            let agent: Uuid = row.get("id");
            let kind: String = row.get("trigger_kind");
            let due_at: String = row.get("due");
            let (status, reason) = if row.get::<i64, _>("late") > GRACE_SECS {
                ("skipped", Some("Missed: the scheduler was not running at that time"))
            } else if row.get::<bool, _>("busy") {
                ("skipped", Some("The last run was still going"))
            } else {
                ("queued", None)
            };
            let made = sqlx::query(
                "INSERT INTO core.team_job (id, agent_id, account_id, key, status, reason, due_at, finished_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, CASE WHEN $5 = 'skipped' THEN now() END)
                 ON CONFLICT (agent_id, key) DO NOTHING",
            )
            .bind(Uuid::new_v4())
            .bind(agent)
            .bind(row.get::<Uuid, _>("account_id"))
            .bind(format!("{kind}:{due_at}"))
            .bind(status)
            .bind(reason)
            .bind(&due_at)
            .execute(&mut *tx)
            .await?;
            planned += made.rows_affected();
            tracing::info!(target: "team.job", agent = %agent, kind = %kind, due = %due_at, outcome = status, "planned");
            match kind.as_str() {
                "cron" => {
                    let zone: String = row.get("zone");
                    let next = match Cron::parse(&row.get::<String, _>("cron")) {
                        Ok(cron) => next_cron(&mut tx, &cron, &zone).await?,
                        Err(_) => None,
                    };
                    sqlx::query(
                        "UPDATE core.team_agent SET next_fire_at = ($2::timestamp AT TIME ZONE $3),
                             enabled = $2 IS NOT NULL,
                             paused_reason = CASE WHEN $2 IS NULL THEN 'The schedule never comes again' END
                         WHERE id = $1",
                    )
                    .bind(agent)
                    .bind(next)
                    .bind(zone)
                    .execute(&mut *tx)
                    .await?;
                }
                "every" => {
                    // The next time on the agent's own grid that is still ahead: missed periods are not replayed.
                    sqlx::query(
                        "UPDATE core.team_agent SET next_fire_at = next_fire_at + make_interval(secs =>
                             every_secs * (floor(extract(epoch FROM now() - next_fire_at) / every_secs) + 1))
                         WHERE id = $1",
                    )
                    .bind(agent)
                    .execute(&mut *tx)
                    .await?;
                }
                _ => {
                    sqlx::query("UPDATE core.team_agent SET next_fire_at = NULL, enabled = false, paused_reason = 'Ran once' WHERE id = $1")
                        .bind(agent)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
        tx.commit().await?;
        Ok(planned)
    }

    /// Leases the next job that may start: queued and due, or leased by a copy whose lease ran out. Accounts at
    /// their limit and agents with a run going are passed over, and accounts with fewer runs going go first.
    async fn claim(&self) -> Result<Option<Claimed>> {
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(CLAIM_LOCK).execute(&mut *tx).await?;
        let row = sqlx::query(
            "WITH busy AS (
                SELECT account_id, count(*) AS n FROM core.team_job
                WHERE status = 'started' OR (status = 'leased' AND lease_until > now()) GROUP BY account_id
             ), next AS (
                SELECT j.id FROM core.team_job j LEFT JOIN busy b ON b.account_id = j.account_id
                WHERE ((j.status = 'queued' AND j.not_before <= now()) OR (j.status = 'leased' AND j.lease_until <= now()))
                  AND coalesce(b.n, 0) < $1
                  -- One run of an agent at a time: its chat answers in order anyway.
                  AND NOT EXISTS (SELECT 1 FROM core.team_job o WHERE o.agent_id = j.agent_id AND o.id <> j.id
                                  AND (o.status = 'started' OR (o.status = 'leased' AND o.lease_until > now())))
                ORDER BY coalesce(b.n, 0), j.not_before LIMIT 1 FOR UPDATE OF j SKIP LOCKED
             )
             UPDATE core.team_job j SET status = 'leased', epoch = j.epoch + 1, attempts = j.attempts + 1,
                 lease_until = now() + make_interval(secs => $2), claimed_at = now()
             FROM next WHERE j.id = next.id
             RETURNING j.id, j.agent_id, j.account_id, j.key, j.epoch, j.attempts,
                 (extract(epoch FROM now() - j.due_at) * 1000)::bigint AS lag_ms",
        )
        .bind(self.limits.per_account)
        .bind(self.limits.lease.as_secs_f64())
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(row.map(|row| Claimed {
            id: row.get("id"),
            agent: row.get("agent_id"),
            account: row.get("account_id"),
            key: row.get("key"),
            epoch: row.get("epoch"),
            attempts: row.get("attempts"),
            lag_ms: row.get("lag_ms"),
        }))
    }

    async fn dispatch(&self, runner: &dyn Runner, job: &Claimed) -> Result<Outcome> {
        let outcome = match self.decide(runner, job).await {
            Ok(outcome) => outcome,
            Err(error) if retryable(error.0) && job.attempts < MAX_TRIES => Outcome::Retry(error.1),
            Err(error) => Outcome::Failed(error.1),
        };
        let kept = self.settle(job, &outcome).await?;
        let (name, reason) = match &outcome {
            Outcome::Started => ("started", ""),
            Outcome::Waiting => ("waiting", ""),
            Outcome::Retry(why) => ("retry", why.as_str()),
            Outcome::Skipped(why) => ("skipped", why.as_str()),
            Outcome::Failed(why) => ("failed", why.as_str()),
        };
        tracing::info!(
            target: "team.job", job = %job.id, agent = %job.agent, account = %job.account, kind = kind_of(&job.key),
            attempt = job.attempts, lag_ms = job.lag_ms, outcome = name, reason, kept, "dispatched"
        );
        Ok(outcome)
    }

    /// What to do with a leased job. Errors from the runner come back as errors, to be retried or failed.
    async fn decide(&self, runner: &dyn Runner, job: &Claimed) -> Result<Outcome> {
        if job.attempts > MAX_TRIES {
            return Ok(Outcome::Failed(format!("Gave up after {MAX_TRIES} tries")));
        }
        let Some(agent) = sqlx::query(
            "SELECT a.chat_id, a.name, a.brief, a.model, a.enabled, a.deleted_at IS NOT NULL AS removed, a.trigger_kind, a.cron, a.zone,
                    a.topic, j.detail, to_char(j.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI \"UTC\"') AS due,
                    EXISTS (SELECT 1 FROM core.team_job o WHERE o.agent_id = a.id AND o.id <> j.id AND o.status = 'started') AS busy,
                    (SELECT count(*) FROM core.team_job d WHERE d.agent_id = a.id AND d.started_at > now() - interval '1 day') AS today,
                    coalesce((SELECT active FROM core.account c WHERE c.id = j.account_id), false) AS active
             FROM core.team_job j JOIN core.team_agent a ON a.id = j.agent_id WHERE j.id = $1",
        )
        .bind(job.id)
        .fetch_optional(&self.db)
        .await?
        else {
            return Ok(Outcome::Failed("The agent is gone".into()));
        };
        if agent.get::<bool, _>("removed") {
            return Ok(Outcome::Skipped("The agent was removed".into()));
        }
        // The chat would refuse it anyway; skipped, it does not count as the agent's failure.
        if !agent.get::<bool, _>("active") {
            return Ok(Outcome::Skipped("The account is turned off".into()));
        }
        let manual = kind_of(&job.key) == "manual";
        if !agent.get::<bool, _>("enabled") && !manual && kind_of(&job.key) != "once" {
            return Ok(Outcome::Skipped("The agent is off".into()));
        }
        if agent.get::<bool, _>("busy") {
            return Ok(Outcome::Waiting);
        }
        if agent.get::<i64, _>("today") >= self.limits.per_agent_day {
            return Ok(Outcome::Skipped(format!("{} runs in the last day already", self.limits.per_agent_day)));
        }
        if tara_wallet::balance(&self.db, job.account).await?.paid < self.limits.min_balance {
            return Ok(Outcome::Skipped("Not enough credit".into()));
        }
        let name: String = agent.get("name");
        let due: String = agent.get("due");
        let why = match agent.get::<String, _>("trigger_kind").as_str() {
            _ if manual => "run now".to_string(),
            "cron" => format!("schedule {} in {}, due {due}", agent.get::<String, _>("cron"), agent.get::<String, _>("zone")),
            "every" | "once" => format!("due {due}"),
            _ => format!("event {}", agent.get::<String, _>("topic")),
        };
        let mut text = format!("Run of your TaraTeam agent \"{name}\" ({why}).");
        if let Some(detail) = agent.get::<Option<String>, _>("detail") {
            text.push_str(&format!("\nWhat happened: {detail}"));
        }
        text.push_str("\n\n");
        text.push_str(&agent.get::<String, _>("brief"));
        let start = Start {
            account: job.account,
            chat: agent.get("chat_id"),
            turn: job.id,
            model: agent.get("model"),
            text,
            max_steps: self.limits.run_steps,
        };
        runner.start(&start).await?;
        Ok(Outcome::Started)
    }

    /// Writes the outcome, only if the job is still this copy's. False when another copy took it over.
    async fn settle(&self, job: &Claimed, outcome: &Outcome) -> Result<bool> {
        let mut tx = self.db.begin().await?;
        let done = match outcome {
            Outcome::Started => {
                sqlx::query(
                    "UPDATE core.team_job SET status = 'started', started_at = now(), lease_until = NULL, reason = NULL
                     WHERE id = $1 AND epoch = $2 AND status = 'leased'",
                )
                .bind(job.id)
                .bind(job.epoch)
                .execute(&mut *tx)
                .await?
            }
            Outcome::Waiting => {
                sqlx::query(
                    "UPDATE core.team_job SET status = 'queued', attempts = attempts - 1, lease_until = NULL,
                         not_before = now() + make_interval(secs => $3)
                     WHERE id = $1 AND epoch = $2 AND status = 'leased'",
                )
                .bind(job.id)
                .bind(job.epoch)
                .bind(OVERLAP_WAIT_SECS)
                .execute(&mut *tx)
                .await?
            }
            Outcome::Retry(why) => {
                sqlx::query(
                    "UPDATE core.team_job SET status = 'queued', lease_until = NULL, reason = $4,
                         not_before = now() + make_interval(secs => $3)
                     WHERE id = $1 AND epoch = $2 AND status = 'leased'",
                )
                .bind(job.id)
                .bind(job.epoch)
                .bind(backoff::delay(job.attempts as u32, job.id).as_secs_f64())
                .bind(why)
                .execute(&mut *tx)
                .await?
            }
            Outcome::Skipped(why) | Outcome::Failed(why) => {
                sqlx::query(
                    "UPDATE core.team_job SET status = $3, reason = $4, lease_until = NULL, finished_at = now()
                     WHERE id = $1 AND epoch = $2 AND status = 'leased'",
                )
                .bind(job.id)
                .bind(job.epoch)
                .bind(if matches!(outcome, Outcome::Failed(_)) { "failed" } else { "skipped" })
                .bind(why)
                .execute(&mut *tx)
                .await?
            }
        };
        let kept = done.rows_affected() == 1;
        if kept && let Outcome::Failed(why) = outcome {
            failed_run(&mut tx, job.agent, why).await?;
        }
        tx.commit().await?;
        Ok(kept)
    }

    /// Reads the turns of started jobs and closes those that ended. Safe on many copies: only the first close counts.
    async fn follow(&self, runner: &dyn Runner) -> Result<u64> {
        let started = sqlx::query(
            "UPDATE core.team_job SET checked_at = now()
             WHERE id IN (SELECT id FROM core.team_job WHERE status = 'started'
                          AND (checked_at IS NULL OR checked_at < now() - interval '4 seconds')
                          ORDER BY checked_at NULLS FIRST LIMIT $1 FOR UPDATE SKIP LOCKED)
             RETURNING id, agent_id, account_id",
        )
        .bind(FOLLOW_BATCH)
        .fetch_all(&self.db)
        .await?;
        let mut finished = 0;
        for row in started {
            let (job, agent, account): (Uuid, Uuid, Uuid) = (row.get("id"), row.get("agent_id"), row.get("account_id"));
            let state = match runner.state(account, job).await {
                Ok(state) => state,
                Err(error) if error.0 == StatusCode::NOT_FOUND => TurnState::Failed("The reply was not found".into()),
                Err(error) => {
                    tracing::warn!(target: "team.job", job = %job, error = %error.1, "could not read a run");
                    continue;
                }
            };
            let (status, reason) = match &state {
                TurnState::Active => continue,
                TurnState::Done => ("done", None),
                TurnState::Failed(why) => ("failed", Some(why.chars().take(500).collect::<String>())),
            };
            let mut tx = self.db.begin().await?;
            let closed = sqlx::query("UPDATE core.team_job SET status = $2, reason = $3, finished_at = now() WHERE id = $1 AND status = 'started'")
                .bind(job)
                .bind(status)
                .bind(&reason)
                .execute(&mut *tx)
                .await?
                .rows_affected()
                == 1;
            if closed {
                match &reason {
                    None => {
                        sqlx::query("UPDATE core.team_agent SET failures = 0 WHERE id = $1")
                            .bind(agent)
                            .execute(&mut *tx)
                            .await?;
                    }
                    Some(why) => failed_run(&mut tx, agent, why).await?,
                }
                finished += 1;
                tracing::info!(target: "team.job", job = %job, agent = %agent, account = %account, outcome = status, "finished");
            }
            tx.commit().await?;
        }
        Ok(finished)
    }

    /// Queues a run of the agent now, paused or not. `once` names the request, so asking twice queues one run.
    pub async fn run_now(&self, account: Uuid, agent: Uuid, once: &str) -> Result<Value> {
        if once.is_empty() || once.len() > 200 {
            return Err(bad("Name the request with a key of up to 200 characters"));
        }
        let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.team_agent WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL)")
            .bind(agent)
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if !owned {
            return Err(missing());
        }
        let key = format!("manual:{once}");
        sqlx::query(
            "INSERT INTO core.team_job (id, agent_id, account_id, key, status, due_at) VALUES ($1, $2, $3, $4, 'queued', now())
             ON CONFLICT (agent_id, key) DO NOTHING",
        )
        .bind(Uuid::new_v4())
        .bind(agent)
        .bind(account)
        .bind(&key)
        .execute(&self.db)
        .await?;
        let row = sqlx::query("SELECT id, status FROM core.team_job WHERE agent_id = $1 AND key = $2")
            .bind(agent)
            .bind(&key)
            .fetch_one(&self.db)
            .await?;
        Ok(json!({"runId": row.get::<Uuid, _>("id"), "status": row.get::<String, _>("status")}))
    }

    /// Queues a run of each of the account's agents that listen to `topic`. `key` names the event, so emitting it
    /// again queues nothing more. `detail` is shown to the run as what happened: build it from ids and the core's own
    /// words only, never from text other people wrote (a file name, a title), since a run reads it. Returns how many
    /// runs were queued.
    pub async fn emit(&self, account: Uuid, topic: &str, key: &str, detail: &str) -> Result<u64> {
        if !is_topic(topic) {
            return Err(bad("A topic is 1 to 64 lowercase letters, digits, dots, dashes or underscores"));
        }
        if key.is_empty() || key.len() > 200 {
            return Err(bad("Name the event with a key of up to 200 characters"));
        }
        if detail.chars().count() > 500 || detail.contains('\0') {
            return Err(bad("An event's detail is at most 500 characters"));
        }
        let made = sqlx::query(&format!(
            "INSERT INTO core.team_job (id, agent_id, account_id, key, status, reason, due_at, finished_at, detail)
             SELECT gen_random_uuid(), a.id, a.account_id, $3,
                    CASE WHEN r.n >= $4 THEN 'skipped' ELSE 'queued' END,
                    CASE WHEN r.n >= $4 THEN '{EVENTS_PER_HOUR} event runs in the last hour already' END,
                    now(), CASE WHEN r.n >= $4 THEN now() END, nullif($5, '')
             FROM core.team_agent a
             CROSS JOIN LATERAL (SELECT count(*) AS n FROM core.team_job j WHERE j.agent_id = a.id
                                 AND j.key LIKE 'event:%' AND j.created_at > now() - interval '1 hour') r
             WHERE a.account_id = $1 AND a.trigger_kind = 'event' AND a.topic = $2 AND a.enabled AND a.deleted_at IS NULL
             ON CONFLICT (agent_id, key) DO NOTHING
             RETURNING status"
        ))
        .bind(account)
        .bind(topic)
        .bind(format!("event:{topic}:{key}"))
        .bind(EVENTS_PER_HOUR)
        .bind(detail)
        .fetch_all(&self.db)
        .await?;
        Ok(made.iter().filter(|row| row.get::<String, _>("status") == "queued").count() as u64)
    }

    /// An agent's runs, newest first. A run's id is the id of its turn in the agent's chat.
    pub async fn runs(&self, account: Uuid, agent: Uuid, limit: i64) -> Result<Value> {
        let chat: Uuid = sqlx::query_scalar("SELECT chat_id FROM core.team_agent WHERE id = $1 AND account_id = $2")
            .bind(agent)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        let rows = sqlx::query(&format!(
            "SELECT id, key, status, reason, attempts,
                    to_char(due_at AT TIME ZONE 'UTC', '{ISO}') AS due_at,
                    to_char(started_at AT TIME ZONE 'UTC', '{ISO}') AS started_at,
                    to_char(finished_at AT TIME ZONE 'UTC', '{ISO}') AS finished_at
             FROM core.team_job WHERE agent_id = $1 ORDER BY created_at DESC LIMIT $2"
        ))
        .bind(agent)
        .bind(limit.clamp(1, 100))
        .fetch_all(&self.db)
        .await?;
        let runs: Vec<Value> = rows
            .iter()
            .map(|row| {
                let key: String = row.get("key");
                json!({
                    "runId": row.get::<Uuid, _>("id"),
                    "kind": kind_of(&key),
                    "status": row.get::<String, _>("status"),
                    "reason": row.get::<Option<String>, _>("reason"),
                    "tries": row.get::<i32, _>("attempts"),
                    "dueAt": row.get::<String, _>("due_at"),
                    "startedAt": row.get::<Option<String>, _>("started_at"),
                    "finishedAt": row.get::<Option<String>, _>("finished_at"),
                })
            })
            .collect();
        Ok(json!({"chatId": chat, "runs": runs}))
    }

    /// What staff see in HQ: the numbers of [`Team::stats`], how many agents there are, and the latest runs that
    /// failed or were skipped, with their reasons. Ids, kinds, times and outcomes only: never a brief or a reply.
    pub async fn health(&self) -> Result<Value> {
        let stats = self.stats().await?;
        let agents = sqlx::query(
            "SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS live,
                    count(*) FILTER (WHERE deleted_at IS NULL AND enabled) AS on,
                    count(*) FILTER (WHERE deleted_at IS NULL AND NOT enabled AND failures >= $1) AS paused,
                    count(DISTINCT account_id) FILTER (WHERE deleted_at IS NULL) AS accounts
             FROM core.team_agent",
        )
        .bind(PAUSE_AFTER_FAILURES)
        .fetch_one(&self.db)
        .await?;
        let problems = sqlx::query(&format!(
            "SELECT id, agent_id, account_id, key, status, reason, attempts, to_char(finished_at AT TIME ZONE 'UTC', '{ISO}') AS at
             FROM core.team_job WHERE status IN ('failed', 'skipped') AND finished_at > now() - interval '1 day'
             ORDER BY finished_at DESC LIMIT 30"
        ))
        .fetch_all(&self.db)
        .await?;
        let problems: Vec<Value> = problems
            .iter()
            .map(|row| {
                json!({
                    "runId": row.get::<Uuid, _>("id"),
                    "agentId": row.get::<Uuid, _>("agent_id"),
                    "accountId": row.get::<Uuid, _>("account_id"),
                    "kind": kind_of(&row.get::<String, _>("key")),
                    "status": row.get::<String, _>("status"),
                    "reason": row.get::<Option<String>, _>("reason"),
                    "tries": row.get::<i32, _>("attempts"),
                    "at": row.get::<String, _>("at"),
                })
            })
            .collect();
        Ok(json!({
            "waiting": stats.waiting,
            "oldestWaitSecs": stats.oldest_wait_secs,
            // Over a minute behind means the scheduler is slow or no core copy is running it.
            "behind": stats.oldest_wait_secs > crate::BEHIND_SECS,
            "running": stats.started,
            "lastHour": stats.last_hour,
            "agents": {"live": agents.get::<i64, _>("live"), "on": agents.get::<i64, _>("on"), "paused": agents.get::<i64, _>("paused"), "accounts": agents.get::<i64, _>("accounts")},
            "problems": problems,
        }))
    }

    /// Deletes finished jobs older than [`crate::KEEP_DAYS`], in batches so no one statement holds many rows. Queued,
    /// leased and started jobs are never touched. Safe on many copies. Returns how many went.
    pub async fn prune(&self) -> Result<u64> {
        let mut gone = 0;
        loop {
            let batch = sqlx::query(
                "DELETE FROM core.team_job WHERE id IN (
                     SELECT id FROM core.team_job WHERE status IN ('done', 'failed', 'skipped')
                     AND finished_at < now() - make_interval(days => $1) LIMIT 1000 FOR UPDATE SKIP LOCKED)",
            )
            .bind(crate::KEEP_DAYS)
            .execute(&self.db)
            .await?
            .rows_affected();
            gone += batch;
            if batch < 1000 {
                return Ok(gone);
            }
        }
    }

    pub async fn stats(&self) -> Result<Stats> {
        let row = sqlx::query(
            "SELECT count(*) FILTER (WHERE status = 'queued' AND not_before <= now()) AS waiting,
                    coalesce(extract(epoch FROM now() - min(not_before) FILTER (WHERE status = 'queued' AND not_before <= now())), 0)::bigint AS oldest,
                    count(*) FILTER (WHERE status = 'started') AS started
             FROM core.team_job WHERE status IN ('queued', 'leased', 'started')",
        )
        .fetch_one(&self.db)
        .await?;
        let outcomes =
            sqlx::query("SELECT status, count(*) AS n FROM core.team_job WHERE finished_at > now() - interval '1 hour' GROUP BY status ORDER BY status")
                .fetch_all(&self.db)
                .await?;
        let mut last_hour = serde_json::Map::new();
        for row in outcomes {
            last_hour.insert(row.get("status"), json!(row.get::<i64, _>("n")));
        }
        Ok(Stats {
            waiting: row.get("waiting"),
            oldest_wait_secs: row.get("oldest"),
            started: row.get("started"),
            last_hour: Value::Object(last_hour),
        })
    }
}

/// One more failed run in a row; enough of them pause the agent with the reason shown to the member.
async fn failed_run(tx: &mut sqlx::PgConnection, agent: Uuid, why: &str) -> Result<()> {
    let reason = format!(
        "Paused after {PAUSE_AFTER_FAILURES} failed runs in a row. Last: {}",
        why.chars().take(120).collect::<String>()
    );
    sqlx::query(
        "UPDATE core.team_agent SET failures = failures + 1,
             enabled = enabled AND failures + 1 < $2,
             next_fire_at = CASE WHEN failures + 1 >= $2 THEN NULL ELSE next_fire_at END,
             paused_reason = CASE WHEN failures + 1 >= $2 THEN $3 ELSE paused_reason END
         WHERE id = $1",
    )
    .bind(agent)
    .bind(PAUSE_AFTER_FAILURES)
    .bind(reason)
    .execute(tx)
    .await?;
    Ok(())
}
