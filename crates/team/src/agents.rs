//! Agents: made, changed, listed and removed only by their owner. Anyone else gets a 404, as if none existed.
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{MAX_AGENTS, MAX_BRIEF, MAX_NAME, Team, cron::Civil, cron::Cron, trigger::MAX_ONCE_DAYS, trigger::Trigger};

/// Moments go out as UTC ISO 8601, like the calendar's.
pub(crate) const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Clone, Debug, Deserialize)]
pub struct NewAgent {
    pub name: String,
    pub brief: String,
    pub model: String,
    pub trigger: Trigger,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct AgentChange {
    pub name: Option<String>,
    pub brief: Option<String>,
    pub model: Option<String>,
    pub trigger: Option<Trigger>,
    pub enabled: Option<bool>,
}

pub(crate) fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "No such agent".into())
}

fn check_text(name: &str, brief: &str, model: &str) -> Result<()> {
    if name.trim().is_empty() || name.chars().count() > MAX_NAME || name.contains('\0') {
        return Err(bad("Give the agent a name of up to 80 characters"));
    }
    if brief.trim().is_empty() || brief.chars().count() > MAX_BRIEF || brief.contains('\0') {
        return Err(bad("Write a brief of up to 8,000 characters"));
    }
    if model.trim().is_empty() || model.len() > 100 || model.contains('\0') {
        return Err(bad("Name the model the agent uses"));
    }
    Ok(())
}

const COLUMNS: &str = "id, chat_id, name, brief, model, trigger_kind, cron, zone, every_secs, topic, enabled, paused_reason, failures,
    to_char(once_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS once_at,
    to_char(next_fire_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS next_fire_at,
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at,
    to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated_at";

fn trigger_of(row: &PgRow) -> Value {
    match row.get::<String, _>("trigger_kind").as_str() {
        "cron" => json!({"kind": "cron", "cron": row.get::<String, _>("cron"), "zone": row.get::<String, _>("zone")}),
        "every" => json!({"kind": "every", "seconds": row.get::<i32, _>("every_secs")}),
        "once" => json!({"kind": "once", "at": row.get::<Option<String>, _>("once_at")}),
        _ => json!({"kind": "event", "topic": row.get::<String, _>("topic")}),
    }
}

fn view(row: &PgRow) -> Value {
    json!({
        "agentId": row.get::<Uuid, _>("id"),
        "chatId": row.get::<Uuid, _>("chat_id"),
        "name": row.get::<String, _>("name"),
        "brief": row.get::<String, _>("brief"),
        "model": row.get::<String, _>("model"),
        "trigger": trigger_of(row),
        "enabled": row.get::<bool, _>("enabled"),
        "pausedReason": row.get::<Option<String>, _>("paused_reason"),
        "failures": row.get::<i32, _>("failures"),
        "nextRunAt": row.get::<Option<String>, _>("next_fire_at"),
        "createdAt": row.get::<String, _>("created_at"),
        "updatedAt": row.get::<String, _>("updated_at"),
    })
}

/// The first wall-clock minute after now that `cron` fits in `zone`, as Postgres reads a `timestamp`, and only if
/// that minute is still ahead once turned into a moment (around a clock change it may not be).
pub(crate) async fn next_cron(conn: &mut PgConnection, cron: &Cron, zone: &str) -> Result<Option<String>> {
    let now: String = sqlx::query_scalar("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI')")
        .bind(zone)
        .fetch_one(&mut *conn)
        .await?;
    let mut after = Civil::parse(&now).ok_or_else(|| Error(StatusCode::INTERNAL_SERVER_ERROR, "Could not read the time".into()))?;
    for _ in 0..4 {
        let Some(next) = cron.next_after(after) else { return Ok(None) };
        let text = next.to_string();
        let ahead: bool = sqlx::query_scalar("SELECT ($1::timestamp AT TIME ZONE $2) > now()")
            .bind(&text)
            .bind(zone)
            .fetch_one(&mut *conn)
            .await?;
        if ahead {
            return Ok(Some(text));
        }
        after = next;
    }
    Ok(None)
}

/// Checks what only Postgres can (the zone, the one-off moment) and sets `next_fire_at` for the agent's trigger.
/// Off agents and event agents have none.
async fn schedule(conn: &mut PgConnection, agent: Uuid, trigger: &Trigger, enabled: bool) -> Result<()> {
    match trigger {
        Trigger::Cron { cron, zone } => {
            let known: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1)")
                .bind(zone)
                .fetch_one(&mut *conn)
                .await?;
            if !known {
                return Err(bad("Name a time zone such as Asia/Bangkok or UTC"));
            }
            let parsed = Cron::parse(cron).map_err(|error| bad(&error.0))?;
            let next = if enabled { next_cron(conn, &parsed, zone).await? } else { None };
            if enabled && next.is_none() {
                return Err(bad("That schedule never comes"));
            }
            sqlx::query("UPDATE core.team_agent SET next_fire_at = ($2::timestamp AT TIME ZONE $3) WHERE id = $1")
                .bind(agent)
                .bind(next)
                .bind(zone)
                .execute(&mut *conn)
                .await?;
        }
        Trigger::Every { seconds } => {
            sqlx::query("UPDATE core.team_agent SET next_fire_at = CASE WHEN $2 THEN now() + make_interval(secs => $3) END WHERE id = $1")
                .bind(agent)
                .bind(enabled)
                .bind(*seconds as f64)
                .execute(&mut *conn)
                .await?;
        }
        Trigger::Once { at } => {
            let row = sqlx::query(
                "SELECT pg_input_is_valid($1, 'timestamptz') AS valid,
                        CASE WHEN pg_input_is_valid($1, 'timestamptz')
                             THEN $1::timestamptz > now() AND $1::timestamptz < now() + make_interval(days => $2) END AS inside",
            )
            .bind(at)
            .bind(MAX_ONCE_DAYS as i32)
            .fetch_one(&mut *conn)
            .await?;
            if !row.get::<bool, _>("valid") {
                return Err(bad("Say when to run, such as 2026-12-24T09:00:00+07:00"));
            }
            // A one-off agent turned back on after it ran keeps its moment but has nothing left to run.
            let inside = row.get::<Option<bool>, _>("inside") == Some(true);
            if enabled && !inside {
                return Err(bad("A one-off run must be in the next 366 days"));
            }
            sqlx::query("UPDATE core.team_agent SET once_at = $2::timestamptz, next_fire_at = CASE WHEN $3 THEN $2::timestamptz END WHERE id = $1")
                .bind(agent)
                .bind(at)
                .bind(enabled)
                .execute(&mut *conn)
                .await?;
        }
        Trigger::Event { .. } => {
            sqlx::query("UPDATE core.team_agent SET next_fire_at = NULL WHERE id = $1")
                .bind(agent)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

fn trigger_columns(trigger: &Trigger) -> (Option<&str>, Option<&str>, Option<i32>, Option<&str>) {
    match trigger {
        Trigger::Cron { cron, zone } => (Some(cron), Some(zone), None, None),
        Trigger::Every { seconds } => (None, None, Some(*seconds as i32), None),
        Trigger::Once { .. } => (None, None, None, None),
        Trigger::Event { topic } => (None, None, None, Some(topic)),
    }
}

impl Team {
    /// A new agent. `once` names the request: making it again with the same `once` returns the first one.
    pub async fn create(&self, account: Uuid, agent: &NewAgent, once: &str) -> Result<Value> {
        check_text(&agent.name, &agent.brief, &agent.model)?;
        agent.trigger.check()?;
        if once.is_empty() || once.len() > 200 {
            return Err(bad("Name the request with a key of up to 200 characters"));
        }
        let mut tx = self.db.begin().await?;
        // Holding the account row makes the agent count exact.
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| Error(StatusCode::FORBIDDEN, "No account".into()))?;
        let earlier: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.team_agent WHERE account_id = $1 AND once_key = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = earlier {
            tx.commit().await?;
            return self.read(account, id).await;
        }
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.team_agent WHERE account_id = $1 AND deleted_at IS NULL")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if count >= MAX_AGENTS {
            return Err(Error(StatusCode::CONFLICT, "You have 20 agents; remove one first".into()));
        }
        let id = Uuid::new_v4();
        let (cron, zone, every, topic) = trigger_columns(&agent.trigger);
        sqlx::query(
            "INSERT INTO core.team_agent (id, account_id, chat_id, name, brief, model, trigger_kind, cron, zone, every_secs, topic,
                 enabled, paused_reason, once_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, 'UTC'), $10, $11, $12, CASE WHEN NOT $12 THEN 'Turned off' END, $13)",
        )
        .bind(id)
        .bind(account)
        .bind(Uuid::new_v4())
        .bind(agent.name.trim())
        .bind(agent.brief.trim())
        .bind(agent.model.trim())
        .bind(agent.trigger.kind())
        .bind(cron)
        .bind(zone)
        .bind(every)
        .bind(topic)
        .bind(agent.enabled)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        schedule(&mut tx, id, &agent.trigger, agent.enabled).await?;
        tx.commit().await?;
        tracing::info!(target: "team.agent", agent = %id, account = %account, kind = agent.trigger.kind(), "agent made");
        self.read(account, id).await
    }

    pub async fn list(&self, account: Uuid) -> Result<Vec<Value>> {
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.team_agent WHERE account_id = $1 AND deleted_at IS NULL ORDER BY created_at"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(view).collect())
    }

    pub async fn read(&self, account: Uuid, agent: Uuid) -> Result<Value> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.team_agent WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL"
        ))
        .bind(agent)
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(missing)?;
        Ok(view(&row))
    }

    /// Changes what is given. A new trigger, or turning the agent on, sets its next run afresh; turning it on also
    /// clears the failures that paused it.
    pub async fn change(&self, account: Uuid, agent: Uuid, change: &AgentChange) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.team_agent WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL FOR UPDATE"
        ))
        .bind(agent)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        let name = change.name.clone().unwrap_or_else(|| row.get("name"));
        let brief = change.brief.clone().unwrap_or_else(|| row.get("brief"));
        let model = change.model.clone().unwrap_or_else(|| row.get("model"));
        check_text(&name, &brief, &model)?;
        let was_on: bool = row.get("enabled");
        let enabled = change.enabled.unwrap_or(was_on);
        let current: Trigger = serde_json::from_value(trigger_of(&row)).map_err(|_| bad("The agent's trigger could not be read"))?;
        let trigger = change.trigger.clone().unwrap_or(current);
        trigger.check()?;
        let (cron, zone, every, topic) = trigger_columns(&trigger);
        sqlx::query(
            "UPDATE core.team_agent SET name = $2, brief = $3, model = $4, trigger_kind = $5, cron = $6, zone = coalesce($7, zone),
                 every_secs = $8, topic = $9, enabled = $10, updated_at = now(),
                 failures = CASE WHEN $10 AND NOT $11 THEN 0 ELSE failures END,
                 paused_reason = CASE WHEN $10 THEN NULL WHEN $11 THEN 'Turned off' ELSE paused_reason END
             WHERE id = $1",
        )
        .bind(agent)
        .bind(name.trim())
        .bind(brief.trim())
        .bind(model.trim())
        .bind(trigger.kind())
        .bind(cron)
        .bind(zone)
        .bind(every)
        .bind(topic)
        .bind(enabled)
        .bind(was_on)
        .execute(&mut *tx)
        .await?;
        if change.trigger.is_some() || enabled != was_on {
            schedule(&mut tx, agent, &trigger, enabled).await?;
        }
        tx.commit().await?;
        tracing::info!(target: "team.agent", agent = %agent, account = %account, enabled, "agent changed");
        self.read(account, agent).await
    }

    /// Removes the agent; jobs that have not started are skipped. Its chat and past runs stay.
    pub async fn remove(&self, account: Uuid, agent: Uuid) -> Result<()> {
        let mut tx = self.db.begin().await?;
        let done = sqlx::query(
            "UPDATE core.team_agent SET deleted_at = now(), enabled = false, next_fire_at = NULL, updated_at = now()
             WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL",
        )
        .bind(agent)
        .bind(account)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        sqlx::query(
            "UPDATE core.team_job SET status = 'skipped', reason = 'The agent was removed', finished_at = now(), lease_until = NULL
             WHERE agent_id = $1 AND status IN ('queued', 'leased')",
        )
        .bind(agent)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(target: "team.agent", agent = %agent, account = %account, "agent removed");
        Ok(())
    }
}
