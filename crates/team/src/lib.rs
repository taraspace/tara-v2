//! TaraTeam: a member's proactive agents. Each agent has a brief, a model and one trigger (cron, every, once or an
//! event); each time the trigger fires, the scheduler starts a Tara reply in the agent's own chat, on the member's
//! credit. This crate owns `core.team_agent` and `core.team_job`.
//!
//! The scheduler keeps nothing in memory that matters. Every fire is a job row, unique on `(agent_id, key)`, so a
//! fire is queued once however many core copies plan it. A job is taken with a lease (`lease_until`, `epoch`), so
//! one copy runs it and a copy that lost its lease cannot write over the new owner. The chat turn's id is the job's
//! id and the chat crate ignores a second send of the same turn, so a crash between "turn made" and "job marked
//! started" cannot make two replies. The whole design is in AGENTS.md under TaraTeam.
#![forbid(unsafe_code)]

mod agents;
pub mod backoff;
pub mod cron;
mod jobs;
mod tools;
mod trigger;

use std::{future::Future, pin::Pin, sync::Arc, time::Duration};

use sqlx::PgPool;
use uuid::Uuid;

pub use agents::{AgentChange, NewAgent};
pub use jobs::{Stats, Tick};
pub use tools::Spec;
pub use trigger::Trigger;

pub const MAX_NAME: usize = 80;
pub const MAX_BRIEF: usize = 8000;
pub const MAX_AGENTS: i64 = 20;
/// Failed runs in a row that pause an agent.
pub const PAUSE_AFTER_FAILURES: i32 = 3;
/// Tries to start one job before it fails.
pub const MAX_TRIES: i32 = 5;
/// A fire missed by more than this (the core was down) is skipped, not run late.
pub const GRACE_SECS: i64 = 3600;
/// Event runs per agent in an hour; more are recorded as skipped.
pub const EVENTS_PER_HOUR: i64 = 60;
/// A run that has waited this long to start means the scheduler is behind or not running.
pub const BEHIND_SECS: i64 = 60;
/// Finished jobs are kept this long, then pruned. Their replies stay in the agents' chats.
pub const KEEP_DAYS: i32 = 90;

/// What the scheduler may spend. The defaults are the ones in the design; tests shrink them.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// Runs going at once per account, so proactive work never takes all of a member's chat slots.
    pub per_account: i64,
    /// Runs per agent in 24 hours.
    pub per_agent_day: i64,
    /// The paid balance (units, 1,000 = $1) a run needs before it starts.
    pub min_balance: i64,
    /// How long a claim holds a job.
    pub lease: Duration,
    /// Jobs started at once by one core copy.
    pub at_once: usize,
    /// Model calls one run may make before it ends as failed: the ceiling on what a run spends (a chat reply
    /// allows 100).
    pub run_steps: i32,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            per_account: 2,
            per_agent_day: 48,
            min_balance: 100,
            lease: Duration::from_secs(60),
            at_once: 8,
            run_steps: 30,
        }
    }
}

/// One run to start: a turn in the agent's chat, as if the member had sent `text`.
#[derive(Clone, Debug)]
pub struct Start {
    pub account: Uuid,
    pub chat: Uuid,
    /// The job's id.
    pub turn: Uuid,
    pub model: String,
    pub text: String,
    /// The run ends as failed after this many model calls.
    pub max_steps: i32,
}

/// Where a started run's turn is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TurnState {
    /// Queued, running or waiting.
    Active,
    Done,
    /// Failed or stopped, with what the chat said.
    Failed(String),
}

pub type Pending<'a, T> = Pin<Box<dyn Future<Output = tara_db::Result<T>> + Send + 'a>>;

/// How runs are made. The core gives one that uses `tara_chat`; tests give their own.
pub trait Runner: Send + Sync {
    /// Starts the turn. Starting the same `turn` again must change nothing.
    fn start<'a>(&'a self, run: &'a Start) -> Pending<'a, ()>;
    fn state(&self, account: Uuid, turn: Uuid) -> Pending<'_, TurnState>;
}

#[derive(Clone)]
pub struct Team {
    db: PgPool,
    limits: Limits,
}

impl Team {
    pub fn new(db: PgPool) -> Self {
        Self { db, limits: Limits::default() }
    }

    pub fn with_limits(self, limits: Limits) -> Self {
        Self { limits, ..self }
    }

    pub fn limits(&self) -> Limits {
        self.limits
    }

    /// The scheduler: run it once on every core copy (`tokio::spawn(team.work(runner))`). It plans due agents,
    /// starts jobs and follows started ones until the process ends.
    pub async fn work(self, runner: Arc<dyn Runner>) {
        let mut last_follow = std::time::Instant::now() - Duration::from_secs(60);
        let mut last_health = std::time::Instant::now();
        let mut last_prune = std::time::Instant::now() - Duration::from_secs(3600);
        loop {
            if last_prune.elapsed() >= Duration::from_secs(3600) {
                last_prune = std::time::Instant::now();
                match self.prune().await {
                    Ok(0) => {}
                    Ok(gone) => tracing::info!(target: "team.job", gone, "old jobs pruned"),
                    Err(error) => tracing::warn!(target: "team.job", error = %error.1, "old jobs not pruned"),
                }
            }
            // Behind is logged as an error once a minute, so log alerts catch a scheduler that stalls; HQ shows it too.
            if last_health.elapsed() >= Duration::from_secs(60) {
                last_health = std::time::Instant::now();
                match self.stats().await {
                    Ok(stats) if stats.oldest_wait_secs > BEHIND_SECS => tracing::error!(
                        target: "team.health", waiting = stats.waiting, oldest_wait_secs = stats.oldest_wait_secs,
                        running = stats.started, "team scheduler is behind"
                    ),
                    Ok(_) => {}
                    Err(error) => tracing::warn!(target: "team.health", error = %error.1, "team health not read"),
                }
            }
            let follow = last_follow.elapsed() >= Duration::from_secs(5);
            if follow {
                last_follow = std::time::Instant::now();
            }
            match self.tick(runner.as_ref(), follow).await {
                // Something was started: look again at once, there may be more.
                Ok(tick) if tick.started + tick.retried + tick.skipped > 0 => continue,
                Ok(_) => {}
                Err(error) => tracing::error!(error = %error.1, "team scheduler tick failed"),
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
}
