//! A signed-in person's chats. Sessions or Taraspace keys; Gateway keys are refused. Every route answers 404 for anything
//! that belongs to someone else.
use std::{collections::VecDeque, convert::Infallible, time::Duration};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderName, StatusCode, header::CACHE_CONTROL},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use futures_util::stream;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_auth::{User, Via};
use tara_db::{Error, Result, bad};
use tokio::{
    sync::{broadcast, watch},
    time::Instant,
};
use uuid::Uuid;

use crate::{Chat, background, hidden, live, profile, store, style};

/// A watcher reconnects after this, which also checks their session again.
const STREAM_FOR: Duration = Duration::from_secs(600);
/// How often a team session's stream asks again whether the watcher may still see it.
const TEAM_RECHECK: Duration = Duration::from_secs(1);

pub fn router(chat: Chat) -> Router {
    Router::new()
        .route("/v1/chats", get(list))
        .route("/v1/chat-style", get(read_style).put(save_style))
        .route("/v1/hidden-models", get(read_hidden).put(save_hidden))
        .route("/v1/approvals", get(read_approvals).put(save_approvals))
        .route("/v1/chat-gateway", get(read_gateway).put(save_gateway).delete(reset_gateway))
        .route("/v1/chats/{id}", get(read).patch(rename).delete(archive))
        .route("/v1/chats/{id}/restore", post(restore))
        .route("/v1/chats/{id}/context", get(read_context))
        .route("/v1/chats/{id}/context/history", get(read_context_history))
        .route("/v1/chats/{id}/compact", post(compact))
        .route("/v1/chats/{id}/continue", post(continue_chat))
        .route("/v1/chats/{id}/turns", post(send))
        .route("/v1/chats/{id}/orbit", get(orbit).put(save_orbit))
        .route("/v1/turns/{id}/agent", get(agent))
        .route("/v1/turns/{id}/events", get(events))
        .route("/v1/turns/{id}/stop", post(stop))
        .route("/v1/turns/{id}/profile", post(save_profile))
        .route("/v1/turns/{id}/pin", post(pin))
        .route("/v1/turns/{id}/calls/{call}", get(call).post(reply))
        .route("/v1/turns/{id}/calls/{call}/background", post(to_background))
        .route("/v1/background-jobs", get(jobs))
        .route("/v1/background-jobs/{id}/stop", post(stop_job))
        .route("/v1/background-jobs/{id}/seen", post(seen_job))
        // Chat messages may carry images as data URIs, like the gateway itself accepts.
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .with_state(chat)
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
    /// The person's sessions in this team, in place of their own chats.
    team: Option<Uuid>,
    /// Asks for the list a page at a time: this many a page (30 when only `cursor` is given, never over 100).
    limit: Option<u32>,
    /// `next` of the page before.
    cursor: Option<String>,
    /// The session open on the caller's screen, sent with the first page however old it is.
    open: Option<Uuid>,
}

/// Team sessions are for signed-in people teams are open to; to anyone else they are not there.
async fn team_door(chat: &Chat, user: &User, team: Option<Uuid>) -> Result<()> {
    if team.is_some() && (user.via == Via::Key || !chat.teams.allows(&chat.db, user.id).await?) {
        return Err(Error(StatusCode::NOT_FOUND, "No such session".into()));
    }
    Ok(())
}

/// Who is calling about this chat. Whether it is theirs, the query that follows says.
async fn chat_caller(chat: &Chat, headers: &HeaderMap, id: Uuid) -> Result<User> {
    let user = chat.auth.control_caller(headers).await?;
    team_door(chat, &user, store::team_of_chat(&chat.db, id).await?).await?;
    Ok(user)
}

/// The same for a turn.
async fn turn_caller(chat: &Chat, headers: &HeaderMap, turn: Uuid) -> Result<User> {
    let user = chat.auth.control_caller(headers).await?;
    team_door(chat, &user, store::team_of_turn(&chat.db, turn).await?).await?;
    Ok(user)
}

/// Tells the team's screens its sessions changed, when this chat is a team's.
async fn ping_sessions(chat: &Chat, team: Option<Uuid>) {
    if let Some(team) = team {
        tara_teams::ping(&chat.db, &chat.realtime, team, "sessions").await;
    }
}

async fn list(State(chat): State<Chat>, headers: HeaderMap, Query(search): Query<Search>) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    team_door(&chat, &user, search.team).await?;
    if let Some(team) = search.team {
        tara_teams::place(&chat.db, team, user.id).await?;
    }
    // A search looks at every session and answers whole.
    if search.q.is_empty() && (search.limit.is_some() || search.cursor.is_some()) {
        let after = search.cursor.as_deref().map(store::Cursor::parse).transpose()?;
        let page = store::page(&chat.db, user.id, search.team, after, search.limit.unwrap_or(store::PAGE), search.open).await?;
        return Ok(Json(json!(page)));
    }
    Ok(Json(json!({ "chats": store::list(&chat.db, user.id, search.team, &search.q).await? })))
}

async fn read(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    let team = store::team_of_chat(&chat.db, id).await?;
    team_door(&chat, &user, team).await?;
    let place = match team {
        Some(team) => Some(tara_teams::place(&chat.db, team, user.id).await?),
        None => None,
    };
    let show = |name: &str, arguments: &Value, result: &Value| match &place {
        Some(place) => chat.tools.show_in(place, name, arguments, result),
        None => chat.tools.show(name, arguments, result),
    };
    Ok(Json(store::read(&chat.db, user.id, id, show).await?))
}

#[derive(Deserialize)]
struct ContextQuery {
    model: Option<String>,
}

/// What the chat's next model call will carry, for the Context panel (`report.rs`).
async fn read_context(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Query(query): Query<ContextQuery>) -> Result<Json<Value>> {
    let user = chat_caller(&chat, &headers, id).await?;
    Ok(Json(crate::report::chat_context(&chat, user.id, id, query.model.as_deref()).await?))
}

#[derive(Deserialize)]
struct HistoryQuery {
    limit: Option<u32>,
}

/// The context over time: one point per model step, with compaction events (`report.rs`).
async fn read_context_history(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Query(query): Query<HistoryQuery>) -> Result<Json<Value>> {
    let user = chat_caller(&chat, &headers, id).await?;
    Ok(Json(crate::report::chat_context_history(&chat, user.id, id, query.limit).await?))
}

/// "Compact now": summarise older turns into the chat digest at once (one model call, on the person's credit, or
/// the team's in a team session).
async fn compact(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat_caller(&chat, &headers, id).await?;
    Ok(Json(crate::report::compact_chat(&chat, &user, id).await?))
}

/// "Continue in a new chat": a fresh session carrying the current chat summary.
async fn continue_chat(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat_caller(&chat, &headers, id).await?;
    Ok(Json(crate::report::continue_chat(&chat, user.id, id).await?))
}

#[derive(Deserialize)]
struct PinInput {
    pinned: bool,
}

/// Keeps a turn verbatim in the context, or releases it back to auto-summary.
async fn pin(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<PinInput>) -> Result<StatusCode> {
    let user = turn_caller(&chat, &headers, id).await?;
    store::set_pinned(&chat.db, user.id, id, input.pinned).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Only what is given changes.
#[derive(Deserialize)]
struct Rename {
    title: Option<String>,
    pinned: Option<bool>,
}

async fn rename(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<Rename>) -> Result<StatusCode> {
    let user = chat_caller(&chat, &headers, id).await?;
    if input.title.is_none() && input.pinned.is_none() {
        return Err(bad("Give a title, or pinned"));
    }
    if let Some(title) = &input.title {
        store::rename(&chat.db, user.id, id, title).await?;
    }
    if let Some(pinned) = input.pinned {
        store::pin(&chat.db, user.id, id, pinned).await?;
    }
    ping_sessions(&chat, store::team_of_chat(&chat.db, id).await?).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn archive(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat_caller(&chat, &headers, id).await?;
    store::archive(&chat.db, user.id, id).await?;
    ping_sessions(&chat, store::team_of_chat(&chat.db, id).await?).await;
    tracing::info!(chat = %id, account = %user.id, "chat archived");
    Ok(StatusCode::NO_CONTENT)
}

/// The Undo of a delete, for whoever may delete it.
async fn restore(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat_caller(&chat, &headers, id).await?;
    store::restore(&chat.db, user.id, id).await?;
    ping_sessions(&chat, store::team_of_chat(&chat.db, id).await?).await;
    tracing::info!(chat = %id, account = %user.id, "chat restored");
    Ok(StatusCode::NO_CONTENT)
}

async fn read_style(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(json!({ "style": style::read(&chat.db, user.id).await? })))
}

/// For a signed-in person or their Taraspace key, and only their own list; Gateway keys are refused.
async fn read_hidden(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<hidden::Hidden>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(hidden::read(&chat.db, user.id).await?))
}

async fn save_hidden(State(chat): State<Chat>, headers: HeaderMap, Json(list): Json<hidden::Hidden>) -> Result<Json<hidden::Hidden>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(hidden::save(&chat.db, user.id, list).await?))
}

async fn save_style(State(chat): State<Chat>, headers: HeaderMap, Json(changes): Json<serde_json::Map<String, Value>>) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(json!({ "style": style::save(&chat.db, user.id, changes).await? })))
}

/// How much Tara asks this person before acting. Sessions or Taraspace keys.
async fn read_approvals(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(json!({ "mode": store::approval_mode(&chat.db, user.id).await?.as_str() })))
}

#[derive(Deserialize)]
struct NewApprovals {
    mode: String,
}

async fn save_approvals(State(chat): State<Chat>, headers: HeaderMap, Json(input): Json<NewApprovals>) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(
        json!({ "mode": store::save_approval_mode(&chat.db, user.id, &input.mode).await?.as_str() }),
    ))
}

async fn orbit(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = chat_caller(&chat, &headers, id).await?;
    Ok(Json(json!({ "orbit": store::orbit(&chat.db, user.id, id).await? })))
}

async fn save_orbit(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(view): Json<Value>) -> Result<StatusCode> {
    let user = chat_caller(&chat, &headers, id).await?;
    store::save_orbit(&chat.db, user.id, id, &view).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct NewMessage {
    /// Chosen by the sender, so sending again after a lost answer adds nothing.
    id: Uuid,
    text: String,
    model: String,
    /// How hard to think. Left out, the model decides. Not every model has the control.
    effort: Option<String>,
    /// The app can show a question or an approval and send the answer back.
    #[serde(default)]
    ask: bool,
    /// Images stored under the sender's own upload prefix, with data URIs the model reads.
    #[serde(default)]
    images: Vec<ImagePart>,
    /// The person's computer, where this app runs `local_` tools in one folder: `{folder, os, shell}`.
    device: Option<Value>,
    /// Genius Mode, opt in: helpers work under contracts the core enforces. Left out, the reply is made as before.
    #[serde(default)]
    genius: bool,
    /// Read by the reply that is running now, which pauses for it. Left out, it waits for that reply to end.
    #[serde(default)]
    steer: bool,
    /// Start this chat in a team. A chat that is already there stays where it is.
    team: Option<Uuid>,
}

/// One attached image: where it is stored, and what the model is shown.
#[derive(Deserialize)]
struct ImagePart {
    key: String,
    url: String,
}

/// Saves the message and answers at once. The reply is made whether or not the sender stays.
async fn send(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<NewMessage>) -> Result<(StatusCode, Json<Value>)> {
    let user = chat.auth.control_caller(&headers).await?;
    if !chat.gateway.models().iter().any(|model| model["id"] == input.model.as_str()) {
        return Err(bad("No such model"));
    }
    // A thinking level is taken only where the model was shown to honour it, so a switch is never for show.
    if let Some(effort) = input.effort.as_deref() {
        let levels = chat.gateway.efforts(&input.model);
        if !levels.contains(&effort) {
            return Err(bad(if levels.is_empty() {
                "This model has no thinking levels"
            } else {
                "This model does not take that thinking level"
            }));
        }
    }
    // Genius Mode thinks as hard as the model allows, unless the sender chose a level.
    let effort = input.effort.as_deref().or_else(|| {
        if input.genius {
            crate::genius::top_effort(&chat.gateway.efforts(&input.model))
        } else {
            None
        }
    });
    let device = input.device.as_ref().map(crate::device::checked).transpose().map_err(bad)?;
    let existing: Option<(Option<Uuid>, bool, String)> =
        sqlx::query_as("SELECT t.id, c.member_id IS NULL, c.kind FROM core.chat c LEFT JOIN core.team t ON t.id = c.account_id WHERE c.id = $1")
            .bind(id)
            .fetch_optional(&chat.db)
            .await?;
    let (team, shared, kind) = existing.unwrap_or((input.team, false, "session".into()));
    if let Some(team) = team {
        if user.via == Via::Key {
            return Err(Error(StatusCode::FORBIDDEN, "Sign in to work in a team; API keys cannot".into()));
        }
        team_door(&chat, &user, Some(team)).await?;
        let place = tara_teams::place(&chat.db, team, user.id).await?;
        if !place.controls.allows_model(&input.model) {
            return Err(Error(StatusCode::FORBIDDEN, crate::worker::MODEL_OFF.into()));
        }
        if device.is_some() {
            return Err(bad("Tools on your computer cannot be used in a team"));
        }
        if kind != "session" && !place.controls.fellows {
            return Err(Error(StatusCode::FORBIDDEN, "Fellows are turned off in this team".into()));
        }
        if shared && kind == "fellow_task" && place.need(tara_teams::Act::Control).is_err() {
            return Err(Error(
                StatusCode::FORBIDDEN,
                "Only the owner or an admin writes in a task. Write in the Fellow's channel.".into(),
            ));
        }
    }
    // While the message is saved and picked up, the connection to the model's provider is opened.
    chat.gateway.warm(&input.model);
    let sent = store::Sent {
        model: &input.model,
        effort,
        text: &input.text,
        can_ask: input.ask,
        images: &input
            .images
            .iter()
            .map(|image| store::Image {
                key: &image.key,
                url: &image.url,
            })
            .collect::<Vec<_>>(),
        device: device.as_ref(),
        genius: input.genius,
        fellow_task: None,
        fellow_session: None,
        steer: input.steer,
    };
    store::send_in(&chat.db, user.id, team, id, input.id, &sent).await?;
    chat.wake.notify_one();
    ping_sessions(&chat, team).await;
    tracing::info!(turn = %input.id, account = %user.id, "message queued");
    Ok((StatusCode::ACCEPTED, Json(json!({ "turn": input.id }))))
}

async fn stop(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = turn_caller(&chat, &headers, id).await?;
    // A reply nothing was working on has ended already: its watchers are told. One being worked on is told to its worker.
    for (turn, ended) in store::stop(&chat.db, user.id, id).await? {
        if ended {
            let out = chat.live.publisher(turn);
            out.say(&json!({"type": "end", "status": "stopped", "error": null}));
            out.finish().await;
        } else {
            chat.live.stop(turn).await;
        }
    }
    chat.wake.notify_one();
    ping_sessions(&chat, store::team_of_turn(&chat.db, id).await?).await;
    tracing::info!(turn = %id, account = %user.id, "stop asked");
    Ok(StatusCode::NO_CONTENT)
}

/// The whole of one tool call, where a chat and its events carry only the start of a long one.
async fn call(State(chat): State<Chat>, headers: HeaderMap, Path((turn, call)): Path<(Uuid, String)>) -> Result<Json<Value>> {
    let user = turn_caller(&chat, &headers, turn).await?;
    Ok(Json(store::call(&chat.db, user.id, turn, &call).await?))
}

/// Lets a call that is running go on in the background, for whoever asked for the reply, in their own chat.
async fn to_background(State(chat): State<Chat>, headers: HeaderMap, Path((turn, call)): Path<(Uuid, String)>) -> Result<StatusCode> {
    let user = turn_caller(&chat, &headers, turn).await?;
    background::ask(&chat.db, user.id, turn, &call).await?;
    tracing::info!(turn = %turn, account = %user.id, "background asked");
    Ok(StatusCode::ACCEPTED)
}

/// The caller's own jobs, and nobody else's.
async fn jobs(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = chat.auth.control_caller(&headers).await?;
    Ok(Json(json!({"jobs": background::list(&chat.db, user.id, None).await?})))
}

/// Stops one of the caller's own jobs.
async fn stop_job(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat.auth.control_caller(&headers).await?;
    background::stop(&chat.db, user.id, id).await?;
    tracing::info!(job = %id, account = %user.id, "job stop asked");
    Ok(StatusCode::NO_CONTENT)
}

/// The caller has read how one of their own jobs ended, so their buddy does not bring it.
async fn seen_job(State(chat): State<Chat>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = chat.auth.control_caller(&headers).await?;
    background::seen(&chat.db, user.id, id).await?;
    chat.realtime.ping([user.id], json!({"kind": "job"}));
    Ok(StatusCode::NO_CONTENT)
}

/// A subagent's own work so far, for whoever may open its chat. What it is doing now comes from its `events`.
async fn agent(State(chat): State<Chat>, headers: HeaderMap, Path(turn): Path<Uuid>) -> Result<Json<Value>> {
    let user = turn_caller(&chat, &headers, turn).await?;
    let show = |name: &str, arguments: &Value, result: &Value| chat.tools.show(name, arguments, result);
    Ok(Json(store::read_agent(&chat.db, user.id, turn, show).await?))
}

/// The person's answer to a question or an approval.
async fn reply(State(chat): State<Chat>, headers: HeaderMap, Path((turn, call)): Path<(Uuid, String)>, Json(input): Json<store::Reply>) -> Result<StatusCode> {
    let user = turn_caller(&chat, &headers, turn).await?;
    let by_key = user.via == tara_auth::Via::Key;
    let kind = store::answer(&chat.db, user.id, turn, &call, &input, by_key).await?;
    chat.wake.notify_one();
    // Their other screens stop asking.
    chat.realtime.ping([user.id], json!({"kind": "ask"}));
    tracing::info!(turn = %turn, account = %user.id, kind = %kind, allow = input.allow, "answered");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct After {
    /// The last event id already seen.
    after: Option<String>,
}

fn cursor(value: &str) -> bool {
    !value.is_empty() && value.len() <= 48 && value.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}

struct Watch {
    chat: Chat,
    account: Uuid,
    turn: Uuid,
    /// A team session's stream checks access as it goes: the member may be removed while it runs.
    team: bool,
    after: String,
    ready: VecDeque<(String, String)>,
    checked: Instant,
    until: Instant,
    stopping: watch::Receiver<bool>,
    done: bool,
    /// Live fan-out for this turn, fed by the copy's single tailer. History comes from Redis.
    live_rx: broadcast::Receiver<(String, String)>,
    seen: Seen,
    /// Fresh turns get one immediate catch-up; afterwards everything is push unless idle/lagged.
    started: Instant,
    /// First loop does the one catch-up read, then stays push-only.
    caught_up: bool,
}

/// How long to wait on the broadcast before an idle safety check (Redis + Postgres).
/// Short while first tokens are due so a missed push still surfaces fast, long after.
fn idle_timeout(started: Instant) -> Duration {
    if started.elapsed() < Duration::from_secs(5) {
        Duration::from_millis(500)
    } else {
        Duration::from_secs(10)
    }
}

/// What one connection delivered and how late, kept as a `stream` profile when it closes.
struct Seen {
    opened: Instant,
    resumed: bool,
    events: u64,
    lag_sum: i64,
    lag_max: i64,
    lag_n: u64,
    firsts: Vec<Value>,
    /// How the connection ended; a watcher that just goes away leaves this as it started.
    ended: &'static str,
}

impl Seen {
    fn new(resumed: bool) -> Self {
        Self {
            opened: Instant::now(),
            resumed,
            events: 0,
            lag_sum: 0,
            lag_max: 0,
            lag_n: 0,
            firsts: Vec::new(),
            ended: "closed",
        }
    }

    fn count(&mut self, id: &str, kind: &str) {
        let at = self.opened.elapsed().as_millis() as u64;
        self.events += 1;
        if !self.firsts.iter().any(|first| first["what"] == kind) {
            self.firsts.push(json!({"ms": at, "what": kind}));
        }
        // How long the piece sat in Redis before it left here. Redis's clock and ours may differ a little.
        if let Some(written) = live::written_at(id) {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as u64);
            let lag = now as i64 - written as i64;
            self.lag_sum += lag;
            self.lag_max = self.lag_max.max(lag);
            self.lag_n += 1;
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.chat.live.unsubscribe(self.turn);
        if self.seen.events == 0 {
            return;
        }
        let seen = &self.seen;
        let body = json!({
            "redis": self.chat.live.place(), "fanout": true, "resumed": seen.resumed, "ended": seen.ended,
            "events": seen.events, "open_ms": seen.opened.elapsed().as_millis() as u64,
            "lag_avg_ms": seen.lag_sum / seen.lag_n.max(1) as i64, "lag_max_ms": seen.lag_max,
            "marks": seen.firsts,
        });
        let (db, turn) = (self.chat.db.clone(), self.turn);
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move { profile::save(&db, turn, "stream", &body).await });
        }
    }
}

/// The reply as it is made: `reasoning`, `text`, `tool`, `agents`, `step` (drop unsaved text), `saved` (read the chat again),
/// `asks` (the person is asked something) and `end`. A subagent has its own events under its own id.
async fn events(State(chat): State<Chat>, headers: HeaderMap, Path(turn): Path<Uuid>, Query(query): Query<After>) -> Result<impl IntoResponse> {
    let user = turn_caller(&chat, &headers, turn).await?;
    store::status(&chat.db, user.id, turn).await?;
    let team = store::team_of_turn(&chat.db, turn).await?.is_some();
    let after = query.after.unwrap_or_else(|| "0".into());
    if !cursor(&after) {
        return Err(Error(StatusCode::BAD_REQUEST, "Not an event id".into()));
    }
    // Before the log is read, so nothing forwarded after that read is missed (`follow_from`).
    let live_rx = chat.live.subscribe(turn);
    let now = Instant::now();
    let watch = Watch {
        stopping: chat.stopping.subscribe(),
        chat,
        account: user.id,
        turn,
        team,
        seen: Seen::new(after != "0"),
        after,
        ready: VecDeque::new(),
        checked: now,
        until: now + STREAM_FOR,
        done: false,
        live_rx,
        started: now,
        caught_up: false,
    };
    let stream = Sse::new(stream::unfold(watch, next)).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)));
    // `no-transform` stops proxies (the Next.js rewrite among them) holding pieces back to compress them.
    Ok((
        [(CACHE_CONTROL, "no-cache, no-transform"), (HeaderName::from_static("x-accel-buffering"), "no")],
        stream,
    ))
}

fn kind(data: &str) -> String {
    serde_json::from_str::<Value>(data)
        .ok()
        .and_then(|event| event["type"].as_str().map(str::to_owned))
        .unwrap_or_default()
}

async fn next(mut w: Watch) -> Option<(std::result::Result<Event, Infallible>, Watch)> {
    // One catch-up read so a late joiner starts from the durable log; afterwards pure push.
    // No interval polling: while events flow there are zero Redis/Postgres reads per watcher.
    if !w.caught_up {
        w.caught_up = true;
        match w.chat.live.read(w.turn, &w.after).await {
            Ok(events) => {
                for (id, data) in events {
                    if live::is_new(&id, &w.after) {
                        w.after = id.clone();
                        w.ready.push_back((id, data));
                    }
                }
            }
            Err(error) => tracing::warn!(%error, turn = %w.turn, "could not read reply pieces"),
        }
        // The tailer picks up from here, so a piece written meanwhile is not skipped.
        w.chat.live.follow_from(w.turn, &w.after);
        // A finished turn with nothing in Redis still ends from the record (Postgres).
        if w.ready.is_empty() {
            match store::status(&w.chat.db, w.account, w.turn).await {
                Ok((status, error)) if !matches!(status.as_str(), "queued" | "running" | "waiting") => {
                    w.done = true;
                    w.seen.ended = "record";
                    w.seen.events += 1;
                    let data = json!({"type": "end", "status": status, "error": error}).to_string();
                    return Some((Ok(Event::default().data(data)), w));
                }
                Ok(_) => {}
                Err(error) => {
                    tracing::warn!(turn = %w.turn, error = %error.1, "could not read turn status");
                    return None;
                }
            }
        }
        w.checked = Instant::now();
    }
    loop {
        // Personal streams read nothing while pieces flow; a team's asks once a second whether it is still theirs.
        if w.team && w.checked.elapsed() >= TEAM_RECHECK {
            if store::status(&w.chat.db, w.account, w.turn).await.is_err() {
                w.seen.ended = "access";
                return None;
            }
            w.checked = Instant::now();
        }
        if let Some((id, data)) = w.ready.pop_front() {
            let kind = kind(&data);
            w.seen.count(&id, &kind);
            if kind == "end" {
                w.done = true;
                w.seen.ended = "end";
            }
            w.after = id.clone();
            return Some((Ok(Event::default().id(id).data(data)), w));
        }
        if w.done {
            return None;
        }
        if *w.stopping.borrow() {
            w.seen.ended = "shutdown";
            return None;
        }
        if Instant::now() >= w.until {
            w.seen.ended = "timeout";
            return None;
        }
        // Push path: the copy's single tailer forwards Redis entries to this broadcast channel.
        // No per-watcher Redis connection and no polling while streaming.
        // Idle safety (missed push / Redis away / expired log) is on-demand only.
        let wait = if w.team {
            idle_timeout(w.started).min(TEAM_RECHECK)
        } else {
            idle_timeout(w.started)
        };
        tokio::select! {
            received = w.live_rx.recv() => match received {
                Ok((id, data)) => {
                    if !live::is_new(&id, &w.after) {
                        continue;
                    }
                    w.ready.push_back((id, data));
                }
                Err(broadcast::error::RecvError::Lagged(skipped)) => {
                    tracing::warn!(turn = %w.turn, skipped, "fan-out lagged; resyncing once from Redis log");
                    match w.chat.live.read(w.turn, &w.after).await {
                        Ok(events) => {
                            for (id, data) in events {
                                if live::is_new(&id, &w.after) {
                                    w.after = id.clone();
                                    w.ready.push_back((id, data));
                                }
                            }
                        }
                        Err(error) => tracing::warn!(%error, turn = %w.turn, "could not resync reply pieces"),
                    }
                    w.checked = Instant::now();
                }
                Err(broadcast::error::RecvError::Closed) => {
                    // Tailer gone; one durable record check instead of polling.
                    match store::status(&w.chat.db, w.account, w.turn).await {
                        Ok((status, error)) if !matches!(status.as_str(), "queued" | "running" | "waiting") => {
                            w.done = true;
                            w.seen.ended = "record";
                            w.seen.events += 1;
                            let data = json!({"type": "end", "status": status, "error": error}).to_string();
                            return Some((Ok(Event::default().data(data)), w));
                        }
                        Ok(_) => {
                            tokio::time::sleep(Duration::from_millis(500)).await;
                        }
                        Err(error) => {
                            tracing::warn!(turn = %w.turn, error = %error.1, "could not read turn status");
                            return None;
                        }
                    }
                }
            },
            _ = w.stopping.changed() => {}
            _ = tokio::time::sleep(wait) => {
                // Nothing pushed for a while: one Redis + record check, then back to push.
                match w.chat.live.read(w.turn, &w.after).await {
                    Ok(events) => {
                        let mut fresh = false;
                        for (id, data) in events {
                            if live::is_new(&id, &w.after) {
                                w.after = id.clone();
                                w.ready.push_back((id, data));
                                fresh = true;
                            }
                        }
                        if fresh {
                            continue;
                        }
                    }
                    Err(error) => tracing::warn!(%error, turn = %w.turn, "could not read reply pieces"),
                }
                w.checked = Instant::now();
                match store::status(&w.chat.db, w.account, w.turn).await {
                    Ok((status, error)) if !matches!(status.as_str(), "queued" | "running" | "waiting") => {
                        w.done = true;
                        w.seen.ended = "record";
                        w.seen.events += 1;
                        let data = json!({"type": "end", "status": status, "error": error}).to_string();
                        return Some((Ok(Event::default().data(data)), w));
                    }
                    Ok(_) => {}
                    Err(error) => {
                        tracing::warn!(turn = %w.turn, error = %error.1, "could not read turn status");
                        return None;
                    }
                }
            }
        }
    }
}

/// What an app measured while it showed one of the person's own replies. Times and counts only.
async fn save_profile(State(chat): State<Chat>, headers: HeaderMap, Path(turn): Path<Uuid>, Json(body): Json<Value>) -> Result<StatusCode> {
    let user = turn_caller(&chat, &headers, turn).await?;
    profile::save_client(&chat.db, user.id, turn, body).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Which gateway this person's chat uses. Signed-in session only: the key is the person's own.
async fn read_gateway(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<crate::upstream::Choice>> {
    let user = chat.auth.session(&headers).await?;
    Ok(Json(crate::upstream::read(&chat, user.id).await?))
}

async fn save_gateway(State(chat): State<Chat>, headers: HeaderMap, Json(choice): Json<crate::upstream::NewChoice>) -> Result<Json<crate::upstream::Choice>> {
    let user = chat.auth.session(&headers).await?;
    crate::upstream::save(&chat, user.id, choice).await?;
    Ok(Json(crate::upstream::read(&chat, user.id).await?))
}

async fn reset_gateway(State(chat): State<Chat>, headers: HeaderMap) -> Result<Json<crate::upstream::Choice>> {
    let user = chat.auth.session(&headers).await?;
    crate::upstream::reset(&chat, user.id).await?;
    Ok(Json(crate::upstream::read(&chat, user.id).await?))
}
