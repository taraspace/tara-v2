//! How long each part of a reply took. The core writes one row per run of a turn, the events route one per
//! connection, and an app may send its own. Only times and counts are kept, never what was said.
//!
//! `tara-core profile [chat or turn id] [--last N]` prints them as timelines.
use std::{fmt::Write as _, sync::Mutex, time::Instant};

use serde_json::{Map, Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::store;

const MAX_MARKS: usize = 400;
const MAX_CLIENT_BYTES: usize = 16 * 1024;
/// Rows an app may add to one turn: one per time it followed the reply is plenty.
const MAX_CLIENT_ROWS: i64 = 20;
const CLIENTS: [&str; 3] = ["web", "cli", "desktop"];

/// Moments in one run, in milliseconds from its start.
pub(crate) struct Profile {
    started: Instant,
    marks: Mutex<Vec<Value>>,
}

impl Profile {
    pub(crate) fn new() -> Self {
        Self {
            started: Instant::now(),
            marks: Mutex::default(),
        }
    }

    pub(crate) fn ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    /// Notes that `what` happened now. `detail` is an object of counts and names, never content.
    pub(crate) fn mark(&self, what: &str, detail: Value) {
        let mut mark = json!({"ms": self.ms(), "what": what});
        if let (Some(mark), Value::Object(detail)) = (mark.as_object_mut(), detail) {
            mark.extend(detail);
        }
        let mut marks = self.marks.lock().expect("never poisoned");
        if marks.len() < MAX_MARKS {
            marks.push(mark);
        }
    }

    pub(crate) fn marks(&self) -> Vec<Value> {
        self.marks.lock().expect("never poisoned").clone()
    }
}

/// Text this long still fits the table's 32 KiB: `jsonb` takes up to twice the room for many small marks.
const MAX_CORE_BYTES: usize = 16_000;

/// Leaves out marks in the middle of a very long reply until the rest fits, and says how many.
fn fitted(body: &Value) -> Value {
    let mut body = body.clone();
    let mut dropped = 0;
    while body.to_string().len() > MAX_CORE_BYTES {
        let Some(marks) = body["marks"].as_array_mut().filter(|marks| marks.len() > 2) else {
            break;
        };
        let cut = (marks.len() / 4).max(1);
        let from = (marks.len() - cut) / 2;
        marks.drain(from..from + cut);
        dropped += cut;
        body["marks_left_out"] = json!(dropped);
    }
    body
}

/// Keeps a row. A profile that cannot be saved is logged and forgotten: it never fails a reply.
pub(crate) async fn save(db: &PgPool, turn: Uuid, source: &str, body: &Value) {
    let result = sqlx::query("INSERT INTO core.turn_profile (turn_id, source, body) VALUES ($1, $2, $3)")
        .bind(turn)
        .bind(source)
        .bind(fitted(body))
        .execute(db)
        .await;
    if let Err(error) = result {
        tracing::warn!(%turn, source, %error, "could not save a profile");
    }
}

/// What an app measured while it showed the person's own turn.
pub(crate) async fn save_client(db: &PgPool, account: Uuid, turn: Uuid, body: Value) -> Result<()> {
    store::status(db, account, turn).await?;
    let source = body["source"]
        .as_str()
        .filter(|source| CLIENTS.contains(source))
        .ok_or_else(|| bad("Name the app: web, cli or desktop"))?;
    if !body.is_object() || serde_json::to_string(&body).map_or(true, |text| text.len() > MAX_CLIENT_BYTES || text.contains("\\u0000")) {
        return Err(bad("A profile is an object of up to 16 KiB"));
    }
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn_profile WHERE turn_id = $1 AND source = ANY($2)")
        .bind(turn)
        .bind(&CLIENTS[..])
        .fetch_one(db)
        .await?;
    if rows >= MAX_CLIENT_ROWS {
        return Err(Error(StatusCode::TOO_MANY_REQUESTS, "This reply has enough profiles".into()));
    }
    sqlx::query("INSERT INTO core.turn_profile (turn_id, source, body) VALUES ($1, $2, $3)")
        .bind(turn)
        .bind(source.to_owned())
        .bind(&body)
        .execute(db)
        .await?;
    Ok(())
}

/// Timelines of the newest `last` turns, or of one turn, one chat, or a reply's subagents.
pub async fn report(db: &PgPool, of: Option<Uuid>, last: i64) -> Result<String> {
    let turns = sqlx::query(
        "SELECT id, chat_id, parent_id, model, effort, status, error, created_at,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS') AS sent,
                extract(epoch FROM coalesce(finished_at, now()) - created_at)::float8 * 1000 AS took
         FROM core.turn WHERE $1::uuid IS NULL OR id = $1 OR chat_id = $1 OR parent_id = $1
         ORDER BY created_at DESC LIMIT $2",
    )
    .bind(of)
    .bind(last)
    .fetch_all(db)
    .await?;
    let ids: Vec<Uuid> = turns.iter().map(|row| row.get("id")).collect();
    let rows = sqlx::query("SELECT turn_id, source, body FROM core.turn_profile WHERE turn_id = ANY($1) ORDER BY id")
        .bind(&ids)
        .fetch_all(db)
        .await?;
    let requests: Vec<Uuid> = rows
        .iter()
        .flat_map(|row| row.get::<Value, _>("body")["marks"].as_array().cloned().unwrap_or_default())
        .filter_map(|mark| mark["request_id"].as_str().and_then(|id| id.parse().ok()))
        .collect();
    let calls = sqlx::query(
        "SELECT id, provider, upstream_model, status, ttfb_ms, latency_ms, attempts, input_tokens, output_tokens
         FROM core.generation WHERE id = ANY($1)",
    )
    .bind(&requests)
    .fetch_all(db)
    .await?;

    let mut out = String::new();
    if turns.is_empty() {
        out.push_str("No turns found.\n");
    }
    for turn in turns.iter().rev() {
        let id: Uuid = turn.get("id");
        let subagent = turn
            .get::<Option<Uuid>, _>("parent_id")
            .map(|p| format!("  subagent of {p}"))
            .unwrap_or_default();
        let effort = turn.get::<Option<String>, _>("effort").map(|e| format!("(effort {e})")).unwrap_or_default();
        let sent = format!("{} UTC", turn.get::<String, _>("sent"));
        let error = turn.get::<Option<String>, _>("error").map(|e| format!("  error: {e}")).unwrap_or_default();
        let _ = writeln!(
            out,
            "\n━━ turn {id}  chat {}{}\n   {} {}  {}  sent {}  took {}{}",
            turn.get::<Uuid, _>("chat_id"),
            subagent,
            turn.get::<String, _>("model"),
            effort,
            turn.get::<String, _>("status"),
            sent,
            ms(turn.get::<f64, _>("took") as u64),
            error,
        );
        let mine: Vec<_> = rows.iter().filter(|row| row.get::<Uuid, _>("turn_id") == id).collect();
        if mine.is_empty() {
            out.push_str("   (no profile: made before profiling, or never run)\n");
        }
        for row in mine {
            let source: String = row.get("source");
            let body: Value = row.get("body");
            describe(&mut out, &source, &body, &calls);
        }
    }
    Ok(out)
}

fn ms(value: u64) -> String {
    if value >= 10_000 {
        format!("{:.1}s", value as f64 / 1000.0)
    } else {
        format!("{value}ms")
    }
}

/// The fields of an object that are not already shown, as `name=value`.
fn rest(object: &Map<String, Value>, shown: &[&str]) -> String {
    object
        .iter()
        .filter(|(name, value)| !shown.contains(&name.as_str()) && !value.is_null())
        .map(|(name, value)| match value {
            Value::String(text) => format!("{name}={text}"),
            other => format!("{name}={other}"),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn describe(out: &mut String, source: &str, body: &Value, calls: &[sqlx::postgres::PgRow]) {
    let Some(object) = body.as_object() else { return };
    let _ = writeln!(out, "   ┌ {source}  {}", rest(object, &["marks", "source"]));
    let mut previous = 0;
    for mark in body["marks"].as_array().into_iter().flatten() {
        let Some(mark) = mark.as_object() else { continue };
        let at = mark.get("ms").and_then(Value::as_u64).unwrap_or(0);
        let what = mark.get("what").and_then(Value::as_str).unwrap_or("?");
        let mut line = format!(
            "   │ {:>8}  (+{:>6})  {what:<16} {}",
            ms(at),
            ms(at.saturating_sub(previous)),
            rest(mark, &["ms", "what"])
        );
        // The gateway's own record of the call: which provider, and when its first byte came.
        if let Some(call) = mark
            .get("request_id")
            .and_then(Value::as_str)
            .and_then(|id| calls.iter().find(|call| call.get::<Uuid, _>("id").to_string() == id))
        {
            let _ = write!(
                line,
                "  ← {} {} status {} provider-ttfb {} total {} tries {} tokens {}/{}",
                call.get::<Option<String>, _>("provider").unwrap_or_default(),
                call.get::<Option<String>, _>("upstream_model").unwrap_or_default(),
                call.get::<i32, _>("status"),
                call.get::<Option<i64>, _>("ttfb_ms").map_or("?".into(), |v| ms(v as u64)),
                ms(call.get::<i64, _>("latency_ms") as u64),
                call.get::<i32, _>("attempts"),
                call.get::<Option<i64>, _>("input_tokens").unwrap_or(0),
                call.get::<Option<i64>, _>("output_tokens").unwrap_or(0),
            );
        }
        out.push_str(line.trim_end());
        out.push('\n');
        previous = at;
    }
    out.push_str("   └\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_very_long_reply_keeps_its_start_and_end() {
        let marks: Vec<Value> = (0..MAX_MARKS)
            .map(|n| json!({"ms": n, "what": "tool", "name": "a_tool_with_a_long_name"}))
            .collect();
        let kept = fitted(&json!({"ms": 1, "marks": marks}));
        assert!(kept.to_string().len() <= MAX_CORE_BYTES);
        let left = kept["marks"].as_array().unwrap();
        assert_eq!(
            (left[0]["ms"].as_u64(), left.last().unwrap()["ms"].as_u64()),
            (Some(0), Some(MAX_MARKS as u64 - 1))
        );
        assert_eq!(left.len() as u64 + kept["marks_left_out"].as_u64().unwrap(), MAX_MARKS as u64);
        let small = json!({"ms": 1, "marks": [{"ms": 1, "what": "a"}]});
        assert_eq!(fitted(&small), small);
    }
}
