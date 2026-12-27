//! Whose sandbox is whose. A person may run a few at once and several of their chats, and helpers inside one, share those
//! places: Tara must not stop a machine another reply is working in to make room for her own.
use std::time::{Duration, Instant};

use sqlx::Row;
use tara_db::{Result, StatusCode};
use uuid::Uuid;

use crate::{Sandbox, Sandboxes, Source};

/// How long a start waits for a place when every machine is in use by someone else's work.
const WAIT: Duration = Duration::from_secs(240);
const LOOK_AGAIN: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum From {
    /// This reply, or an earlier one of this chat.
    Here,
    /// Another chat, or another helper of this one, that is still working.
    Busy,
    /// Another chat that is not doing anything now.
    Idle,
    /// The person, in an app or with a key.
    Person,
}

impl From {
    pub fn words(self) -> &'static str {
        match self {
            From::Here => "this chat",
            From::Busy => "other work that is still going on",
            From::Idle => "another chat, idle now",
            From::Person => "the person, not you",
        }
    }
}

impl Sandboxes {
    /// The person's live sandboxes, as the call `once` (`turn:call`) sees them.
    pub async fn places(&self, account: Uuid, once: &str) -> Result<Vec<(Uuid, String, From)>> {
        let turn = once.split_once(':').and_then(|(turn, _)| turn.parse::<Uuid>().ok());
        let rows = sqlx::query(
            "WITH box AS (
                 SELECT id, status, created_at,
                        CASE WHEN source = 'chat' AND once ~ '^[0-9a-f-]{36}:' THEN split_part(once, ':', 1)::uuid END AS turn
                 FROM core.sandbox WHERE account_id = $1 AND status IN ('starting', 'running', 'paused'))
             SELECT box.id, box.status, box.turn IS NULL AS person, coalesce(o.chat_id = me.chat_id, false) AS here,
                    CASE WHEN o.chat_id = me.chat_id
                         THEN o.id <> me.id AND o.parent_id IS DISTINCT FROM me.id AND o.status IN ('queued', 'running', 'waiting')
                         ELSE EXISTS (SELECT 1 FROM core.turn t WHERE t.chat_id = o.chat_id AND t.status IN ('queued', 'running', 'waiting'))
                    END AS busy
             FROM box LEFT JOIN core.turn o ON o.id = box.turn LEFT JOIN core.turn me ON me.id = $2
             ORDER BY box.created_at DESC",
        )
        .bind(account)
        .bind(turn)
        .fetch_all(&self.db)
        .await?;
        let from = |row: &sqlx::postgres::PgRow| match (row.get("person"), row.get("busy"), row.get("here")) {
            (true, _, _) => From::Person,
            (_, true, _) => From::Busy,
            (_, _, true) => From::Here,
            _ => From::Idle,
        };
        Ok(rows.iter().map(|row| (row.get("id"), row.get("status"), from(row))).collect())
    }

    /// Starts one for a reply. With every place taken by other work it waits for one, instead of failing the job.
    pub(crate) async fn start_for_chat(&self, account: Uuid, once: &str, seconds: Option<i64>, size: Option<&str>) -> std::result::Result<Sandbox, String> {
        let since = Instant::now();
        loop {
            let error = match self.start(account, Source::Chat { once }, seconds, size).await {
                Ok(started) => return Ok(started),
                Err(error) => error,
            };
            if error.0 != StatusCode::TOO_MANY_REQUESTS {
                return Err(error.1);
            }
            let taken = self.places(account, once).await.map_err(|error| error.1)?;
            let hers = |from: From| matches!(from, From::Here | From::Idle);
            if taken.iter().any(|(_, status, from)| status != "paused" && hers(*from)) || since.elapsed() > WAIT {
                return Err(full(&taken));
            }
            tokio::time::sleep(LOOK_AGAIN).await;
        }
    }

    /// Why Tara may not stop this one now, if she may not.
    pub(crate) async fn in_use(&self, account: Uuid, id: Uuid, once: &str) -> Result<Option<&'static str>> {
        let busy = self
            .places(account, once)
            .await?
            .iter()
            .any(|(other, _, from)| *other == id && *from == From::Busy);
        Ok(busy.then_some("Not stopped: other work of this person is still going on in that sandbox, and stopping it would break it. It stops by itself."))
    }
}

fn full(taken: &[(Uuid, String, From)]) -> String {
    let list: Vec<String> = taken
        .iter()
        .filter(|(_, status, _)| status != "paused")
        .map(|(id, _, from)| format!("{id} ({})", from.words()))
        .collect();
    format!(
        "Every place for a sandbox is taken: {}. Use one from this chat if there is one, or stop one that is idle. If all are other work, do the rest of the job first and try again.",
        list.join(", ")
    )
}
