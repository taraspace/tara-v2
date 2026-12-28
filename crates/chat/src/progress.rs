//! A reply has no step limit. Instead its own saved steps are read before each new one, and it is told when it goes
//! round in circles: first to try another way, and if that does not help, to stop and say what is done and what is not.
//! Rules only, no database: everything is read from the messages, so another worker that takes over sees the same.
use std::collections::HashMap;

use serde_json::{Value, json};

/// The `tara_auto` of every note made here.
pub const NOTE: &str = "progress";
/// The same call with the same answer, this many times since the last note, is a loop.
const SAME: usize = 4;
/// The same error from the same tool, whatever it was given, this many times since the last note.
const SAME_ERROR: usize = 5;
/// This many steps without getting stuck again wipes the slate clean.
const CLEAN: usize = 20;
/// A reply that works well is still asked to look up from its work this often.
const LOOK_UP: usize = 50;
/// The warning after which it gets no more tools.
const LAST: u64 = 3;
/// Steps it may still waste on calls, once told to answer, before the core answers for it.
const DEAF: usize = 3;

/// What a call gets once the reply was told to finish.
pub const REFUSED: &str = "Not run. Do not call any more tools: write your answer to the person now.";
/// Said for a model that goes on calling tools even then.
pub const GAVE_UP: &str = "I got stuck repeating the same step, so I stopped to save your credit. The work done so far is saved in this chat. \
Tell me to continue, or how you would like me to go about it, and I will carry on from here.";

fn is_step(message: &Value) -> bool {
    message["role"] == "assistant"
}

/// Where the newest note of ours is, and which warning it was (0 for a plain look up from the work).
fn newest(messages: &[Value]) -> Option<(usize, u64)> {
    let at = messages.iter().rposition(|message| message["tara_auto"] == NOTE)?;
    Some((at, messages[at]["tara_warning"].as_u64().unwrap_or(0)))
}

/// The tool that is going round in circles in these messages, if one is.
fn looping(messages: &[Value]) -> Option<String> {
    let mut answers = HashMap::new();
    for message in messages.iter().filter(|message| message["role"] == "tool") {
        if let (Some(id), Some(content)) = (message["tool_call_id"].as_str(), message["content"].as_str()) {
            answers.insert(id, content);
        }
    }
    let (mut same, mut errors) = (HashMap::new(), HashMap::new());
    for call in messages.iter().filter_map(|message| message["tool_calls"].as_array()).flatten() {
        let (Some(name), Some(answer)) = (call["function"]["name"].as_str(), call["id"].as_str().and_then(|id| answers.get(id))) else {
            continue;
        };
        let given = call["function"]["arguments"].as_str().unwrap_or("");
        // Read as JSON, so spacing does not make the same call look new.
        let given = serde_json::from_str::<Value>(given).map_or_else(|_| given.to_owned(), |value| value.to_string());
        let times = same.entry((name, given, *answer)).or_insert(0);
        *times += 1;
        if *times >= SAME {
            return Some(name.to_owned());
        }
        // A tool that worked answers in JSON, and many good calls may answer alike; a refusal is plain words.
        if serde_json::from_str::<Value>(answer).is_err() {
            let times = errors.entry((name, *answer)).or_insert(0);
            *times += 1;
            if *times >= SAME_ERROR {
                return Some(name.to_owned());
            }
        }
    }
    None
}

/// The note this reply needs before its next step, with the marker that keeps it from being saved twice.
pub fn note(messages: &[Value]) -> Option<(String, Value)> {
    if finishing(messages) {
        return None;
    }
    let (from, before) = newest(messages).map_or((0, 0), |(at, warning)| (at + 1, warning));
    let since = &messages[from..];
    let steps = since.iter().filter(|message| is_step(message)).count();
    let (warning, text) = match looping(since) {
        Some(tool) => {
            let warning = if steps < CLEAN { before + 1 } else { 1 };
            let text = match warning {
                1 => format!(
                    "you are repeating yourself: {tool} keeps giving the same answer. Do not make that call again as it is. Work out why it does \
                     not help, then go on another way: other arguments, another tool, or the next part of the task. If you are waiting for something \
                     slow, do other work first or wait longer between looks."
                ),
                2 => format!(
                    "you are still going round in circles with {tool}. Leave that part. Finish everything else the task needs without it, by a way you \
                     have not tried, and remember what you could not do so you can say it at the end. If this happens again you must stop."
                ),
                _ => "you are stuck, so stop using tools now. Write the answer to the person: give them everything that is finished, say plainly what is \
                      not and why, and the one thing that would get it going again. Do not say something is done if it is not."
                    .to_owned(),
            };
            (warning.min(LAST), text)
        }
        None if steps >= LOOK_UP => (
            0,
            "you have taken many steps. Look back at what the person asked. If it is done, answer now. If not, go on by the shortest way, and drop \
             work they did not ask for. If the last steps brought nothing new, change your approach. There is no step limit."
                .to_owned(),
        ),
        None => return None,
    };
    let marker = format!("{NOTE}:{}", messages.len());
    let content = format!("[Automatic note, not from the person: {text}]");
    let body = json!({"role": "user", "content": content, "tara_auto": NOTE, "tara_once": marker, "tara_warning": warning});
    Some((marker, body))
}

/// Told to stop and answer. A later note of another kind (a picture still to be saved) gives it its tools back.
pub fn finishing(messages: &[Value]) -> bool {
    let newest = messages
        .iter()
        .rev()
        .find(|message| message["tara_auto"] == NOTE || message["tara_auto"] == crate::store::DRAFT_NOTE);
    newest.is_some_and(|message| message["tara_warning"].as_u64() == Some(LAST))
}

/// Told to answer, and still only calling tools.
pub fn deaf(messages: &[Value]) -> bool {
    finishing(messages) && newest(messages).is_some_and(|(at, _)| messages[at..].iter().filter(|message| is_step(message)).count() >= DEAF)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(messages: &mut Vec<Value>, tool: &str, given: Value, answer: &str) {
        let id = format!("c{}", messages.len());
        messages.push(json!({"role": "assistant", "tool_calls": [{"id": id, "function": {"name": tool, "arguments": given.to_string()}}]}));
        messages.push(json!({"role": "tool", "tool_call_id": id, "content": answer}));
    }

    /// Takes the step again and again until a note comes, and gives back its warning and how many steps that took.
    fn until_told(messages: &mut Vec<Value>, tool: &str) -> (u64, usize) {
        for steps in 1..100 {
            step(messages, tool, json!({"q": 1}), "{\"state\":\"same\"}");
            if let Some((_, body)) = note(messages) {
                messages.push(body.clone());
                return (body["tara_warning"].as_u64().unwrap(), steps);
            }
        }
        panic!("never told");
    }

    #[test]
    fn a_loop_is_warned_twice_and_then_must_answer() {
        let mut messages = vec![json!({"role": "user", "content": "go"})];
        assert_eq!(until_told(&mut messages, "look"), (1, SAME));
        assert!(note(&messages).is_none(), "told once, not at every step");
        assert_eq!(until_told(&mut messages, "look"), (2, SAME));
        assert!(!finishing(&messages));
        assert_eq!(until_told(&mut messages, "look"), (3, SAME));
        assert!(finishing(&messages) && !deaf(&messages));
        for _ in 0..DEAF {
            step(&mut messages, "look", json!({}), REFUSED);
        }
        assert!(deaf(&messages) && note(&messages).is_none());
        messages.push(json!({"role": "user", "content": "x", "tara_auto": crate::store::DRAFT_NOTE}));
        assert!(!finishing(&messages), "a picture may still be saved");
    }

    #[test]
    fn good_work_wipes_the_slate_and_is_never_stopped() {
        let mut messages = vec![json!({"role": "user", "content": "go"})];
        until_told(&mut messages, "look");
        for n in 0..CLEAN {
            step(&mut messages, "write", json!({"n": n}), "{\"ok\":true}");
        }
        assert_eq!(until_told(&mut messages, "look").0, 1, "an old loop is forgotten");

        let mut messages = vec![json!({"role": "user", "content": "go"})];
        let mut told = Vec::new();
        for n in 0..500 {
            step(&mut messages, "write", json!({"n": n}), "{\"ok\":true}");
            if let Some((_, body)) = note(&messages) {
                told.push(body["tara_warning"].as_u64().unwrap());
                messages.push(body);
            }
        }
        assert_eq!(told, vec![0; 500 / LOOK_UP], "only asked to look up from the work");
    }

    #[test]
    fn two_steps_in_turn_and_one_error_for_everything_are_loops_too() {
        let mut messages = Vec::new();
        for _ in 0..SAME {
            step(&mut messages, "read", json!({}), "{\"a\":1}");
            step(&mut messages, "write", json!({}), "{\"b\":1}");
        }
        assert!(note(&messages).is_some());
        let mut messages = Vec::new();
        for n in 0..SAME_ERROR {
            assert!(note(&messages).is_none());
            step(&mut messages, "read", json!({"n": n}), "There is no such file.");
        }
        assert!(note(&messages).is_some());
        // A state that changes is not a loop.
        let mut messages = Vec::new();
        for n in 0..LOOK_UP - 1 {
            step(&mut messages, "job", json!({}), &format!("{{\"done\":{n}}}"));
        }
        assert!(note(&messages).is_none());
    }
}
