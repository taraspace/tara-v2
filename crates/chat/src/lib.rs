//! Chats that finish whether or not anyone is watching. This crate owns `core.chat`, `core.turn`,
//! `core.message`, `core.tool_run`, `core.ask` and `core.chat_style`.
//!
//! A message becomes a row (a turn). Workers in any copy of the core take turns from Postgres, call the model
//! through the gateway and the tools through [`Tools`], and save each step. Redis carries the reply to whoever
//! is watching right now; it is never the record. Nothing about a chat lives only in a process's memory.
#![forbid(unsafe_code)]

mod brainnote;
mod context;
mod device;
mod genius;
mod live;
mod profile;
mod report;
mod routes;
mod selfview;
mod store;
mod style;
mod tool_catalog;
mod upstream;
mod worker;

use std::{future::Future, pin::Pin, sync::Arc, time::Duration};

use serde_json::Value;
use sqlx::PgPool;
use tara_auth::Auth;
use tara_gateway::Gateway;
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
pub use brainnote::{note as brain_note, watch as brain_watch};
pub use profile::report;
pub use report::{chat_context, chat_context_history, continue_chat};
pub use routes::router;
pub use store::{FellowSession, Sent, SentPicture, editor_open, send as send_message, sent_picture, set_pinned, tool_calls};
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

pub type ToolFuture<'a> = Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>>;

/// Where tool calls go. `once` is the same for every try of the same call, so a tool can ignore a repeat.
pub trait Tools: Send + Sync {
    fn list(&self) -> Vec<ToolSpec>;
    /// Names always offered before searching. `None` offers every listed tool, as before; `Some` turns on
    /// progressive tool loading: only these tools are sent at first, plus `search_tools` and `load_tools`.
    fn pinned(&self) -> Option<Vec<String>> {
        None
    }
    fn call<'a>(&'a self, account: Uuid, name: &'a str, arguments: Value, once: &'a str) -> ToolFuture<'a>;
    /// What the model is told before a chat's messages: how to work with these tools.
    fn brief(&self) -> Option<String> {
        None
    }
    /// What a screen should open after this call went well, sent with the live event. The model does not see it.
    fn show(&self, _name: &str, _arguments: &Value, _result: &Value) -> Option<Value> {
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
    /// Where Tara Gateway answers; `None` reads `GATEWAY_URL` (else this core). Tests set their own.
    gateway_url: Option<String>,
    /// Wakes this copy's worker when a message arrives here, ahead of its next look.
    wake: Arc<Notify>,
    stopping: Arc<watch::Sender<bool>>,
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
            gateway_url: None,
            wake: Arc::default(),
            stopping: Arc::new(watch::Sender::new(false)),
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

    /// Stops taking new turns and ends the streams people are watching.
    pub fn shut_down(&self) {
        self.stopping.send_replace(true);
    }
}
