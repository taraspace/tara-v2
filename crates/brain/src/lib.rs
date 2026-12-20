//! Brain: a person's own chats and what Tara did in them, drawn as a map (the Constellation) and a timeline per chat.
//! It reads `core.chat`, `core.turn`, `core.tool_run` and `core.chat_brain` (the title note, summary and embedding the chat crate writes) and writes nothing. Only the owner sees any of it; someone
//! else's chat is a 404. It holds names, times, counts and each chat's own short summary, never message text, arguments or results.
//! Later a team shares a map (`docs/brain.md`); that needs its own tables and is not built.
#![forbid(unsafe_code)]

mod tools;

use serde::Serialize;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

pub use tools::Spec;

/// Chats drawn on one map.
pub const MAX_SESSIONS: i64 = 80;
const MAX_CALLS: i64 = 500;

const TIME: &str = "'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'";

#[derive(Clone)]
pub struct Brain {
    db: PgPool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: Uuid,
    pub title: String,
    /// `session` for a normal chat, `fellow` for a fellow's channel.
    pub kind: String,
    /// A retired fellow's channel stays on the map; its record is kept.
    pub archived: bool,
    pub updated_at: String,
    pub turns: i64,
    pub calls: i64,
    /// A one or two sentence note on the chat (`core.chat_brain`), empty until one is written. Shown only to its owner.
    pub summary: String,
    /// Chats that are about the same thing share a number; -1 when the chat has no embedding yet.
    pub topic: i32,
}

/// What a tool call does to the world, decided from the tool's name (every tool is named verb first), so it also
/// sorts the calls saved before this existed.
pub fn kind(tool: &str) -> &'static str {
    const READ: &[&str] = &[
        "list_",
        "read_",
        "get_",
        "search_",
        "find_",
        "view_",
        "check_",
        "lookup_",
        "describe_",
        "plan_",
        "render_",
        "web_search",
        "open_app",
        "close_app",
        "show_",
        "connector_read",
        "connector_tools",
        "lsi_search",
        "lsi_read",
        "lsi_novelty",
        "lsi_questions",
        "lsi_domains",
        "lsi_topics",
        "crafts_",
        "local_read",
        "local_list",
        "local_search",
        "local_gpu",
        "project_rules",
        "brain_",
    ];
    const WRITE: &[&str] = &[
        "write_",
        "edit_",
        "add_",
        "create_",
        "save_",
        "update_",
        "set_",
        "rename_",
        "put_",
        "make_",
        "submit_",
        "feature_",
        "pin_",
        "lsi_add",
        "lsi_submit",
        "local_write",
        "local_edit",
        "remember",
        "mark_",
        "apply_",
    ];
    const DELETE: &[&str] = &["delete_", "archive_", "revoke_", "remove_", "undo_", "cancel_"];
    let starts = |list: &[&str]| list.iter().any(|prefix| tool.starts_with(prefix));
    if tool == "spawn_agent" {
        "agent"
    } else if tool.starts_with("ask_") {
        "ask"
    } else if starts(DELETE) {
        "delete"
    } else if starts(READ) {
        "read"
    } else if starts(WRITE) {
        "write"
    } else {
        "action"
    }
}

/// A chat used a tool this many times.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub chat_id: Uuid,
    pub tool: String,
    pub kind: &'static str,
    pub count: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub sessions: Vec<Session>,
    pub links: Vec<Link>,
    /// Chats close in meaning, from the embeddings.
    pub similar: Vec<Similar>,
    /// Helpers (subagents) the chats started, with the tools each used.
    pub helpers: Vec<Helper>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Helper {
    pub id: Uuid,
    pub chat_id: Uuid,
    pub status: String,
    pub tools: Vec<HelperTool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperTool {
    pub tool: String,
    pub kind: &'static str,
    pub count: i64,
}

/// Helpers drawn on one map.
const MAX_HELPERS: i64 = 60;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Similar {
    pub a: Uuid,
    pub b: Uuid,
    /// Cosine similarity, 0 to 1.
    pub score: f32,
}

/// Neighbours kept for each chat, the least score that draws a line, and the score at which two chats are one topic.
const NEIGHBOURS: usize = 3;
const LINE: f32 = 0.45;
const TOPIC: f32 = 0.6;

fn find(parent: &mut [usize], mut at: usize) -> usize {
    while parent[at] != at {
        parent[at] = parent[parent[at]];
        at = parent[at];
    }
    at
}

/// Lines between each chat and its closest ones, and a topic number for every chat (chats joined by a strong line share one).
fn similarity(vectors: &[Option<Vec<f32>>]) -> (Vec<(usize, usize, f32)>, Vec<i32>) {
    let n = vectors.len();
    let mut pairs: Vec<(usize, usize, f32)> = Vec::new();
    for i in 0..n {
        let Some(a) = &vectors[i] else { continue };
        let mut near: Vec<(usize, f32)> = (0..n)
            .filter(|&j| j != i)
            .filter_map(|j| {
                let b = vectors[j].as_ref().filter(|b| b.len() == a.len())?;
                Some((j, a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>()))
            })
            .filter(|&(_, score)| score >= LINE)
            .collect();
        near.sort_by(|x, y| y.1.total_cmp(&x.1));
        pairs.extend(near.into_iter().take(NEIGHBOURS).map(|(j, score)| (i.min(j), i.max(j), score)));
    }
    pairs.sort_by_key(|x| (x.0, x.1));
    pairs.dedup_by(|x, y| x.0 == y.0 && x.1 == y.1);
    let mut parent: Vec<usize> = (0..n).collect();
    for &(a, b, score) in &pairs {
        if score >= TOPIC {
            let (x, y) = (find(&mut parent, a), find(&mut parent, b));
            parent[x] = y;
        }
    }
    let mut numbers: Vec<(usize, i32)> = Vec::new();
    let topics = (0..n)
        .map(|i| {
            if vectors[i].is_none() {
                return -1;
            }
            let root = find(&mut parent, i);
            match numbers.iter().find(|(r, _)| *r == root) {
                Some(&(_, number)) => number,
                None => {
                    let number = numbers.len() as i32;
                    numbers.push((root, number));
                    number
                }
            }
        })
        .collect();
    (pairs, topics)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub turn_id: Uuid,
    pub name: String,
    pub kind: &'static str,
    pub ok: Option<bool>,
    pub at: String,
    pub millis: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub model: String,
    pub status: String,
    pub subagent: bool,
    pub at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    pub session: Session,
    pub turns: Vec<Turn>,
    pub calls: Vec<Call>,
}

/// The same answer for a chat that is not there and one that is someone else's.
fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such chat".into())
}

impl Brain {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// The person's latest chats and which tools each used.
    pub async fn graph(&self, account: Uuid) -> Result<Graph> {
        let sql = format!(
            "SELECT c.id, c.title, c.kind, c.archived_at IS NOT NULL AS archived, to_char(c.updated_at AT TIME ZONE 'UTC', {TIME}) AS updated,
                    (SELECT count(*) FROM core.turn t WHERE t.chat_id = c.id) AS turns,
                    (SELECT count(*) FROM core.tool_run r JOIN core.turn t ON t.id = r.turn_id WHERE t.chat_id = c.id) AS calls,
                    coalesce(b.summary, '') AS summary, b.embedding
             FROM core.chat c LEFT JOIN core.chat_brain b ON b.chat_id = c.id AND cardinality(b.embedding) > 0
             WHERE c.account_id = $1 AND (c.archived_at IS NULL OR c.kind IN ('fellow', 'fellow_task'))
             ORDER BY c.updated_at DESC LIMIT {MAX_SESSIONS}"
        );
        let rows = sqlx::query(&sql).bind(account).fetch_all(&self.db).await?;
        let vectors: Vec<Option<Vec<f32>>> = rows.iter().map(|row| row.get::<Option<Vec<f32>>, _>("embedding")).collect();
        let (pairs, topics) = similarity(&vectors);
        let sessions: Vec<Session> = rows
            .iter()
            .zip(&topics)
            .map(|(row, &topic)| Session {
                id: row.get("id"),
                title: row.get("title"),
                kind: row.get("kind"),
                archived: row.get("archived"),
                updated_at: row.get("updated"),
                turns: row.get("turns"),
                calls: row.get("calls"),
                summary: row.get("summary"),
                topic,
            })
            .collect();
        let similar = pairs
            .into_iter()
            .map(|(a, b, score)| Similar {
                a: sessions[a].id,
                b: sessions[b].id,
                score,
            })
            .collect();
        let ids: Vec<Uuid> = sessions.iter().map(|session| session.id).collect();
        let links = sqlx::query(
            "SELECT t.chat_id, r.name, count(*) AS n FROM core.tool_run r JOIN core.turn t ON t.id = r.turn_id
             WHERE t.account_id = $1 AND t.chat_id = ANY($2) GROUP BY 1, 2",
        )
        .bind(account)
        .bind(&ids)
        .fetch_all(&self.db)
        .await?
        .iter()
        .map(|row| {
            let tool: String = row.get("name");
            Link {
                chat_id: row.get("chat_id"),
                kind: kind(&tool),
                tool,
                count: row.get("n"),
            }
        })
        .collect();
        let rows = sqlx::query(&format!(
            "SELECT t.id, t.chat_id, t.status, r.name, count(r.call_id) AS n
             FROM (SELECT id, chat_id, status FROM core.turn WHERE account_id = $1 AND chat_id = ANY($2) AND parent_id IS NOT NULL
                   ORDER BY created_at DESC LIMIT {MAX_HELPERS}) t
             LEFT JOIN core.tool_run r ON r.turn_id = t.id GROUP BY 1, 2, 3, 4"
        ))
        .bind(account)
        .bind(&ids)
        .fetch_all(&self.db)
        .await?;
        let mut helpers: Vec<Helper> = Vec::new();
        for row in &rows {
            let id: Uuid = row.get("id");
            if !helpers.iter().any(|helper| helper.id == id) {
                helpers.push(Helper {
                    id,
                    chat_id: row.get("chat_id"),
                    status: row.get("status"),
                    tools: Vec::new(),
                });
            }
            if let Some(tool) = row.get::<Option<String>, _>("name") {
                let at = helpers.iter().position(|helper| helper.id == id).unwrap_or(0);
                helpers[at].tools.push(HelperTool {
                    kind: kind(&tool),
                    tool,
                    count: row.get("n"),
                });
            }
        }
        Ok(Graph {
            sessions,
            links,
            similar,
            helpers,
        })
    }

    /// One chat's replies and tool calls in order of time.
    pub async fn session(&self, account: Uuid, id: Uuid) -> Result<Detail> {
        let sql = format!(
            "SELECT c.id, c.title, c.kind, c.archived_at IS NOT NULL AS archived, to_char(c.updated_at AT TIME ZONE 'UTC', {TIME}) AS updated,
                    (SELECT count(*) FROM core.turn t WHERE t.chat_id = c.id) AS turns,
                    (SELECT count(*) FROM core.tool_run r JOIN core.turn t ON t.id = r.turn_id WHERE t.chat_id = c.id) AS calls
             FROM core.chat c WHERE c.id = $1 AND c.account_id = $2"
        );
        let row = sqlx::query(&sql).bind(id).bind(account).fetch_optional(&self.db).await?.ok_or_else(missing)?;
        let summary: Option<String> = sqlx::query_scalar("SELECT summary FROM core.chat_brain WHERE chat_id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        let session = Session {
            id: row.get("id"),
            title: row.get("title"),
            kind: row.get("kind"),
            archived: row.get("archived"),
            updated_at: row.get("updated"),
            turns: row.get("turns"),
            calls: row.get("calls"),
            summary: summary.unwrap_or_default(),
            topic: -1,
        };
        let sql = format!(
            "SELECT id, parent_id, model, status, parent_id IS NOT NULL AS sub, to_char(created_at AT TIME ZONE 'UTC', {TIME}) AS at
             FROM core.turn WHERE chat_id = $1 AND account_id = $2 ORDER BY seq LIMIT 200"
        );
        let turns = sqlx::query(&sql)
            .bind(id)
            .bind(account)
            .fetch_all(&self.db)
            .await?
            .iter()
            .map(|row| Turn {
                id: row.get("id"),
                parent_id: row.get("parent_id"),
                model: row.get("model"),
                status: row.get("status"),
                subagent: row.get("sub"),
                at: row.get("at"),
            })
            .collect();
        let sql = format!(
            "SELECT r.turn_id, r.name, r.ok, to_char(r.started_at AT TIME ZONE 'UTC', {TIME}) AS at,
                    (extract(epoch FROM (r.finished_at - r.started_at)) * 1000)::bigint AS millis
             FROM core.tool_run r JOIN core.turn t ON t.id = r.turn_id
             WHERE t.chat_id = $1 AND t.account_id = $2 ORDER BY r.started_at LIMIT {MAX_CALLS}"
        );
        let calls = sqlx::query(&sql)
            .bind(id)
            .bind(account)
            .fetch_all(&self.db)
            .await?
            .iter()
            .map(|row| Call {
                turn_id: row.get("turn_id"),
                kind: kind(row.get::<&str, _>("name")),
                name: row.get("name"),
                ok: row.get("ok"),
                at: row.get("at"),
                millis: row.get("millis"),
            })
            .collect();
        Ok(Detail { session, turns, calls })
    }
}
