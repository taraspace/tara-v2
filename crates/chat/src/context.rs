//! Auto context: what is sent to the model is kept inside a budget, whatever the length of the chat or the reply.
//!
//! In order, each only when the one before is not enough:
//! 1. Earlier turns of the chat get at most [`EARLIER_SHARE`] of the budget, newest first; the ones left out are
//!    summarised once into the chat's digest (`core.chat.digest`), sent as a system message.
//! 2. Inside the reply, results and long arguments of steps older than the last [`KEEP_RECENT`] messages are cut
//!    to their start. The call already ran and the whole result stays saved; only what the model rereads shrinks.
//!    They are cut [`CUT_EVERY`] messages at a time: providers reuse a prompt only up to the first thing that changed, so
//!    cutting one more message on every step made almost the whole reply be paid for again each time.
//! 3. Still too much: the oldest steps are summarised by the model into the turn's digest (`core.turn.digest`),
//!    added to the task, down to half the budget, so a digest is written seldom rather than on every step.
//! 4. Still too much (one step on its own is huge): every result is cut, the last step's too.
//!
//! Tokens are estimated from bytes ([`BYTES_PER_TOKEN`], on the low side for JSON); the real count each call
//! reports is kept with the reply (`tara_meta.usage`), so the estimate can be checked against it.
use serde_json::{Value, json};

/// Room left for the answer.
pub const OUTPUT_RESERVE: u64 = 32_768;
/// What is sent stays under this however large the window: past it each step costs more and answers slower,
/// and the model uses a long middle poorly.
pub const CEILING: u64 = 400_000;
const BYTES_PER_TOKEN: f64 = 3.0;
pub const EARLIER_SHARE: f64 = 0.35;
pub const KEEP_RECENT: usize = 8;
/// How many messages the cut moves by. Between moves what was sent before is sent again byte for byte. Larger reuses more
/// of the prompt but leaves more uncut, and a member pays for all of it: replayed on 390 real replies (2026-12-26), 16
/// made replies of 4 to 30 steps 11% to 12% longer than cutting on every step, and 8 made all of them 12% shorter on the whole.
const CUT_EVERY: usize = 8;
const CUT_RESULT_CHARS: usize = 1_200;
const CUT_ARGUMENT_CHARS: usize = 800;
const KEEP_ARGUMENT_CHARS: usize = 400;
const CUT_TEXT_CHARS: usize = 6_000;
/// Last resort, when even the newest step does not fit.
const HARD_RESULT_CHARS: usize = 8_000;

/// Tokens a model takes in, from its provider's documentation. A model not listed is assumed to take 128,000.
/// - Kimi K3.1 on Bedrock: 1M (docs.aws.amazon.com/bedrock/latest/userguide/model-card-moonshot-ai-kimi-k3-1-highspeed.html).
/// - Nemotron 3 Ultra on NVIDIA's API: 262,144 by default (docs.api.nvidia.com, NIM context length).
/// - Nexus Auto (`nexus-auto`, Fireworks `auto`): 1,048,575, from the Nexus CLI's static spec for `auto`
///   (github.com/fw-ai-external/nexus-cli `lib/fireworks/model-specs.mjs`, read 2026-12-18; its tests assert
///   `lookupFireworksModelLimits("auto").contextWindow === 1_048_575`, and Claude Code gets `auto[1m]`).
///   Underlying models: Fireworks `/v1/models` lists DeepSeek V4.1 Flash and GLM 5.3/Flash/Fast at 1,048,576
///   (the CLI spec has Kimi K3 at 1,040,000); the Nexus Codex catalog's OpenAI fallback is 1,050,000; the
///   Claude 5 family is 1M. All are far above the 400k budget ceiling, so the router's figure is used.
/// - OpenCode Go: 1,048,576, but GPT 6 Luna 1,050,000 and DeepSeek, GLM, MiniMax and Qwen Flash 1,000,000 (opencode.ai/inference/go/v1/models, read 2026-12-29).
pub fn window(model: &str) -> u64 {
    match model {
        "kimi-k3.1" => 1_000_000,
        "nemotron-3-ultra-550b" => 262_144,
        "nexus-auto" => 1_048_575,
        "mimo-v2.6-flash" | "muse-ember-1.1" | "hy4.1-flash" | "beam-contributor" | "iceman-contributor-free" => 1_048_576,
        "gpt-6-luna" => 1_050_000,
        "deepseek-v4.1-flash" | "glm-5.3-flash" | "minimax-m3.1-flash" | "qwen3.8-flash" => 1_000_000,
        _ => 128_000,
    }
}

/// Most tokens one model call may write, from each provider's documentation; a model not listed gets [`OUTPUT_RESERVE`].
/// Reasoning counts toward it. Sent as `max_tokens` and held as credit before the call, so it is never left open.
/// - Nova Micro, Lite and Pro: 5,000 (AWS's Bedrock model cards; its user guide says 10,000, the lower is used).
///
/// Not checked against a real call: whether a provider clamps or refuses a larger value.
pub fn output(model: &str) -> u64 {
    match model {
        "nova-micro" | "nova-lite" | "nova-pro" => 5_000,
        _ => OUTPUT_RESERVE,
    }
}

/// Tokens the history may take for this model.
pub fn budget(model: &str) -> u64 {
    let room = window(model).saturating_sub(OUTPUT_RESERVE);
    CEILING.min(room * 3 / 4)
}

/// What one picture counts as. A model reads a picture by its size on screen, not by the length of its file: counted as
/// text, one photo looked like 100,000 tokens and more, and a reply with pictures was summarised with most of its room free.
/// An estimate: providers differ, and the real count comes back with each call.
const PICTURE_TOKENS: u64 = 1_600;

pub fn tokens(messages: &[Value]) -> u64 {
    let (mut bytes, mut pictures) = (0, 0);
    for message in messages {
        bytes += message.to_string().len();
        for part in message["content"].as_array().into_iter().flatten().filter(|part| part["type"] == "image_url") {
            bytes -= part["image_url"]["url"].as_str().map_or(0, str::len);
            pictures += 1;
        }
    }
    (bytes as f64 / BYTES_PER_TOKEN).ceil() as u64 + pictures * PICTURE_TOKENS
}

fn cut_text(text: &str, keep: usize, what: &str) -> String {
    let total = text.chars().count();
    let head: String = text.chars().take(keep).collect();
    format!(
        "{head}\n…[{what} cut to save room: {} more characters. The whole is saved; it was seen in full when it came.]",
        total - keep
    )
}

/// Long string values inside a call's arguments (a whole file, say) are cut; the arguments stay valid JSON.
fn cut_arguments(arguments: &str) -> Option<String> {
    if arguments.len() <= CUT_ARGUMENT_CHARS {
        return None;
    }
    fn walk(value: &mut Value) -> bool {
        match value {
            Value::String(text) if text.chars().count() > CUT_ARGUMENT_CHARS => {
                *text = cut_text(text, KEEP_ARGUMENT_CHARS, "argument");
                true
            }
            // Every item is walked (no short circuit): each one may be cut.
            Value::Array(items) => items.iter_mut().map(walk).filter(|&cut| cut).count() > 0,
            Value::Object(map) => map.values_mut().map(walk).filter(|&cut| cut).count() > 0,
            _ => false,
        }
    }
    let mut parsed: Value = serde_json::from_str(arguments).ok()?;
    walk(&mut parsed).then(|| parsed.to_string())
}

/// Cuts what the messages before `keep_from` carry at length. Returns how many were changed.
pub fn shrink(messages: &mut [Value], keep_from: usize, result_chars: usize) -> usize {
    let mut changed = 0;
    for message in messages.iter_mut().take(keep_from) {
        match message["role"].as_str() {
            Some("tool") => {
                if let Some(text) = message["content"].as_str()
                    && text.chars().count() > result_chars
                {
                    message["content"] = json!(cut_text(text, result_chars * 3 / 4, "result"));
                    changed += 1;
                }
            }
            Some("assistant") => {
                if let Some(text) = message["content"].as_str()
                    && text.chars().count() > CUT_TEXT_CHARS
                {
                    message["content"] = json!(cut_text(text, CUT_TEXT_CHARS / 2, "text"));
                    changed += 1;
                }
                // Not `message["tool_calls"]`: on a mutable message that adds the missing key as null.
                for call in message.get_mut("tool_calls").and_then(Value::as_array_mut).into_iter().flatten() {
                    if let Some(cut) = call["function"]["arguments"].as_str().and_then(cut_arguments) {
                        call["function"]["arguments"] = json!(cut);
                        changed += 1;
                    }
                }
            }
            _ => {}
        }
    }
    changed
}

/// Where the task ends (the messages before the first answer) and where each step starts. A step is an answer
/// and the tool results after it, so a cut at a step never parts a call from its result.
pub fn steps(messages: &[Value]) -> (usize, Vec<usize>) {
    let head = messages.iter().position(|m| m["role"] == "assistant").unwrap_or(messages.len());
    let starts = (head..messages.len()).filter(|&i| messages[i]["role"] == "assistant").collect();
    (head, starts)
}

/// The task with the summary of what was done added to its last words.
pub fn with_digest(head: &[Value], digest: &str, left_out: usize) -> Vec<Value> {
    let note = format!(
        "\n\n[Tara's working notes: {left_out} earlier messages of this task were summarised to save room. What was done so far:]\n{digest}\n[End of notes. Carry on from here; do not redo what the notes say is done.]"
    );
    let mut head = head.to_vec();
    if let Some(task) = head.iter_mut().rev().find(|m| m["role"] == "user") {
        match &mut task["content"] {
            Value::String(text) => text.push_str(&note),
            Value::Array(parts) => parts.push(json!({"type": "text", "text": note})),
            other => *other = json!(note),
        }
    } else {
        head.push(json!({"role": "user", "content": note}));
    }
    head
}

/// What a step should send, given the turn's messages and its digest (how many messages it covers, its text).
pub enum Plan {
    /// Send these.
    Send(Vec<Value>),
    /// Summarise `messages[from..upto]` (with the digest so far) first, then plan again with the new digest.
    Digest { from: usize, upto: usize },
}

/// Fits one turn's messages into `room` tokens. `digest` is the turn's saved summary: messages before
/// `upto` are replaced by its text.
pub fn plan_turn(messages: &[Value], digest: Option<(usize, &str)>, room: u64, can_digest: bool) -> Plan {
    let (head, starts) = steps(messages);
    let upto = digest.map(|(upto, _)| upto).filter(|&upto| upto > head && upto <= messages.len());
    let shown = |from: usize| -> Vec<Value> {
        let mut out = match (upto, digest) {
            (Some(_), Some((_, text))) => with_digest(&messages[..head], text, from - head),
            _ => messages[..head].to_vec(),
        };
        let mut rest = messages[from..].to_vec();
        let keep_from = rest.len().saturating_sub(KEEP_RECENT) / CUT_EVERY * CUT_EVERY;
        shrink(&mut rest, keep_from, CUT_RESULT_CHARS);
        out.extend(rest);
        out
    };
    let from = upto.unwrap_or(head);
    let out = shown(from);
    if tokens(&out) <= room {
        return Plan::Send(out);
    }
    // Leave out the oldest steps until what is left takes half the room, keeping at least the newest step.
    let last = starts.last().copied().unwrap_or(from);
    let cut = starts
        .iter()
        .copied()
        .filter(|&start| start > from)
        .find(|&start| tokens(&shown(start)) <= room / 2)
        .unwrap_or(last);
    if can_digest && cut > from {
        return Plan::Digest { from, upto: cut };
    }
    let mut out = shown(cut.max(from));
    let left_out = cut.max(from) - head;
    if cut > from && upto.is_none() && left_out > 0 {
        out = with_digest(
            &out[..head],
            &format!("({left_out} earlier messages were left out and could not be summarised.)"),
            left_out,
        )
        .into_iter()
        .chain(out[head..].iter().cloned())
        .collect();
    }
    if tokens(&out) > room {
        let len = out.len();
        shrink(&mut out[head..], len - head, HARD_RESULT_CHARS);
    }
    Plan::Send(out)
}

/// What the model is asked when summarising. Kept short and plain so any model does it the same way.
pub const DIGEST_BRIEF: &str = "You compress the working memory of an assistant that is in the middle of a long task. \
You are given the notes so far (maybe none) and the next part of the work: its messages, tool calls and results. \
Write new notes that replace both. Keep: what the task is; what has been done, in order; every fact the rest of the \
work may need (names, ids, numbers, file paths, artifact and note ids, URLs, errors and how they were handled); \
decisions and why; what is left to do. Leave out chatter and anything already superseded. Plain text, at most 1,200 \
words. Do not continue the task.";

/// The messages that ask for a digest: the brief, then the notes so far and the part to fold in, as text.
pub fn digest_request(previous: Option<&str>, part: &[Value]) -> Vec<Value> {
    let mut part = part.to_vec();
    let len = part.len();
    // The part itself must fit in one call: long results are cut hard here.
    shrink(&mut part, len, HARD_RESULT_CHARS);
    let mut text = String::new();
    for message in &part {
        let role = message["role"].as_str().unwrap_or("?");
        let content = match &message["content"] {
            Value::String(text) => text.clone(),
            Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
            _ => String::new(),
        };
        text.push_str(&format!("\n--- {role} ---\n{content}"));
        for call in message["tool_calls"].as_array().into_iter().flatten() {
            text.push_str(&format!(
                "\n[calls {} with {}]",
                call["function"]["name"].as_str().unwrap_or("?"),
                call["function"]["arguments"].as_str().unwrap_or("")
            ));
        }
    }
    vec![
        json!({"role": "system", "content": DIGEST_BRIEF}),
        json!({"role": "user", "content": format!("Notes so far:\n{}\n\nNext part of the work:{text}", previous.unwrap_or("(none)"))}),
    ]
}

/// One line saying what the person has open in Orbit, from the view their screen saved. The view is stored data
/// the person controls, so only short plain names get through and it never reads as an instruction. Null when nothing
/// is open.
pub fn orbit_note(view: &Value) -> Option<String> {
    fn plain(value: &Value, most: usize) -> Option<String> {
        let text = value.as_str()?;
        let ok = !text.is_empty() && text.chars().count() <= most && text.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c));
        ok.then(|| text.to_owned())
    }
    let tabs: Vec<String> = view["tabs"].as_array()?.iter().filter_map(|tab| plain(tab, 20)).take(12).collect();
    if tabs.is_empty() {
        return None;
    }
    let active = plain(&view["active"], 20).filter(|active| tabs.contains(active));
    let looking: Vec<String> = ["artifact", "space", "thread", "item", "note"]
        .iter()
        .filter_map(|key| plain(&view[*key], 60).map(|id| format!("{key} {id}")))
        .collect();
    let mut line = format!("Open in Orbit now: {}.", tabs.join(", "));
    line.push_str(&match active {
        Some(active) => format!(" Showing: {active}."),
        None => " Showing: the list of apps.".into(),
    });
    if !looking.is_empty() {
        line.push_str(&format!(" Looking at: {}.", looking.join(", ")));
    }
    Some(line)
}

/// The most pictures one request may hold (the gateway refuses more, `MAX_IMAGES_PER_REQUEST`), and the most bytes of
/// them: a request has a size limit too, and providers have their own.
const MAX_PICTURES: usize = 20;
const MAX_PICTURE_BYTES: usize = 8 * 1024 * 1024;

/// A chat collects pictures (photos sent, pages and comparisons Tara looked at), so the newest stay attached while
/// there is room and each older one gives way to a line saying so. What is sent changes, never what is saved.
pub fn keep_newest_pictures(messages: &mut [Value]) {
    let (mut count, mut bytes) = (0, 0);
    for message in messages.iter_mut().rev() {
        let Some(parts) = message["content"].as_array_mut() else { continue };
        for part in parts.iter_mut().rev() {
            if part["type"] != "image_url" {
                continue;
            }
            count += 1;
            bytes += part["image_url"]["url"].as_str().map_or(0, str::len);
            if count > MAX_PICTURES || bytes > MAX_PICTURE_BYTES {
                *part = json!({"type": "text", "text": "[An earlier picture, no longer attached. Look again if you need it.]"});
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_the_newest_pictures_are_sent() {
        let kept = |count: usize, size: usize| {
            let mut messages: Vec<Value> = (0..count)
                .map(|_| json!({"role": "user", "content": [{"type": "image_url", "image_url": {"url": "x".repeat(size)}}]}))
                .collect();
            keep_newest_pictures(&mut messages);
            (0..count).filter(|n| messages[*n]["content"][0]["type"] == "image_url").collect::<Vec<_>>()
        };
        assert_eq!(kept(23, 10), (3..23).collect::<Vec<_>>());
        // Too many bytes: the oldest go first.
        assert_eq!(kept(4, 3 * 1024 * 1024), [2, 3]);
    }

    #[test]
    fn what_is_open_becomes_one_plain_line() {
        let view = json!({"tabs": ["calendar", "markets", "bad id!"], "active": "markets", "artifact": null, "note": "n1", "space": "x".repeat(61)});
        assert_eq!(
            orbit_note(&view).unwrap(),
            "Open in Orbit now: calendar, markets. Showing: markets. Looking at: note n1."
        );
        assert_eq!(orbit_note(&json!({"tabs": [], "active": null})), None);
        assert_eq!(orbit_note(&Value::Null), None);
        assert!(orbit_note(&json!({"tabs": ["notes"], "active": "bag"})).unwrap().contains("the list of apps"));
    }

    use super::*;

    fn step(i: usize, size: usize) -> Vec<Value> {
        let id = format!("c{i}");
        vec![
            json!({"role": "assistant", "content": "", "tool_calls": [{"id": id, "type": "function", "function": {"name": "t", "arguments": json!({"body": "y".repeat(size)}).to_string()}}]}),
            json!({"role": "tool", "tool_call_id": id, "content": "x".repeat(size)}),
        ]
    }

    fn turn(n: usize, size: usize) -> Vec<Value> {
        let mut out = vec![json!({"role": "user", "content": "do the long task"})];
        (0..n).for_each(|i| out.extend(step(i, size)));
        out
    }

    #[test]
    fn budgets_follow_the_window_under_a_ceiling() {
        assert_eq!(budget("kimi-k3.1"), CEILING);
        assert_eq!(budget("unknown"), (128_000 - OUTPUT_RESERVE) * 3 / 4);
        assert_eq!(window("nexus-auto"), 1_048_575);
        assert_eq!(budget("nexus-auto"), CEILING);
        assert!(budget("nemotron-3-ultra-550b") <= CEILING);
    }

    /// A picture's file is base64 inside the message; its length says nothing about what the model reads.
    #[test]
    fn a_picture_does_not_count_by_its_file_size() {
        let picture = |size: usize| {
            json!({"role": "user", "content": [
                {"type": "text", "text": "[Before and after]"},
                {"type": "image_url", "image_url": {"url": format!("data:image/png;base64,{}", "A".repeat(size))}}
            ]})
        };
        assert_eq!(tokens(&[picture(100)]), tokens(&[picture(900_000)]));
        assert!((PICTURE_TOKENS..PICTURE_TOKENS + 100).contains(&tokens(&[picture(900_000)])));
        // Words beside it, and text that only looks like a picture, still count in full.
        assert_eq!(tokens(&[json!({"role": "tool", "content": "x".repeat(3_000)})]), 1_010);
        // Six looks at a photo leave the reply whole: nothing is summarised.
        let mut messages = turn(6, 1_000);
        (0..6).for_each(|_| messages.push(picture(900_000)));
        assert!(matches!(plan_turn(&messages, None, CEILING, true), Plan::Send(_)));
    }

    #[test]
    fn a_small_turn_is_sent_as_it_is() {
        let messages = turn(3, 100);
        let Plan::Send(out) = plan_turn(&messages, None, 100_000, true) else {
            panic!()
        };
        assert_eq!(out, messages);
    }

    #[test]
    fn old_results_are_cut_and_recent_ones_kept() {
        let messages = turn(14, 5_000);
        let Plan::Send(out) = plan_turn(&messages, None, 1_000_000, true) else {
            panic!()
        };
        assert_eq!(out.len(), messages.len());
        assert!(out[2]["content"].as_str().unwrap().contains("cut to save room"));
        assert_eq!(out.last().unwrap()["content"].as_str().unwrap().len(), 5_000);
        // Cut arguments are still JSON.
        let arguments = out[1]["tool_calls"][0]["function"]["arguments"].as_str().unwrap();
        assert!(serde_json::from_str::<Value>(arguments).is_ok());
    }

    /// Between two moves of the cut, a step sends what the last one sent, unchanged, and only adds to it.
    #[test]
    fn most_steps_only_add_to_what_was_sent() {
        let all = turn(40, 5_000);
        let sent = |n: usize| match plan_turn(&all[..n], None, 1_000_000, true) {
            Plan::Send(out) => out,
            Plan::Digest { .. } => panic!("it fits"),
        };
        let ends: Vec<usize> = (3..=all.len()).step_by(2).collect();
        let kept = ends.windows(2).filter(|pair| sent(pair[1]).starts_with(&sent(pair[0]))).count();
        let moves = ends.len() - 1 - kept;
        assert_eq!(moves, (all.len() - 1 - KEEP_RECENT) / CUT_EVERY, "{kept} of {}", ends.len() - 1);
        // Old results are still cut, however long the reply.
        assert!(tokens(&sent(all.len())) < tokens(&all) / 2);
    }

    #[test]
    fn too_much_asks_for_a_digest_at_a_step_and_then_fits() {
        let messages = turn(60, 3_000);
        let room = 20_000;
        let Plan::Digest { from, upto } = plan_turn(&messages, None, room, true) else {
            panic!("expected a digest")
        };
        assert_eq!(from, 1);
        assert_eq!(messages[upto]["role"], "assistant");
        let Plan::Send(out) = plan_turn(&messages, Some((upto, "did steps")), room, true) else {
            panic!()
        };
        assert!(tokens(&out) <= room);
        assert!(out[0]["content"].as_str().unwrap().contains("did steps"));
        assert_eq!(out[1]["role"], "assistant");
        // Calls and results stay paired.
        for (i, m) in out.iter().enumerate() {
            if m["role"] == "tool" {
                assert_eq!(out[i - 1]["tool_calls"][0]["id"], m["tool_call_id"]);
            }
        }
    }

    #[test]
    fn without_a_digest_it_still_fits_and_says_so() {
        let messages = turn(60, 3_000);
        let Plan::Send(out) = plan_turn(&messages, None, 20_000, false) else {
            panic!()
        };
        assert!(tokens(&out) <= 20_000);
        assert!(out[0]["content"].as_str().unwrap().contains("left out"));
    }

    #[test]
    fn one_huge_step_is_cut_hard() {
        let mut messages = turn(1, 10);
        messages.extend(step(9, 400_000));
        let digest = match plan_turn(&messages, None, 20_000, true) {
            Plan::Digest { upto, .. } => Some((upto, "earlier")),
            Plan::Send(_) => None,
        };
        let Plan::Send(out) = plan_turn(&messages, digest, 20_000, true) else {
            panic!()
        };
        assert!(tokens(&out) <= 20_000, "{}", tokens(&out));
    }
}
