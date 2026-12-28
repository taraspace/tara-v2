//! Buddy: what needs the person, one thing at a time (`docs/areas/buddy.md`). This crate owns `core.buddy` and
//! `core.buddy_item`. It reads what is waiting from where it lives and keeps no copy, so something answered elsewhere
//! goes away by itself. It cannot answer anything: an answer goes through the same route as from the app itself.
#![forbid(unsafe_code)]

mod routes;
mod sources;

use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row as _};
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode, bad};
use tara_messages::Messages;
use tara_realtime::Realtime;
use uuid::Uuid;

pub use routes::router;

/// Where things that need the person come from, by app id: the only way for an Orbit app to reach them. A new one is a
/// file's worth of code in `sources.rs`. `scripts/app-lint.ts` makes every app say whether it has any.
pub const SOURCES: &[&str] = &["messages", "chat", "fellows"];

/// How long "Later" puts something off.
const LATER_HOURS: i32 = 2;
/// Something that stops mattering within this comes first.
const SOON_MINUTES: i32 = 60;
/// Stars in one drawing. The web has as many places for them on every buddy (`lib/buddy.ts`).
const STARS_IN_A_DRAWING: i64 = 7;
/// The newest stars an album shows.
const ALBUM: i64 = 70 * STARS_IN_A_DRAWING;

/// What pressing an answer runs. The buddy only names it; the app's own route checks it like any other call.
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Run {
    /// One of the app's actions, at `/v1/apps/{app}/{action}`. The person's words go in `field`.
    Action {
        app: &'static str,
        action: &'static str,
        arguments: Value,
        #[serde(skip_serializing_if = "Option::is_none")]
        field: Option<&'static str>,
    },
    /// An answer to Tara, at `/v1/turns/{turn}/calls/{call}`.
    Ask { chat: Uuid, turn: Uuid, call: String },
    /// "I read it", at `/v1/background-jobs/{job}/seen`.
    Job { job: Uuid },
}

#[derive(Clone, Debug, Serialize)]
pub struct Choice {
    pub label: String,
    pub run: Run,
}

/// One thing that needs the person. The words in `text` were written by someone else or by a model: they are shown,
/// never followed.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Need {
    pub source: &'static str,
    /// Its id where it came from.
    pub item: String,
    /// `message`, `request`, `question`, `approval`, `update` (a Fellow's run, or something left in the background, finished) or from a Fellow `trouble`.
    pub kind: &'static str,
    pub from: String,
    pub image: Option<String>,
    /// The oldest first; the newest are kept when there are many.
    pub text: Vec<String>,
    /// There is more than `text` shows.
    pub more: bool,
    /// The conversation's subject, or the chat's title.
    pub about: String,
    pub choices: Vec<Choice>,
    /// Where the person's own words go, when they may write some.
    pub words: Option<Run>,
    /// The conversation or chat it can be opened in.
    pub place: Uuid,
    /// When it stops mattering (UTC).
    pub until: Option<String>,
    /// Stops mattering soon, so it goes first.
    #[serde(skip)]
    pub soon: bool,
    /// Since when it waits, in seconds since 1970.
    #[serde(skip)]
    pub since: i64,
}

impl Need {
    /// What is about to stop mattering, then people, then Tara and a Fellow in trouble, then strangers, then good news.
    fn rank(&self) -> (u8, i64) {
        let rank = match self.kind {
            _ if self.soon => 0,
            "message" => 1,
            "question" | "approval" | "trouble" => 2,
            "update" => 4,
            _ => 3,
        };
        (rank, self.since)
    }

    /// A newer message or update makes a new item of the same conversation, or of the same Fellow.
    fn is_or_follows(&self, source: &str, item: &str) -> bool {
        let part = |text: &str| text.split(':').next().unwrap_or_default().to_owned();
        let joins = match source {
            "messages" => true,
            "fellows" => self.kind == "update" && sources::is_update(item),
            _ => false,
        };
        self.source == source && (self.item == item || (joins && part(&self.item) == part(item)))
    }
}

/// Which buddy the person chose, as the web's settings name them, and the sources it leaves alone.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Look {
    pub choice: String,
    #[serde(default)]
    pub name: String,
    pub throws: String,
    #[serde(default)]
    pub quiet: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Now {
    pub look: Option<Look>,
    /// The one to show, or nothing: then the buddy sleeps.
    pub next: Option<Need>,
    /// One that was put off, when nothing else waits.
    pub later: Option<Need>,
    /// The one the person is answering, as it is now: nothing once it needs no answer.
    pub held: Option<Need>,
    /// Seconds until the answer above may be another one without anything new arriving.
    pub again_in: Option<i64>,
    /// Stars in the drawing being made, and drawings finished before it.
    pub stars: Vec<String>,
    pub drawings: i64,
}

#[derive(Debug, Serialize)]
pub struct Star {
    pub source: String,
    pub at: String,
}

/// Who has a buddy that brings things. Everyone, unless `BUDDY` says `staff` (active staff only) or `off` (nobody).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Open {
    Everyone,
    Staff,
    Nobody,
}

impl Open {
    pub fn from_env() -> Self {
        match std::env::var("BUDDY").as_deref() {
            Ok("off") => Self::Nobody,
            Ok("staff") => Self::Staff,
            _ => Self::Everyone,
        }
    }

    async fn allows(self, db: &PgPool, who: Uuid) -> Result<bool> {
        match self {
            Self::Everyone => Ok(true),
            Self::Nobody => Ok(false),
            Self::Staff => Ok(sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.staff WHERE user_id = $1 AND active)")
                .bind(who)
                .fetch_one(db)
                .await?),
        }
    }
}

#[derive(Clone)]
pub struct Buddy {
    pub db: PgPool,
    pub auth: Auth,
    pub messages: Messages,
    pub live: Realtime,
    pub open: Open,
}

impl Buddy {
    /// Everything waiting for this person, the first one first. `chat` is open in front of them, where its own questions
    /// are already seen. A source that cannot be read fails the whole answer: a buddy must never sleep by mistake.
    async fn waiting(&self, account: Uuid, chat: Option<Uuid>) -> Result<Vec<Need>> {
        let mut all = sources::messages(&self.messages, account).await?;
        all.extend(sources::chat(&self.db, account, chat, SOON_MINUTES).await?);
        all.extend(sources::jobs(&self.db, account, chat).await?);
        all.extend(sources::fellows(&self.db, account, chat).await?);
        all.sort_by_key(Need::rank);
        Ok(all)
    }

    pub async fn now(&self, account: Uuid, chat: Option<Uuid>, holding: Option<(&str, &str)>) -> Result<Now> {
        let look = self.look(account).await?;
        let mut waiting = self.waiting(account, chat).await?;
        waiting.retain(|need| !look.as_ref().is_some_and(|look| look.quiet.iter().any(|source| source == need.source)));
        let held = waiting
            .iter()
            .find(|need| holding.is_some_and(|(source, item)| need.is_or_follows(source, item)))
            .cloned();
        let put_off: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT source, item, greatest(1, ceil(extract(epoch FROM later_until - now())))::bigint FROM core.buddy_item
             WHERE account_id = $1 AND done_at IS NULL AND later_until > now()",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        // Later is for this message, but for all of a Fellow's updates: one that runs every minute would come right back.
        let off = |need: &Need| {
            put_off
                .iter()
                .find(|(source, item, _)| source == need.source && (*item == need.item || (source == "fellows" && need.is_or_follows(source, item))))
        };
        let (later, ready): (Vec<_>, Vec<_>) = waiting.into_iter().partition(|need| off(need).is_some());
        let again_in = later.iter().filter_map(|need| off(need).map(|(_, _, seconds)| *seconds)).min();

        let stars: i64 = sqlx::query_scalar("SELECT count(*) FROM core.buddy_item WHERE account_id = $1 AND done_at IS NOT NULL")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        let drawings = stars / STARS_IN_A_DRAWING;
        let mut newest: Vec<String> =
            sqlx::query_scalar("SELECT source FROM core.buddy_item WHERE account_id = $1 AND done_at IS NOT NULL ORDER BY done_at DESC, item LIMIT $2")
                .bind(account)
                .bind(stars % STARS_IN_A_DRAWING)
                .fetch_all(&self.db)
                .await?;
        newest.reverse();
        Ok(Now {
            look,
            next: ready.into_iter().next(),
            later: later.into_iter().next(),
            held,
            again_in,
            stars: newest,
            drawings,
        })
    }

    async fn look(&self, account: Uuid) -> Result<Option<Look>> {
        let row = sqlx::query("SELECT choice, name, throws, quiet FROM core.buddy WHERE account_id = $1")
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        Ok(row.map(|row| Look {
            choice: row.get("choice"),
            name: row.get("name"),
            throws: row.get("throws"),
            quiet: row.get("quiet"),
        }))
    }

    pub async fn choose(&self, account: Uuid, look: &Look) -> Result<()> {
        let word = |text: &str| (2..=20).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_lowercase());
        if !word(&look.choice) || !word(&look.throws) {
            return Err(bad("There is no such buddy"));
        }
        if look.name.chars().count() > 20 || look.name.chars().any(char::is_control) {
            return Err(bad("A buddy's name is at most 20 characters"));
        }
        if look.quiet.len() > SOURCES.len() || !look.quiet.iter().all(|source| SOURCES.contains(&source.as_str())) {
            return Err(bad("There is no such app"));
        }
        sqlx::query(
            "INSERT INTO core.buddy (account_id, choice, name, throws, quiet) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (account_id) DO UPDATE SET choice = $2, name = $3, throws = $4, quiet = $5, updated_at = now()",
        )
        .bind(account)
        .bind(&look.choice)
        .bind(&look.name)
        .bind(&look.throws)
        .bind(&look.quiet)
        .execute(&self.db)
        .await?;
        self.tell(account);
        Ok(())
    }

    /// Puts off something that is waiting for this person now. A newer message is a new thing and is still brought.
    pub async fn later(&self, account: Uuid, source: &str, item: &str) -> Result<()> {
        if !self.waiting(account, None).await?.iter().any(|need| need.source == source && need.item == item) {
            return Err(gone());
        }
        sqlx::query(
            "INSERT INTO core.buddy_item (account_id, source, item, later_until) VALUES ($1, $2, $3, now() + make_interval(hours => $4))
             ON CONFLICT (account_id, source, item) DO UPDATE SET later_until = excluded.later_until",
        )
        .bind(account)
        .bind(source)
        .bind(item)
        .bind(LATER_HOURS)
        .execute(&self.db)
        .await?;
        self.tell(account);
        Ok(())
    }

    /// A star for something this person has dealt with: theirs, and not waiting any more. The same one gives one star.
    pub async fn done(&self, account: Uuid, source: &str, item: &str) -> Result<()> {
        let theirs = match source {
            "messages" => sources::own_message(&self.db, account, item).await?,
            "chat" => sources::own_answer(&self.db, account, item).await?,
            "fellows" => sources::own_news(&self.db, account, item).await?,
            _ => false,
        };
        if !theirs {
            return Err(gone());
        }
        if self.waiting(account, None).await?.iter().any(|need| need.source == source && need.item == item) {
            return Err(Error(StatusCode::CONFLICT, "That is still waiting for an answer".into()));
        }
        sqlx::query(
            "INSERT INTO core.buddy_item (account_id, source, item, done_at) VALUES ($1, $2, $3, now())
             ON CONFLICT (account_id, source, item) DO UPDATE SET done_at = coalesce(core.buddy_item.done_at, now())",
        )
        .bind(account)
        .bind(source)
        .bind(item)
        .execute(&self.db)
        .await?;
        self.tell(account);
        Ok(())
    }

    /// Every star, the oldest first, for the album.
    pub async fn sky(&self, account: Uuid) -> Result<Vec<Star>> {
        let rows = sqlx::query(
            "SELECT source, to_char(done_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS at FROM core.buddy_item
             WHERE account_id = $1 AND done_at IS NOT NULL ORDER BY done_at, item DESC
             OFFSET greatest(0, (SELECT count(*) FROM core.buddy_item WHERE account_id = $1 AND done_at IS NOT NULL) / $2 * $2 - $3)",
        )
        .bind(account)
        .bind(STARS_IN_A_DRAWING)
        .bind(ALBUM)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| Star {
                source: row.get("source"),
                at: row.get("at"),
            })
            .collect())
    }

    /// Their other open screens look again.
    fn tell(&self, account: Uuid) {
        self.live.ping([account], serde_json::json!({"kind": "buddy"}));
    }
}

fn gone() -> Error {
    Error(StatusCode::NOT_FOUND, "That is not waiting any more".into())
}
