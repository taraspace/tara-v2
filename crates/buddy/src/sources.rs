//! What can need the person, read from where it lives. Each source gives facts; the order and the screen are the buddy's.
use serde_json::json;
use sqlx::PgPool;
use tara_db::Result;
use tara_messages::Messages;
use uuid::Uuid;

use crate::{Choice, Need, Run};

/// Unread direct messages, and first messages from strangers. A group stays quiet until people can be tagged in it.
pub(crate) async fn messages(messages: &Messages, account: Uuid) -> Result<Vec<Need>> {
    let run = |action, arguments, field| Run::Action {
        app: "messages",
        action,
        arguments,
        field,
    };
    Ok(messages
        .waiting(account)
        .await?
        .into_iter()
        .map(|waiting| {
            let thread = json!({"threadId": waiting.thread});
            let side = |action: &str| run("update", json!({"threadId": waiting.thread, "action": action}), None);
            Need {
                source: "messages",
                item: format!("{}:{}", waiting.thread, waiting.newest),
                kind: if waiting.request { "request" } else { "message" },
                from: waiting.from.name,
                image: waiting.from.image,
                text: waiting.text,
                more: waiting.more,
                about: waiting.subject,
                // Letting a stranger in is a choice of its own, before any words.
                choices: if waiting.request {
                    vec![
                        Choice {
                            label: "Let them in".into(),
                            run: side("accept"),
                        },
                        Choice {
                            label: "No thanks".into(),
                            run: side("decline"),
                        },
                    ]
                } else {
                    // Not every message wants words back.
                    vec![Choice {
                        label: "Got it".into(),
                        run: run("mark-read", thread.clone(), None),
                    }]
                },
                words: (!waiting.request).then(|| run("reply", thread, Some("body"))),
                place: waiting.thread,
                until: None,
                soon: false,
                since: waiting.since,
            }
        })
        .collect())
}

/// What Tara asks in this person's own chats, a Fellow's channel included. A yes to an action is given only in the chat,
/// where the whole of it can be read.
pub(crate) async fn chat(db: &PgPool, account: Uuid, open: Option<Uuid>, soon_minutes: i32) -> Result<Vec<Need>> {
    Ok(tara_chat::waiting_asks(db, account, open, soon_minutes)
        .await?
        .into_iter()
        .map(|ask| {
            let run = || Run::Ask {
                chat: ask.chat,
                turn: ask.turn,
                call: ask.call.clone(),
            };
            Need {
                source: "chat",
                item: format!("{}:{}", ask.turn, ask.call),
                kind: if ask.approval { "approval" } else { "question" },
                from: ask.fellow.clone().unwrap_or_else(|| "Tara".into()),
                image: None,
                text: vec![ask.text.clone()],
                more: false,
                about: ask.title.clone(),
                choices: ask
                    .options
                    .iter()
                    .map(|option| Choice {
                        label: option.clone(),
                        run: run(),
                    })
                    .collect(),
                words: (!ask.approval).then(run),
                place: ask.chat,
                until: Some(ask.until.clone()),
                soon: ask.soon,
                since: ask.since,
            }
        })
        .collect())
}

/// Whether `thread:message` is in a conversation this person is, or was, in.
pub(crate) async fn own_message(db: &PgPool, account: Uuid, item: &str) -> Result<bool> {
    let Some((thread, message)) = item
        .split_once(':')
        .and_then(|(thread, message)| Some((Uuid::parse_str(thread).ok()?, message.parse::<i64>().ok()?)))
    else {
        return Ok(false);
    };
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM core.thread_member m JOIN core.thread_message x ON x.thread_id = m.thread_id
                        WHERE m.thread_id = $1 AND m.account_id = $2 AND x.id = $3 AND x.author_id <> $2)",
    )
    .bind(thread)
    .bind(account)
    .bind(message)
    .fetch_one(db)
    .await?)
}

/// Whether `turn:call` is a question put to this person that they answered.
pub(crate) async fn own_answer(db: &PgPool, account: Uuid, item: &str) -> Result<bool> {
    let Some((turn, call)) = item.split_once(':').and_then(|(turn, call)| Some((Uuid::parse_str(turn).ok()?, call))) else {
        return Ok(false);
    };
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM core.ask a JOIN core.turn t ON t.id = a.turn_id
                        WHERE a.turn_id = $1 AND a.call_id = $2 AND t.account_id = $3 AND a.kind <> 'device' AND a.answered_at IS NOT NULL)",
    )
    .bind(turn)
    .bind(call)
    .bind(account)
    .fetch_one(db)
    .await?)
}
