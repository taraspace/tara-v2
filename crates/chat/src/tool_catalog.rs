//! Progressive tool loading: a small pinned set is sent to the model, and the rest of the catalog is found with
//! `search_tools` and loaded for the rest of this reply with `load_tools`.
//!
//! The loaded set is derived from the saved messages of the current turn, never from process memory. A worker that
//! takes a turn over after a crash therefore offers exactly the tools the model had already loaded, and a later turn
//! starts with only the pinned set again. Loading only chooses which definitions are sent; approval rules (`ask_first`)
//! and account/environment availability are still enforced when a tool is offered and when it runs.
use std::collections::HashSet;

use serde_json::{Value, json};

use crate::ToolSpec;

pub const SEARCH: &str = "search_tools";
pub const LOAD: &str = "load_tools";
/// Most tools a reply may load beyond the pinned set. Keeps a model from turning progressive loading back into a
/// giant flat list one search at a time.
pub const MAX_LOADED: usize = 32;
pub const MAX_LOAD_PER_CALL: usize = 8;
const SEARCH_DEFAULT: usize = 6;
const SEARCH_MOST: usize = 10;
const CARD_CHARS: usize = 180;
const MAX_QUERY_CHARS: usize = 200;

pub fn is_meta(name: &str) -> bool {
    matches!(name, SEARCH | LOAD)
}

/// The two meta-tools, as the model is offered them.
pub fn tools() -> Vec<Value> {
    let spec = |name: &str, description: &str, parameters: Value| json!({"type": "function", "function": {"name": name, "description": description, "parameters": parameters}});
    vec![
        spec(
            SEARCH,
            "Search Tara's tool catalog for tools that can do a task. Use this when the capability you need is not \
             already in your tools: describe what you need in a few words (for example \"send an email\" or \"calendar \
             event\"). Returns compact cards with exact tool names and short descriptions; it does not load them. \
             Then call load_tools with the names you need.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "minLength": 1, "maxLength": MAX_QUERY_CHARS, "description": "What you need the tool to do."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": SEARCH_MOST, "description": "Most matches to return. Default 6."},
                },
                "required": ["query"],
                "additionalProperties": false,
            }),
        ),
        spec(
            LOAD,
            "Load the full definitions of tools found with search_tools into this reply. Pass exact names from the \
             search results. Loaded tools become available on your next step and stay available for the rest of this \
             reply. They keep their own approval rules. At most 32 tools may be loaded per reply.",
            json!({
                "type": "object",
                "properties": {
                    "names": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": MAX_LOAD_PER_CALL,
                        "items": {"type": "string", "minLength": 1, "maxLength": 64},
                        "description": "Exact tool names returned by search_tools.",
                    },
                },
                "required": ["names"],
                "additionalProperties": false,
            }),
        ),
    ]
}

fn words(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            current.extend(ch.to_lowercase());
        } else if !current.is_empty() {
            if current.chars().count() >= 2 {
                out.push(std::mem::take(&mut current));
            } else {
                current.clear();
            }
        }
    }
    if current.chars().count() >= 2 {
        out.push(current);
    }
    out
}

fn available(tool: &ToolSpec, allow_ask: bool) -> bool {
    !tool.ask_first || allow_ask
}

/// Pinned names that are actually in the current catalog and allowed in this reply.
pub fn pinned_available(catalog: &[ToolSpec], pinned: &[String], allow_ask: bool) -> Vec<String> {
    let mut out = Vec::new();
    for name in pinned {
        if out.iter().any(|seen| seen == name) {
            continue;
        }
        if catalog.iter().any(|tool| tool.name == *name && available(tool, allow_ask)) {
            out.push(name.clone());
        }
    }
    out
}

fn score(tool: &ToolSpec, query: &str, query_words: &[String]) -> i32 {
    let name = tool.name.to_lowercase();
    let area = tool.area.to_lowercase();
    let description = tool.description.to_lowercase();
    let mut score = 0;
    if name == query {
        score += 200;
    } else if name.starts_with(query) {
        score += 60;
    } else if name.contains(query) {
        score += 40;
    }
    if area == query {
        score += 80;
    } else if area.contains(query) {
        score += 30;
    }
    if description.contains(query) {
        score += 15;
    }
    let name_words = words(&name);
    let area_words = words(&area);
    let description_words = words(&description);
    for word in query_words {
        if name_words.iter().any(|part| part == word) {
            score += 30;
        } else if name_words.iter().any(|part| part.starts_with(word) || word.starts_with(part)) {
            score += 12;
        }
        if area_words.iter().any(|part| part == word) {
            score += 18;
        } else if area_words.iter().any(|part| part.contains(word)) {
            score += 8;
        }
        let hits = description_words.iter().filter(|part| *part == word).count();
        score += (hits.min(3) as i32) * 5;
        if description_words.iter().any(|part| part.starts_with(word) && part.len() > word.len()) {
            score += 2;
        }
    }
    score
}

fn cut(text: &str, most: usize) -> String {
    let mut out: String = text.chars().take(most).collect();
    if text.chars().count() > most {
        out.push('…');
    }
    out
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LoadOutcome {
    pub loaded: Vec<String>,
    pub already: Vec<String>,
    pub skipped: Vec<(String, String)>,
}

#[derive(Default)]
struct Simulation {
    loaded: Vec<String>,
    outcomes: std::collections::HashMap<String, LoadOutcome>,
}

fn apply_load(loaded: &mut Vec<String>, catalog: &[ToolSpec], pinned: &HashSet<String>, allow_ask: bool, names: &[Value]) -> LoadOutcome {
    let mut out = LoadOutcome::default();
    let mut seen = HashSet::new();
    for (index, value) in names.iter().enumerate() {
        let Some(raw) = value.as_str() else {
            out.skipped.push((value.to_string(), "A tool name must be text.".into()));
            continue;
        };
        let name = raw.trim();
        if name.is_empty() {
            continue;
        }
        if index >= MAX_LOAD_PER_CALL {
            out.skipped.push((name.to_owned(), format!("At most {MAX_LOAD_PER_CALL} names per call.")));
            continue;
        }
        if !seen.insert(name.to_owned()) {
            out.already.push(name.to_owned());
            continue;
        }
        if pinned.contains(name) || loaded.iter().any(|tool| tool == name) {
            out.already.push(name.to_owned());
            continue;
        }
        let Some(tool) = catalog.iter().find(|tool| tool.name == name) else {
            out.skipped.push((name.to_owned(), "No such tool.".into()));
            continue;
        };
        if !available(tool, allow_ask) {
            out.skipped.push((
                name.to_owned(),
                "This tool needs the person's approval and cannot be asked for in this reply.".into(),
            ));
            continue;
        }
        if loaded.len() >= MAX_LOADED {
            out.skipped
                .push((name.to_owned(), format!("This reply has reached its limit of {MAX_LOADED} loaded tools.")));
            continue;
        }
        loaded.push(name.to_owned());
        out.loaded.push(name.to_owned());
    }
    out
}

fn simulate(messages: &[Value], catalog: &[ToolSpec], pinned: &[String], allow_ask: bool) -> Simulation {
    let pinned: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let mut state = Simulation::default();
    for message in messages {
        let Some(calls) = message["tool_calls"].as_array() else { continue };
        for call in calls {
            if call.pointer("/function/name").and_then(Value::as_str) != Some(LOAD) {
                continue;
            }
            let id = call["id"].as_str().unwrap_or("").to_owned();
            let arguments = call.pointer("/function/arguments").and_then(Value::as_str).unwrap_or("{}");
            let arguments: Value = serde_json::from_str(arguments).unwrap_or(Value::Null);
            let names = arguments["names"].as_array().map(Vec::as_slice).unwrap_or(&[]);
            let outcome = apply_load(&mut state.loaded, catalog, &pinned, allow_ask, names);
            state.outcomes.insert(id, outcome);
        }
    }
    state
}

/// The tools loaded by `load_tools` calls saved in this turn's messages, in load order.
pub fn loaded_from_messages(messages: &[Value], catalog: &[ToolSpec], pinned: &[String], allow_ask: bool) -> Vec<String> {
    simulate(messages, catalog, pinned, allow_ask).loaded
}

/// Runs `search_tools`: ranks the available catalog and returns compact cards, never full schemas.
pub fn search_result(catalog: &[ToolSpec], pinned: &[String], messages: &[Value], arguments: &Value, allow_ask: bool) -> Result<Value, String> {
    let query = arguments["query"]
        .as_str()
        .map(str::trim)
        .filter(|query| !query.is_empty())
        .ok_or("Say what kind of tool you need.")?;
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(format!("Keep the search to {MAX_QUERY_CHARS} characters."));
    }
    let limit = arguments["limit"].as_u64().unwrap_or(SEARCH_DEFAULT as u64).clamp(1, SEARCH_MOST as u64) as usize;
    let query = query.to_lowercase();
    let query_words = words(&query);
    let loaded = loaded_from_messages(messages, catalog, pinned, allow_ask);
    let pinned_set: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let available_catalog: Vec<&ToolSpec> = catalog.iter().filter(|tool| available(tool, allow_ask)).collect();
    let mut ranked: Vec<(&ToolSpec, i32)> = available_catalog
        .iter()
        .filter_map(|tool| {
            let score = score(tool, &query, &query_words);
            (score > 0).then_some((*tool, score))
        })
        .collect();
    ranked.sort_by(|(a, a_score), (b, b_score)| b_score.cmp(a_score).then_with(|| a.name.cmp(&b.name)));
    let matches: Vec<Value> = ranked
        .into_iter()
        .take(limit)
        .map(|(tool, _)| {
            json!({
                "name": tool.name,
                "area": tool.area,
                "description": cut(&tool.description, CARD_CHARS),
                "askFirst": tool.ask_first,
                "loaded": pinned_set.contains(&tool.name) || loaded.iter().any(|name| name == &tool.name),
            })
        })
        .collect();
    let note = if matches.is_empty() {
        "No tools matched. Try a shorter or different word."
    } else {
        "Call load_tools with the exact names you need. Loaded tools are available on your next step."
    };
    Ok(json!({
        "query": query,
        "matches": matches,
        "catalogSize": available_catalog.len(),
        "note": note,
    }))
}

/// Runs `load_tools`: validates the names, applies the reply's load limit, and reports exactly what the worker will
/// offer on the next step. The same simulation is used by the worker to decide which tools to send.
pub fn load_result(catalog: &[ToolSpec], pinned: &[String], messages: &[Value], call_id: &str, arguments: &Value, allow_ask: bool) -> Result<Value, String> {
    let names = arguments["names"].as_array().ok_or("Give a list of tool names from search_tools.")?;
    if names.is_empty() {
        return Err("Give at least one tool name.".into());
    }
    let pinned_set: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let mut simulation = simulate(messages, catalog, pinned, allow_ask);
    let (outcome, active) = match simulation.outcomes.remove(call_id) {
        Some(outcome) => {
            let active = simulation.loaded.len();
            (outcome, active)
        }
        None => {
            let mut loaded = simulation.loaded.clone();
            let outcome = apply_load(&mut loaded, catalog, &pinned_set, allow_ask, names);
            (outcome, loaded.len())
        }
    };
    Ok(json!({
        "loaded": outcome.loaded,
        "alreadyAvailable": outcome.already,
        "skipped": outcome.skipped.iter().map(|(name, why)| json!({"name": name, "why": why})).collect::<Vec<_>>(),
        "loadedCount": active,
        "limit": MAX_LOADED,
        "note": "Loaded tools are available on your next step and stay available for the rest of this reply. Their approval rules are unchanged.",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(name: &str, area: &str, description: &str, ask_first: bool) -> ToolSpec {
        ToolSpec {
            name: name.into(),
            description: description.into(),
            input_schema: json!({"type": "object"}),
            repeatable: false,
            ask_first,
            area: area.into(),
        }
    }

    fn catalog() -> Vec<ToolSpec> {
        vec![
            spec("open_app", "screens", "Open an Orbit app on the person's screen.", false),
            spec("list_notes", "notes", "List the person's Markdown notes.", false),
            spec("email_send", "platform.email", "Send an email from the person's address.", true),
            spec("email_list", "platform.email", "List recent emails in the inbox.", false),
            spec("calendar_create_event", "calendar", "Create a calendar event and invite guests.", true),
            spec("market_prices", "markets", "Get current coin prices.", false),
        ]
    }

    fn load_call(id: &str, names: &[&str]) -> Value {
        json!({
            "role": "assistant",
            "content": "",
            "tool_calls": [{
                "id": id,
                "type": "function",
                "function": {"name": LOAD, "arguments": json!({"names": names}).to_string()},
            }],
        })
    }

    #[test]
    fn search_finds_by_name_area_and_description() {
        let catalog = catalog();
        let pinned = vec!["open_app".to_string()];
        let result = search_result(&catalog, &pinned, &[], &json!({"query": "send an email"}), true).unwrap();
        let matches = result["matches"].as_array().unwrap();
        assert_eq!(matches[0]["name"], "email_send");
        assert_eq!(matches[0]["area"], "platform.email");
        assert!(matches.iter().any(|m| m["name"] == "email_list"));

        let result = search_result(&catalog, &pinned, &[], &json!({"query": "calendar"}), true).unwrap();
        assert_eq!(result["matches"][0]["name"], "calendar_create_event");

        let result = search_result(&catalog, &pinned, &[], &json!({"query": "open_app"}), true).unwrap();
        assert_eq!(result["matches"][0]["name"], "open_app");
        assert_eq!(result["matches"][0]["loaded"], true);
    }

    #[test]
    fn search_hides_ask_first_tools_when_asking_is_impossible() {
        let catalog = catalog();
        let result = search_result(&catalog, &[], &[], &json!({"query": "email"}), false).unwrap();
        let names: Vec<&str> = result["matches"].as_array().unwrap().iter().filter_map(|m| m["name"].as_str()).collect();
        assert!(names.contains(&"email_list"));
        assert!(!names.contains(&"email_send"));
    }

    #[test]
    fn load_is_deterministic_capped_and_resumable_from_messages() {
        let catalog = catalog();
        let pinned = vec!["open_app".to_string()];
        let messages = vec![
            json!({"role": "user", "content": "help"}),
            load_call("call_1", &["list_notes", "email_send", "open_app", "missing"]),
            load_call("call_2", &["list_notes", "calendar_create_event"]),
        ];
        let loaded = loaded_from_messages(&messages, &catalog, &pinned, false);
        assert_eq!(loaded, vec!["list_notes"]);

        let result = load_result(
            &catalog,
            &pinned,
            &messages,
            "call_1",
            &json!({"names": ["list_notes", "email_send", "open_app", "missing"]}),
            false,
        )
        .unwrap();
        assert_eq!(result["loaded"], json!(["list_notes"]));
        assert_eq!(result["alreadyAvailable"], json!(["open_app"]));
        assert_eq!(result["skipped"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn load_never_exceeds_the_reply_limit() {
        let catalog: Vec<ToolSpec> = (0..40).map(|n| spec(&format!("tool_{n}"), "test", "A test tool.", false)).collect();
        let names: Vec<Value> = (0..40).map(|n| json!(format!("tool_{n}"))).collect();
        let mut messages: Vec<Value> = (0..4).map(|call| load_call(&format!("call_{call}"), &[])).collect();
        for (call, message) in messages.iter_mut().enumerate() {
            message["tool_calls"][0]["function"]["arguments"] = json!(json!({"names": &names[call * 10..(call + 1) * 10]}).to_string());
        }
        let loaded = loaded_from_messages(&messages, &catalog, &[], true);
        assert_eq!(loaded.len(), MAX_LOADED);
        assert_eq!(loaded[0], "tool_0");
        assert_eq!(loaded[MAX_LOADED - 1], "tool_37");
    }
}
