//! Chats that finish whether or not anyone is watching. This crate owns `core.chat`, `core.turn`,
//! `core.message`, `core.tool_run`, `core.ask`, `core.background_job` and `core.chat_style`.
//!
//! A message becomes a row (a turn). Workers in any copy of the core take turns from Postgres, call the model
//! through the gateway and the tools through [`Tools`], and save each step. Redis carries the reply to whoever
//! is watching right now; it is never the record. Nothing about a chat lives only in a process's memory.
#![forbid(unsafe_code)]

mod background;
mod brainnote;
mod context;
mod device;
mod genius;
mod hidden;
mod live;
mod profile;
mod progress;
mod report;
mod routes;
mod selfview;
mod store;
mod style;
pub mod tool_catalog;
pub mod upstream;
mod worker;

use std::{
    future::Future,
    pin::Pin,
    sync::{Arc, atomic::AtomicUsize},
    time::Duration,
};

use serde_json::Value;
use sqlx::PgPool;
use tara_auth::Auth;
use tara_gateway::Gateway;
use tara_teams::{Open, Place};
use tokio::sync::{Notify, watch};
use uuid::Uuid;

pub use live::Live;

/// One look of Genius Mode's referee (for tests and for `genius_watch`).
pub use store::referee as genius_referee;

/// Genius Mode's referee: run it once on every core copy (`tokio::spawn(tara_chat::genius_watch(db))`).
pub async fn genius_watch(db: PgPool) {
    loop {
        if let Err(error) = store::referee(&db).await {
            tracing::warn!(error = %error.1, "genius referee failed");
        }
        tokio::time::sleep(Duration::from_secs(genius::REFEREE_EVERY_SECS)).await;
    }
}
pub use background::{News as JobNews, unseen_jobs, was_job_news};
pub use brainnote::{note as brain_note, watch as brain_watch};
pub use profile::report;
pub use report::{chat_context, chat_context_history, continue_chat};
pub use routes::router;
pub use store::{
    FellowSession, Sent, SentPicture, editor_open, send as send_message, send_in as send_message_in, sent_picture, set_pinned, tool_calls, waiting_asks,
};
pub use tool_catalog::calls_for;
pub use worker::work;

/// A tool the model may call.
#[derive(Clone, Debug)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    /// Running it twice does no harm, so it may be run again after a crash.
    pub repeatable: bool,
    /// The person must say yes to each call before it runs.
    pub ask_first: bool,
    /// The app or area this tool belongs to, used for grouping and searching the catalog (for example `calendar`).
    pub area: String,
}

/// The tools that manage a Fellow's tasks.
pub const FELLOWS_AREA: &str = "fellows";

/// What `Tools::brief_for` gives.
pub type BriefFuture<'a> = Pin<Box<dyn Future<Output = Option<String>> + Send + 'a>>;

pub type ToolFuture<'a> = Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>>;

/// Tools sent only in a chat that calls for them, together with what the model must know to use them. Sent with every step
/// of every chat they would be paid for each time, mostly unused.
pub struct ToolGroup {
    pub names: Vec<String>,
    /// Beginnings of words that call for the group, lower case. A script written without spaces matches anywhere.
    pub words: &'static [&'static str],
    /// Added to `Tools::brief` when the group is offered.
    pub brief: String,
    /// Added in its place when it is not: how to get it.
    pub hint: String,
}

/// The tools one job takes, loaded together in one step (`load_tools`).
pub struct Kit {
    pub name: &'static str,
    /// What it is for, in a few words: the model picks by this.
    pub about: &'static str,
    /// The main tool first.
    pub names: Vec<String>,
    /// What people and models call this work, for finding its tools. In Burmese and Thai too.
    pub words: &'static [&'static str],
    /// Beginnings of words that surely mean this work: said by the person, the kit is there from the first step.
    pub ready: &'static [&'static str],
    /// How to use its tools, told only while one of them is in the chat's list. Empty when they say enough themselves.
    pub guide: &'static str,
}

/// Where tool calls go. `once` is the same for every try of the same call, so a tool can ignore a repeat.
pub trait Tools: Send + Sync {
    fn list(&self) -> Vec<ToolSpec>;
    /// Names always offered before searching. `None` offers every listed tool, as before; `Some` turns on
    /// progressive tool loading: only these tools are sent at first, plus `search_tools` and `load_tools`.
    fn pinned(&self) -> Option<Vec<String>> {
        None
    }
    /// Tools pinned as well once a chat has a picture or one of the group's words from the person, or has loaded one of
    /// them; from then on they stay for the whole chat. Only with progressive loading.
    fn on_demand(&self) -> Option<ToolGroup> {
        None
    }
    /// The kits the catalog is sorted into. Only with progressive loading.
    fn kits(&self) -> Vec<Kit> {
        Vec::new()
    }
    fn call<'a>(&'a self, account: Uuid, name: &'a str, arguments: Value, once: &'a str) -> ToolFuture<'a>;
    /// Whether a call of this tool may take minutes: Tara is then offered to start it in the background.
    fn slow(&self, _name: &str) -> bool {
        false
    }
    /// For a job in the background: the call that waits for the rest of work that goes on elsewhere, when this result
    /// says it has not ended.
    fn rest(&self, _name: &str, _arguments: &Value, _result: &Value) -> Option<(String, Value)> {
        None
    }
    /// For a job in the background: the call that ends its work where it runs, once the person stops it.
    fn stopping(&self, _name: &str, _arguments: &Value, _once: &str) -> Option<(String, Value)> {
        None
    }
    /// Whether this very call, made again with the same `once`, only joins the work it began, though the tool as a whole is
    /// not `repeatable`. A job whose core went away is then carried on.
    fn again(&self, _name: &str, _arguments: &Value) -> bool {
        false
    }
    /// What the model is told before a chat's messages: how to work with these tools.
    fn brief(&self) -> Option<String> {
        None
    }
    /// What the model is told about this person in their own chats, after `brief`: what they connected. Never in a team
    /// session, and only this may differ between people, so `brief` stays the same start for everyone.
    fn brief_for<'a>(&'a self, _account: Uuid) -> BriefFuture<'a> {
        Box::pin(async { None })
    }
    /// What a screen should open after this call went well, sent with the live event. The model does not see it.
    fn show(&self, _name: &str, _arguments: &Value, _result: &Value) -> Option<Value> {
        None
    }

    // A team session asks the `_in` methods only, and they offer nothing unless written for teams, so no personal
    // tool can reach a team by being forgotten.

    /// The tools a team session may use: an allow-list. Those of the area `FELLOWS_AREA` are offered in a Fellow's
    /// channel only.
    fn list_in(&self, _place: &Place) -> Vec<ToolSpec> {
        Vec::new()
    }
    /// Whether a run the clock started for a team's Fellow may make this call of an `ask_first` tool of `list_in`, with
    /// nobody there to say yes. Only for what people can undo.
    fn alone_in(&self, _name: &str, _arguments: &Value) -> bool {
        false
    }
    /// Runs one of `list_in` for the member `place.who`, in their session `chat`.
    fn call_in<'a>(&'a self, _place: &'a Place, _chat: Uuid, _name: &'a str, _arguments: Value, _once: &'a str) -> ToolFuture<'a> {
        Box::pin(async { Err("There is no such tool.".to_owned()) })
    }
    /// What the model is told in a team session, in place of `brief`. `shared`: the chat is the team's Fellow's, which
    /// everyone in the team reads.
    fn brief_in(&self, _place: &Place, _shared: bool) -> Option<String> {
        None
    }
    fn show_in(&self, _place: &Place, _name: &str, _arguments: &Value, _result: &Value) -> Option<Value> {
        None
    }
    /// The team's thing this tool of `list_in` changes (`notes`), so members' screens are told after it runs.
    fn changes_in(&self, _name: &str) -> Option<&'static str> {
        None
    }
}

#[derive(Clone, Debug)]
pub struct Limits {
    /// Turns one copy of the core runs at once.
    pub per_copy: usize,
    /// Turns of one account running at once, across every copy. The rest wait.
    pub per_account: i64,
    /// A worker that has not been heard from for this long has its turn taken over.
    pub lease: Duration,
    pub heartbeat: Duration,
    /// How often an idle copy looks for work.
    pub poll: Duration,
    /// On shutdown, how long running turns get to finish before they are handed back.
    pub drain: Duration,
    /// How long a question or an approval waits for the person.
    pub answer_within: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            per_copy: 256,
            per_account: 16,
            lease: Duration::from_secs(30),
            heartbeat: Duration::from_secs(3),
            poll: Duration::from_millis(500),
            drain: Duration::from_secs(25),
            answer_within: Duration::from_secs(24 * 60 * 60),
        }
    }
}

#[derive(Clone)]
pub struct Chat {
    pub db: PgPool,
    pub auth: Auth,
    pub gateway: Arc<Gateway>,
    pub live: Live,
    /// Live pings for open screens, such as a Fellow channel after a task run posts an update.
    pub realtime: tara_realtime::Realtime,
    pub tools: Arc<dyn Tools>,
    pub limits: Limits,
    /// Who may use teams at all.
    pub teams: Open,
    /// Where Tara Gateway answers; `None` reads `GATEWAY_URL` (else this core). Tests set their own.
    gateway_url: Option<String>,
    /// Wakes this copy's worker when a message arrives here, ahead of its next look.
    wake: Arc<Notify>,
    stopping: Arc<watch::Sender<bool>>,
    /// Background jobs of this copy that would be lost with it.
    jobs: Arc<AtomicUsize>,
}

impl Chat {
    pub fn new(db: PgPool, auth: Auth, gateway: Arc<Gateway>, live: Live, tools: Arc<dyn Tools>, limits: Limits) -> Self {
        Self {
            db,
            auth,
            gateway,
            live,
            realtime: tara_realtime::Realtime::off(),
            tools,
            limits,
            teams: Open::from_env(),
            gateway_url: None,
            wake: Arc::default(),
            stopping: Arc::new(watch::Sender::new(false)),
            jobs: Arc::default(),
        }
    }

    /// Sends model calls to this Tara Gateway instead of `GATEWAY_URL`.
    pub fn with_gateway_url(mut self, url: impl Into<String>) -> Self {
        self.gateway_url = Some(url.into().trim_end_matches('/').to_owned());
        self
    }

    /// Lets workers ping open screens through Redis when a background task posts an update.
    pub fn with_realtime(mut self, realtime: tara_realtime::Realtime) -> Self {
        self.realtime = realtime;
        self
    }

    /// Opens teams to these people, in place of `TEAMS`.
    pub fn with_teams(mut self, teams: Open) -> Self {
        self.teams = teams;
        self
    }

    /// Stops taking new turns and ends the streams people are watching.
    pub fn shut_down(&self) {
        self.stopping.send_replace(true);
    }
}
