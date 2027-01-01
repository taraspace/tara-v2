//! Every statement about chats. A worker's writes name its `epoch`, so one that lost its turn changes nothing.
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

const MAX_TEXT: usize = 100_000;
const MAX_WAITING_PER_CHAT: i64 = 10;
const MAX_WAITING_PER_ACCOUNT: i64 = 100;
/// Earlier turns sent to a model are also left out past this many messages (tokens are `context.rs`'s job).
const MAX_HISTORY_MESSAGES: usize = 400;
/// A turn taken over this many times is given up, so one that crashes its worker cannot do so for ever.
const MAX_ATTEMPTS: i32 = 4;
/// Subagents one reply may start, over all its steps.
pub const MAX_AGENTS: i64 = 50;

const AGENT_BRIEF: &str = "You are a helper working on one task for another assistant. Do the task and answer with the result only. \
     You cannot ask questions.";

/// Questions and approvals one reply may put to the person, over all its steps.
pub const MAX_ASKS: i64 = 10;
const MAX_ANSWER_CHARS: usize = 4000;

pub const STOPPED_UNASKED: &str = "The person stopped the reply before answering. Nothing was done.";

pub const INTERRUPTED: &str = "This action was interrupted. It may or may not have happened; check before trying it again.";

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "No such session".into())
}

pub fn title(text: &str) -> String {
    // Notes the app put before the person's words (what is open on their screen, that it was spoken) are not part of
    // the title.
    let mut text = text;
    while let Some((note, words)) = text.split_once("]\n\n") {
        if !(note.starts_with(EDITOR_NOTE) || note.starts_with("[On my screen in ") || note.starts_with("[Spoken: ")) {
            break;
        }
        text = words;
    }
    // A file sent along is named in lines of its own; with no words, its name is the title.
    let words: Vec<&str> = text
        .lines()
        .filter(|line| !line.starts_with("[Attached file: ") && !line.starts_with("[First lines: "))
        .collect();
    let words = words.join(" ");
    let file = text.trim().strip_prefix("[Attached file: ").and_then(|line| line.split(',').next());
    let text = if words.trim().is_empty() { file.unwrap_or(&words) } else { &words };
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = clean.trim_end_matches(['?', '!', '.']);
    let mut short: String = clean.chars().take(60).collect();
    if clean.chars().count() > 60 {
        short.push('…');
    }
    let mut chars = short.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "New session".into(),
    }
}

/// What `reasoning_effort` a message may ask for.
pub const EFFORTS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
/// How much of a tool's arguments and result a chat or a live event carries; the rest is read call by call.
const PREVIEW_CHARS: usize = 4000;

/// The start of a text, and whether anything was left out.
pub(crate) fn preview(text: &str) -> (&str, bool) {
    match text.char_indices().nth(PREVIEW_CHARS) {
        Some((end, _)) => (&text[..end], true),
        None => (text, false),
    }
}

/// A Fellow task run's fresh session, created with the turn if it does not exist yet.
#[derive(Clone, Copy)]
pub struct FellowSession<'a> {
    pub task: Uuid,
    pub title: &'a str,
}

/// A message as it arrives from an app.
#[derive(Clone, Copy)]
pub struct Sent<'a> {
    pub model: &'a str,
    /// One of [`EFFORTS`], or the model's own way.
    pub effort: Option<&'a str>,
    pub text: &'a str,
    /// The app can show a question and send the answer back.
    pub can_ask: bool,
    /// Images stored under the sender's own upload prefix, with data URIs the model reads.
    pub images: &'a [Image<'a>],
    /// The person's computer, checked by `device::checked`, when the app runs tools there.
    pub device: Option<&'a Value>,
    /// Genius Mode: opt in per message.
    pub genius: bool,
    /// Set when the clock sent this turn for one Fellow task.
    pub fellow_task: Option<Uuid>,
    /// Set when this turn starts a Fellow task's own session (a new one, or an empty placeholder).
    pub fellow_session: Option<FellowSession<'a>>,
    /// Sent to be read by the reply that is running now, which pauses for it (`STEERED`), not after it.
    pub steer: bool,
}

/// One attached image: where it is stored, and what the model is shown.
#[derive(Clone, Copy)]
pub struct Image<'a> {
    pub key: &'a str,
    pub url: &'a str,
}

/// The gateway takes at most this many images per request, so a message never carries more.
const MAX_IMAGES_PER_MESSAGE: usize = 4;
/// A data URI of about half a megabyte; larger photos must be shrunk by the app first.
const MAX_IMAGE_URL_CHARS: usize = 700_000;
/// Storage keys look like `chat/{account}/{uuid}-{name}`.
const MAX_IMAGE_KEY_CHARS: usize = 300;

fn image_data_url(url: &str) -> bool {
    [
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/webp;base64,",
        "data:image/gif;base64,",
    ]
    .iter()
    .any(|prefix| url.len() > prefix.len() && url.starts_with(prefix))
}

/// Saves a message and queues its reply. Sending the same `turn` again changes nothing.
pub async fn send(db: &PgPool, account: Uuid, chat: Uuid, turn: Uuid, message: &Sent<'_>) -> Result<()> {
    send_in(db, account, None, chat, turn, message).await
}

/// `send`, where a chat that is new is made in `team`: the team owns it and pays, and only `account` opens it. A chat
/// that is already there stays where it is. The caller has checked that `account` is in the team.
pub async fn send_in(db: &PgPool, account: Uuid, team: Option<Uuid>, chat: Uuid, turn: Uuid, message: &Sent<'_>) -> Result<()> {
    let Sent {
        model,
        effort,
        text,
        can_ask,
        images,
        device,
        genius,
        fellow_task,
        fellow_session,
        steer,
    } = *message;
    if effort.is_some_and(|effort| !EFFORTS.contains(&effort)) {
        return Err(bad("No such effort"));
    }
    // The clock starts the shared Fellow's runs as the team itself, so its chats have no member.
    let (owner, member) = match team {
        Some(team) => (team, (team != account).then_some(account)),
        None => (account, None),
    };
    let text = text.trim();
    if images.len() > MAX_IMAGES_PER_MESSAGE {
        return Err(bad("At most 4 images per message"));
    }
    if text.contains('\0') || text.len() > MAX_TEXT || (text.is_empty() && images.is_empty()) {
        return Err(bad("Write a message of up to 100,000 characters"));
    }
    // Keys are minted per account by the product API; the core checks each one names this
    // account's own prefix, so a message can never point at someone else's upload.
    let prefix = format!("chat/{account}/");
    for image in images {
        if image.key.len() > MAX_IMAGE_KEY_CHARS || !image.key.starts_with(&prefix) || image.key.contains("..") || image.key.contains('\0') {
            return Err(bad("No such upload"));
        }
        if image.url.len() > MAX_IMAGE_URL_CHARS || !image_data_url(image.url) {
            return Err(bad("An image could not be read"));
        }
    }
    let mut tx = db.begin().await?;
    // Holding the account row makes the limits exact and keeps a chat's turns numbered in the order they came.
    sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
        .bind(account)
        .execute(&mut *tx)
        .await?;
    let default_title = title(text);
    let (chat_title, kind) = match fellow_session {
        Some(session) => (session.title, "fellow_task"),
        None => (default_title.as_str(), "session"),
    };
    sqlx::query("INSERT INTO core.chat (id, account_id, title, kind, fellow_task_id, member_id) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING")
        .bind(chat)
        .bind(owner)
        .bind(chat_title)
        .bind(kind)
        .bind(fellow_session.map(|session| session.task))
        .bind(member)
        .execute(&mut *tx)
        .await?;
    if let Some(session) = fellow_session {
        // A task's empty placeholder session becomes the first run's session and takes its run title.
        sqlx::query("UPDATE core.chat SET title = $4 WHERE id = $1 AND account_id = $2 AND kind = 'fellow_task' AND fellow_task_id = $3")
            .bind(chat)
            .bind(owner)
            .bind(session.task)
            .bind(session.title)
            .execute(&mut *tx)
            .await?;
    }
    owned(&mut tx, account, chat).await?;
    let existing = sqlx::query("SELECT chat_id, account_id FROM core.turn WHERE id = $1")
        .bind(turn)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(row) = existing {
        return if row.get::<Uuid, _>("account_id") == account && row.get::<Uuid, _>("chat_id") == chat {
            Ok(())
        } else {
            Err(Error(StatusCode::CONFLICT, "That message id is taken".into()))
        };
    }
    let waiting = sqlx::query(
        "SELECT count(*) AS account, count(*) FILTER (WHERE chat_id = $2) AS chat
         FROM core.turn WHERE account_id = $1 AND parent_id IS NULL AND status IN ('queued', 'running', 'waiting')",
    )
    .bind(account)
    .bind(chat)
    .fetch_one(&mut *tx)
    .await?;
    if waiting.get::<i64, _>("chat") >= MAX_WAITING_PER_CHAT || waiting.get::<i64, _>("account") >= MAX_WAITING_PER_ACCOUNT {
        return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Too many messages are waiting for a reply".into()));
    }
    sqlx::query(
        "INSERT INTO core.turn (id, chat_id, account_id, model, can_ask, effort, device, genius, fellow_task_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(turn)
    .bind(chat)
    .bind(account)
    .bind(model)
    .bind(can_ask)
    .bind(effort)
    .bind(device)
    .bind(genius)
    .bind(fellow_task)
    .execute(&mut *tx)
    .await?;
    let mut body = user_message(text, images);
    if steer {
        body["tara_steer"] = json!(true);
    }
    if account != owner
        && let Some(name) = speaker(&mut tx, account, chat).await?
    {
        body["tara_by"] = json!({"id": account, "name": name});
    }
    add(&mut tx, turn, &body).await?;
    sqlx::query("UPDATE core.chat SET updated_at = now() WHERE id = $1")
        .bind(chat)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// The sender's name, in a chat several people write in: the team's shared Fellow.
async fn speaker(tx: &mut Transaction<'_, Postgres>, account: Uuid, chat: Uuid) -> Result<Option<String>> {
    let name: Option<String> = sqlx::query_scalar(
        "SELECT u.name FROM core.chat c JOIN core.team t ON t.id = c.account_id JOIN public.\"user\" u ON u.id = $2
         WHERE c.id = $1 AND c.member_id IS NULL",
    )
    .bind(chat)
    .bind(account)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(name.map(|name| {
        let name: String = name.chars().filter(|c| !c.is_control()).take(60).collect();
        if name.trim().is_empty() {
            "A member".to_owned()
        } else {
            name.trim().to_owned()
        }
    }))
}

/// A user message as the model reads it. Images travel as content parts, like the
/// gateway accepts; their storage keys ride alongside under `tara_attachments` so the
/// app can serve them back, and `history` strips that field before the gateway sees it.
/// How much of a task run's final reply is copied into the Fellow channel as its small update.
const MAX_FELLOW_UPDATE_CHARS: usize = 2_000;

/// Posts one small update to the Fellow channel after a task run finishes well. Idempotent per run turn, so a retry
/// never posts twice. Returns the update turn when one was made.
pub async fn post_fellow_update(db: &PgPool, account: Uuid, run_turn: Uuid) -> Result<Option<Uuid>> {
    let mut tx = db.begin().await?;
    let row = sqlx::query(
        "SELECT t.fellow_task_id, t.chat_id AS session_id, t.model, ft.fellow_id, ft.brief, ft.runs, f.id AS channel_id
         FROM core.turn t
         JOIN core.fellow_task ft ON ft.id = t.fellow_task_id
         JOIN core.fellow f ON f.id = ft.fellow_id
         JOIN core.chat c ON c.id = f.id AND c.kind = 'fellow' AND c.archived_at IS NULL
         WHERE t.id = $1 AND t.account_id = $2 AND t.fellow_task_id IS NOT NULL AND t.parent_id IS NULL",
    )
    .bind(run_turn)
    .bind(account)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let answer: Option<String> =
        sqlx::query_scalar("SELECT body->>'content' FROM core.message WHERE turn_id = $1 AND body->>'role' = 'assistant' ORDER BY id DESC LIMIT 1")
            .bind(run_turn)
            .fetch_optional(&mut *tx)
            .await?
            .flatten();
    let Some(answer) = answer.map(|text| text.trim().to_owned()).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    let summary: String = answer.chars().take(MAX_FELLOW_UPDATE_CHARS).collect();
    let task_id: Uuid = row.get("fellow_task_id");
    let session: Uuid = row.get("session_id");
    let channel: Uuid = row.get("channel_id");
    let brief: String = row.get("brief");
    let short_task: String = brief.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
    let update_turn = Uuid::new_v4();
    let inserted = sqlx::query(
        "INSERT INTO core.turn (id, chat_id, account_id, model, status, finished_at, fellow_update_for)
         VALUES ($1, $2, $3, $4, 'done', now(), $5)
         ON CONFLICT DO NOTHING
         RETURNING id",
    )
    .bind(update_turn)
    .bind(channel)
    .bind(account)
    .bind(row.get::<String, _>("model"))
    .bind(run_turn)
    .fetch_optional(&mut *tx)
    .await?;
    if inserted.is_some() {
        let run: i32 = row.get("runs");
        let note = json!({
            "role": "user",
            "content": format!("[Fellow task update: \"{short_task}\" (run {run}). This note was posted by the core, not by the person.]"),
            "tara_fellow_update_note": true,
        });
        add(&mut tx, update_turn, &note).await?;
        let body = json!({
            "role": "assistant",
            "content": summary,
            "tara_fellow_update": {
                "taskId": task_id,
                "task": short_task,
                "run": run,
                "sessionId": session,
                "turnId": run_turn,
            }
        });
        add(&mut tx, update_turn, &body).await?;
        sqlx::query("UPDATE core.chat SET updated_at = now() WHERE id = $1")
            .bind(channel)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(inserted.map(|_| update_turn))
}

fn user_message(text: &str, images: &[Image<'_>]) -> Value {
    if images.is_empty() {
        return json!({"role": "user", "content": text});
    }
    let mut parts = Vec::with_capacity(images.len() + 1);
    if !text.is_empty() {
        parts.push(json!({"type": "text", "text": text}));
    }
    for image in images {
        parts.push(json!({"type": "image_url", "image_url": {"url": image.url}}));
    }
    let mut body = json!({"role": "user", "content": parts});
    body["tara_attachments"] = images.iter().map(|image| image.key).collect::<Vec<_>>().into();
    body
}

/// The stored body without our own fields (`tara_…`: images' keys, reasoning, how the call went), which the
/// gateway must not see.
fn for_model(message: &Value) -> Value {
    let mut clean = message.clone();
    // Where several people write, the model is told who said what.
    if let Some(name) = message["tara_by"]["name"].as_str() {
        match &mut clean["content"] {
            Value::String(text) => *text = format!("[{name}] {text}"),
            // With pictures the words are a part of their own, or there are none.
            Value::Array(parts) => match parts.iter_mut().find(|part| part["type"] == "text") {
                Some(part) => part["text"] = json!(format!("[{name}] {}", part["text"].as_str().unwrap_or_default())),
                None => parts.insert(0, json!({"type": "text", "text": format!("[{name}]")})),
            },
            _ => {}
        }
    }
    if let Some(object) = clean.as_object_mut() {
        object.retain(|key, _| !key.starts_with("tara_"));
    }
    clean
}

/// The note the Images editor puts before a message sent while a design is open; it comes with a picture of the
/// design as it was then.
const EDITOR_NOTE: &str = "[My Images editor has the design ";

/// How the note starts when the editor holds a picture but no design (`snapshot` in `image-editor.tsx`).
const EDITOR_PICTURE_NOTE: &str = "[The attached picture is what my Images editor shows now.";

/// Whether the message this turn answers came from a screen with a picture open in the Images editor. The app says so
/// with a note; without it nothing there would take Tara's steps (on a phone the editor closes with Orbit).
pub async fn editor_open(db: &PgPool, account: Uuid, turn: Uuid) -> Result<bool> {
    let bodies: Vec<Value> = sqlx::query_scalar(
        "SELECT m.body FROM core.message m JOIN core.turn t ON t.id = m.turn_id JOIN core.chat c ON c.id = t.chat_id
         WHERE t.id = $1 AND t.account_id = $2 AND core.opens_chat(c.account_id, c.member_id, $2) AND m.body->>'role' = 'user'",
    )
    .bind(turn)
    .bind(account)
    .fetch_all(db)
    .await?;
    Ok(bodies.iter().any(|body| {
        let text = body["content"].as_str().or_else(|| body["content"][0]["text"].as_str()).unwrap_or("");
        text.starts_with(EDITOR_NOTE) || text.starts_with(EDITOR_PICTURE_NOTE)
    }))
}

/// A picture the person sent in a chat, as the model was shown it.
pub struct SentPicture {
    /// The message it came with: the same picture always has the same one.
    pub message: i64,
    /// A `data:image/...;base64,` address.
    pub url: String,
}

/// The `number`th picture (from 1) of the newest message with pictures that the person sent in this turn's chat, up to
/// this turn. Only their own chat; pictures a tool attached do not count.
pub async fn sent_picture(db: &PgPool, account: Uuid, turn: Uuid, number: usize) -> Result<Option<SentPicture>> {
    let row = sqlx::query(
        "SELECT m.id, m.body FROM core.turn now
         JOIN core.turn t ON t.chat_id = now.chat_id AND t.account_id = now.account_id AND t.parent_id IS NULL AND t.seq <= now.seq
         JOIN core.message m ON m.turn_id = t.id
         JOIN core.chat c ON c.id = now.chat_id AND core.opens_chat(c.account_id, c.member_id, $2)
         WHERE now.id = $1 AND now.account_id = $2 AND m.body->>'role' = 'user' AND jsonb_typeof(m.body->'tara_attachments') = 'array'
         ORDER BY t.seq DESC, m.id DESC LIMIT 1",
    )
    .bind(turn)
    .bind(account)
    .fetch_optional(db)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let body: Value = row.get("body");
    let url = body["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part["image_url"]["url"].as_str())
        .nth(number.saturating_sub(1));
    Ok(url.map(|url| SentPicture {
        message: row.get("id"),
        url: url.to_owned(),
    }))
}

/// Every call of one tool in this turn's chat, up to this turn: the turn it was in, its id and its arguments. Only the
/// person's own chat; empty for anyone else.
pub async fn tool_calls(db: &PgPool, account: Uuid, turn: Uuid, tool: &str) -> Result<Vec<(Uuid, String, String)>> {
    Ok(sqlx::query_as(
        "SELECT t.id, call->>'id', call->'function'->>'arguments' FROM core.turn now
         JOIN core.turn t ON t.chat_id = now.chat_id AND t.account_id = now.account_id AND t.seq <= now.seq
         JOIN core.message m ON m.turn_id = t.id AND m.body->>'role' = 'assistant'
         CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(m.body->'tool_calls') = 'array' THEN m.body->'tool_calls' ELSE '[]' END) AS call
         JOIN core.chat c ON c.id = now.chat_id AND core.opens_chat(c.account_id, c.member_id, $2)
         WHERE now.id = $1 AND now.account_id = $2 AND call->'function'->>'name' = $3
           AND call->>'id' IS NOT NULL AND call->'function'->>'arguments' IS NOT NULL
         ORDER BY m.id",
    )
    .bind(turn)
    .bind(account)
    .bind(tool)
    .fetch_all(db)
    .await?)
}

/// Marks where a reply paused because the person wrote to it: the next reply carries on from there.
pub const PAUSED: &str = "paused";

/// Whether the writer of turn `t` has sent a message meant for the reply that runs now. Never for a helper or a run the
/// clock started, and never someone else's message in a team's shared chat.
const STEERED: &str = "(t.parent_id IS NULL AND t.fellow_task_id IS NULL AND EXISTS (
    SELECT 1 FROM core.turn n JOIN core.message w ON w.turn_id = n.id
    WHERE n.chat_id = t.chat_id AND n.parent_id IS NULL AND n.seq > t.seq AND n.status = 'queued'
      AND n.account_id = t.account_id AND n.fellow_task_id IS NULL AND w.body->'tara_steer' = 'true'::jsonb))";

/// Marks the note a reply gets when it would end with a picture still a draft.
pub const DRAFT_NOTE: &str = "draft";

/// The newest picture draft this reply made and never finished: the person would be told it is done and have nothing.
/// None once the reply has been told, so it is told once.
pub fn draft_left(messages: &[Value]) -> Option<String> {
    let mut left = None;
    for message in messages {
        if message["tara_auto"] == DRAFT_NOTE {
            return None;
        }
        if message["role"] != "tool" {
            continue;
        }
        let name = messages
            .iter()
            .filter_map(|other| other["tool_calls"].as_array())
            .flatten()
            .find(|call| call["id"] == message["tool_call_id"])
            .and_then(|call| call["function"]["name"].as_str());
        let answer: Option<Value> = message["content"].as_str().and_then(|content| serde_json::from_str(content).ok());
        match (name, answer) {
            (Some("edit_picture_file"), Some(answer)) if answer["draft"].is_string() => left = answer["draft"].as_str().map(str::to_owned),
            (Some("finish_picture" | "edit_image"), Some(answer)) if answer["fileId"].is_string() => left = None,
            _ => {}
        }
    }
    left
}

/// An earlier message's editor picture and note are stale (the design has moved on and the newest message carries
/// a fresh picture), so they are not reread: only the person's own words stay. The stored message is unchanged.
fn forget_editor_snapshot(message: &mut Value) {
    if message["role"] != "user" {
        return;
    }
    let Some(parts) = message["content"].as_array_mut() else { return };
    let Some(first) = parts.first().and_then(|part| part["text"].as_str()) else {
        return;
    };
    if !first.starts_with(EDITOR_NOTE) {
        return;
    }
    let words = first.split_once("]\n\n").map_or("", |(_, rest)| rest).to_string();
    let mut kept: Vec<Value> = parts
        .iter()
        .filter(|part| part["type"] != "image_url" && part["type"] != "text")
        .cloned()
        .collect();
    kept.insert(0, json!({"type": "text", "text": words}));
    *parts = kept;
}

/// `search_tools`, `load_tools` and `unload_tools` only change the offered tools; the session's loaded set is replayed
/// from saved messages and the offered tools are authoritative. Earlier replies' calls and answers are hidden from the
/// history the model reads to save context and avoid stale "loaded" answers.
fn forget_tool_loading(messages: &mut Vec<Value>) {
    let mut dropped: HashSet<String> = HashSet::new();
    for message in messages.iter_mut() {
        if message["role"] != "assistant" {
            continue;
        }
        // Not `message["tool_calls"]`: on a mutable message that adds the missing key as null.
        let Some(calls) = message.get_mut("tool_calls").and_then(Value::as_array_mut) else {
            continue;
        };
        calls.retain(|call| {
            let name = call.pointer("/function/name").and_then(Value::as_str).unwrap_or("");
            if crate::tool_catalog::is_meta(name) {
                if let Some(id) = call["id"].as_str() {
                    dropped.insert(id.to_owned());
                }
                false
            } else {
                true
            }
        });
        if calls.is_empty()
            && let Some(object) = message.as_object_mut()
        {
            object.remove("tool_calls");
        }
    }
    messages.retain(|message| match message["role"].as_str() {
        Some("tool") => !message["tool_call_id"].as_str().is_some_and(|id| dropped.contains(id)),
        Some("assistant") => {
            let has_calls = message["tool_calls"].as_array().is_some_and(|calls| !calls.is_empty());
            let has_text = message["content"].as_str().is_some_and(|text| !text.trim().is_empty());
            has_calls || has_text
        }
        _ => true,
    });
}

/// A reply stopped while it was only reasoning says nothing, and a model may refuse an empty message.
fn says_nothing(message: &Value) -> bool {
    message["role"] == "assistant" && message["content"] == "" && message["tool_calls"].is_null()
}

async fn owned(tx: &mut Transaction<'_, Postgres>, account: Uuid, chat: Uuid) -> Result<()> {
    let found = sqlx::query("SELECT 1 FROM core.chat WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL")
        .bind(chat)
        .bind(account)
        .fetch_optional(&mut **tx)
        .await?;
    found.map(|_| ()).ok_or_else(missing)
}

pub(crate) async fn add(tx: &mut Transaction<'_, Postgres>, turn: Uuid, body: &Value) -> Result<()> {
    sqlx::query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)")
        .bind(turn)
        .bind(clean(body))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// The database cannot hold NUL, which text from a model or a tool may carry.
pub(crate) fn clean(value: &Value) -> Value {
    match value {
        Value::String(text) => Value::String(text.replace('\0', "")),
        Value::Array(items) => items.iter().map(clean).collect(),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.replace('\0', ""), clean(v))).collect()),
        other => other.clone(),
    }
}

#[derive(Debug)]
pub struct Claimed {
    pub turn: Uuid,
    pub chat: Uuid,
    pub account: Uuid,
    pub seq: i64,
    pub model: String,
    pub effort: Option<String>,
    pub epoch: i32,
    pub attempts: i32,
    /// Set for a subagent.
    pub parent: Option<Uuid>,
    pub stop: bool,
    /// Seconds since the message was sent, or since the person last answered.
    pub age: f64,
    /// Never set for a subagent.
    pub can_ask: bool,
    /// The person's computer, when the app that sent the message runs tools there. Never set for a subagent.
    pub device: Option<Value>,
    /// Genius Mode: set on a reply sent with it and on its helpers.
    pub genius: bool,
    /// A Genius helper's step limit.
    pub max_steps: Option<i32>,
    /// The Fellow task this turn is a run of, when the clock sent it.
    pub fellow_task_id: Option<Uuid>,
    /// How much Tara asks this account before acting. Read once, when the turn is claimed.
    pub approval: Approval,
    /// `approval` comes from the task's own yes (`core.fellow_task.may_act`), not from the person's setting.
    pub task_yes: bool,
    /// The team whose session this is: it pays, and `account` is the member who asked.
    pub team: Option<Uuid>,
    /// The chat is the team's shared Fellow's: everyone in the team reads it. `account` is the team in its own runs.
    pub shared: bool,
    /// Teams are open to this person, so personal Tara may read theirs. Set by the worker.
    pub teams: bool,
    /// What the person said or sent calls for the on-demand tools (`Tools::on_demand`). Set by the worker.
    pub wants_group: bool,
    /// Tools of the kits the person's words surely call for (`Kit::ready`). Set by the worker.
    pub ready: Vec<String>,
}

/// How much Tara asks before acting: `standard` asks for destructive or external tools only,
/// `strict` asks for every tool, `yolo` runs approvals through without asking (questions still surface).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Approval {
    Standard,
    Strict,
    Yolo,
}

impl Approval {
    pub fn as_str(self) -> &'static str {
        match self {
            Approval::Standard => "standard",
            Approval::Strict => "strict",
            Approval::Yolo => "yolo",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "standard" => Some(Approval::Standard),
            "strict" => Some(Approval::Strict),
            "yolo" => Some(Approval::Yolo),
            _ => None,
        }
    }
}

/// The account's approval mode. Missing rows read as `standard`, so existing accounts change nothing.
pub async fn approval_mode(db: &PgPool, account: Uuid) -> Result<Approval> {
    let mode: Option<String> = sqlx::query_scalar("SELECT mode FROM core.approval WHERE account_id = $1")
        .bind(account)
        .fetch_optional(db)
        .await?;
    Ok(mode.as_deref().and_then(Approval::parse).unwrap_or(Approval::Standard))
}

/// Saves the account's approval mode. Unknown modes are refused.
pub async fn save_approval_mode(db: &PgPool, account: Uuid, mode: &str) -> Result<Approval> {
    let mode = Approval::parse(mode).ok_or_else(|| bad("Approvals are standard, strict or yolo"))?;
    sqlx::query(
        "INSERT INTO core.approval (account_id, mode) VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE SET mode = EXCLUDED.mode, updated_at = now()",
    )
    .bind(account)
    .bind(mode.as_str())
    .execute(db)
    .await?;
    Ok(mode)
}

/// Takes the next turn that may run, if any: a waiting message whose chat has nothing earlier open, a waiting
/// subagent, a reply that has nothing left to wait for (its subagents finished, and the person answered, took too
/// long or moved on to a new message), or one whose worker went quiet. An account at its limit
/// is passed over, and accounts with fewer running go first.
pub async fn claim(db: &PgPool, per_account: i64, lease: Duration) -> Result<Option<Claimed>> {
    let mut tx = db.begin().await?;
    // One claim at a time across all copies, so the per-account count cannot be overshot.
    sqlx::query("SELECT pg_advisory_xact_lock(714702903186)").execute(&mut *tx).await?;
    let row = sqlx::query(
        "WITH busy AS (
            SELECT account_id, count(*) AS n FROM core.turn WHERE status = 'running' AND lease_until > now() GROUP BY account_id
         ), next AS (
            SELECT t.id, t.status FROM core.turn t LEFT JOIN busy b ON b.account_id = t.account_id
            WHERE t.status IN ('queued', 'running', 'waiting') AND (
                  (t.status = 'queued' AND t.not_before <= now() AND coalesce(b.n, 0) < $1
                   AND (t.parent_id IS NOT NULL OR NOT EXISTS (
                       SELECT 1 FROM core.turn e WHERE e.chat_id = t.chat_id AND e.parent_id IS NULL AND e.seq < t.seq
                       AND e.status IN ('queued', 'running', 'waiting'))))
               OR (t.status = 'waiting' AND coalesce(b.n, 0) < $1 AND NOT EXISTS (
                       SELECT 1 FROM core.turn c WHERE c.parent_id = t.id AND c.status IN ('queued', 'running', 'waiting'))
                   AND (NOT EXISTS (SELECT 1 FROM core.ask a WHERE a.turn_id = t.id AND a.answered_at IS NULL
                                    AND a.closed_at IS NULL AND a.expires_at > now())
                        OR EXISTS (SELECT 1 FROM core.turn n WHERE n.chat_id = t.chat_id AND n.parent_id IS NULL
                                   AND n.seq > t.seq AND n.status = 'queued')))
               OR (t.status = 'waiting' AND t.stop_requested)
               OR (t.status = 'running' AND t.lease_until < now()))
            ORDER BY coalesce(b.n, 0), t.seq
            LIMIT 1 FOR UPDATE OF t SKIP LOCKED
         )
         UPDATE core.turn t SET status = 'running', epoch = t.epoch + 1,
             attempts = t.attempts + (next.status = 'running')::int,
             lease_until = now() + make_interval(secs => $2)
         FROM next WHERE t.id = next.id
         RETURNING t.id, t.chat_id, t.account_id, t.seq, t.model, t.epoch, t.attempts, t.parent_id, t.stop_requested,
             t.can_ask, t.effort, t.device, t.genius, t.max_steps, t.fellow_task_id,
             (SELECT c.account_id FROM core.chat c JOIN core.team tm ON tm.id = c.account_id WHERE c.id = t.chat_id) AS team,
             (SELECT c.member_id IS NULL FROM core.chat c WHERE c.id = t.chat_id) AS open_chat, extract(epoch FROM now() - greatest(t.created_at,
                 (SELECT max(a.answered_at) FROM core.ask a WHERE a.turn_id = t.id)))::float8 AS age",
    )
    .bind(per_account)
    .bind(lease.as_secs_f64())
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    // A scheduled run of a task the person said yes to when they made it. Only in Personal, and not for its helpers.
    let task_yes = match row {
        Some(ref row)
            if row.get::<Option<Uuid>, _>("team").is_none() && row.get::<Option<Uuid>, _>("parent_id").is_none() && !row.get::<bool, _>("can_ask") =>
        {
            match row.get::<Option<Uuid>, _>("fellow_task_id") {
                Some(task) => sqlx::query_scalar("SELECT may_act FROM core.fellow_task WHERE id = $1 AND account_id = $2 AND enabled")
                    .bind(task)
                    .bind(row.get::<Uuid, _>("account_id"))
                    .fetch_optional(db)
                    .await?
                    .unwrap_or(false),
                None => false,
            }
        }
        _ => false,
    };
    // A team session always asks the standard way: a person's own choice is about their own things.
    let approval = match row {
        Some(_) if task_yes => Approval::Yolo,
        Some(ref row) if row.get::<Option<Uuid>, _>("team").is_none() => approval_mode(db, row.get("account_id")).await?,
        _ => Approval::Standard,
    };
    Ok(row.map(|row| Claimed {
        turn: row.get("id"),
        chat: row.get("chat_id"),
        account: row.get("account_id"),
        seq: row.get("seq"),
        model: row.get("model"),
        effort: row.get("effort"),
        epoch: row.get("epoch"),
        attempts: row.get("attempts"),
        parent: row.get("parent_id"),
        stop: row.get("stop_requested"),
        age: row.get("age"),
        can_ask: row.get("can_ask"),
        device: row.get("device"),
        genius: row.get("genius"),
        max_steps: row.get("max_steps"),
        fellow_task_id: row.get("fellow_task_id"),
        approval,
        task_yes,
        team: row.get("team"),
        shared: row.get::<Option<Uuid>, _>("team").is_some() && row.get("open_chat"),
        teams: false,
        wants_group: false,
        ready: Vec::new(),
    }))
}

impl Claimed {
    pub fn given_up(&self) -> bool {
        self.attempts >= MAX_ATTEMPTS
    }

    /// Locks the turn for this worker, or says it is no longer this worker's.
    pub(crate) async fn mine<'a>(&self, db: &'a PgPool) -> Result<Option<Transaction<'a, Postgres>>> {
        let mut tx = db.begin().await?;
        let row = sqlx::query("SELECT 1 FROM core.turn WHERE id = $1 AND epoch = $2 AND status = 'running' FOR UPDATE")
            .bind(self.turn)
            .bind(self.epoch)
            .fetch_optional(&mut *tx)
            .await?;
        Ok(row.map(|_| tx))
    }

    /// Keeps the turn. `None`: another worker has it. Else whether the person asked to stop, and whether they wrote to
    /// this reply.
    pub async fn beat(&self, db: &PgPool, lease: Duration) -> Result<Option<(bool, bool)>> {
        let row = sqlx::query(&format!(
            "UPDATE core.turn t SET lease_until = now() + make_interval(secs => $3) FROM core.chat c
             WHERE t.id = $1 AND t.epoch = $2 AND t.status = 'running' AND c.id = t.chat_id
             RETURNING t.stop_requested OR ((c.member_id IS NOT NULL OR c.account_id <> t.account_id)
                 AND NOT core.opens_chat(c.account_id, c.member_id, t.account_id)), {STEERED}",
        ))
        .bind(self.turn)
        .bind(self.epoch)
        .bind(lease.as_secs_f64())
        .fetch_optional(db)
        .await?;
        Ok(row.map(|row| (row.get(0), row.get(1))))
    }

    /// Whether the person has written to this reply since it began.
    pub async fn steered(&self, db: &PgPool) -> Result<bool> {
        let sql = format!("SELECT {STEERED} FROM core.turn t WHERE t.id = $1");
        Ok(sqlx::query_scalar(&sql).bind(self.turn).fetch_one(db).await?)
    }

    /// Ends this reply where it is so the message written to it is read now. What was shown is kept.
    pub async fn pause(&self, db: &PgPool, partial: Option<&Value>) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        if let Some(partial) = partial {
            add(&mut tx, self.turn, partial).await?;
        }
        let mark = json!({"role": "user", "content": "[Automatic note: this reply paused here because the person wrote again.]", "tara_auto": PAUSED});
        add(&mut tx, self.turn, &mark).await?;
        sqlx::query("UPDATE core.turn SET status = 'done', lease_until = NULL, finished_at = now() WHERE id = $1")
            .bind(self.turn)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    /// Whether the reply just before this one paused for this message.
    pub async fn carries_on(&self, db: &PgPool) -> Result<bool> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM core.message WHERE body->>'tara_auto' = $3 AND turn_id = (
                SELECT id FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL AND seq < $2 ORDER BY seq DESC LIMIT 1))",
        )
        .bind(self.chat)
        .bind(self.seq)
        .bind(PAUSED)
        .fetch_one(db)
        .await?)
    }

    /// Saves one message of the reply. False when the turn is no longer this worker's.
    pub async fn save(&self, db: &PgPool, body: &Value) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        add(&mut tx, self.turn, body).await?;
        // A finished step: the next one gets its own tries.
        sqlx::query("UPDATE core.turn SET attempts = 0 WHERE id = $1")
            .bind(self.turn)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    /// Saves a message once per marker in this turn, so a retried tool never attaches the same picture twice.
    pub async fn save_once(&self, db: &PgPool, marker: &str, body: &Value) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.message WHERE turn_id = $1 AND body->>'tara_once' = $2)")
            .bind(self.turn)
            .bind(marker)
            .fetch_one(&mut *tx)
            .await?;
        if !exists {
            add(&mut tx, self.turn, body).await?;
        }
        tx.commit().await?;
        Ok(true)
    }

    /// Records that a tool is about to run. `Some(false)`: it was started before and never reported back.
    pub async fn start_tool(&self, db: &PgPool, call: &str, name: &str) -> Result<Option<bool>> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(None) };
        let first = sqlx::query("INSERT INTO core.tool_run (turn_id, call_id, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
            .bind(self.turn)
            .bind(call)
            .bind(name)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            == 1;
        tx.commit().await?;
        Ok(Some(first))
    }

    /// The tool's answer and the end of its run, saved together.
    pub async fn finish_tool(&self, db: &PgPool, call: &str, ok: bool, content: &str) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        sqlx::query("UPDATE core.tool_run SET ok = $3, finished_at = now() WHERE turn_id = $1 AND call_id = $2")
            .bind(self.turn)
            .bind(call)
            .bind(ok)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE core.ask SET closed_at = now() WHERE turn_id = $1 AND call_id = $2")
            .bind(self.turn)
            .bind(call)
            .execute(&mut *tx)
            .await?;
        add(&mut tx, self.turn, &tool_message(call, content)).await?;
        tx.commit().await?;
        Ok(true)
    }

    /// Ends the turn. `partial` is the message that was being made: shown but not yet saved.
    pub async fn finish(&self, db: &PgPool, status: &str, error: Option<&str>, partial: Option<&Value>) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        if let Some(partial) = partial {
            add(&mut tx, self.turn, partial).await?;
        }
        sqlx::query("UPDATE core.turn SET status = $2, error = $3, lease_until = NULL, finished_at = now() WHERE id = $1")
            .bind(self.turn)
            .bind(status)
            .bind(error)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE core.chat SET updated_at = now() WHERE id = $1")
            .bind(self.chat)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    /// Puts the turn back for later: after `wait`, and counted as a failed try when `failed`.
    pub async fn put_back(&self, db: &PgPool, wait: Duration, failed: bool) -> Result<()> {
        sqlx::query(
            "UPDATE core.turn SET status = 'queued', lease_until = NULL, attempts = attempts + $3::int,
                 not_before = now() + make_interval(secs => CASE WHEN stop_requested THEN 0 ELSE $4 END)
             WHERE id = $1 AND epoch = $2 AND status = 'running'",
        )
        .bind(self.turn)
        .bind(self.epoch)
        .bind(failed)
        .bind(wait.as_secs_f64())
        .execute(db)
        .await?;
        Ok(())
    }

    /// Starts a subagent for each `(call, task)` not started yet, and puts this turn aside until they finish.
    /// Answers with the calls that were over the limit. `None`: the turn is no longer this worker's, or was stopped.
    pub async fn spawn(&self, db: &PgPool, tasks: &[(String, String, crate::genius::Contract)]) -> Result<Option<Vec<String>>> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(None) };
        let stopped: bool = sqlx::query_scalar("SELECT stop_requested FROM core.turn WHERE id = $1")
            .bind(self.turn)
            .fetch_one(&mut *tx)
            .await?;
        if stopped {
            return Ok(None);
        }
        let mut count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE parent_id = $1")
            .bind(self.turn)
            .fetch_one(&mut *tx)
            .await?;
        let mut refused = Vec::new();
        for (call, task, contract) in tasks {
            if count >= MAX_AGENTS {
                refused.push(call.clone());
                continue;
            }
            let id = Uuid::new_v4();
            // A helper of a Genius reply works under a contract; any other is made exactly as before.
            sqlx::query(
                "INSERT INTO core.turn (id, chat_id, account_id, model, parent_id, parent_call, effort, genius, task, budget_secs, max_steps, deadline_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CASE WHEN $8 THEN now() + make_interval(secs => $10) END)",
            )
            .bind(id)
            .bind(self.chat)
            .bind(self.account)
            .bind(&self.model)
            .bind(self.turn)
            .bind(call)
            .bind(&self.effort)
            .bind(self.genius)
            .bind(self.genius.then_some(task.as_str()))
            .bind(self.genius.then_some(contract.secs as i32))
            .bind(self.genius.then_some(contract.steps))
            .execute(&mut *tx)
            .await?;
            add(&mut tx, id, &json!({"role": "user", "content": task})).await?;
            count += 1;
        }
        if refused.len() < tasks.len() {
            sqlx::query("UPDATE core.turn SET status = 'waiting', lease_until = NULL, attempts = 0 WHERE id = $1")
                .bind(self.turn)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(Some(refused))
    }

    /// What was asked of the person for `call`, if anything yet.
    pub async fn asked(&self, db: &PgPool, call: &str) -> Result<Option<Asked>> {
        let row = sqlx::query("SELECT answer, expires_at <= now() AS expired FROM core.ask WHERE turn_id = $1 AND call_id = $2")
            .bind(self.turn)
            .bind(call)
            .fetch_optional(db)
            .await?;
        Ok(row.map(|row| match row.get::<Option<Value>, _>("answer") {
            Some(answer) => Asked::Answered(answer),
            None if row.get("expired") => Asked::Expired,
            None => Asked::Open,
        }))
    }

    pub async fn asks_so_far(&self, db: &PgPool) -> Result<i64> {
        // Calls on the person's computer are work, not questions, and are not counted.
        Ok(sqlx::query_scalar("SELECT count(*) FROM core.ask WHERE turn_id = $1 AND kind <> 'device'")
            .bind(self.turn)
            .fetch_one(db)
            .await?)
    }

    /// Whether the person has sent another message in this chat since.
    pub async fn superseded(&self, db: &PgPool) -> Result<bool> {
        Ok(
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL AND seq > $2 AND status = 'queued')")
                .bind(self.chat)
                .bind(self.seq)
                .fetch_one(db)
                .await?,
        )
    }

    /// Puts the questions to the person and sets the turn aside until they are answered. False: the turn is no
    /// longer this worker's, or was stopped.
    pub async fn ask(&self, db: &PgPool, asks: &[NewAsk], within: Duration) -> Result<bool> {
        let Some(mut tx) = self.mine(db).await? else { return Ok(false) };
        let stopped: bool = sqlx::query_scalar("SELECT stop_requested FROM core.turn WHERE id = $1")
            .bind(self.turn)
            .fetch_one(&mut *tx)
            .await?;
        if stopped {
            return Ok(false);
        }
        for ask in asks {
            sqlx::query(
                "INSERT INTO core.ask (turn_id, call_id, kind, body, expires_at)
                 VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5)) ON CONFLICT DO NOTHING",
            )
            .bind(self.turn)
            .bind(&ask.call)
            .bind(ask.kind)
            .bind(clean(&ask.body))
            .bind(within.as_secs_f64())
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query("UPDATE core.turn SET status = 'waiting', lease_until = NULL, attempts = 0 WHERE id = $1")
            .bind(self.turn)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    /// What the subagent started by `call` came to: whether it worked, and what to tell the model.
    pub async fn agent_result(&self, db: &PgPool, call: &str) -> Result<Option<(bool, String)>> {
        // A replacement is `call#1`, `call#2`: the newest of them is the one that counts.
        let row = sqlx::query(
            "SELECT t.status, t.error, t.fired,
                    (SELECT m.body->>'content' FROM core.message m WHERE m.turn_id = t.id AND m.body->>'role' = 'assistant'
                     ORDER BY m.id DESC LIMIT 1) AS answer
             FROM core.turn t WHERE t.parent_id = $1 AND (t.parent_call = $2 OR t.parent_call LIKE $2 || '#%')
             ORDER BY t.tries DESC, t.created_at DESC LIMIT 1",
        )
        .bind(self.turn)
        .bind(call)
        .fetch_optional(db)
        .await?;
        let genius = self.genius;
        Ok(row.and_then(|row| match row.get::<String, _>("status").as_str() {
            "done" => {
                let answer = row.get::<Option<String>, _>("answer").unwrap_or_default();
                // Genius: the parent reads a report, not the whole of the helper's work.
                Some((true, if genius { crate::genius::report(&answer) } else { answer }))
            }
            "failed" => Some((
                false,
                format!("The helper failed: {}", row.get::<Option<String>, _>("error").unwrap_or_default()),
            )),
            "stopped" => Some((
                false,
                match row.get::<Option<String>, _>("fired") {
                    Some(fired) => crate::genius::failed_note(&fired),
                    None => "The helper was stopped.".into(),
                },
            )),
            _ => None,
        }))
    }

    /// Genius: this reply's helpers and how many were stopped by the contract, for the parent's cost card.
    pub async fn genius_counts(&self, db: &PgPool) -> Result<(i64, i64)> {
        let row = sqlx::query("SELECT count(*) AS n, count(*) FILTER (WHERE fired IS NOT NULL) AS fired FROM core.turn WHERE parent_id = $1")
            .bind(self.turn)
            .fetch_one(db)
            .await?;
        Ok((row.get("n"), row.get("fired")))
    }

    /// This turn's messages so far.
    pub async fn messages(&self, db: &PgPool) -> Result<Vec<Value>> {
        Ok(sqlx::query_scalar("SELECT body FROM core.message WHERE turn_id = $1 ORDER BY id")
            .bind(self.turn)
            .fetch_all(db)
            .await?)
    }

    /// Messages that decide which tools are loaded for this chat session: assistant tool calls from the main turns of
    /// this chat up to this turn. A subagent sees only its own turn's messages, so its loads do not leak into the chat.
    pub async fn tool_messages(&self, db: &PgPool) -> Result<Vec<Value>> {
        if self.parent.is_some() {
            return self.messages(db).await;
        }
        Ok(sqlx::query_scalar(
            "SELECT m.body FROM core.turn t JOIN core.message m ON m.turn_id = t.id
             WHERE t.chat_id = $1 AND t.parent_id IS NULL AND t.seq <= $2
               AND m.body->>'role' = 'assistant' AND m.body->'tool_calls' IS NOT NULL
             ORDER BY t.seq, m.id",
        )
        .bind(self.chat)
        .bind(self.seq)
        .fetch_all(db)
        .await?)
    }

    /// The start of each thing the person wrote in this chat up to now, and whether they sent a picture. A subagent has
    /// only its task.
    pub async fn said_and_sent(&self, db: &PgPool) -> Result<Vec<(String, bool)>> {
        Ok(sqlx::query_as(
            "SELECT coalesce(left(CASE jsonb_typeof(m.body->'content') WHEN 'string' THEN m.body->>'content'
                        WHEN 'array' THEN (SELECT string_agg(part->>'text', ' ') FROM jsonb_array_elements(m.body->'content') part
                                           WHERE part->>'type' = 'text') END, 2000), ''),
                    m.body->'content' @? '$[*] ? (@.type == \"image_url\")' IS TRUE
             FROM core.turn t JOIN core.message m ON m.turn_id = t.id
             WHERE m.body->>'role' = 'user' AND NOT m.body ? 'tara_job'
               AND CASE WHEN $4 THEN t.id = $3 ELSE t.chat_id = $1 AND t.parent_id IS NULL AND t.seq <= $2 END",
        )
        .bind(self.chat)
        .bind(self.seq)
        .bind(self.turn)
        .bind(self.parent.is_some())
        .fetch_all(db)
        .await?)
    }

    /// What the model may be shown: earlier answered turns within `earlier_room` tokens, newest kept, then
    /// this one whole (`context::plan_turn` fits it). A subagent is shown only its task and its own work.
    pub async fn history(&self, db: &PgPool, earlier_room: u64, manual_upto: Option<i64>) -> Result<History> {
        if self.parent.is_some() {
            let current = self
                .messages(db)
                .await?
                .iter()
                .map(for_model)
                .filter(|message| !says_nothing(message))
                .collect();
            return Ok(History {
                system: Some(AGENT_BRIEF),
                earlier: Vec::new(),
                left_out: None,
                current,
            });
        }
        let rows = sqlx::query(
            "SELECT t.id, t.seq, t.pinned, m.body FROM core.turn t JOIN core.message m ON m.turn_id = t.id
             WHERE t.chat_id = $1 AND t.parent_id IS NULL AND t.seq <= $2
               AND (t.id = $3 OR t.status = 'done'
                    OR EXISTS (SELECT 1 FROM core.message a WHERE a.turn_id = t.id AND a.body->>'role' = 'assistant'))
             ORDER BY t.seq, m.id",
        )
        .bind(self.chat)
        .bind(self.seq)
        .bind(self.turn)
        .fetch_all(db)
        .await?;
        let mut turns: Vec<(Uuid, i64, bool, Vec<Value>)> = Vec::new();
        for row in rows {
            let id: Uuid = row.get("id");
            if turns.last().is_none_or(|(last, _, _, _)| *last != id) {
                turns.push((id, row.get("seq"), row.get("pinned"), Vec::new()));
            }
            turns.last_mut().expect("just pushed").3.push(row.get("body"));
        }
        let current = match turns.pop() {
            Some((id, _, _, messages)) if id == self.turn => messages.iter().map(for_model).filter(|message| !says_nothing(message)).collect(),
            Some(other) => {
                turns.push(other);
                Vec::new()
            }
            None => Vec::new(),
        };
        // Whole turns are kept or dropped, newest first, so a tool answer never loses its call. Pinned turns stay
        // whole even past the room or a manual compact; `turns_between` leaves pinned turns out of digests, so
        // nothing is repeated.
        let (mut tokens, mut count, mut kept, mut left_out, mut past) = (0u64, 0usize, Vec::new(), None, false);
        for (id, seq, pinned, mut messages) in turns.into_iter().rev() {
            // A turn that was stopped or failed may have asked for tools that never answered. A model refuses
            // such a history, so each such call gets an answer here.
            if id != self.turn {
                for call in unanswered(&messages) {
                    messages.push(tool_message(&call.id, INTERRUPTED));
                }
            }
            // Measured as it is sent, so saved reasoning does not push older turns out.
            let mut messages: Vec<Value> = messages
                .iter()
                .map(|message| {
                    let mut message = for_model(message);
                    if id != self.turn {
                        forget_editor_snapshot(&mut message);
                    }
                    message
                })
                .filter(|message| !says_nothing(message))
                .collect();
            if id != self.turn {
                forget_tool_loading(&mut messages);
                messages.retain(|message| !(message["role"] == "user" && message["tara_auto"].is_string()));
            }
            let size = crate::context::tokens(&messages);
            if pinned {
                tokens += size;
                count += messages.len();
                kept.push(messages);
                continue;
            }
            let manual = manual_upto.is_some_and(|upto| seq <= upto);
            if past || manual || tokens + size > earlier_room || count + messages.len() > MAX_HISTORY_MESSAGES {
                if left_out.is_none() {
                    left_out = Some(seq);
                }
                past = true;
                continue;
            }
            tokens += size;
            count += messages.len();
            kept.push(messages);
        }
        kept.reverse();
        Ok(History {
            system: None,
            earlier: kept.concat(),
            left_out,
            current,
        })
    }

    /// The turn's digest: how many of its messages it covers, and its text.
    pub async fn digest(&self, db: &PgPool) -> Result<Option<(usize, String)>> {
        let found: Option<Value> = sqlx::query_scalar("SELECT digest FROM core.turn WHERE id = $1")
            .bind(self.turn)
            .fetch_one(db)
            .await?;
        Ok(found.and_then(|d| Some((d["upto"].as_u64()? as usize, d["text"].as_str()?.to_owned()))))
    }

    /// Saved only while this worker still holds the turn.
    pub async fn save_digest(&self, db: &PgPool, upto: usize, text: &str) -> Result<bool> {
        let done = sqlx::query("UPDATE core.turn SET digest = $3 WHERE id = $1 AND epoch = $2 AND status = 'running'")
            .bind(self.turn)
            .bind(self.epoch)
            .bind(clean(&json!({"upto": upto, "text": text})))
            .execute(db)
            .await?;
        Ok(done.rows_affected() == 1)
    }

    /// The chat's digest: the last turn it covers, its text, and how it came to be.
    pub async fn chat_digest(&self, db: &PgPool) -> Result<Option<ChatDigest>> {
        chat_digest(db, self.chat).await
    }

    /// Never moves back: two workers of the same chat cannot both be here, but a slow one must not undo a newer one.
    pub async fn save_chat_digest(&self, db: &PgPool, upto: i64, text: &str, manual: bool) -> Result<()> {
        save_chat_digest(db, self.chat, upto, text, manual).await
    }

    /// The main turns after `after` up to `upto`, as the model saw them, for the chat's digest.
    pub async fn turns_between(&self, db: &PgPool, after: i64, upto: i64) -> Result<Vec<Value>> {
        turns_between(db, self.chat, after, upto).await
    }
}

/// What Tara may read of her own chat (`selfview.rs`). Numbers count this chat's main turns from 1 in order
/// (`seq` is shared by every chat), and nothing reaches past the turn being answered.
impl Claimed {
    /// How many main turns of this chat have a `seq` of at most `upto`.
    pub async fn turns_upto(&self, db: &PgPool, upto: i64) -> Result<i64> {
        Ok(
            sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL AND seq <= LEAST($2, $3)")
                .bind(self.chat)
                .bind(upto)
                .bind(self.seq)
                .fetch_one(db)
                .await?,
        )
    }

    /// One turn as it was saved (reasoning and meta removed), by its number from 1.
    pub async fn turn_in_full(&self, db: &PgPool, number: i64) -> Result<Vec<Value>> {
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT m.body FROM (SELECT id FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL AND seq <= $2
                                 ORDER BY seq OFFSET $3 LIMIT 1) t
             JOIN core.message m ON m.turn_id = t.id ORDER BY m.id",
        )
        .bind(self.chat)
        .bind(self.seq)
        .bind((number - 1).max(0))
        .fetch_all(db)
        .await?;
        Ok(rows.iter().map(for_model).collect())
    }

    /// Messages of this chat whose text holds `query` (any case), newest first: turn number, role, text.
    pub async fn find_text(&self, db: &PgPool, query: &str, limit: i64) -> Result<Vec<(i64, String, String)>> {
        let like = format!("%{}%", query.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
        let rows = sqlx::query(
            "SELECT t.n, m.body->>'role' AS role, m.body->>'content' AS content
             FROM (SELECT id, row_number() OVER (ORDER BY seq) AS n FROM core.turn
                   WHERE chat_id = $1 AND parent_id IS NULL AND seq <= $2) t
             JOIN core.message m ON m.turn_id = t.id
             WHERE m.body->>'role' IN ('user', 'assistant', 'tool') AND m.body->>'content' ILIKE $3
             ORDER BY t.n DESC, m.id LIMIT $4",
        )
        .bind(self.chat)
        .bind(self.seq)
        .bind(like)
        .bind(limit)
        .fetch_all(db)
        .await?;
        Ok(rows.iter().map(|row| (row.get("n"), row.get("role"), row.get("content"))).collect())
    }
}

/// The chat's summary of earlier turns: written automatically when they no longer fit, by "Compact now", or
/// carried into a new chat by "Continue in a new chat".
#[derive(Clone, Debug)]
pub struct ChatDigest {
    /// The last main turn (seq) the summary covers. -1 for a seed carried into a fresh chat.
    pub upto: i64,
    pub text: String,
    /// Chosen by the person (or carried over): turns up to `upto` stay out even when they would still fit.
    pub manual: bool,
    /// A summary carried into a fresh chat; there are no turns of its own to cover yet.
    pub seed: bool,
}

pub async fn chat_digest(db: &PgPool, chat: Uuid) -> Result<Option<ChatDigest>> {
    let found: Option<Value> = sqlx::query_scalar("SELECT digest FROM core.chat WHERE id = $1")
        .bind(chat)
        .fetch_one(db)
        .await?;
    Ok(found.and_then(|d| {
        Some(ChatDigest {
            upto: d["upto"].as_i64()?,
            text: d["text"].as_str()?.to_owned(),
            manual: d["manual"].as_bool().unwrap_or(false),
            seed: d["seed"].as_bool().unwrap_or(false),
        })
    }))
}

/// Never moves back: a slow worker must not undo a newer summary. `manual` keeps the cutoff chosen by the person.
pub async fn save_chat_digest(db: &PgPool, chat: Uuid, upto: i64, text: &str, manual: bool) -> Result<()> {
    sqlx::query("UPDATE core.chat SET digest = $3 WHERE id = $1 AND coalesce((digest->>'upto')::bigint, -1) < $2")
        .bind(chat)
        .bind(upto)
        .bind(clean(&json!({"upto": upto, "text": text, "manual": manual})))
        .execute(db)
        .await?;
    Ok(())
}

/// The main turns after `after` up to `upto`, as the model saw them, for the chat's digest. Pinned turns are
/// kept verbatim in the context instead, so the summary leaves them out.
pub async fn turns_between(db: &PgPool, chat: Uuid, after: i64, upto: i64) -> Result<Vec<Value>> {
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT m.body FROM core.turn t JOIN core.message m ON m.turn_id = t.id
         WHERE t.chat_id = $1 AND t.parent_id IS NULL AND NOT t.pinned AND t.seq > $2 AND t.seq <= $3
         ORDER BY t.seq, m.id",
    )
    .bind(chat)
    .bind(after)
    .bind(upto)
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(for_model).collect())
}

/// How many main turns of this chat are at or before `upto` (the local count shown to people; `seq` is global).
pub async fn turns_up_to(db: &PgPool, chat: Uuid, upto: i64) -> Result<i64> {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL AND seq <= $2")
        .bind(chat)
        .bind(upto)
        .fetch_one(db)
        .await?;
    Ok(count)
}

/// Keeps a turn verbatim in the context (`pinned`) or releases it back to auto-summary.
pub async fn set_pinned(db: &PgPool, account: Uuid, turn: Uuid, pinned: bool) -> Result<()> {
    let done = sqlx::query(
        "UPDATE core.turn AS t SET pinned = $3 FROM core.chat AS c
         WHERE t.id = $1 AND t.chat_id = c.id AND core.opens_chat(c.account_id, c.member_id, $2) AND t.parent_id IS NULL",
    )
    .bind(turn)
    .bind(account)
    .bind(pinned)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(Error(StatusCode::NOT_FOUND, "No such turn".into()));
    }
    Ok(())
}

/// What `history` found; `left_out` is the newest earlier turn that did not fit.
pub struct History {
    pub system: Option<&'static str>,
    pub earlier: Vec<Value>,
    pub left_out: Option<i64>,
    pub current: Vec<Value>,
}

pub enum Asked {
    Open,
    Expired,
    Answered(Value),
}

pub struct NewAsk {
    pub call: String,
    /// `question` or `approval`.
    pub kind: &'static str,
    pub body: Value,
}

/// The person's answer: text for a question, yes or no for an approval.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    pub text: Option<String>,
    pub allow: Option<bool>,
    /// For a call on the person's computer: whether it worked, and what came of it.
    pub ok: Option<bool>,
    pub result: Option<String>,
}

/// Records an answer once. Sending the same answer again changes nothing. Returns the kind answered.
/// Approvals an API key may never give: they make or end keys, or put the person's secrets to use. Only a
/// signed-in person says yes to these.
const SIGN_IN_TO_APPROVE: &[&str] = &["create_api_key", "revoke_api_key", "archive_secret", "make_ssh_key"];

fn needs_sign_in(body: &Value) -> bool {
    let tool = body["tool"].as_str().unwrap_or_default();
    SIGN_IN_TO_APPROVE.contains(&tool) || body["arguments"].to_string().contains("{{secret.")
}

/// `by_key`: answered with an API key rather than a sign-in.
pub async fn answer(db: &PgPool, account: Uuid, turn: Uuid, call: &str, reply: &Reply, by_key: bool) -> Result<String> {
    let mut tx = db.begin().await?;
    let row = sqlx::query(
        "SELECT a.kind, a.body, a.answer, a.closed_at IS NULL AND a.expires_at > now() AND t.status = 'waiting' AS open
         FROM core.ask a JOIN core.turn t ON t.id = a.turn_id JOIN core.chat c ON c.id = t.chat_id
         WHERE a.turn_id = $1 AND a.call_id = $2 AND t.account_id = $3 AND core.opens_chat(c.account_id, c.member_id, $3) AND c.archived_at IS NULL
         FOR UPDATE OF a",
    )
    .bind(turn)
    .bind(call)
    .bind(account)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such question".into()))?;
    let kind: String = row.get("kind");
    if by_key && kind == "approval" && reply.allow == Some(true) && needs_sign_in(&row.get::<Value, _>("body")) {
        return Err(Error(StatusCode::FORBIDDEN, "Sign in to approve this; API keys cannot".into()));
    }
    let answer = match (kind.as_str(), reply.text.as_deref().map(str::trim), reply.allow) {
        ("device", None, None) => match (reply.ok, reply.result.as_deref()) {
            (Some(ok), Some(result)) if result.chars().count() <= crate::device::MAX_RESULT_CHARS => json!({"ok": ok, "result": result}),
            _ => return Err(bad("Send ok and a result of up to 200,000 characters")),
        },
        _ if reply.ok.is_some() || reply.result.is_some() => return Err(bad("Only a call on your computer takes a result")),
        ("question", Some(text), None) if !text.is_empty() && text.chars().count() <= MAX_ANSWER_CHARS => json!({"text": text}),
        ("approval", None, Some(allow)) => json!({"allow": allow}),
        ("question", ..) => return Err(bad("Answer with up to 4,000 characters")),
        _ => return Err(bad("Answer yes or no")),
    };
    let answer = clean(&answer);
    match row.get::<Option<Value>, _>("answer") {
        Some(before) if before == answer => return Ok(kind),
        Some(_) => return Err(Error(StatusCode::CONFLICT, "That was already answered".into())),
        None if !row.get::<bool, _>("open") => return Err(Error(StatusCode::CONFLICT, "That question is closed".into())),
        None => {}
    }
    sqlx::query("UPDATE core.ask SET answer = $3, answered_at = now() WHERE turn_id = $1 AND call_id = $2")
        .bind(turn)
        .bind(call)
        .bind(answer)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(kind)
}

/// A question or an approval that is open now in one of a person's own chats.
pub struct WaitingAsk {
    pub chat: Uuid,
    pub turn: Uuid,
    pub call: String,
    pub approval: bool,
    /// The question, or the name of the tool that needs a yes.
    pub text: String,
    pub options: Vec<String>,
    pub title: String,
    /// The Fellow whose channel it is in.
    pub fellow: Option<String>,
    pub until: String,
    pub soon: bool,
    pub since: i64,
}

/// What Tara waits for in this person's personal chats, except `open`, which is in front of them. Never a team's chat,
/// and never a call on their computer: the app that sent the message answers those.
pub async fn waiting_asks(db: &PgPool, account: Uuid, open: Option<Uuid>, soon_minutes: i32) -> Result<Vec<WaitingAsk>> {
    let rows = sqlx::query(
        "SELECT c.id AS chat, c.title, f.name AS fellow, a.turn_id, a.call_id, a.kind, a.body,
                to_char(a.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS until,
                a.expires_at < now() + make_interval(mins => $3) AS soon,
                extract(epoch FROM t.created_at)::bigint AS since
         FROM core.turn t JOIN core.ask a ON a.turn_id = t.id JOIN core.chat c ON c.id = t.chat_id
         LEFT JOIN core.fellow f ON f.id = c.id
         WHERE t.account_id = $1 AND t.status = 'waiting' AND c.account_id = $1 AND c.member_id IS NULL AND c.archived_at IS NULL
           AND c.id IS DISTINCT FROM $2 AND a.kind <> 'device' AND a.answered_at IS NULL AND a.closed_at IS NULL AND a.expires_at > now()
         ORDER BY a.n",
    )
    .bind(account)
    .bind(open)
    .bind(soon_minutes)
    .fetch_all(db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| {
            let body: Value = row.get("body");
            let approval = row.get::<String, _>("kind") == "approval";
            WaitingAsk {
                chat: row.get("chat"),
                turn: row.get("turn_id"),
                call: row.get("call_id"),
                approval,
                text: body[if approval { "tool" } else { "question" }].as_str().unwrap_or_default().to_owned(),
                options: body["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect(),
                title: row.get("title"),
                fellow: row.get("fellow"),
                until: row.get("until"),
                soon: row.get("soon"),
                since: row.get("since"),
            }
        })
        .collect())
}

/// A stopped reply's open questions are closed with an answer that says nothing was done.
async fn close_asks(tx: &mut Transaction<'_, Postgres>, turn: Option<Uuid>, chat: Option<Uuid>) -> Result<()> {
    sqlx::query(
        "WITH closed AS (
            UPDATE core.ask a SET closed_at = now() FROM core.turn t
            WHERE a.turn_id = t.id AND a.closed_at IS NULL AND t.status = 'stopped' AND (t.id = $1 OR t.chat_id = $2)
            RETURNING a.turn_id, a.call_id
         )
         INSERT INTO core.message (turn_id, body)
         SELECT turn_id, jsonb_build_object('role', 'tool', 'tool_call_id', call_id, 'content', $3::text) FROM closed",
    )
    .bind(turn)
    .bind(chat)
    .bind(STOPPED_UNASKED)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn tool_message(call: &str, content: &str) -> Value {
    json!({"role": "tool", "tool_call_id": call, "content": content})
}

#[derive(Clone, Debug)]
pub struct Call {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

/// Tool calls the model asked for that have no answer yet.
pub fn unanswered(messages: &[Value]) -> Vec<Call> {
    let answered: Vec<&str> = messages.iter().filter_map(|m| m["tool_call_id"].as_str()).collect();
    messages
        .iter()
        .filter_map(|m| m["tool_calls"].as_array())
        .flatten()
        .filter_map(|call| {
            Some(Call {
                id: call["id"].as_str()?.to_owned(),
                name: call["function"]["name"].as_str()?.to_owned(),
                arguments: call["function"]["arguments"].as_str().unwrap_or("{}").to_owned(),
            })
        })
        .filter(|call| !answered.contains(&call.id.as_str()))
        .collect()
}

/// Tool calls that make or change an artifact. Read and list calls are left out on purpose:
/// their answers are big, and the chat never needs them.
const ARTIFACT_WRITES: [&str; 3] = ["create_artifact", "edit_artifact", "create_artifact_file"];

/// What an assistant message's calls would open on a wide screen, so a phone, where nothing opens by itself, can link to
/// it. `answer` gives a call's result, only if the call went well.
fn opened<'a>(calls: &[&Value], answer: impl Fn(&str) -> Option<&'a str>, show: impl Fn(&str, &Value, &Value) -> Option<Value>) -> Vec<Value> {
    let mut opens: Vec<Value> = Vec::new();
    for call in calls {
        let (Some(id), Some(name)) = (call["id"].as_str(), call["function"]["name"].as_str()) else {
            continue;
        };
        let Some(answer) = answer(id) else { continue };
        let read = |text: &str| serde_json::from_str::<Value>(text).unwrap_or_default();
        let arguments = read(call["function"]["arguments"].as_str().unwrap_or("{}"));
        let Some(shown) = show(name, &arguments, &read(answer)) else { continue };
        if shown["action"] != "close" && !opens.contains(&shown) {
            opens.push(shown);
        }
    }
    opens
}

/// What an assistant message's artifact tool calls made or changed, read from the calls'
/// answers in the same turn. Answers that are not a saved artifact (failures, reads) are skipped.
fn made_artifacts(bodies: &[(Uuid, Value)], turn: &Uuid, calls: &[&Value]) -> Vec<Value> {
    let mut made = Vec::new();
    for call in calls {
        if !ARTIFACT_WRITES.contains(&call["function"]["name"].as_str().unwrap_or_default()) {
            continue;
        }
        let Some(call_id) = call["id"].as_str() else { continue };
        let Some(answer) = bodies.iter().find_map(|(other, body)| {
            if other == turn && body["role"].as_str() == Some("tool") && body["tool_call_id"].as_str() == Some(call_id) {
                body["content"].as_str()
            } else {
                None
            }
        }) else {
            continue;
        };
        let Ok(saved) = serde_json::from_str::<Value>(answer) else { continue };
        let (Some(id), Some(title), Some(version)) = (
            saved["artifactId"].as_str().and_then(|id| Uuid::parse_str(id).ok().map(|_| id)),
            saved["title"].as_str(),
            saved["version"].as_i64(),
        ) else {
            continue;
        };
        made.push(json!({"id": id, "title": title, "version": version}));
    }
    made
}

/// The pictures an assistant message's `finish_picture`, `generate_image` and `edit_image` calls saved, so the app shows each in the reply: on a phone
/// the Spaces app is out of sight. Failed calls answer with plain text and are skipped. `edit_picture_file` saved
/// files itself until 2026-12-24; its drafts have no file and are never shown.
const PICTURE_MAKERS: &[&str] = &["finish_picture", "edit_picture_file", "generate_image", "edit_image"];
/// Tools that keep any other file in a Space: the app shows a card that opens it there.
const FILE_MAKERS: &[&str] = &["save_sandbox_file", "edit_video_file", "narrate", "bulk_run"];

fn saved_by(makers: &[&str], bodies: &[(Uuid, Value)], turn: &Uuid, calls: &[&Value]) -> Vec<Value> {
    calls
        .iter()
        .filter(|call| makers.iter().any(|name| call["function"]["name"] == *name))
        .filter_map(|call| {
            let id = call["id"].as_str()?;
            let answer = bodies
                .iter()
                .find(|(other, body)| other == turn && body["role"] == "tool" && body["tool_call_id"] == id)
                .and_then(|(_, body)| body["content"].as_str())?;
            let saved: Value = serde_json::from_str(answer).ok()?;
            let (file, space, name) = (saved["fileId"].as_str()?, saved["spaceSlug"].as_str()?, saved["saved"].as_str()?);
            Uuid::parse_str(file).ok()?;
            Some(json!({"id": file, "space": space, "name": name}))
        })
        .collect()
}

#[derive(Serialize)]
pub struct Summary {
    pub id: Uuid,
    pub title: String,
    pub updated_at: String,
    pub working: bool,
    /// A reply is waiting for this person's answer.
    pub asking: bool,
    /// Kept at the top by its person.
    pub pinned: bool,
    /// The newest reply ended in an error.
    pub failed: bool,
    /// The reply being made.
    pub work: Option<Work>,
}

/// What a list says of a reply being made: enough to show it and to stop it, never what it was given.
#[derive(Serialize)]
pub struct Work {
    pub turn: Uuid,
    pub since: String,
    /// The tool that runs now.
    pub doing: Option<String>,
}

pub(crate) const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

/// What a row of the list says, for the chats `$picked` chooses. Only those are looked into, and they come newest first,
/// ties by id: the order a page's cursor follows. `$1` is who asks, `$2` the team (or null), `$3` how time is written.
macro_rules! summaries {
    ($picked:expr) => {
        concat!(
            "SELECT c.id, c.title, to_char(c.updated_at AT TIME ZONE 'UTC', $3) AS updated_at,
                (extract(epoch FROM c.updated_at) * 1000000)::bigint AS at,
                EXISTS (SELECT 1 FROM core.turn t WHERE t.chat_id = c.id AND t.status IN ('queued', 'running', 'waiting')) AS working,
                EXISTS (SELECT 1 FROM core.turn t JOIN core.ask a ON a.turn_id = t.id WHERE t.chat_id = c.id AND t.status = 'waiting'
                        AND a.answered_at IS NULL AND a.closed_at IS NULL AND a.expires_at > now()) AS asking,
                c.pinned_at IS NOT NULL AS pinned,
                coalesce((SELECT t.status = 'failed' FROM core.turn t WHERE t.chat_id = c.id AND t.parent_id IS NULL ORDER BY t.seq DESC LIMIT 1), false) AS failed,
                w.id AS turn, to_char(w.created_at AT TIME ZONE 'UTC', $3) AS since,
                (SELECT r.name FROM core.tool_run r WHERE r.turn_id = w.id AND r.finished_at IS NULL ORDER BY r.started_at DESC LIMIT 1) AS doing
             FROM (",
            $picked,
            ") c
             LEFT JOIN LATERAL (SELECT t.id, t.created_at FROM core.turn t
                                WHERE t.chat_id = c.id AND t.parent_id IS NULL AND t.status IN ('queued', 'running', 'waiting')
                                ORDER BY t.status = 'queued', t.seq LIMIT 1) w ON true
             ORDER BY c.updated_at DESC, c.id DESC"
        )
    };
}

/// The sessions `$1` may see in this place. Every list starts from exactly this, so no way of asking shows more.
macro_rules! listed {
    () => {
        "SELECT c.id, c.title, c.updated_at, c.pinned_at FROM core.chat c
         WHERE c.account_id = coalesce($2, $1) AND core.opens_chat(c.account_id, c.member_id, $1) AND c.archived_at IS NULL AND c.kind = 'session'"
    };
}

fn summary(row: &PgRow) -> Summary {
    Summary {
        id: row.get("id"),
        title: row.get("title"),
        updated_at: row.get("updated_at"),
        working: row.get("working"),
        asking: row.get("asking"),
        pinned: row.get("pinned"),
        failed: row.get("failed"),
        work: row.get::<Option<Uuid>, _>("turn").map(|turn| Work {
            turn,
            since: row.get("since"),
            doing: row.get("doing"),
        }),
    }
}

/// The person's chats, newest first: their own ones, or their sessions in `team`. `search` needs every word in the
/// title or a message. This is the whole list (at most 200, pinned ones never left out), as apps that do not page ask
/// for it, and as searching does.
pub async fn list(db: &PgPool, account: Uuid, team: Option<Uuid>, search: &str) -> Result<Vec<Summary>> {
    let words: Vec<String> = search
        .split_whitespace()
        .take(8)
        .map(|word| format!("%{}%", word.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")))
        .collect();
    let rows = sqlx::query(summaries!(concat!(
        listed!(),
        " AND NOT EXISTS (SELECT 1 FROM unnest($4::text[]) AS word
                           WHERE c.title NOT ILIKE word AND NOT EXISTS (
                               SELECT 1 FROM core.turn t JOIN core.message m ON m.turn_id = t.id
                               WHERE t.chat_id = c.id AND t.parent_id IS NULL AND m.body->>'role' <> 'tool' AND m.body->>'content' ILIKE word))
         ORDER BY c.pinned_at IS NULL, c.updated_at DESC LIMIT 200"
    )))
    .bind(account)
    .bind(team)
    .bind(ISO)
    .bind(words)
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(summary).collect())
}

/// Where a page ended: the time (in microseconds) and id of its last chat. It is only a place in an order, never a
/// right to anything: the query that follows it still shows the caller's own sessions.
#[derive(Clone, Copy)]
pub struct Cursor {
    at: i64,
    id: Uuid,
}

impl Cursor {
    pub fn parse(text: &str) -> Result<Self> {
        text.split_once('.')
            .and_then(|(at, id)| {
                let at = at.parse().ok().filter(|at| (0..100_000_000_000_000_000).contains(at))?;
                Some(Self { at, id: id.parse().ok()? })
            })
            .ok_or_else(|| bad("That is not a place in the list"))
    }
}

pub const PAGE: u32 = 30;
const MAX_PAGE: u32 = 100;

/// A part of the list. `chats` are the unpinned sessions after the cursor, newest first, and `next` is where they end,
/// if there are more.
#[derive(Serialize)]
pub struct Page {
    pub chats: Vec<Summary>,
    /// With the first page only: what must show however old it is (see [`also`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub also: Option<Vec<Summary>>,
    pub next: Option<String>,
}

/// One page, by keyset: `chat_live_kind_idx` gives the order and the cursor is where to go on, so a deep page costs what
/// the first does. Without a cursor it also says what must always show.
pub async fn page(db: &PgPool, account: Uuid, team: Option<Uuid>, after: Option<Cursor>, limit: u32, open: Option<Uuid>) -> Result<Page> {
    let limit = limit.clamp(1, MAX_PAGE) as usize;
    // One more than asked for says whether there is a next page. The bound on `updated_at` alone is what the index uses.
    let rows = sqlx::query(summaries!(concat!(
        listed!(),
        " AND c.pinned_at IS NULL
           AND c.updated_at <= coalesce(timestamptz 'epoch' + $4::bigint * interval '1 microsecond', 'infinity')
           AND (c.updated_at < coalesce(timestamptz 'epoch' + $4::bigint * interval '1 microsecond', 'infinity') OR c.id < $5)
         ORDER BY c.updated_at DESC, c.id DESC LIMIT $6"
    )))
    .bind(account)
    .bind(team)
    .bind(ISO)
    .bind(after.map(|after| after.at))
    .bind(after.map(|after| after.id))
    .bind(limit as i64 + 1)
    .fetch_all(db)
    .await?;
    let next = (rows.len() > limit).then(|| {
        let last = &rows[limit - 1];
        format!("{}.{}", last.get::<i64, _>("at"), last.get::<Uuid, _>("id"))
    });
    let chats = rows.iter().take(limit).map(summary).collect();
    let also = match after {
        Some(_) => None,
        None => Some(also(db, account, team, open).await?),
    };
    Ok(Page { chats, also, next })
}

/// What no page may leave out: pinned sessions, those with a reply or a background job under way (all of them, so a
/// client knows that any other it holds is at rest), and the one the person has open.
async fn also(db: &PgPool, account: Uuid, team: Option<Uuid>, open: Option<Uuid>) -> Result<Vec<Summary>> {
    let rows = sqlx::query(summaries!(concat!(
        "(",
        listed!(),
        " AND c.pinned_at IS NOT NULL ORDER BY c.updated_at DESC LIMIT 200)
         UNION (",
        listed!(),
        " AND c.id IN (SELECT t.chat_id FROM core.turn t WHERE t.account_id = $1 AND t.status IN ('queued', 'running', 'waiting')
                       UNION ALL SELECT j.chat_id FROM core.background_job j WHERE j.account_id = $1 AND j.status = 'running'
                       UNION ALL SELECT $4::uuid))"
    )))
    .bind(account)
    .bind(team)
    .bind(ISO)
    .bind(open)
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(summary).collect())
}

/// One tool call of the person's own reply or helper, with the whole of its arguments and result.
pub async fn call(db: &PgPool, account: Uuid, turn: Uuid, call: &str) -> Result<Value> {
    let missing = || Error(StatusCode::NOT_FOUND, "No such call".into());
    let row = sqlx::query(
        "SELECT asked->'function'->>'name' AS name, asked->'function'->>'arguments' AS arguments,
                (SELECT r.body->>'content' FROM core.message r WHERE r.turn_id = t.id AND r.body->>'tool_call_id' = $2 LIMIT 1) AS result,
                run.ok, to_char(run.started_at AT TIME ZONE 'UTC', $4) AS started_at,
                to_char(run.finished_at AT TIME ZONE 'UTC', $4) AS finished_at
         FROM core.turn t
         JOIN core.chat c ON c.id = t.chat_id
         JOIN core.message m ON m.turn_id = t.id
         CROSS JOIN LATERAL jsonb_array_elements(m.body->'tool_calls') AS asked
         LEFT JOIN core.tool_run run ON run.turn_id = t.id AND run.call_id = $2
         WHERE t.id = $1 AND core.opens_chat(c.account_id, c.member_id, $3) AND c.archived_at IS NULL AND asked->>'id' = $2
         LIMIT 1",
    )
    .bind(turn)
    .bind(call)
    .bind(account)
    .bind(ISO)
    .fetch_optional(db)
    .await?
    .ok_or_else(missing)?;
    let text = |column: &str| row.get::<Option<String>, _>(column);
    Ok(
        json!({"id": call, "name": text("name"), "arguments": text("arguments"), "result": text("result"),
        "ok": row.get::<Option<bool>, _>("ok"), "started_at": text("started_at"), "finished_at": text("finished_at")}),
    )
}

/// A tool call as a chat shows it: what was asked, what came back and how long it took.
fn shown_call(call: &Value, result: Option<&str>, run: Option<&sqlx::postgres::PgRow>) -> Value {
    let (arguments, mut cut) = preview(call["function"]["arguments"].as_str().unwrap_or("{}"));
    let mut shown = json!({"id": call["id"], "name": call["function"]["name"], "arguments": arguments});
    if let Some(result) = result {
        let (result, more) = preview(result);
        cut |= more;
        shown["result"] = json!(result);
    }
    if let Some(run) = run {
        shown["ok"] = json!(run.get::<Option<bool>, _>("ok"));
        shown["started_at"] = json!(run.get::<String, _>("started_at"));
        shown["finished_at"] = json!(run.get::<Option<String>, _>("finished_at"));
    }
    if cut {
        shown["cut"] = json!(true);
    }
    shown
}

/// The messages of a chat's replies, or of one subagent, as a screen shows them.
async fn shown_messages(
    tx: &mut sqlx::PgConnection,
    chat: Uuid,
    agent: Option<Uuid>,
    show: &impl Fn(&str, &Value, &Value) -> Option<Value>,
) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT m.id, m.turn_id, m.body, t.model, to_char(m.created_at AT TIME ZONE 'UTC', $2) AS at
         FROM core.turn t JOIN core.message m ON m.turn_id = t.id
         WHERE t.chat_id = $1 AND CASE WHEN $3::uuid IS NULL THEN t.parent_id IS NULL ELSE t.id = $3 END ORDER BY t.seq, m.id",
    )
    .bind(chat)
    .bind(ISO)
    .bind(agent)
    .fetch_all(&mut *tx)
    .await?;
    let runs = sqlx::query(
        "SELECT r.turn_id, r.call_id, r.ok, to_char(r.started_at AT TIME ZONE 'UTC', $2) AS started_at,
                to_char(r.finished_at AT TIME ZONE 'UTC', $2) AS finished_at
         FROM core.turn t JOIN core.tool_run r ON r.turn_id = t.id WHERE t.chat_id = $1 AND CASE WHEN $3::uuid IS NULL THEN t.parent_id IS NULL ELSE t.id = $3 END",
    )
    .bind(chat)
    .bind(ISO)
    .bind(agent)
    .fetch_all(&mut *tx)
    .await?;
    let runs: HashMap<(Uuid, String), &sqlx::postgres::PgRow> = runs.iter().map(|run| ((run.get("turn_id"), run.get("call_id")), run)).collect();
    // (turn, body) pairs, so a message can look up its own tool calls' answers.
    let bodies: Vec<(Uuid, Value)> = rows.iter().map(|row| (row.get("turn_id"), row.get("body"))).collect();
    let results: HashMap<(Uuid, &str), &str> = bodies
        .iter()
        .filter_map(|(turn, body)| Some(((*turn, body["tool_call_id"].as_str()?), body["content"].as_str()?)))
        .collect();
    // The jobs whose end Tara read right before a message of hers, by that message.
    let (mut ended, mut told): (HashMap<i64, Vec<Value>>, HashMap<Uuid, Vec<Value>>) = Default::default();
    for (row, (turn, body)) in rows.iter().zip(&bodies) {
        if body["tara_job"].is_object() {
            let job = &body["tara_job"];
            told.entry(*turn)
                .or_default()
                .push(json!({"id": job["id"], "tool": job["tool"], "status": job["status"]}));
        } else if body["role"] == "assistant"
            && let Some(jobs) = told.remove(turn)
        {
            ended.insert(row.get("id"), jobs);
        }
    }
    let messages = rows
        .iter()
        .filter_map(|row| {
            let body: Value = row.get("body");
            let turn: Uuid = row.get("turn_id");
            let role = body["role"].as_str()?;
            if role == "tool"
                || (role == "user"
                    && (body["tara_fellow_update_note"].as_bool() == Some(true) || body["tara_auto"].is_string() || body["tara_job"].is_object()))
            {
                return None;
            }
            // Text is a string on plain messages and text parts on ones with images.
            let text = match &body["content"] {
                Value::String(text) => text.clone(),
                Value::Array(parts) => parts.iter().filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            };
            let calls: Vec<&Value> = body["tool_calls"].as_array().into_iter().flatten().collect();
            let tools: Vec<&str> = calls.iter().filter_map(|call| call["function"]["name"].as_str()).collect();
            // Storage keys, never the data URIs: the app serves those itself.
            let images: Vec<&str> = body["tara_attachments"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            let mut message = json!({"id": row.get::<i64, _>("id").to_string(), "turn": turn, "role": role, "text": text,
                "tools": tools, "at": row.get::<String, _>("at")});
            if let Some(name) = body["tara_by"]["name"].as_str() {
                message["by"] = json!(name);
            }
            if body["tara_steer"] == true {
                message["steer"] = json!(true);
            }
            if role == "assistant" {
                message["model"] = json!(row.get::<String, _>("model"));
                if let Some(jobs) = ended.get(&row.get::<i64, _>("id")) {
                    message["after"] = json!(jobs);
                }
                if let Some(update) = body["tara_fellow_update"].as_object() {
                    message["fellowUpdate"] = Value::Object(update.clone());
                }
                if let Some(reasoning) = body["tara_reasoning"].as_str() {
                    message["reasoning"] = json!(reasoning);
                }
                // How the model call went: finish_reason, usage, request_id, ms, reasoning_ms, extra.
                for (key, value) in body["tara_meta"].as_object().into_iter().flatten() {
                    message[key.as_str()] = value.clone();
                }
                if !calls.is_empty() {
                    message["calls"] = calls
                        .iter()
                        .map(|call| {
                            let id = call["id"].as_str().unwrap_or_default();
                            shown_call(call, results.get(&(turn, id)).copied(), runs.get(&(turn, id.to_owned())).copied())
                        })
                        .collect();
                }
            }
            if !images.is_empty() {
                message["images"] = json!(images);
            }
            // Artifacts this reply made or changed: the app shows each as a card that opens it.
            if role == "assistant" {
                let made = made_artifacts(&bodies, &turn, &calls);
                if !made.is_empty() {
                    message["artifacts"] = Value::Array(made);
                }
                let went_well = |id: &str| {
                    runs.get(&(turn, id.to_owned()))
                        .is_some_and(|run| run.get::<Option<bool>, _>("ok") == Some(true))
                };
                let opens = opened(&calls, |id| results.get(&(turn, id)).copied().filter(|_| went_well(id)), show);
                if !opens.is_empty() {
                    message["opens"] = Value::Array(opens);
                }
                let files = saved_by(FILE_MAKERS, &bodies, &turn, &calls);
                if !files.is_empty() {
                    message["files"] = Value::Array(files);
                }
                let pictures = saved_by(PICTURE_MAKERS, &bodies, &turn, &calls);
                if !pictures.is_empty() {
                    message["pictures"] = Value::Array(pictures);
                }
            }
            Some(message)
        })
        .collect();
    Ok(messages)
}

/// One subagent as a screen shows it: its task, and each step it took. Whoever may open the chat may look; a reply that is
/// not a subagent is not found here.
pub async fn read_agent(db: &PgPool, account: Uuid, turn: Uuid, show: impl Fn(&str, &Value, &Value) -> Option<Value>) -> Result<Value> {
    let mut tx = db.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let row = sqlx::query(
        "SELECT t.chat_id, t.status, t.error, t.model, to_char(t.created_at AT TIME ZONE 'UTC', $3) AS created_at,
                to_char(t.finished_at AT TIME ZONE 'UTC', $3) AS finished_at
         FROM core.turn t JOIN core.chat c ON c.id = t.chat_id
         WHERE t.id = $1 AND t.parent_id IS NOT NULL AND c.archived_at IS NULL AND core.opens_chat(c.account_id, c.member_id, $2)",
    )
    .bind(turn)
    .bind(account)
    .bind(ISO)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;
    let messages = shown_messages(&mut tx, row.get("chat_id"), Some(turn), &show).await?;
    Ok(
        json!({"id": turn, "chat": row.get::<Uuid, _>("chat_id"), "status": row.get::<String, _>("status"), "error": row.get::<Option<String>, _>("error"),
        "model": row.get::<String, _>("model"), "created_at": row.get::<String, _>("created_at"),
        "finished_at": row.get::<Option<String>, _>("finished_at"), "messages": messages}),
    )
}

/// One chat as a screen shows it: what was said and reasoned, what each tool was given and gave back, how each
/// model call ended, and which replies are still coming.
/// `show` says what a screen opens for a call that went well (`Tools::show`).
pub async fn read(db: &PgPool, account: Uuid, chat: Uuid, show: impl Fn(&str, &Value, &Value) -> Option<Value>) -> Result<Value> {
    // One snapshot, so a reply never reads as done while its last message is still missing.
    let mut tx = db.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let found = sqlx::query(
        "SELECT c.title, t.id AS team, t.name, t.colour FROM core.chat c
         LEFT JOIN core.team t ON t.id = c.account_id
         WHERE c.id = $1 AND core.opens_chat(c.account_id, c.member_id, $2) AND c.archived_at IS NULL",
    )
    .bind(chat)
    .bind(account)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(missing)?;
    let messages = shown_messages(&mut tx, chat, None, &show).await?;
    let jobs = crate::background::list(&mut *tx, account, Some(chat)).await?;
    let turns = sqlx::query(
        "SELECT id, account_id, status, error, model, effort, pinned, to_char(created_at AT TIME ZONE 'UTC', $2) AS created_at,
                to_char(finished_at AT TIME ZONE 'UTC', $2) AS finished_at
         FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL ORDER BY seq DESC LIMIT 20",
    )
    .bind(chat)
    .bind(ISO)
    .fetch_all(&mut *tx)
    .await?;
    let ids: Vec<Uuid> = turns.iter().map(|row| row.get("id")).collect();
    let agents = sqlx::query(
        "SELECT t.id, t.parent_id, t.parent_call, t.status, t.model, to_char(t.created_at AT TIME ZONE 'UTC', $2) AS created_at,
                to_char(t.finished_at AT TIME ZONE 'UTC', $2) AS finished_at,
                (SELECT left(m.body->>'content', 200) FROM core.message m WHERE m.turn_id = t.id ORDER BY m.id LIMIT 1) AS task
         FROM core.turn t WHERE t.parent_id = ANY($1) ORDER BY t.seq",
    )
    .bind(&ids)
    .bind(ISO)
    .fetch_all(&mut *tx)
    .await?;
    let asks = sqlx::query(
        "SELECT a.turn_id, a.call_id, a.kind, a.body, a.answer,
                a.closed_at IS NULL AND a.expires_at > now() AND t.status = 'waiting' AS open
         FROM core.ask a JOIN core.turn t ON t.id = a.turn_id WHERE a.turn_id = ANY($1) ORDER BY a.n",
    )
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await?;
    let turns: Vec<Value> = turns
        .iter()
        .rev()
        .map(|row| {
            let id: Uuid = row.get("id");
            let agents: Vec<Value> = agents
                .iter()
                .filter(|a| a.get::<Uuid, _>("parent_id") == id)
                .map(|a| {
                    json!({"id": a.get::<Uuid, _>("id"), "call": a.get::<Option<String>, _>("parent_call"), "status": a.get::<String, _>("status"),
                        "task": a.get::<Option<String>, _>("task"), "model": a.get::<String, _>("model"),
                        "created_at": a.get::<String, _>("created_at"), "finished_at": a.get::<Option<String>, _>("finished_at")})
                })
                .collect();
            let asks: Vec<Value> = asks.iter().filter(|a| a.get::<Uuid, _>("turn_id") == id).map(shown_ask).collect();
            json!({"id": id, "status": row.get::<String, _>("status"), "error": row.get::<Option<String>, _>("error"), "agents": agents, "asks": asks,
                "model": row.get::<String, _>("model"), "effort": row.get::<Option<String>, _>("effort"),
                "pinned": row.get::<bool, _>("pinned"), "mine": row.get::<Uuid, _>("account_id") == account,
                "created_at": row.get::<String, _>("created_at"), "finished_at": row.get::<Option<String>, _>("finished_at")})
        })
        .collect();
    let team = found
        .get::<Option<Uuid>, _>("team")
        .map(|id| json!({"id": id, "name": found.get::<String, _>("name"), "colour": found.get::<String, _>("colour")}));
    Ok(json!({"id": chat, "title": found.get::<String, _>("title"), "team": team, "messages": messages, "turns": turns, "jobs": jobs}))
}

fn shown_ask(row: &sqlx::postgres::PgRow) -> Value {
    let kind: String = row.get("kind");
    let answer: Option<Value> = row.get("answer");
    let state = match &answer {
        Some(answer) if kind == "question" && answer["text"].is_string() => "answered",
        Some(_) if kind == "device" => "answered",
        Some(answer) if answer["allow"] == true => "allowed",
        Some(_) => "denied",
        None if row.get("open") => "open",
        None => "missed",
    };
    let mut ask: Value = row.get("body");
    ask["call"] = json!(row.get::<String, _>("call_id"));
    ask["kind"] = json!(kind);
    ask["state"] = json!(state);
    if let Some(text) = answer.as_ref().and_then(|a| a["text"].as_str()) {
        ask["answer"] = json!(text);
    }
    // What the device sent back, so the screen can show it; its start only, since one may be 200,000 characters.
    if let Some(result) = answer.as_ref().filter(|_| kind == "device").and_then(|a| a["result"].as_str()) {
        ask["ok"] = json!(answer.as_ref().is_some_and(|a| a["ok"] == true));
        ask["result"] = json!(result.chars().take(SHOWN_RESULT).collect::<String>());
        ask["cut"] = json!(result.chars().count() > SHOWN_RESULT);
    }
    ask
}

/// How much of a device's answer a chat shows.
const SHOWN_RESULT: usize = 4_000;

pub async fn rename(db: &PgPool, account: Uuid, chat: Uuid, name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 160 || name.contains('\0') {
        return Err(bad("A title has 1 to 160 characters"));
    }
    let done = sqlx::query(
        "UPDATE core.chat SET title = $3 WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL AND kind = 'session'",
    )
    .bind(chat)
    .bind(account)
    .bind(name)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(())
}

/// A session's view of Orbit is a few tabs and ids, never the apps' data.
const MAX_ORBIT_BYTES: usize = 8 * 1024;

/// What the session had open in Orbit; null when nothing was saved. The shared Fellow's chat keeps none: many people
/// have it open, each with their own screen.
pub async fn orbit(db: &PgPool, account: Uuid, chat: Uuid) -> Result<Value> {
    let row = sqlx::query("SELECT CASE WHEN member_id IS NULL AND account_id <> $2 THEN NULL ELSE orbit END AS orbit FROM core.chat WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL")
        .bind(chat)
        .bind(account)
        .fetch_optional(db)
        .await?
        .ok_or_else(missing)?;
    Ok(row.get::<Option<Value>, _>("orbit").unwrap_or(Value::Null))
}

/// Replaces it. The apps decide what it means; the core only bounds it. The session keeps its place in the list.
pub async fn save_orbit(db: &PgPool, account: Uuid, chat: Uuid, view: &Value) -> Result<()> {
    let text = view.to_string();
    // `jsonb` cannot hold a NUL.
    if !view.is_object() || text.len() > MAX_ORBIT_BYTES || text.contains("\\u0000") {
        return Err(bad("What Orbit has open is a small JSON object"));
    }
    let done = sqlx::query("UPDATE core.chat SET orbit = CASE WHEN member_id IS NULL AND account_id <> $2 THEN NULL ELSE $3 END WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL")
        .bind(chat)
        .bind(account)
        .bind(view)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(())
}

/// Keeps a session at the top of its person's list, or lets it go. Its place by date stays as it was.
pub async fn pin(db: &PgPool, account: Uuid, chat: Uuid, pinned: bool) -> Result<()> {
    let done = sqlx::query(
        "UPDATE core.chat SET pinned_at = CASE WHEN $3 THEN coalesce(pinned_at, now()) END
         WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL AND kind = 'session'",
    )
    .bind(chat)
    .bind(account)
    .bind(pinned)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(())
}

/// Undo for `archive`, within the hour. What it stopped stays stopped.
pub async fn restore(db: &PgPool, account: Uuid, chat: Uuid) -> Result<()> {
    let done = sqlx::query(
        "UPDATE core.chat SET archived_at = NULL
         WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at > now() - interval '1 hour' AND kind = 'session'",
    )
    .bind(chat)
    .bind(account)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(())
}

/// Takes a chat off the person's list and stops its replies. Nothing is deleted.
pub async fn archive(db: &PgPool, account: Uuid, chat: Uuid) -> Result<()> {
    let mut tx = db.begin().await?;
    let kind: Option<String> =
        sqlx::query_scalar("SELECT kind FROM core.chat WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL")
            .bind(chat)
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?;
    if kind.as_deref() != Some("session") {
        return Err(missing());
    }
    sqlx::query("UPDATE core.chat SET archived_at = now() WHERE id = $1")
        .bind(chat)
        .execute(&mut *tx)
        .await?;
    // Replies first: this waits for any reply that is just starting subagents, so those are caught next.
    for subagents in [false, true] {
        sqlx::query(STOP_SQL).bind(None::<Uuid>).bind(chat).bind(subagents).execute(&mut *tx).await?;
    }
    close_asks(&mut tx, None, Some(chat)).await?;
    // Nobody will read how they end.
    sqlx::query("UPDATE core.background_job SET stop_requested = true, woken = true WHERE chat_id = $1 AND NOT woken")
        .bind(chat)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// A turn nothing is working on ends here; a running one ends at its worker's next heartbeat.
const STOP_SQL: &str = "UPDATE core.turn SET stop_requested = true,
        status = CASE WHEN status = 'running' THEN status ELSE 'stopped' END,
        finished_at = CASE WHEN status = 'running' THEN NULL ELSE now() END
    WHERE status IN ('queued', 'running', 'waiting') AND (parent_id IS NOT NULL) = $3
      AND CASE WHEN $1::uuid IS NULL THEN chat_id = $2 ELSE (id = $1 OR parent_id = $1) END";

/// Stops a reply and its subagents. Gives back each one stopped, and whether it ended here (nothing was working on it).
pub async fn stop(db: &PgPool, account: Uuid, turn: Uuid) -> Result<Vec<(Uuid, bool)>> {
    status(db, account, turn).await?;
    // Everyone sees the shared Fellow work. Whoever asked stops it, and so do the owner and admins.
    let may: bool = sqlx::query_scalar(
        "SELECT t.account_id = $2 OR EXISTS (SELECT 1 FROM core.team_member m WHERE m.team_id = c.account_id AND m.account_id = $2
             AND m.removed_at IS NULL AND m.role IN ('owner', 'admin'))
         FROM core.turn t JOIN core.chat c ON c.id = t.chat_id WHERE t.id = $1",
    )
    .bind(turn)
    .bind(account)
    .fetch_one(db)
    .await?;
    if !may {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "Only the person who asked, the owner or an admin can stop this".into(),
        ));
    }
    let mut tx = db.begin().await?;
    let mut stopped = Vec::new();
    let sql = format!("{STOP_SQL} RETURNING id, status");
    for subagents in [false, true] {
        for row in sqlx::query(&sql).bind(turn).bind(None::<Uuid>).bind(subagents).fetch_all(&mut *tx).await? {
            stopped.push((row.get("id"), row.get::<String, _>("status") == "stopped"));
        }
    }
    close_asks(&mut tx, Some(turn), None).await?;
    tx.commit().await?;
    Ok(stopped)
}

/// The team that owns this chat, if one does. Says nothing about who may open it.
pub async fn team_of_chat(db: &PgPool, chat: Uuid) -> Result<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT c.account_id FROM core.chat c JOIN core.team t ON t.id = c.account_id WHERE c.id = $1")
            .bind(chat)
            .fetch_optional(db)
            .await?,
    )
}

pub async fn team_of_turn(db: &PgPool, turn: Uuid) -> Result<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT c.account_id FROM core.turn t JOIN core.chat c ON c.id = t.chat_id JOIN core.team tm ON tm.id = c.account_id WHERE t.id = $1",
    )
    .bind(turn)
    .fetch_optional(db)
    .await?)
}

/// `(status, error)` of a turn in a chat the person opens now.
pub async fn status(db: &PgPool, account: Uuid, turn: Uuid) -> Result<(String, Option<String>)> {
    let row = sqlx::query(
        "SELECT t.status, t.error FROM core.turn t JOIN core.chat c ON c.id = t.chat_id
         WHERE t.id = $1 AND core.opens_chat(c.account_id, c.member_id, $2)",
    )
    .bind(turn)
    .bind(account)
    .fetch_optional(db)
    .await?
    .ok_or_else(missing)?;
    Ok((row.get("status"), row.get("error")))
}

/// The seconds a Genius helper was given.
pub async fn budget_secs(db: &PgPool, turn: Uuid) -> Result<i64> {
    let secs: Option<i32> = sqlx::query_scalar("SELECT budget_secs FROM core.turn WHERE id = $1")
        .bind(turn)
        .fetch_one(db)
        .await?;
    Ok(secs.map_or(crate::genius::DEFAULT_SECS, i64::from))
}

/// Genius Mode's referee, run on every core copy every few seconds. A helper past its deadline is stopped
/// (a waiting or queued one at once; a running one at its next heartbeat) and replaced while the limits allow.
/// Every row is locked and rechecked, so copies never both act. Only times and a reason are written, never content.
pub async fn referee(db: &PgPool) -> Result<u64> {
    let mut acted = 0;
    let late: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM core.turn WHERE genius AND parent_id IS NOT NULL AND fired IS NULL
           AND status IN ('queued', 'running', 'waiting') AND deadline_at <= now() LIMIT 50",
    )
    .fetch_all(db)
    .await?;
    for id in late {
        if fire(db, id, crate::genius::Fired::DeadlinePassed).await? {
            acted += 1;
        }
    }
    Ok(acted)
}

/// Stops one helper for breaking its contract and starts its replacement, in one transaction.
/// False when it was already ended or fired by someone else.
pub async fn fire(db: &PgPool, id: Uuid, why: crate::genius::Fired) -> Result<bool> {
    let mut tx = db.begin().await?;
    let row = sqlx::query(
        "SELECT chat_id, account_id, model, effort, parent_id, parent_call, task, budget_secs, max_steps, tries
         FROM core.turn WHERE id = $1 AND genius AND fired IS NULL AND status IN ('queued', 'running', 'waiting') FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = row else { return Ok(false) };
    // A queued or waiting helper has no worker, so it ends here; a running one ends at its next heartbeat.
    sqlx::query(
        "UPDATE core.turn SET fired = $2, stop_requested = true,
             status = CASE WHEN status = 'running' THEN status ELSE 'stopped' END,
             lease_until = CASE WHEN status = 'running' THEN lease_until ELSE NULL END
         WHERE id = $1",
    )
    .bind(id)
    .bind(why.as_str())
    .execute(&mut *tx)
    .await?;
    let parent: Uuid = row.get("parent_id");
    let tries: i32 = row.get("tries");
    let respawned: i64 = sqlx::query_scalar("SELECT count(*) FROM core.turn WHERE parent_id = $1 AND replaces IS NOT NULL")
        .bind(parent)
        .fetch_one(&mut *tx)
        .await?;
    let task: Option<String> = row.get("task");
    if let (true, Some(task)) = (crate::genius::replacement(tries, respawned), task) {
        let call: String = row.get("parent_call");
        let base = call.split('#').next().unwrap_or(&call).to_owned();
        let secs: Option<i32> = row.get("budget_secs");
        let new = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.turn (id, chat_id, account_id, model, parent_id, parent_call, effort, genius, task, budget_secs, max_steps, deadline_at, tries, replaces)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, now() + make_interval(secs => $9), $11, $12)",
        )
        .bind(new)
        .bind(row.get::<Uuid, _>("chat_id"))
        .bind(row.get::<Uuid, _>("account_id"))
        .bind(row.get::<String, _>("model"))
        .bind(parent)
        .bind(format!("{base}#{}", tries + 1))
        .bind(row.get::<Option<String>, _>("effort"))
        .bind(&task)
        .bind(secs.unwrap_or(crate::genius::DEFAULT_SECS as i32))
        .bind(row.get::<Option<i32>, _>("max_steps"))
        .bind(tries + 1)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        add(
            &mut tx,
            new,
            &json!({"role": "user", "content": crate::genius::retry_note(&task, why.as_str(), tries)}),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn artifact_ids_come_from_their_calls_answers() {
        let turn = Uuid::new_v4();
        let made_id = Uuid::new_v4();
        let bodies = vec![
            (
                turn,
                json!({"role": "assistant", "content": null, "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "create_artifact", "arguments": "{}"}},
                    {"id": "c2", "type": "function", "function": {"name": "read_artifact", "arguments": "{}"}},
                    {"id": "c3", "type": "function", "function": {"name": "edit_artifact", "arguments": "{}"}},
                    {"id": "c4", "type": "function", "function": {"name": "create_artifact", "arguments": "{}"}},
                ]}),
            ),
            (
                turn,
                json!({"role": "tool", "tool_call_id": "c1", "content": format!(r#"{{"artifactId":"{made_id}","title":"Snake","version":3}}"#)}),
            ),
            (
                turn,
                json!({"role": "tool", "tool_call_id": "c2", "content": r#"{"title":"Snake","files":{}}"#}),
            ),
            // A failed call answers with plain text, not a saved artifact.
            (turn, json!({"role": "tool", "tool_call_id": "c3", "content": "That file does not exist."})),
            // Another turn's answer with the same call id must not leak in.
            (
                Uuid::new_v4(),
                json!({"role": "tool", "tool_call_id": "c4", "content": r#"{"artifactId":"00000000-0000-0000-0000-000000000000","title":"Other","version":1}"#}),
            ),
        ];
        let calls: Vec<&Value> = bodies[0].1["tool_calls"].as_array().unwrap().iter().collect();
        // c1 is made, c2 only reads, c3 failed, c4 belongs to another turn.
        assert_eq!(
            made_artifacts(&bodies, &turn, &calls),
            vec![json!({"id": made_id.to_string(), "title": "Snake", "version": 3})]
        );
    }

    #[test]
    fn a_reply_links_to_what_its_calls_opened() {
        let call = |id: &str, name: &str| json!({"id": id, "function": {"name": name, "arguments": r#"{"name":"poster"}"#}});
        let calls = [
            call("c1", "create_design"),
            call("c2", "edit_design"),
            call("c3", "create_design"),
            call("c4", "close_app"),
            call("c5", "read_note"),
        ];
        let calls: Vec<&Value> = calls.iter().collect();
        // c3 failed, so it has no answer here; c2 opens what c1 did; closing and reading open nothing.
        let opens = opened(
            &calls,
            |id| (id != "c3").then_some("{}"),
            |name, arguments, _| match name {
                "create_design" | "edit_design" => Some(json!({"app": "images", "id": arguments["name"]})),
                "close_app" => Some(json!({"app": "images", "id": "", "action": "close"})),
                _ => None,
            },
        );
        assert_eq!(opens, vec![json!({"app": "images", "id": "poster"})]);
    }

    #[test]
    fn edited_pictures_come_from_their_calls_answers() {
        let (turn, file) = (Uuid::new_v4(), Uuid::new_v4().to_string());
        let call = |id: &str, name: &str| json!({"id": id, "type": "function", "function": {"name": name, "arguments": "{}"}});
        let answer = |id: &str, content: String| json!({"role": "tool", "tool_call_id": id, "content": content});
        let saved = json!({"saved": "photo-7-edited.png", "fileId": file, "size": 9, "space": "Sandbox files", "spaceSlug": "abc"}).to_string();
        let calls = [
            call("c1", "edit_picture_file"),
            call("c2", "edit_picture_file"),
            call("c3", "save_sandbox_file"),
            call("c4", "edit_picture_file"),
            call("c5", "edit_picture_file"),
            call("c6", "finish_picture"),
            call("c7", "generate_image"),
            call("c8", "edit_image"),
        ];
        let bodies = vec![
            (turn, answer("c1", saved.clone())),
            // It failed, it is another tool's, and it is another turn's.
            (turn, answer("c2", "No such file".into())),
            (turn, answer("c3", saved.clone())),
            (Uuid::new_v4(), answer("c4", saved.clone())),
            // A draft is Tara's own work until it is finished.
            (turn, answer("c5", json!({"draft": "draft-1"}).to_string())),
            (turn, answer("c6", saved.clone())),
            (turn, answer("c7", saved)),
            // One that went into a design or the open editor shows there, not as a card.
            (turn, answer("c8", json!({"design": "poster", "id": "photo"}).to_string())),
        ];
        let calls: Vec<&Value> = calls.iter().collect();
        assert_eq!(
            saved_by(PICTURE_MAKERS, &bodies, &turn, &calls),
            vec![json!({"id": file, "space": "abc", "name": "photo-7-edited.png"}); 3]
        );
        // The file kept from a machine is a file, not a picture somebody made.
        assert_eq!(
            saved_by(FILE_MAKERS, &bodies, &turn, &calls),
            vec![json!({"id": file, "space": "abc", "name": "photo-7-edited.png"})]
        );
    }

    #[test]
    fn a_reply_with_an_unfinished_draft_is_told_once() {
        let call = |id: &str, name: &str| json!({"role": "assistant", "tool_calls": [{"id": id, "function": {"name": name, "arguments": "{}"}}]});
        let answer = |id: &str, content: &str| json!({"role": "tool", "tool_call_id": id, "content": content});
        let mut messages = vec![call("e", "edit_picture_file"), answer("e", "Invalid steps")];
        assert_eq!(draft_left(&messages), None, "a failed edit made no draft");
        messages.extend([call("d", "edit_picture_file"), answer("d", r#"{"draft": "draft-1"}"#)]);
        assert_eq!(draft_left(&messages).as_deref(), Some("draft-1"));
        let mut told = messages.clone();
        told.push(json!({"role": "user", "content": "x", "tara_auto": DRAFT_NOTE}));
        assert_eq!(draft_left(&told), None);
        messages.extend([call("f", "finish_picture"), answer("f", "No such draft")]);
        assert!(draft_left(&messages).is_some(), "finishing failed");
        messages.extend([call("g", "finish_picture"), answer("g", r#"{"fileId": "1"}"#)]);
        assert_eq!(draft_left(&messages), None);
    }

    /// `message["tool_calls"]` on a mutable message adds the missing key as null, which strict providers refuse
    /// ("tool_calls: expected an array"): every follow-up in such a chat failed on OpenCode Go.
    #[test]
    fn a_plain_answer_gets_no_empty_tool_calls() {
        let said = vec![
            json!({"role": "user", "content": "Hello"}),
            json!({"role": "assistant", "content": "Hi. ".repeat(20_000)}),
        ];
        let mut old = said.clone();
        forget_tool_loading(&mut old);
        assert_eq!(old, said);
        crate::context::shrink(&mut old, 2, 100);
        assert!(old[1].get("tool_calls").is_none());
    }

    #[test]
    fn an_old_reply_does_not_show_meta_tool_calls() {
        let mut old = vec![
            json!({"role": "assistant", "content": "", "tool_calls": [
                {"id": "s1", "type": "function", "function": {"name": "search_tools", "arguments": "{}"}},
                {"id": "l1", "type": "function", "function": {"name": "load_tools", "arguments": "{}"}},
            ]}),
            json!({"role": "tool", "tool_call_id": "s1", "content": "{\"matches\":[]}"}),
            json!({"role": "tool", "tool_call_id": "l1", "content": "{\"loaded\":[\"edit_design\"]}"}),
            json!({"role": "assistant", "content": "", "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": "edit_design", "arguments": "{}"}},
            ]}),
            json!({"role": "tool", "tool_call_id": "c1", "content": "{\"ok\":true}"}),
            json!({"role": "assistant", "content": "Done."}),
        ];
        forget_tool_loading(&mut old);
        assert_eq!(old.len(), 3, "{old:?}");
        assert_eq!(old[0]["tool_calls"][0]["function"]["name"], "edit_design");
        assert_eq!(old[1]["tool_call_id"], "c1");
        assert_eq!(old[2]["content"], "Done.");

        // A reply with words beside the meta calls keeps its words and its other calls.
        let mut mixed = vec![
            json!({"role": "assistant", "content": "Let me look that up.", "tool_calls": [
                {"id": "l2", "type": "function", "function": {"name": "load_tools", "arguments": "{}"}},
            ]}),
            json!({"role": "tool", "tool_call_id": "l2", "content": "{\"loaded\":[\"edit_design\"]}"}),
        ];
        forget_tool_loading(&mut mixed);
        assert_eq!(mixed, vec![json!({"role": "assistant", "content": "Let me look that up."})]);
    }

    #[test]
    fn an_old_editor_picture_and_note_are_not_reread() {
        let mut old = json!({"role": "user", "content": [
            {"type": "text", "text": "[My Images editor has the design \"photo-a\" open, 800×600 px.]\n\nadd hi"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
        ]});
        forget_editor_snapshot(&mut old);
        assert_eq!(old["content"], json!([{"type": "text", "text": "add hi"}]));
        // A message of the person's own, with a picture of their own, is left alone.
        let mut own = json!({"role": "user", "content": [
            {"type": "text", "text": "what is this?"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
        ]});
        let before = own.clone();
        forget_editor_snapshot(&mut own);
        assert_eq!(own, before);
    }

    #[test]
    fn titles_are_short_and_capitalised() {
        assert_eq!(title("  why is the sky blue??  "), "Why is the sky blue");
        assert_eq!(title("???"), "New session");
        assert!(title(&"word ".repeat(40)).chars().count() <= 61);
        assert_eq!(title("[On my screen in Spaces: x.]\n\n[Spoken: aloud.]\n\nwhat is this"), "What is this");
        assert_eq!(title("[On my screen in Spaces: the PDF \"a.pdf\".]\n\nexplain it"), "Explain it");
        let file = "[Attached file: sales.csv, 9 bytes, id x]\n[First lines: day,price]";
        assert_eq!(title(&format!("what drives sales?\n\n{file}")), "What drives sales");
        assert_eq!(title(file), "Sales.csv");
    }

    #[tokio::test]
    async fn a_finished_task_run_posts_one_channel_update() {
        let Some(db) = tara_db::testing::fresh_pool().await else { return };
        let account = Uuid::new_v4();
        let fellow = Uuid::new_v4();
        let task = Uuid::new_v4();
        let session = Uuid::new_v4();
        let run = Uuid::new_v4();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.fellow (id, account_id, name, brief, model, schedule) VALUES ($1, $2, 'Tara', 'Brief', 'test', 'null'::jsonb)")
            .bind(fellow)
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.chat (id, account_id, title, kind) VALUES ($1, $2, 'Tara', 'fellow')")
            .bind(fellow)
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.chat (id, account_id, title, kind, fellow_task_id) VALUES ($1, $2, 'Task', 'fellow_task', $3)")
            .bind(session)
            .bind(account)
            .bind(task)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.fellow_task (id, fellow_id, account_id, chat_id, brief, schedule, runs) VALUES ($1, $2, $3, $4, 'Check the news', '{\"rule\":{\"kind\":\"every\",\"seconds\":300}}'::jsonb, 3)")
            .bind(task)
            .bind(fellow)
            .bind(account)
            .bind(session)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status, fellow_task_id) VALUES ($1, $2, $3, 'test', 'done', $4)")
            .bind(run)
            .bind(session)
            .bind(account)
            .bind(task)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)")
            .bind(run)
            .bind(json!({"role": "assistant", "content": "Run 3: one short update."}))
            .execute(&db)
            .await
            .unwrap();

        let first = post_fellow_update(&db, account, run).await.unwrap();
        assert!(first.is_some());
        let second = post_fellow_update(&db, account, run).await.unwrap();
        assert!(second.is_none(), "a retry does not post the same run twice");

        let view = read(&db, account, fellow, |_, _, _| None).await.unwrap();
        let messages = view["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0]["text"], "Run 3: one short update.");
        assert_eq!(messages[0]["fellowUpdate"]["taskId"], task.to_string());
        assert_eq!(messages[0]["fellowUpdate"]["run"], 3);
        assert_eq!(messages[0]["fellowUpdate"]["sessionId"], session.to_string());
    }
}
