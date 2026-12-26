//! Messages between members. This crate owns `core.thread`, `core.thread_member`, `core.thread_message` and
//! `core.thread_report`. A thread is only ever reached through the caller's own membership, and to anyone else it
//! does not exist. A first message from a stranger waits in the other person's requests.
#![forbid(unsafe_code)]

mod tools;

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use tara_people::{People, Person};
use tara_realtime::Realtime;
use uuid::Uuid;

pub use tools::Spec;

pub const MAX_BODY: usize = 4000;
pub const MAX_SUBJECT: usize = 120;
pub const MAX_RECIPIENTS: usize = 19;
pub const NEW_THREADS_PER_DAY: i64 = 20;
pub const PER_MINUTE: i64 = 30;
/// This many different people reporting someone within 30 days pauses their messaging.
pub const REPORTS_TO_SILENCE: i64 = 3;
const THREADS: i64 = 100;
const PAGE: i64 = 100;
const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Clone)]
pub struct Messages {
    db: PgPool,
    people: People,
    live: Realtime,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Folder {
    #[default]
    Inbox,
    Requests,
    Archived,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Act {
    Accept,
    Decline,
    Archive,
    Unarchive,
    Mute,
    Unmute,
}

#[derive(Serialize)]
pub struct Last {
    pub body: String,
    pub mine: bool,
    pub at: String,
}

#[derive(Serialize)]
pub struct Thread {
    pub id: Uuid,
    pub kind: String,
    pub subject: String,
    /// The subject, or the others' names.
    pub title: String,
    pub people: Vec<Person>,
    pub last: Option<Last>,
    pub unread: bool,
    pub status: String,
    pub muted: bool,
    pub archived: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: i64,
    pub author_id: Uuid,
    pub author: String,
    pub mine: bool,
    pub body: String,
    pub at: String,
}

fn gone() -> Error {
    Error(StatusCode::NOT_FOUND, "Conversation not found".into())
}

fn refused(message: &str) -> Error {
    Error(StatusCode::CONFLICT, message.into())
}

fn slow_down(message: &str) -> Error {
    Error(StatusCode::TOO_MANY_REQUESTS, message.into())
}

fn text(body: &str) -> Result<&str> {
    let body = body.trim();
    if body.is_empty() {
        return Err(bad("Write a message"));
    }
    if body.chars().count() > MAX_BODY {
        return Err(bad("A message is at most 4000 characters"));
    }
    Ok(body)
}

fn direct_key(a: Uuid, b: Uuid) -> String {
    let (low, high) = if a < b { (a, b) } else { (b, a) };
    format!("{low}:{high}")
}

/// Held until the transaction ends, so one person's sends are checked and counted one at a time.
async fn one_at_a_time(tx: &mut PgConnection, account: Uuid) -> Result<()> {
    sqlx::query("SELECT id FROM core.account WHERE id = $1 FOR NO KEY UPDATE")
        .bind(account)
        .execute(tx)
        .await?;
    Ok(())
}

/// What an earlier try of the same request sent.
async fn sent(tx: &mut PgConnection, account: Uuid, once: &str) -> Result<Option<(Uuid, i64)>> {
    let row = sqlx::query("SELECT thread_id, id FROM core.thread_message WHERE author_id = $1 AND once = $2")
        .bind(account)
        .bind(once)
        .fetch_optional(tx)
        .await?;
    Ok(row.map(|row| (row.get("thread_id"), row.get("id"))))
}

async fn may_send(tx: &mut PgConnection, account: Uuid) -> Result<()> {
    let row = sqlx::query(
        "SELECT (SELECT count(DISTINCT reporter_id) FROM core.thread_report
                  WHERE reported_id = $1 AND status = 'open' AND created_at > now() - interval '30 days') AS reporters,
                (SELECT count(*) FROM core.thread_message WHERE author_id = $1 AND created_at > now() - interval '1 minute') AS recent",
    )
    .bind(account)
    .fetch_one(tx)
    .await?;
    if row.get::<i64, _>("reporters") >= REPORTS_TO_SILENCE {
        return Err(refused("Messaging is paused on your account while reports are reviewed"));
    }
    if row.get::<i64, _>("recent") >= PER_MINUTE {
        return Err(slow_down("You are sending very fast. Wait a moment"));
    }
    Ok(())
}

async fn blocked_between(tx: &mut PgConnection, account: Uuid, others: &[Uuid]) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM core.block WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2)))",
    )
    .bind(account)
    .bind(others)
    .fetch_one(tx)
    .await?)
}

/// Adds a message the checks have allowed, and brings the thread back for everyone who has not declined it.
async fn write(tx: &mut PgConnection, thread: Uuid, author: Uuid, body: &str, once: &str) -> Result<i64> {
    let id: i64 = sqlx::query_scalar("INSERT INTO core.thread_message (thread_id, author_id, body, once) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(thread)
        .bind(author)
        .bind(body)
        .bind(once)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("UPDATE core.thread SET last_message_at = now() WHERE id = $1")
        .bind(thread)
        .execute(&mut *tx)
        .await?;
    // Writing is reading, and replying to a request accepts it.
    sqlx::query(
        "UPDATE core.thread_member SET archived = false,
             last_read = CASE WHEN account_id = $2 THEN $3 ELSE last_read END,
             status = CASE WHEN account_id = $2 THEN 'active' ELSE status END
         WHERE thread_id = $1 AND (account_id = $2 OR status <> 'declined')",
    )
    .bind(thread)
    .bind(author)
    .bind(id)
    .execute(tx)
    .await?;
    Ok(id)
}

/// A message into a thread the author is a member of, with every check.
async fn add(tx: &mut PgConnection, account: Uuid, thread: Uuid, body: &str, once: &str) -> Result<i64> {
    may_send(tx, account).await?;
    let others: Vec<Uuid> = sqlx::query_scalar(
        "SELECT m.account_id FROM core.thread_member m JOIN core.thread t ON t.id = m.thread_id
         WHERE m.thread_id = $1 AND m.account_id <> $2 AND t.kind = 'direct'",
    )
    .bind(thread)
    .bind(account)
    .fetch_all(&mut *tx)
    .await?;
    if blocked_between(tx, account, &others).await? {
        return Err(refused("You cannot message this person"));
    }
    write(tx, thread, account, body, once).await
}

// $1 the viewer, $2 the date format. A declined thread is gone for the one who declined it.
const MINE: &str = "SELECT t.id, t.kind, t.subject, m.status, m.muted, m.archived, m.last_read,
       l.id AS last_id, l.author_id AS last_author, left(l.body, 140) AS last_body, to_char(l.created_at AT TIME ZONE 'UTC', $2) AS last_at
     FROM core.thread_member m
     JOIN core.thread t ON t.id = m.thread_id
     LEFT JOIN LATERAL (SELECT id, author_id, body, created_at FROM core.thread_message WHERE thread_id = t.id ORDER BY id DESC LIMIT 1) l ON true
     WHERE m.account_id = $1 AND m.status <> 'declined'";

// A one-to-one conversation with someone you blocked leaves your lists, and comes back if you unblock them.
const NOT_BLOCKED: &str = " AND NOT (t.kind = 'direct' AND EXISTS (SELECT 1 FROM core.thread_member o
         JOIN core.block b ON b.blocker_id = m.account_id AND b.blocked_id = o.account_id WHERE o.thread_id = t.id))";

/// A conversation with something new in it that only this person can answer.
pub struct Waiting {
    pub thread: Uuid,
    /// The id of the newest message, so a later one makes it a new thing.
    pub newest: i64,
    /// A first message from a stranger.
    pub request: bool,
    pub from: Person,
    pub subject: String,
    /// The newest unread messages, oldest first.
    pub text: Vec<String>,
    /// Older ones, or the rest of a long one, are not in `text`.
    pub more: bool,
    /// When the first unread one came, in seconds since 1970.
    pub since: i64,
}

/// How much of what waits is shown outside the conversation.
const WAITING_MESSAGES: i64 = 3;
const WAITING_CHARS: i32 = 600;

impl Messages {
    /// Unread one-to-one conversations that are not muted or archived, and open requests, the longest waiting first.
    /// It marks nothing as read.
    pub async fn waiting(&self, account: Uuid) -> Result<Vec<Waiting>> {
        let sql = format!(
            "SELECT t.id, t.subject, m.status, u.newest, u.author, u.since, u.unread, u.long, u.text
             FROM core.thread_member m JOIN core.thread t ON t.id = m.thread_id
             CROSS JOIN LATERAL (
                 SELECT max(x.id) AS newest, count(*) AS unread, extract(epoch FROM min(x.created_at))::bigint AS since,
                        (array_agg(x.author_id ORDER BY x.id DESC))[1] AS author,
                        coalesce(bool_or(char_length(x.body) > $2) FILTER (WHERE x.back <= $3), false) AS long,
                        array_agg(left(x.body, $2) ORDER BY x.id) FILTER (WHERE x.back <= $3) AS text
                 FROM (SELECT id, author_id, body, created_at, row_number() OVER (ORDER BY id DESC) AS back
                       FROM core.thread_message WHERE thread_id = t.id AND id > m.last_read AND author_id <> $1) x) u
             WHERE m.account_id = $1 AND u.newest IS NOT NULL
               AND ((m.status = 'active' AND t.kind = 'direct' AND NOT m.archived AND NOT m.muted) OR m.status = 'request'){NOT_BLOCKED}
             ORDER BY u.since LIMIT {THREADS}"
        );
        let rows = sqlx::query(&sql)
            .bind(account)
            .bind(WAITING_CHARS)
            .bind(WAITING_MESSAGES)
            .fetch_all(&self.db)
            .await?;
        let authors: Vec<Uuid> = rows.iter().map(|row| row.get("author")).collect();
        let who: HashMap<Uuid, Person> = self.people.some(&authors).await?.into_iter().map(|person| (person.id, person)).collect();
        Ok(rows
            .iter()
            .map(|row| {
                let author: Uuid = row.get("author");
                Waiting {
                    thread: row.get("id"),
                    newest: row.get("newest"),
                    request: row.get::<String, _>("status") == "request",
                    from: who.get(&author).cloned().unwrap_or(Person {
                        id: author,
                        name: "Member".into(),
                        image: None,
                        handle: None,
                    }),
                    subject: row.get("subject"),
                    text: row.get("text"),
                    more: row.get::<bool, _>("long") || row.get::<i64, _>("unread") > WAITING_MESSAGES,
                    since: row.get("since"),
                }
            })
            .collect())
    }

    pub fn new(db: PgPool) -> Self {
        Self {
            people: People::new(db.clone()),
            db,
            live: Realtime::off(),
        }
    }

    /// Open screens are pinged when a conversation changes.
    pub fn with_live(self, live: Realtime) -> Self {
        Self { live, ..self }
    }

    /// A message arrived: everyone who still has the conversation hears of it, the writer's other screens too.
    async fn tell_everyone(&self, thread: Uuid) {
        if !self.live.on() {
            return;
        }
        let members = sqlx::query_scalar::<_, Uuid>("SELECT account_id FROM core.thread_member WHERE thread_id = $1 AND status <> 'declined'")
            .bind(thread)
            .fetch_all(&self.db)
            .await;
        // The message is sent either way.
        match members {
            Ok(members) => self.live.ping(members, json!({"threadId": thread, "kind": "message"})),
            Err(error) => drop(Error::from(error)),
        }
    }

    /// Something changed on one person's side only.
    fn tell(&self, account: Uuid, thread: Uuid, kind: &str) {
        self.live.ping([account], json!({"threadId": thread, "kind": kind}));
    }

    async fn summaries(&self, account: Uuid, rows: &[PgRow]) -> Result<Vec<Thread>> {
        let ids: Vec<Uuid> = rows.iter().map(|row| row.get("id")).collect();
        let members: Vec<(Uuid, Uuid)> = sqlx::query_as(
            "SELECT thread_id, account_id FROM core.thread_member
             WHERE thread_id = ANY($1) AND account_id <> $2 AND status <> 'declined' ORDER BY account_id",
        )
        .bind(&ids)
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let everyone: Vec<Uuid> = members.iter().map(|(_, member)| *member).collect();
        let who: HashMap<Uuid, Person> = self.people.some(&everyone).await?.into_iter().map(|person| (person.id, person)).collect();
        Ok(rows
            .iter()
            .map(|row| {
                let id: Uuid = row.get("id");
                let people: Vec<Person> = members
                    .iter()
                    .filter(|(thread, _)| *thread == id)
                    .filter_map(|(_, member)| who.get(member).cloned())
                    .collect();
                let subject: String = row.get("subject");
                let names = people.iter().map(|person| person.name.as_str()).collect::<Vec<_>>().join(", ");
                let last_author: Option<Uuid> = row.get("last_author");
                let last = last_author.map(|author| Last {
                    body: row.get("last_body"),
                    mine: author == account,
                    at: row.get("last_at"),
                });
                let newer = row.get::<Option<i64>, _>("last_id") > Some(row.get::<i64, _>("last_read"));
                Thread {
                    id,
                    kind: row.get("kind"),
                    title: match (subject.is_empty(), names.is_empty()) {
                        (false, _) => subject.clone(),
                        (true, false) => names,
                        (true, true) => "Just you".into(),
                    },
                    subject,
                    unread: newer && last.as_ref().is_some_and(|last| !last.mine),
                    people,
                    last,
                    status: row.get("status"),
                    muted: row.get("muted"),
                    archived: row.get("archived"),
                }
            })
            .collect())
    }

    /// The caller's conversations in one folder, newest first.
    pub async fn list(&self, account: Uuid, folder: Folder) -> Result<Vec<Thread>> {
        let filter = match folder {
            Folder::Inbox => "m.status = 'active' AND NOT m.archived",
            Folder::Requests => "m.status = 'request'",
            Folder::Archived => "m.status = 'active' AND m.archived",
        };
        let sql = format!("{MINE} AND {filter}{NOT_BLOCKED} ORDER BY t.last_message_at DESC LIMIT {THREADS}");
        let rows = sqlx::query(&sql).bind(account).bind(ISO).fetch_all(&self.db).await?;
        self.summaries(account, &rows).await
    }

    /// Inbox conversations with something new and not muted, and open requests.
    pub async fn unread(&self, account: Uuid) -> Result<Value> {
        let sql = format!(
            "SELECT count(*) FILTER (WHERE m.status = 'active' AND NOT m.archived AND NOT m.muted AND EXISTS
                        (SELECT 1 FROM core.thread_message x WHERE x.thread_id = t.id AND x.id > m.last_read AND x.author_id <> $1)) AS inbox,
                    count(*) FILTER (WHERE m.status = 'request') AS requests
             FROM core.thread_member m JOIN core.thread t ON t.id = m.thread_id WHERE m.account_id = $1{NOT_BLOCKED}"
        );
        let row = sqlx::query(&sql).bind(account).fetch_one(&self.db).await?;
        Ok(json!({"inbox": row.get::<i64, _>("inbox"), "requests": row.get::<i64, _>("requests")}))
    }

    /// One conversation with its newest messages, or those before `before`. Reading marks nothing.
    pub async fn read(&self, account: Uuid, thread: Uuid, before: Option<i64>) -> Result<Value> {
        let sql = format!("{MINE} AND t.id = $3");
        let row = sqlx::query(&sql)
            .bind(account)
            .bind(ISO)
            .bind(thread)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(gone)?;
        let summary = self.summaries(account, std::slice::from_ref(&row)).await?.pop().ok_or_else(gone)?;
        let mut rows = sqlx::query(
            "SELECT id, author_id, body, to_char(created_at AT TIME ZONE 'UTC', $3) AS at FROM core.thread_message
             WHERE thread_id = $1 AND id < $2 ORDER BY id DESC LIMIT $4",
        )
        .bind(thread)
        .bind(before.unwrap_or(i64::MAX))
        .bind(ISO)
        .bind(PAGE + 1)
        .fetch_all(&self.db)
        .await?;
        let more = rows.len() > PAGE as usize;
        rows.truncate(PAGE as usize);
        rows.reverse();
        let authors: Vec<Uuid> = rows.iter().map(|row| row.get("author_id")).collect();
        let names: HashMap<Uuid, String> = self.people.some(&authors).await?.into_iter().map(|person| (person.id, person.name)).collect();
        let messages: Vec<Message> = rows
            .iter()
            .map(|row| {
                let author: Uuid = row.get("author_id");
                Message {
                    id: row.get("id"),
                    author_id: author,
                    author: names.get(&author).cloned().unwrap_or_else(|| "Member".into()),
                    mine: author == account,
                    body: row.get("body"),
                    at: row.get("at"),
                }
            })
            .collect();
        let blockers: Vec<Uuid> = sqlx::query_scalar(
            "SELECT b.blocker_id FROM core.thread t
             JOIN core.thread_member o ON o.thread_id = t.id AND o.account_id <> $2
             JOIN core.block b ON (b.blocker_id = $2 AND b.blocked_id = o.account_id) OR (b.blocker_id = o.account_id AND b.blocked_id = $2)
             WHERE t.id = $1 AND t.kind = 'direct'",
        )
        .bind(thread)
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(json!({
            "thread": summary,
            "messages": messages,
            "more": more,
            "canSend": blockers.is_empty(),
            "blockedByMe": blockers.contains(&account),
        }))
    }

    /// Writes to listed members by handle. One-to-one without a subject continues the conversation the two have.
    pub async fn start(&self, account: Uuid, to: &[String], subject: &str, body: &str, once: &str) -> Result<(Uuid, i64)> {
        let body = text(body)?;
        let subject = subject.split_whitespace().collect::<Vec<_>>().join(" ");
        if subject.chars().count() > MAX_SUBJECT {
            return Err(bad("A subject is at most 120 characters"));
        }
        if to.len() > MAX_RECIPIENTS {
            return Err(bad("Write to at most 19 people at once"));
        }
        let mut others = Vec::new();
        for handle in to {
            // One at a time: at most nineteen, and each must be someone this person may reach.
            let found = self.people.by_handle(account, handle).await.map_err(|error| match error.0 {
                StatusCode::NOT_FOUND => Error(error.0, format!("Nobody you can write to has the handle {}", handle.trim())),
                _ => error,
            })?;
            if found.person.id != account && !others.contains(&found.person.id) {
                others.push(found.person.id);
            }
        }
        if others.is_empty() {
            return Err(bad("Say who to write to"));
        }
        let kind = if others.len() == 1 { "direct" } else { "group" };
        let key = (others.len() == 1 && subject.is_empty()).then(|| direct_key(account, others[0]));

        let mut tx = self.db.begin().await?;
        one_at_a_time(&mut tx, account).await?;
        if let Some(done) = sent(&mut tx, account, once).await? {
            return Ok(done);
        }
        // A new thread, unless these two already have theirs. The other may be starting it at this very moment.
        let made: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO core.thread (id, kind, subject, direct_key, created_by) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (direct_key) DO NOTHING RETURNING id",
        )
        .bind(Uuid::new_v4())
        .bind(kind)
        .bind(&subject)
        .bind(&key)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?;
        let thread = match made {
            Some(thread) => {
                // Counted with the new one. Refusing here rolls it back.
                let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.thread WHERE created_by = $1 AND created_at > now() - interval '1 day'")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if today > NEW_THREADS_PER_DAY {
                    return Err(slow_down("You can start up to 20 conversations a day"));
                }
                // Someone who already has an accepted conversation with the writer gets it in their inbox.
                sqlx::query(
                    "INSERT INTO core.thread_member (thread_id, account_id, status)
                     SELECT $1, other.id, CASE WHEN other.id = $2 OR EXISTS (
                             SELECT 1 FROM core.thread_member a JOIN core.thread_member b ON b.thread_id = a.thread_id
                             WHERE a.account_id = other.id AND b.account_id = $2 AND a.status = 'active' AND b.status = 'active')
                         THEN 'active' ELSE 'request' END
                     FROM unnest($3::uuid[]) AS other(id)",
                )
                .bind(thread)
                .bind(account)
                .bind(others.iter().copied().chain([account]).collect::<Vec<_>>())
                .execute(&mut *tx)
                .await?;
                thread
            }
            None => {
                sqlx::query_scalar("SELECT id FROM core.thread WHERE direct_key = $1")
                    .bind(&key)
                    .fetch_one(&mut *tx)
                    .await?
            }
        };
        let message = add(&mut tx, account, thread, body, once).await?;
        tx.commit().await?;
        self.tell_everyone(thread).await;
        Ok((thread, message))
    }

    pub async fn reply(&self, account: Uuid, thread: Uuid, body: &str, once: &str) -> Result<(Uuid, i64)> {
        let body = text(body)?;
        let mut tx = self.db.begin().await?;
        one_at_a_time(&mut tx, account).await?;
        if let Some(done) = sent(&mut tx, account, once).await? {
            return Ok(done);
        }
        let member: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.thread_member WHERE thread_id = $1 AND account_id = $2 AND status <> 'declined')")
                .bind(thread)
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
        if !member {
            return Err(gone());
        }
        let message = add(&mut tx, account, thread, body, once).await?;
        tx.commit().await?;
        self.tell_everyone(thread).await;
        Ok((thread, message))
    }

    /// Marks everything in a conversation as read. A request stays unread until it is accepted.
    pub async fn mark_read(&self, account: Uuid, thread: Uuid) -> Result<()> {
        let done = sqlx::query(
            "UPDATE core.thread_member SET last_read = CASE WHEN status = 'active'
                 THEN coalesce((SELECT max(id) FROM core.thread_message WHERE thread_id = $1), 0) ELSE last_read END
             WHERE thread_id = $1 AND account_id = $2 AND status <> 'declined'",
        )
        .bind(thread)
        .bind(account)
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(gone());
        }
        self.tell(account, thread, "read");
        Ok(())
    }

    /// Accept or decline a request, archive or mute: only ever the caller's own side of it.
    pub async fn act(&self, account: Uuid, thread: Uuid, act: Act) -> Result<()> {
        let status: String = sqlx::query_scalar("SELECT status FROM core.thread_member WHERE thread_id = $1 AND account_id = $2 AND status <> 'declined'")
            .bind(thread)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(gone)?;
        let set = match act {
            // Accepting twice is the same as once.
            Act::Accept => "status = 'active'",
            Act::Decline if status != "request" => return Err(refused("This is not a request")),
            Act::Decline => "status = 'declined'",
            Act::Archive => "archived = true",
            Act::Unarchive => "archived = false",
            Act::Mute => "muted = true",
            Act::Unmute => "muted = false",
        };
        sqlx::query(&format!("UPDATE core.thread_member SET {set} WHERE thread_id = $1 AND account_id = $2"))
            .bind(thread)
            .bind(account)
            .execute(&self.db)
            .await?;
        self.tell(account, thread, "thread");
        Ok(())
    }

    /// Reports whoever last wrote besides the caller. A reported request is declined.
    pub async fn report(&self, account: Uuid, thread: Uuid, reason: &str, block: bool) -> Result<()> {
        let reason = reason.trim();
        if reason.chars().count() > 1000 {
            return Err(bad("A reason is at most 1000 characters"));
        }
        let member: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.thread_member WHERE thread_id = $1 AND account_id = $2)")
            .bind(thread)
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if !member {
            return Err(gone());
        }
        let reported: Uuid = sqlx::query_scalar("SELECT author_id FROM core.thread_message WHERE thread_id = $1 AND author_id <> $2 ORDER BY id DESC LIMIT 1")
            .bind(thread)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| refused("Nobody else has written here"))?;
        sqlx::query("INSERT INTO core.thread_report (thread_id, reporter_id, reported_id, reason) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING")
            .bind(thread)
            .bind(account)
            .bind(reported)
            .bind(reason)
            .execute(&self.db)
            .await?;
        sqlx::query("UPDATE core.thread_member SET status = 'declined' WHERE thread_id = $1 AND account_id = $2 AND status = 'request'")
            .bind(thread)
            .bind(account)
            .execute(&self.db)
            .await?;
        if block {
            self.people.block(account, &reported.to_string(), true).await?;
        }
        self.tell(account, thread, "thread");
        Ok(())
    }
}
