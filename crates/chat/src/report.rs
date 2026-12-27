//! What a chat's next model call will carry and how its context changed over time, for the Context panel.
//!
//! `chat_context` is read-only: it plans with the same rules as `worker::fit` (`context::plan_turn`) but never
//! writes a digest or calls a model. Tokens are estimates from bytes, as the worker's budget is; the newest
//! provider-reported count is returned as `last_usage`, from the assistant message's `tara_meta.usage`.
//!
//! `chat_context_history` reads the snapshots `worker::fit` saves in `core.context_step` and the compactions
//! `core.context_event` holds (with the provider's reported usage per step); older chats without snapshots fall
//! back to the usage saved with each reply. `compact_chat` and `continue_chat` are the two context tools.
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Chat, context, genius, store, worker};

const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

struct Turn {
    id: Uuid,
    seq: i64,
    status: String,
    model: String,
    effort: Option<String>,
    can_ask: bool,
    device: Option<Value>,
    genius: bool,
    max_steps: Option<i32>,
}

async fn ensure_chat(db: &PgPool, account: Uuid, chat_id: Uuid) -> Result<()> {
    let found = sqlx::query("SELECT 1 FROM core.chat WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL")
        .bind(chat_id)
        .bind(account)
        .fetch_optional(db)
        .await?;
    if found.is_none() {
        return Err(Error(StatusCode::NOT_FOUND, "No such session".into()));
    }
    Ok(())
}

/// What the next step of `chat_id` would send, and how much of its budget that takes.
///
/// With a turn open (queued, running or waiting) the report shows that turn as it stands. An idle chat is planned
/// as a hypothetical next turn after every saved one, so all saved turns count as earlier turns. `model_override`
/// is the model the person has picked for the next message; without one the last turn's model is used.
pub async fn chat_context(chat: &Chat, account: Uuid, chat_id: Uuid, model_override: Option<&str>) -> Result<Value> {
    ensure_chat(&chat.db, account, chat_id).await?;
    let rows = sqlx::query(
        "SELECT id, seq, status, model, effort, can_ask, device, genius, max_steps
         FROM core.turn WHERE chat_id = $1 AND parent_id IS NULL ORDER BY seq",
    )
    .bind(chat_id)
    .fetch_all(&chat.db)
    .await?;
    let turns: Vec<Turn> = rows
        .iter()
        .map(|row| Turn {
            id: row.get("id"),
            seq: row.get("seq"),
            status: row.get("status"),
            model: row.get("model"),
            effort: row.get("effort"),
            can_ask: row.get("can_ask"),
            device: row.get("device"),
            genius: row.get("genius"),
            max_steps: row.get("max_steps"),
        })
        .collect();
    let active = turns.iter().rposition(|turn| matches!(turn.status.as_str(), "queued" | "running" | "waiting"));
    let last = turns.last();
    let model = model_override
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_owned)
        .or_else(|| active.map(|at| turns[at].model.clone()))
        .or_else(|| last.map(|turn| turn.model.clone()))
        .unwrap_or_default();
    let window = context::window(&model);
    let budget = context::budget(&model);
    let output_reserve = context::OUTPUT_RESERVE;
    let usable = window.saturating_sub(output_reserve);
    let capped = budget == context::CEILING && usable * 3 / 4 > context::CEILING;
    let headroom = window.saturating_sub(output_reserve).saturating_sub(budget);
    let earlier_room = (budget as f64 * context::EARLIER_SHARE) as u64;
    let place = match store::team_of_chat(&chat.db, chat_id).await? {
        Some(team) => Some(tara_teams::place(&chat.db, team, account).await?),
        None => None,
    };
    let approval = match place {
        Some(_) => store::Approval::Standard,
        None => store::approval_mode(&chat.db, account).await?,
    };
    let shared: bool = place.is_some()
        && sqlx::query_scalar("SELECT member_id IS NULL FROM core.chat WHERE id = $1")
            .bind(chat_id)
            .fetch_one(&chat.db)
            .await?;
    let teams = place.is_none() && chat.teams.allows(&chat.db, account).await?;

    // An open turn is shown as it is. An idle chat is planned as a new turn after the last one, so every saved
    // turn is "earlier"; a random id matches no row, and seq past the last keeps the newest saved turn in `earlier`.
    let empty = Turn {
        id: Uuid::nil(),
        seq: 0,
        status: String::new(),
        model: model.clone(),
        effort: None,
        can_ask: true,
        device: None,
        genius: false,
        max_steps: None,
    };
    let basis = match active {
        Some(at) => &turns[at],
        None => last.unwrap_or(&empty),
    };
    let mut claimed = store::Claimed {
        turn: if active.is_some() { basis.id } else { Uuid::new_v4() },
        chat: chat_id,
        account,
        seq: if active.is_some() { basis.seq } else { basis.seq + 1 },
        model: basis.model.clone(),
        effort: basis.effort.clone(),
        epoch: 0,
        attempts: 0,
        parent: None,
        stop: false,
        age: 0.0,
        can_ask: basis.can_ask,
        device: basis.device.clone(),
        genius: basis.genius,
        max_steps: basis.max_steps,
        fellow_task_id: None,
        approval,
        task_yes: false,
        team: place.as_ref().map(|place| place.team),
        shared,
        teams,
        wants_group: false,
        ready: Vec::new(),
    };
    (claimed.wants_group, claimed.ready) = worker::called_for(chat, &claimed).await;
    let saved_digest = store::chat_digest(&chat.db, chat_id).await?;
    let manual_upto = saved_digest
        .as_ref()
        .filter(|digest| digest.manual && digest.upto >= 0)
        .map(|digest| digest.upto);
    let found = claimed.history(&chat.db, earlier_room, manual_upto).await?;

    // The fixed start, in the order `fit` builds it.
    let mut instructions = Vec::<Value>::new();
    let mut parts = Vec::<Value>::new();
    let add_instruction = |name: &str, text: String, into: &mut Vec<Value>, parts: &mut Vec<Value>| {
        let message = json!({"role": "system", "content": text});
        parts.push(json!({"name": name, "tokens": context::tokens(std::slice::from_ref(&message))}));
        into.push(message);
    };
    let brief = match &place {
        _ if worker::tool_scope(&chat.db, chat_id).await == worker::ToolScope::FellowChannel => None,
        Some(place) => chat.tools.brief_in(place, shared),
        None => worker::brief_now(chat, &claimed).await?,
    };
    if let Some(brief) = brief {
        add_instruction("Tools brief", brief, &mut instructions, &mut parts);
    }
    if claimed.genius {
        add_instruction("Genius Mode", genius::BRIEF.to_owned(), &mut instructions, &mut parts);
        if let Ok((helpers, fired)) = claimed.genius_counts(&chat.db).await
            && helpers > 0
        {
            add_instruction("Genius status", genius::cost_card(helpers, fired, 0), &mut instructions, &mut parts);
        }
    }
    if place.is_none()
        && worker::tool_scope(&chat.db, chat_id).await != worker::ToolScope::FellowChannel
        && let Some(brief) = chat.tools.brief_for(account).await
    {
        add_instruction("Connected services", brief, &mut instructions, &mut parts);
    }
    if let Ok(view) = store::orbit(&chat.db, account, chat_id).await
        && let Some(note) = context::orbit_note(&view)
    {
        add_instruction("Orbit", note, &mut instructions, &mut parts);
    }
    let instructions_tokens = context::tokens(&instructions);

    // The chat's digest of turns that did not fit (or a summary carried into a new chat); the same system
    // message `fit` adds.
    let mut system = instructions;
    let mut chat_summary = json!({"tokens": 0, "turns": 0, "text": null, "stale": false, "pending": false});
    if let Some(newest_left_out) = found.left_out {
        match saved_digest.as_ref() {
            Some(digest) => {
                let covered = store::turns_up_to(&chat.db, chat_id, digest.upto).await.unwrap_or(digest.upto + 1);
                let message = json!({"role": "system", "content": format!(
                    "Earlier in this chat (turns 1 to {}), as summarised by Tara to save room:\n{}",
                    covered,
                    digest.text
                )});
                let tokens = context::tokens(std::slice::from_ref(&message));
                system.push(message);
                chat_summary = json!({
                    "tokens": tokens,
                    "turns": covered,
                    "text": digest.text,
                    "stale": digest.upto < newest_left_out,
                    "pending": false,
                    "manual": digest.manual,
                });
            }
            None => {
                let left_out = store::turns_up_to(&chat.db, chat_id, newest_left_out).await.unwrap_or(newest_left_out + 1);
                chat_summary = json!({"tokens": 0, "turns": 0, "text": null, "stale": false, "pending": true, "left_out_turns": left_out});
            }
        }
    } else if let Some(digest) = saved_digest.as_ref().filter(|digest| digest.seed) {
        let message = json!({"role": "system", "content": format!(
            "Earlier in this chat (carried over from another session), as summarised by Tara to save room:\n{}",
            digest.text
        )});
        let tokens = context::tokens(std::slice::from_ref(&message));
        system.push(message);
        chat_summary = json!({"tokens": tokens, "turns": 0, "text": digest.text, "stale": false, "pending": false, "seed": true});
    }

    // This turn, planned read-only (`can_digest = false`: a summary the worker has not written yet is left to it).
    let room = budget.saturating_sub(context::tokens(&system) + context::tokens(&found.earlier));
    let digest = if active.is_some() { claimed.digest(&chat.db).await? } else { None };
    let planned = match context::plan_turn(&found.current, digest.as_ref().map(|(upto, text)| (*upto, text.as_str())), room, false) {
        context::Plan::Send(messages) => messages,
        // Never returned with `can_digest = false`; kept so a future change cannot panic here.
        context::Plan::Digest { .. } => found.current.clone(),
    };
    let mut history = system;
    history.extend(found.earlier.iter().cloned());
    history.extend(planned.iter().cloned());
    let used = context::tokens(&history);
    let free = budget.saturating_sub(used);

    let earlier_tokens = context::tokens(&found.earlier);
    let current_tokens = context::tokens(&planned);
    let cut = planned.iter().filter(|message| message.to_string().contains("cut to save room")).count();
    let turn_summary = match &digest {
        Some((upto, text)) if active.is_some() => {
            let covered = &found.current[..(*upto).min(found.current.len())];
            let note = json!({"role": "user", "content": format!("Tara's working notes: {text}")});
            json!({"tokens": context::tokens(std::slice::from_ref(&note)), "steps": role_count(covered, "assistant"), "text": text})
        }
        _ => json!({"tokens": 0, "steps": 0, "text": null}),
    };

    let messages = if active.is_some() { claimed.messages(&chat.db).await? } else { Vec::new() };
    let tools = worker::tools_offered(chat, &claimed, place.as_ref(), &messages).await;
    let tool_items: Vec<Value> = tools
        .iter()
        .map(|tool| {
            json!({
                "name": tool["function"]["name"].as_str().unwrap_or("?"),
                "tokens": context::tokens(std::slice::from_ref(tool)),
            })
        })
        .collect();
    let tool_tokens = context::tokens(&tools);

    let last_usage = sqlx::query(
        "SELECT t.model, m.body->'tara_meta'->'usage' AS usage, to_char(m.created_at AT TIME ZONE 'UTC', $2) AS at
         FROM core.turn t JOIN core.message m ON m.turn_id = t.id
         WHERE t.chat_id = $1 AND t.parent_id IS NULL AND m.body->>'role' = 'assistant'
           AND jsonb_typeof(m.body->'tara_meta'->'usage') = 'object'
         ORDER BY t.seq DESC, m.id DESC LIMIT 1",
    )
    .bind(chat_id)
    .bind(ISO)
    .fetch_optional(&chat.db)
    .await?
    .and_then(|row| {
        let usage: Value = row.get("usage");
        let prompt = usage.get("prompt_tokens").and_then(Value::as_i64)?;
        Some(json!({
            "prompt_tokens": prompt,
            "completion_tokens": usage.get("completion_tokens").and_then(Value::as_i64),
            "total_tokens": usage.get("total_tokens").and_then(Value::as_i64),
            "model": row.get::<String, _>("model"),
            "at": row.get::<String, _>("at"),
        }))
    });

    let active_status = active.map(|at| turns[at].status.clone());
    let working = active_status.as_deref().is_some_and(|status| matches!(status, "running" | "waiting"));
    Ok(json!({
        "model": model,
        "window": window,
        "budget": budget,
        "ceiling": context::CEILING,
        "capped": capped,
        "output_reserve": output_reserve,
        "headroom": headroom,
        "used": used,
        "free": free,
        "percent": percent(used, budget),
        "instructions": {"tokens": instructions_tokens, "parts": parts},
        "tools": {"count": tools.len(), "tokens": tool_tokens, "items": tool_items},
        "earlier": {"tokens": earlier_tokens, "turns": role_count(&found.earlier, "user"), "messages": found.earlier.len()},
        "current": {
            "tokens": current_tokens,
            "messages": found.current.len(),
            "steps": role_count(&found.current, "assistant"),
            "tool_results": role_count(&found.current, "tool"),
            "cut": cut,
        },
        "chat_summary": chat_summary,
        "turn_summary": turn_summary,
        "last_usage": last_usage,
        "active": active.is_some(),
        "active_status": active_status,
        "working": working,
    }))
}

/// One model step's context snapshot, saved by `worker::fit`.
pub(crate) struct StepRecord<'a> {
    pub turn: Uuid,
    pub chat: Uuid,
    pub model: &'a str,
    pub window: u64,
    pub budget: u64,
    pub tokens: &'a Value,
    pub tools: usize,
    pub digests: u32,
}

/// Saves one step's context snapshot; returns its id so compaction events can be placed on the timeline.
pub(crate) async fn record_step(db: &PgPool, step: StepRecord<'_>) -> Result<i64> {
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO core.context_step (turn_id, chat_id, model, context_window, budget, tokens, tools, digests)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
    )
    .bind(step.turn)
    .bind(step.chat)
    .bind(step.model)
    .bind(step.window as i64)
    .bind(step.budget as i64)
    .bind(step.tokens)
    .bind(step.tools as i32)
    .bind(step.digests as i32)
    .fetch_one(db)
    .await?;
    Ok(id)
}

/// Fills in what the provider reported for the newest step of a turn, once its reply is saved.
pub(crate) async fn record_step_usage(db: &PgPool, turn: Uuid, prompt: Option<i64>, completion: Option<i64>) -> Result<()> {
    sqlx::query(
        "UPDATE core.context_step SET prompt_tokens = $2, completion_tokens = $3
         WHERE id = (SELECT id FROM core.context_step WHERE turn_id = $1 ORDER BY id DESC LIMIT 1)",
    )
    .bind(turn)
    .bind(prompt)
    .bind(completion)
    .execute(db)
    .await?;
    Ok(())
}

pub(crate) async fn record_event(db: &PgPool, chat: Uuid, turn: Option<Uuid>, step_id: Option<i64>, kind: &str, detail: Value) -> Result<()> {
    sqlx::query("INSERT INTO core.context_event (chat_id, turn_id, step_id, kind, detail) VALUES ($1, $2, $3, $4, $5)")
        .bind(chat)
        .bind(turn)
        .bind(step_id)
        .bind(kind)
        .bind(detail)
        .execute(db)
        .await?;
    Ok(())
}

/// The context over time: one point per model step (snapshot + reported tokens) and the compaction events.
/// Chats from before snapshots were kept get their real `prompt_tokens` per reply, and compactions synthesised
/// from the digests they still hold.
pub async fn chat_context_history(chat: &Chat, account: Uuid, chat_id: Uuid, limit: Option<u32>) -> Result<Value> {
    ensure_chat(&chat.db, account, chat_id).await?;
    let limit = i64::from(limit.unwrap_or(200).clamp(1, 1000));
    let rows = sqlx::query(
        "SELECT s.id, s.turn_id, s.model, s.context_window, s.budget, s.tokens, s.tools, s.digests,
                s.prompt_tokens, s.completion_tokens, to_char(s.at AT TIME ZONE 'UTC', $2) AS at, t.seq, t.effort
         FROM core.context_step s JOIN core.turn t ON t.id = s.turn_id
         WHERE s.chat_id = $1 AND t.parent_id IS NULL ORDER BY s.id DESC LIMIT $3",
    )
    .bind(chat_id)
    .bind(ISO)
    .bind(limit)
    .fetch_all(&chat.db)
    .await?;
    let mut points: Vec<Value> = rows
        .iter()
        .rev()
        .map(|row| {
            json!({
                "id": row.get::<i64, _>("id"),
                "turn": row.get::<Uuid, _>("turn_id"),
                "seq": row.get::<i64, _>("seq"),
                "model": row.get::<String, _>("model"),
                "effort": row.get::<Option<String>, _>("effort"),
                "at": row.get::<String, _>("at"),
                "window": row.get::<i64, _>("context_window"),
                "budget": row.get::<i64, _>("budget"),
                "tokens": row.get::<Value, _>("tokens"),
                "tools": row.get::<i32, _>("tools"),
                "digests": row.get::<i32, _>("digests"),
                "prompt_tokens": row.get::<Option<i64>, _>("prompt_tokens"),
                "completion_tokens": row.get::<Option<i64>, _>("completion_tokens"),
            })
        })
        .collect();
    let has_snapshots = !points.is_empty();
    if !has_snapshots {
        let rows = sqlx::query(
            "SELECT t.id AS turn_id, t.seq, t.model, m.body->'tara_meta'->'usage' AS usage,
                    to_char(m.created_at AT TIME ZONE 'UTC', $2) AS at
             FROM core.turn t JOIN core.message m ON m.turn_id = t.id
             WHERE t.chat_id = $1 AND t.parent_id IS NULL AND m.body->>'role' = 'assistant'
               AND jsonb_typeof(m.body->'tara_meta'->'usage') = 'object'
             ORDER BY t.seq DESC, m.id DESC LIMIT $3",
        )
        .bind(chat_id)
        .bind(ISO)
        .bind(limit)
        .fetch_all(&chat.db)
        .await?;
        points = rows
            .iter()
            .rev()
            .map(|row| {
                let usage: Value = row.get("usage");
                json!({
                    "id": Value::Null,
                    "turn": row.get::<Uuid, _>("turn_id"),
                    "seq": row.get::<i64, _>("seq"),
                    "model": row.get::<String, _>("model"),
                    "effort": Value::Null,
                    "at": row.get::<String, _>("at"),
                    "window": Value::Null,
                    "budget": Value::Null,
                    "tokens": Value::Null,
                    "tools": Value::Null,
                    "digests": Value::Null,
                    "prompt_tokens": usage.get("prompt_tokens").and_then(Value::as_i64),
                    "completion_tokens": usage.get("completion_tokens").and_then(Value::as_i64),
                })
            })
            .collect();
    }

    let rows = sqlx::query(
        "SELECT e.id, e.turn_id, e.step_id, e.kind, e.detail, to_char(e.at AT TIME ZONE 'UTC', $2) AS at, t.seq
         FROM core.context_event e LEFT JOIN core.turn t ON t.id = e.turn_id
         WHERE e.chat_id = $1 ORDER BY e.id DESC LIMIT 200",
    )
    .bind(chat_id)
    .bind(ISO)
    .fetch_all(&chat.db)
    .await?;
    let mut events: Vec<Value> = rows
        .iter()
        .rev()
        .map(|row| {
            json!({
                "id": row.get::<i64, _>("id"),
                "turn": row.get::<Option<Uuid>, _>("turn_id"),
                "seq": row.get::<Option<i64>, _>("seq"),
                "step_id": row.get::<Option<i64>, _>("step_id"),
                "kind": row.get::<String, _>("kind"),
                "detail": row.get::<Value, _>("detail"),
                "at": row.get::<String, _>("at"),
            })
        })
        .collect();
    if events.is_empty() {
        // Older chats: the digests they still hold are the compactions that happened.
        let last_at = points.last().and_then(|point| point["at"].as_str()).unwrap_or_default().to_owned();
        let last_step = points.last().and_then(|point| point["id"].as_i64());
        if let Some(digest) = store::chat_digest(&chat.db, chat_id).await? {
            let covered = store::turns_up_to(&chat.db, chat_id, digest.upto).await.unwrap_or(digest.upto + 1);
            events.push(json!({
                "id": Value::Null,
                "turn": Value::Null,
                "seq": Value::Null,
                "step_id": last_step,
                "kind": "chat_digest",
                "detail": {"upto": digest.upto, "turns": covered, "chars": digest.text.len(), "manual": digest.manual, "seed": digest.seed},
                "at": last_at,
            }));
        }
        let rows = sqlx::query(
            "SELECT t.id, t.seq, t.digest, to_char(t.finished_at AT TIME ZONE 'UTC', $2) AS at
             FROM core.turn t WHERE t.chat_id = $1 AND t.parent_id IS NULL AND t.digest IS NOT NULL ORDER BY t.seq",
        )
        .bind(chat_id)
        .bind(ISO)
        .fetch_all(&chat.db)
        .await?;
        for row in rows {
            let digest: Value = row.get("digest");
            let turn: Uuid = row.get("id");
            let step_id = points
                .iter()
                .rev()
                .find(|point| point["turn"] == Value::String(turn.to_string()))
                .and_then(|point| point["id"].as_i64());
            events.push(json!({
                "id": Value::Null,
                "turn": turn,
                "seq": row.get::<i64, _>("seq"),
                "step_id": step_id,
                "kind": "turn_digest",
                "detail": {"upto": digest["upto"], "chars": digest["text"].as_str().map_or(0, str::len)},
                "at": row.get::<Option<String>, _>("at").unwrap_or_default(),
            }));
        }
        events.sort_by(|a, b| a["at"].as_str().cmp(&b["at"].as_str()));
    }
    Ok(json!({"points": points, "events": events, "has_snapshots": has_snapshots}))
}

/// "Compact now": summarise the chat's earlier turns into the chat digest at once, on the person's credit.
/// The turns covered stay out of the context from then on, even if they would still fit.
pub async fn compact_chat(chat: &Chat, user: &User, chat_id: Uuid) -> Result<Value> {
    ensure_chat(&chat.db, user.id, chat_id).await?;
    let row = sqlx::query(
        "SELECT t.id, t.seq, t.model FROM core.turn t
         WHERE t.chat_id = $1 AND t.parent_id IS NULL
           AND EXISTS (SELECT 1 FROM core.message m WHERE m.turn_id = t.id AND m.body->>'role' = 'assistant')
         ORDER BY t.seq DESC LIMIT 1",
    )
    .bind(chat_id)
    .fetch_optional(&chat.db)
    .await?
    .ok_or_else(|| bad("Nothing to compact yet."))?;
    let turn: Uuid = row.get("id");
    let upto: i64 = row.get("seq");
    let model: String = row.get("model");
    let saved = store::chat_digest(&chat.db, chat_id).await?;
    let after = saved.as_ref().map_or(-1, |digest| digest.upto);
    if after >= upto {
        return Ok(json!({"compacted": false, "turns": 0, "upto": upto}));
    }
    let part = store::turns_between(&chat.db, chat_id, after, upto).await?;
    if part.is_empty() {
        return Err(bad("Nothing to compact: those turns are pinned."));
    }
    let request = context::digest_request(saved.as_ref().map(|digest| digest.text.as_str()), &part);
    // In a team session the team pays, with the same rules as a reply.
    let payer = match store::team_of_chat(&chat.db, chat_id).await? {
        Some(team) => {
            let place = tara_teams::place(&chat.db, team, user.id).await?;
            if !place.controls.allows_model(&model) {
                return Err(Error(StatusCode::FORBIDDEN, worker::MODEL_OFF.into()));
            }
            worker::team_payer(team, user.id)
        }
        None => user.clone(),
    };
    let Some(text) = worker::summarise(chat, &payer, &model, request).await else {
        return Err(Error(StatusCode::BAD_GATEWAY, "Could not summarise the chat. Try again.".into()));
    };
    if let (team, Some(member)) = (payer.id, payer.actor) {
        tara_teams::after_spend(&chat.db, &chat.realtime, team, member).await;
    }
    store::save_chat_digest(&chat.db, chat_id, upto, &text, true).await?;
    let covered = store::turns_up_to(&chat.db, chat_id, upto).await.unwrap_or(upto + 1);
    let step_id: Option<i64> = sqlx::query_scalar("SELECT id FROM core.context_step WHERE chat_id = $1 ORDER BY id DESC LIMIT 1")
        .bind(chat_id)
        .fetch_optional(&chat.db)
        .await?;
    if let Err(error) = record_event(
        &chat.db,
        chat_id,
        Some(turn),
        step_id,
        "chat_digest",
        json!({"upto": upto, "turns": covered, "chars": text.len(), "manual": true}),
    )
    .await
    {
        tracing::warn!(error = %error.1, "could not record a context event");
    }
    Ok(json!({"compacted": true, "turns": covered, "upto": upto}))
}

/// "Continue in a new chat": start a fresh chat carrying the current chat summary as its opening note.
pub async fn continue_chat(chat: &Chat, account: Uuid, chat_id: Uuid) -> Result<Value> {
    // The shared Fellow's chat has no other place to go on: a copy would be a session open to the whole team.
    let title: Option<String> = sqlx::query_scalar(
        "SELECT title FROM core.chat WHERE id = $1 AND core.opens_chat(account_id, member_id, $2) AND archived_at IS NULL
             AND (member_id IS NOT NULL OR account_id = $2)",
    )
    .bind(chat_id)
    .bind(account)
    .fetch_optional(&chat.db)
    .await?;
    let Some(title) = title else {
        return Err(Error(StatusCode::NOT_FOUND, "No such session".into()));
    };
    let Some(digest) = store::chat_digest(&chat.db, chat_id).await?.filter(|digest| !digest.text.trim().is_empty()) else {
        return Err(bad("Compact the chat first so there is a summary to carry over."));
    };
    let new_id = Uuid::new_v4();
    let mut short: String = title.chars().take(140).collect();
    short.push_str(" (continued)");
    let seed = json!({"upto": -1, "text": digest.text, "manual": true, "seed": true});
    // The new chat stays where the old one is: a team's summary never turns up in a personal chat.
    sqlx::query(
        "INSERT INTO core.chat (id, account_id, member_id, title, digest)
         SELECT $1, account_id, member_id, $3, $4 FROM core.chat WHERE id = $2",
    )
    .bind(new_id)
    .bind(chat_id)
    .bind(&short)
    .bind(&seed)
    .execute(&chat.db)
    .await?;
    if let Some(team) = store::team_of_chat(&chat.db, new_id).await? {
        tara_teams::ping(&chat.db, &chat.realtime, team, "sessions").await;
    }
    Ok(json!({"id": new_id, "title": short}))
}

fn role_count(messages: &[Value], role: &str) -> usize {
    messages.iter().filter(|message| message["role"].as_str() == Some(role)).count()
}

fn percent(used: u64, budget: u64) -> f64 {
    if budget == 0 {
        return 0.0;
    }
    ((used as f64 / budget as f64) * 1000.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_roles_and_rounds_the_percentage() {
        let messages = vec![
            json!({"role": "user", "content": "hi"}),
            json!({"role": "assistant", "content": "hello"}),
            json!({"role": "tool", "content": "result"}),
            json!({"role": "assistant", "content": "done"}),
        ];
        assert_eq!(role_count(&messages, "user"), 1);
        assert_eq!(role_count(&messages, "assistant"), 2);
        assert_eq!(role_count(&messages, "tool"), 1);
        assert_eq!(percent(35_000, 83_712), 41.8);
        assert_eq!(percent(0, 83_712), 0.0);
        assert_eq!(percent(1, 0), 0.0);
    }
}
