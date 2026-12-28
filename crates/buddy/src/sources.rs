//! What can need the person, read from where it lives. Each source gives facts; the order and the screen are the buddy's.
use serde_json::json;
use sqlx::PgPool;
use tara_db::Result;
use tara_fellows::What;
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

const JOB: &str = "job";

/// Replies Tara made by herself when something this person left in the background ended.
pub(crate) async fn jobs(db: &PgPool, account: Uuid, open: Option<Uuid>) -> Result<Vec<Need>> {
    Ok(tara_chat::unseen_jobs(db, account, open)
        .await?
        .into_iter()
        .map(|news| Need {
            source: "chat",
            item: format!("{JOB}:{}", news.reply),
            kind: "update",
            from: "Tara".into(),
            image: None,
            text: vec![if news.text.is_empty() {
                "What you left running has ended.".into()
            } else {
                news.text
            }],
            more: false,
            about: news.title,
            choices: vec![Choice {
                label: "Got it".into(),
                run: Run::Job { job: news.job },
            }],
            words: None,
            place: news.chat,
            until: None,
            soon: false,
            since: news.since,
        })
        .collect())
}

const FAILED: &str = "failed-";
const STOPPED: &str = "stopped-";

/// What this person's own Fellows did since they last looked: each one's newest result, and a run or a Fellow that
/// stopped. `open` is the chat in front of them; a Fellow's channel has the Fellow's id.
pub(crate) async fn fellows(db: &PgPool, account: Uuid, open: Option<Uuid>) -> Result<Vec<Need>> {
    Ok(tara_fellows::unseen(db, account, None)
        .await?
        .into_iter()
        .filter(|news| Some(news.fellow) != open)
        .map(|news| {
            let run = |action, arguments| Run::Action {
                app: "fellows",
                action,
                arguments,
                field: None,
            };
            let seen = |only: &str| run("mark_seen", json!({"fellowId": news.fellow, "only": only, "upTo": news.at}));
            let choice = |label: &str, run| Choice { label: label.into(), run };
            let (kind, mark, text, choices) = match news.what {
                What::Update => ("update", "", news.text, vec![choice("Got it", seen("updates"))]),
                What::Failed => (
                    "trouble",
                    FAILED,
                    "Its last run did not finish. It tries again at its next time.".into(),
                    vec![choice("Got it", seen("trouble"))],
                ),
                What::Stopped => (
                    "trouble",
                    STOPPED,
                    "It stopped, because its last 3 runs failed. Often that means there is no credit left.".into(),
                    vec![
                        choice("Turn it back on", run("resume", json!({"fellowId": news.fellow}))),
                        choice("Leave it off", seen("trouble")),
                    ],
                ),
            };
            Need {
                source: "fellows",
                item: format!("{}:{mark}{}", news.fellow, news.mark),
                kind,
                from: news.name,
                image: None,
                text: vec![text],
                more: news.more,
                about: news.task,
                choices,
                words: None,
                place: news.fellow,
                until: None,
                soon: false,
                since: news.at.timestamp(),
            }
        })
        .collect())
}

/// A finished run's update, not a failed run or a Fellow that stopped.
pub(crate) fn is_update(item: &str) -> bool {
    item.split_once(':').is_some_and(|(_, mark)| Uuid::parse_str(mark).is_ok())
}

/// Whether `fellow:mark` is something one of this person's Fellows told them.
pub(crate) async fn own_news(db: &PgPool, account: Uuid, item: &str) -> Result<bool> {
    let Some((fellow, mark)) = item.split_once(':').and_then(|(fellow, mark)| Some((Uuid::parse_str(fellow).ok()?, mark))) else {
        return Ok(false);
    };
    let (what, mark) = if let Some(turn) = mark.strip_prefix(FAILED) {
        (What::Failed, turn)
    } else if let Some(runs) = mark.strip_prefix(STOPPED) {
        (What::Stopped, runs)
    } else {
        (What::Update, mark)
    };
    tara_fellows::was_told(db, account, fellow, what, mark).await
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

/// Whether `turn:call` is a question put to this person that they answered, or `job:reply` told them how a job ended.
pub(crate) async fn own_answer(db: &PgPool, account: Uuid, item: &str) -> Result<bool> {
    if let Some(("job", reply)) = item.split_once(':') {
        return match Uuid::parse_str(reply) {
            Ok(reply) => tara_chat::was_job_news(db, account, reply).await,
            Err(_) => Ok(false),
        };
    }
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
