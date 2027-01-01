//! Progressive tool loading: a small pinned set is sent to the model, and the rest of the catalog is loaded for this chat
//! session with `load_tools` until `unload_tools` removes it. `load_tools` takes a whole kit (`Kit`: the tools of one job),
//! exact names, or words for what is needed, so the usual job costs one step; `search_tools` only looks.
//!
//! The loaded set is derived from the saved messages of this chat's main turns, never from process memory. A worker
//! that takes a turn over after a crash therefore offers exactly the tools the session had already loaded, a later
//! reply in the same chat keeps them, and a new chat starts with only the pinned set again. Loading only chooses which
//! definitions are sent; approval rules (`ask_first`) and account/environment availability are still enforced when a
//! tool is offered and when it runs.
use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};

use crate::{Kit, ToolSpec};

pub const SEARCH: &str = "search_tools";
pub const LOAD: &str = "load_tools";
pub const UNLOAD: &str = "unload_tools";
/// Most tools a chat session may load beyond the pinned set. Keeps a model from turning progressive loading back into
/// a giant flat list one search at a time. Room for the largest kits that work together (code and sandbox, 33 tools) and
/// another beside them: at 32 the two pushed each other out and a website took 23 loading steps (2027-01-01).
pub const MAX_LOADED: usize = 48;
pub const MAX_LOAD_PER_CALL: usize = 8;
const MAX_KITS_PER_CALL: usize = 3;
const SEARCH_DEFAULT: usize = 6;
const SEARCH_MOST: usize = 10;
const CARD_CHARS: usize = 180;
/// A kit up to this size comes whole when `need` finds one of its tools; of a larger one only what matches.
const WHOLE_KIT: usize = 13;
/// Searches in a row, with nothing done between them, after which Tara is told to stop looking.
const ENOUGH_SEARCHES: usize = 2;
const MAX_QUERY_CHARS: usize = 200;

pub fn is_meta(name: &str) -> bool {
    matches!(name, SEARCH | LOAD | UNLOAD)
}

/// The three meta-tools, as the model is offered them.
pub fn tools(kits: &[Kit]) -> Vec<Value> {
    let spec = |name: &str, description: &str, parameters: Value| json!({"type": "function", "function": {"name": name, "description": description, "parameters": parameters}});
    let mut how = "Get tools that are not in your list yet, in one step and without searching first. They are ready on your next step and stay for the \
                   rest of this chat session; each keeps its own approval rules. Give any of: `kits` (whole sets, everything one job takes; give two or \
                   three together when the job needs them), `names` (exact tool names you know), `need` (a few English words for what you want to do, when \
                   no kit fits: the best tools for it are found and loaded). If it answers that nothing does it, believe it and do not try other words."
        .to_owned();
    if !kits.is_empty() {
        let list: Vec<String> = kits.iter().map(|kit| format!("{} ({})", kit.name, kit.about)).collect();
        how.push_str(&format!(" Kits: {}.", list.join("; ")));
    }
    let mut properties = json!({
        "names": {
            "type": "array",
            "maxItems": MAX_LOAD_PER_CALL,
            "items": {"type": "string", "minLength": 1, "maxLength": 64},
            "description": "Exact tool names.",
        },
        "need": {"type": "string", "maxLength": MAX_QUERY_CHARS, "description": "What you want to do, in a few English words."},
    });
    if !kits.is_empty() {
        let names: Vec<&str> = kits.iter().map(|kit| kit.name).collect();
        properties["kits"] = json!({"type": "array", "maxItems": MAX_KITS_PER_CALL, "items": {"type": "string", "enum": names}});
    }
    vec![
        spec(
            SEARCH,
            "Look through Tara's tool catalog without loading anything, only to see what exists (for example when the person asks what you can do). \
             To use a tool call load_tools instead: it finds and loads in one step.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "minLength": 1, "maxLength": MAX_QUERY_CHARS, "description": "What the tool should do, in a few English words."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": SEARCH_MOST, "description": "Most matches to return. Default 6."},
                },
                "required": ["query"],
                "additionalProperties": false,
            }),
        ),
        spec(LOAD, &how, json!({"type": "object", "properties": properties, "additionalProperties": false})),
        spec(
            UNLOAD,
            "Remove tools from this chat session's offered set when you no longer need them, freeing room and context \
             for others. Pass exact names you loaded earlier. Tools that are always available (pinned) cannot be \
             unloaded. Unloaded tools are no longer offered; if you need one again later, load it again.",
            json!({
                "type": "object",
                "properties": {
                    "names": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": MAX_LOAD_PER_CALL,
                        "items": {"type": "string", "minLength": 1, "maxLength": 64},
                        "description": "Exact tool names you loaded earlier in this chat session.",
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

/// Pinned names that are actually in the current catalog and allowed in this chat.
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

/// Words that say nothing about which tool is meant.
const EMPTY_WORDS: &[&str] = &[
    "the",
    "an",
    "to",
    "of",
    "in",
    "on",
    "at",
    "for",
    "from",
    "with",
    "and",
    "or",
    "my",
    "me",
    "is",
    "it",
    "its",
    "this",
    "that",
    "your",
    "you",
    "what",
    "how",
    "do",
    "does",
    "can",
    "please",
    "want",
    "need",
    "use",
    "using",
    "tool",
    "tools",
    "new",
    "into",
    "one",
    "some",
    "another",
    "their",
    "them",
    "be",
    "by",
    "as",
    "will",
    "are",
    "available",
    "person",
    "tara",
    "make",
    "get",
];

/// What is done, not what it is done to: many kits have such a tool, so these count for half.
const COMMON_ACTIONS: &[&str] = &[
    "add", "create", "start", "stop", "open", "close", "list", "show", "see", "read", "write", "save", "find", "search", "delete", "remove", "update",
    "change", "edit", "run", "set", "put", "give", "send", "look",
];

/// A word without its common endings, so "files" is "file" and "editing" is "edit".
fn stem(word: &str) -> String {
    if !word.is_ascii() {
        return word.to_owned();
    }
    for ending in ["ing", "ed", "es", "s", "e"] {
        if let Some(root) = word.strip_suffix(ending)
            && root.len() >= 3
        {
            return root.to_owned();
        }
    }
    word.to_owned()
}

fn stems(text: &str) -> Vec<String> {
    words(&text.to_lowercase()).iter().map(|word| stem(word)).collect()
}

/// What each tool says about itself, and how rare each word is over the whole catalog: a word every tool uses counts for
/// little, so "file" does not drown "trim".
struct Finder<'a> {
    tools: Vec<Card<'a>>,
    seen_in: HashMap<String, usize>,
    kits: &'a [Kit],
}

struct Card<'a> {
    tool: &'a ToolSpec,
    name: Vec<String>,
    /// The kit's own words, and its place in the kit: the main tool of a job is first.
    kit: HashSet<String>,
    at: Option<(usize, usize)>,
    /// The first sentence or two say what a tool is for; the rest of a long guide mentions everything.
    head: HashSet<String>,
    rest: HashSet<String>,
}

const HEAD_CHARS: usize = 220;
/// How much of what was asked for the best tool must account for, or nothing does it. Less when two or more of the words name
/// the tool or its kit: a long request says more than any one tool answers.
const ENOUGH: f32 = 0.5;
const ENOUGH_NAMED_TWICE: f32 = 0.2;
/// A word no tool has says little about how much is missing.
const MOST_WEIGHT: f32 = 4.0;

impl<'a> Finder<'a> {
    fn new(catalog: &'a [ToolSpec], kits: &'a [Kit], allow_ask: bool) -> Self {
        let mut seen_in: HashMap<String, usize> = HashMap::new();
        let mut tools = Vec::new();
        for tool in catalog.iter().filter(|tool| available(tool, allow_ask)) {
            let at = kits
                .iter()
                .enumerate()
                .find_map(|(kit, of)| of.names.iter().position(|name| *name == tool.name).map(|at| (kit, at)));
            let mut kit: HashSet<String> = stems(&tool.area).into_iter().collect();
            if let Some((of, _)) = at {
                kit.extend(kits[of].words.iter().chain(&[kits[of].name]).flat_map(|word| stems(word)));
            }
            let head: String = tool.description.chars().take(HEAD_CHARS).collect();
            let card = Card {
                tool,
                name: stems(&tool.name),
                kit,
                at,
                head: stems(&head).into_iter().collect(),
                rest: stems(&tool.description).into_iter().collect(),
            };
            let all: HashSet<&String> = card.name.iter().chain(&card.kit).chain(&card.head).collect();
            for word in all {
                *seen_in.entry(word.clone()).or_default() += 1;
            }
            tools.push(card);
        }
        Self { tools, seen_in, kits }
    }

    fn weight(&self, word: &str) -> f32 {
        let all = self.tools.len() as f32 + 1.0;
        let rare = ((all / (self.seen_in.get(word).copied().unwrap_or(0) as f32 + 1.0)).ln() + 0.3).min(MOST_WEIGHT);
        if COMMON_ACTIONS.iter().any(|action| stem(action) == word) {
            rare / 2.0
        } else {
            rare
        }
    }

    /// The tools that do what `query` says, best first; empty when nothing really does.
    fn find(&self, query: &str) -> Vec<(&'a ToolSpec, f32)> {
        let query = query.trim().to_lowercase();
        let asked: Vec<String> = words(&query);
        let mut content: Vec<(String, String)> = Vec::new();
        for word in asked.iter().filter(|word| word.is_ascii() && !EMPTY_WORDS.contains(&word.as_str())) {
            let root = stem(word);
            if !content.iter().any(|(_, seen)| *seen == root) {
                content.push((word.clone(), root));
            }
        }
        // Burmese and Thai are written without spaces between words, so a kit's word is looked for anywhere.
        let spoken: Vec<f32> = self
            .kits
            .iter()
            .map(|kit| kit.words.iter().filter(|word| !word.is_ascii() && query.contains(**word)).count() as f32)
            .collect();
        let total: f32 = content.iter().map(|(_, root)| self.weight(root)).sum();
        let mut found: Vec<(&ToolSpec, f32)> = Vec::new();
        for card in &self.tools {
            // An exact name is the tool.
            let named = asked.join("_") == card.tool.name || query.split(|c: char| !(c.is_alphanumeric() || c == '_')).any(|part| part == card.tool.name);
            let (mut score, mut covered, mut strong) = (0.0, 0.0, 0);
            for (word, root) in &content {
                let weight = self.weight(root);
                let begins = |own: &String| own.len() >= 4 && word.len() >= 4 && (own.starts_with(root.as_str()) || word.starts_with(own.as_str()));
                let (points, cover): (f32, f32) = if card.name.contains(root) {
                    (if card.kit.contains(root) { 3.4 } else { 3.0 }, 1.0)
                } else if card.kit.contains(root) {
                    (2.0, 1.0)
                } else if card.name.iter().any(begins) {
                    (1.6, 0.8)
                } else if card.head.contains(root) {
                    (1.2, 0.7)
                } else if card.rest.contains(root) {
                    (0.3, 0.15)
                } else {
                    (0.0, 0.0)
                };
                score += points * weight;
                covered += cover * weight;
                if points >= 1.6 {
                    strong += 1;
                }
            }
            let spoken = card.at.map_or(0.0, |(kit, _)| spoken[kit]);
            score += spoken * 12.0;
            if named {
                score += 100.0;
            }
            let enough = named || spoken > 0.0 || (strong > 0 && covered >= total * if strong > 1 { ENOUGH_NAMED_TWICE } else { ENOUGH });
            if score > 0.0 && enough {
                // Between equals, the main tool of its kit.
                found.push((card.tool, score - card.at.map_or(0.5, |(_, at)| 0.05 * at.min(10) as f32)));
            }
        }
        found.sort_by(|(a, a_score), (b, b_score)| b_score.total_cmp(a_score).then_with(|| a.name.cmp(&b.name)));
        found
    }

    /// The tools to load for `need`: the whole kit of the best one, with the few others that fit nearly as well.
    fn for_need(&self, need: &str) -> Vec<String> {
        let found = self.find(need);
        let Some((best, top)) = found.first() else { return Vec::new() };
        let kit = self
            .kits
            .iter()
            .find(|kit| kit.names.contains(&best.name))
            .filter(|kit| kit.names.len() <= WHOLE_KIT);
        let mut names = kit.map(|kit| kit.names.clone()).unwrap_or_default();
        let others = if names.is_empty() { MAX_LOAD_PER_CALL } else { 3 };
        for (tool, _) in found.iter().filter(|(_, score)| *score >= top * 0.6).take(others) {
            if !names.contains(&tool.name) {
                names.push(tool.name.clone());
            }
        }
        names
    }
}

/// What a `load_tools` call asks for besides `names`: the tools of its kits, then those found for its `need`. The same
/// call gives the same tools every time it is replayed, as long as the catalog is the same.
fn asked_wide(arguments: &Value, catalog: &[ToolSpec], kits: &[Kit], allow_ask: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let named = arguments["kits"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .take(MAX_KITS_PER_CALL);
    for name in named {
        if let Some(kit) = kits.iter().find(|kit| kit.name == name.trim()) {
            out.extend(kit.names.iter().cloned());
        }
    }
    if let Some(need) = need(arguments) {
        out.extend(Finder::new(catalog, kits, allow_ask).for_need(need));
    }
    let mut seen = HashSet::new();
    out.retain(|name| seen.insert(name.clone()));
    out
}

fn need(arguments: &Value) -> Option<&str> {
    arguments["need"]
        .as_str()
        .map(str::trim)
        .filter(|need| !need.is_empty() && need.chars().count() <= MAX_QUERY_CHARS)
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
    /// Loaded longest ago and taken away to make room for a kit.
    pub dropped: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UnloadOutcome {
    pub unloaded: Vec<String>,
    pub not_loaded: Vec<String>,
    pub skipped: Vec<(String, String)>,
}

#[derive(Default)]
struct Simulation {
    loaded: Vec<String>,
    used: Used,
    load_outcomes: HashMap<String, LoadOutcome>,
    unload_outcomes: HashMap<String, UnloadOutcome>,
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
                "This tool needs the person's approval and cannot be asked for in this chat.".into(),
            ));
            continue;
        }
        if loaded.len() >= MAX_LOADED {
            out.skipped.push((
                name.to_owned(),
                format!("This chat has reached its limit of {MAX_LOADED} loaded tools. Unload tools you no longer need first."),
            ));
            continue;
        }
        loaded.push(name.to_owned());
        out.loaded.push(name.to_owned());
    }
    out
}

/// When each tool was last called or loaded, as a place in the session.
type Used = HashMap<String, usize>;

/// Loads a kit, or what was found for a need. When the chat is at its limit, what was used longest ago makes room: a
/// job that has moved on should not be stopped by the last one's tools, and the tools at work are never taken.
fn apply_wide(loaded: &mut Vec<String>, used: &Used, catalog: &[ToolSpec], pinned: &HashSet<String>, allow_ask: bool, names: &[String], out: &mut LoadOutcome) {
    for name in names {
        if pinned.contains(name) || loaded.contains(name) {
            if !out.already.contains(name) && !out.loaded.contains(name) {
                out.already.push(name.clone());
            }
            continue;
        }
        // A tool this server or this chat does not have is left out without a word.
        if !catalog.iter().any(|tool| tool.name == *name && available(tool, allow_ask)) {
            continue;
        }
        if loaded.len() >= MAX_LOADED {
            let free = loaded.iter().enumerate().filter(|(_, old)| !names.contains(old) && !out.loaded.contains(old));
            // The first of equals, so the one loaded earliest.
            let Some((oldest, _)) = free.min_by_key(|(_, old)| used.get(*old).copied().unwrap_or(0)) else {
                out.skipped
                    .push((name.clone(), format!("This chat has reached its limit of {MAX_LOADED} loaded tools.")));
                continue;
            };
            out.dropped.push(loaded.remove(oldest));
        }
        loaded.push(name.clone());
        out.loaded.push(name.clone());
    }
}

fn load(
    loaded: &mut Vec<String>,
    used: &Used,
    catalog: &[ToolSpec],
    kits: &[Kit],
    pinned: &HashSet<String>,
    allow_ask: bool,
    arguments: &Value,
) -> LoadOutcome {
    let names = arguments["names"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let mut out = apply_load(loaded, catalog, pinned, allow_ask, names);
    apply_wide(
        loaded,
        used,
        catalog,
        pinned,
        allow_ask,
        &asked_wide(arguments, catalog, kits, allow_ask),
        &mut out,
    );
    out
}

fn apply_unload(loaded: &mut Vec<String>, catalog: &[ToolSpec], pinned: &HashSet<String>, names: &[Value]) -> UnloadOutcome {
    let mut out = UnloadOutcome::default();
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
            out.not_loaded.push(name.to_owned());
            continue;
        }
        if pinned.contains(name) {
            out.skipped
                .push((name.to_owned(), "This tool is always available and cannot be unloaded.".into()));
            continue;
        }
        if !catalog.iter().any(|tool| tool.name == name) {
            out.skipped.push((name.to_owned(), "No such tool.".into()));
            continue;
        }
        let Some(at) = loaded.iter().position(|tool| tool == name) else {
            out.not_loaded.push(name.to_owned());
            continue;
        };
        loaded.remove(at);
        out.unloaded.push(name.to_owned());
    }
    out
}

fn simulate(messages: &[Value], catalog: &[ToolSpec], kits: &[Kit], pinned: &[String], allow_ask: bool) -> Simulation {
    let pinned: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let mut state = Simulation::default();
    for (at, message) in messages.iter().enumerate() {
        let Some(calls) = message["tool_calls"].as_array() else { continue };
        for call in calls {
            let name = call.pointer("/function/name").and_then(Value::as_str).unwrap_or("");
            if name != LOAD && name != UNLOAD {
                state.used.insert(name.to_owned(), at + 1);
                continue;
            }
            let id = call["id"].as_str().unwrap_or("").to_owned();
            let arguments = call.pointer("/function/arguments").and_then(Value::as_str).unwrap_or("{}");
            let arguments: Value = serde_json::from_str(arguments).unwrap_or(Value::Null);
            let names = arguments["names"].as_array().map(Vec::as_slice).unwrap_or(&[]);
            if name == LOAD {
                let outcome = load(&mut state.loaded, &state.used, catalog, kits, &pinned, allow_ask, &arguments);
                for name in &outcome.loaded {
                    state.used.insert(name.clone(), at + 1);
                }
                state.load_outcomes.insert(id, outcome);
            } else {
                let outcome = apply_unload(&mut state.loaded, catalog, &pinned, names);
                state.unload_outcomes.insert(id, outcome);
            }
        }
    }
    state
}

/// Whether the person's words call for a group: one of its words begins a word of theirs, or, for a script written
/// without spaces, is anywhere in the text.
pub fn calls_for(text: &str, group: &[&str]) -> bool {
    let text = text.to_lowercase();
    let said = words(&text);
    group.iter().any(|word| {
        if word.is_ascii() {
            said.iter().any(|part| part.starts_with(word))
        } else {
            text.contains(word)
        }
    })
}

/// Whether this chat ever asked `load_tools` for one of `names`, by name, by kit or by need. Unloading does not undo it:
/// the offered tools would change back and forth.
pub fn ever_loaded(messages: &[Value], names: &[String], catalog: &[ToolSpec], kits: &[Kit]) -> bool {
    messages
        .iter()
        .flat_map(|message| message["tool_calls"].as_array().into_iter().flatten())
        .filter(|call| call["function"]["name"] == LOAD)
        .filter_map(|call| serde_json::from_str::<Value>(call["function"]["arguments"].as_str()?).ok())
        .any(|arguments| {
            let by_name = arguments["names"].as_array().into_iter().flatten().filter_map(Value::as_str);
            by_name.map(str::to_owned).any(|name| names.contains(&name)) || asked_wide(&arguments, catalog, kits, true).iter().any(|name| names.contains(name))
        })
}

/// How many times in a row, up to and with this step, Tara only searched.
fn searches_in_a_row(messages: &[Value]) -> usize {
    messages
        .iter()
        .rev()
        .take_while(|message| {
            message["tool_calls"]
                .as_array()
                .is_some_and(|calls| !calls.is_empty() && calls.iter().all(|call| call["function"]["name"] == SEARCH))
        })
        .count()
}

/// The tools loaded by `load_tools`/`unload_tools` calls saved in this chat session's messages, in load order.
pub fn loaded_from_messages(messages: &[Value], catalog: &[ToolSpec], kits: &[Kit], pinned: &[String], allow_ask: bool) -> Vec<String> {
    simulate(messages, catalog, kits, pinned, allow_ask).loaded
}

const NOTHING: &str = "Nothing in the catalog does this. Do not try other words. Do it another way with tools you have (a sandbox runs any program, \
web_search reads the web), or tell the person plainly that you cannot do it yet.";

/// Runs `search_tools`: ranks the available catalog and returns compact cards, never full schemas.
pub fn search_result(catalog: &[ToolSpec], kits: &[Kit], pinned: &[String], messages: &[Value], arguments: &Value, allow_ask: bool) -> Result<Value, String> {
    let query = arguments["query"]
        .as_str()
        .map(str::trim)
        .filter(|query| !query.is_empty())
        .ok_or("Say what kind of tool you need.")?;
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(format!("Keep the search to {MAX_QUERY_CHARS} characters."));
    }
    let limit = arguments["limit"].as_u64().unwrap_or(SEARCH_DEFAULT as u64).clamp(1, SEARCH_MOST as u64) as usize;
    let loaded = loaded_from_messages(messages, catalog, kits, pinned, allow_ask);
    let pinned_set: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let matches: Vec<Value> = Finder::new(catalog, kits, allow_ask)
        .find(query)
        .into_iter()
        .take(limit)
        .map(|(tool, _)| {
            json!({
                "name": tool.name,
                "kit": kits.iter().find(|kit| kit.names.contains(&tool.name)).map_or(tool.area.as_str(), |kit| kit.name),
                "description": cut(&tool.description, CARD_CHARS),
                "askFirst": tool.ask_first,
                "loaded": pinned_set.contains(&tool.name) || loaded.iter().any(|name| name == &tool.name),
            })
        })
        .collect();
    let note = if matches.is_empty() {
        if query.is_ascii() {
            NOTHING
        } else {
            "Nothing matched. Say it once more in English words."
        }
    } else if searches_in_a_row(messages) > ENOUGH_SEARCHES {
        "You have searched enough. If none of these does it, no tool does: do it another way or say so plainly. Do not search again."
    } else {
        "To use one, call load_tools with its kit (everything for that job) or its exact name. Do not search again for the same thing."
    };
    Ok(json!({"query": query, "matches": matches, "note": note}))
}

/// Runs `load_tools`: validates the names, applies the session's load limit, and reports exactly what the worker will
/// offer on the next step. The same simulation is used by the worker to decide which tools to send.
pub fn load_result(
    catalog: &[ToolSpec],
    kits: &[Kit],
    pinned: &[String],
    messages: &[Value],
    call_id: &str,
    arguments: &Value,
    allow_ask: bool,
) -> Result<Value, String> {
    let given = |key: &str| arguments[key].as_array().is_some_and(|list| !list.is_empty());
    if !given("names") && !given("kits") && need(arguments).is_none() {
        return Err("Say what to load: `kits`, exact `names`, or a short `need`.".into());
    }
    let unknown: Vec<&str> = arguments["kits"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|name| !kits.iter().any(|kit| kit.name == name.trim()))
        .collect();
    let pinned_set: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let mut simulation = simulate(messages, catalog, kits, pinned, allow_ask);
    let (outcome, active) = match simulation.load_outcomes.remove(call_id) {
        Some(outcome) => (outcome, simulation.loaded.len()),
        None => {
            let mut loaded = simulation.loaded.clone();
            let outcome = load(&mut loaded, &simulation.used, catalog, kits, &pinned_set, allow_ask, arguments);
            (outcome, loaded.len())
        }
    };
    if outcome.loaded.is_empty() && outcome.already.is_empty() && outcome.skipped.is_empty() {
        return Err(match (unknown.is_empty(), need(arguments)) {
            (false, _) => format!(
                "There is no kit called {}. Pick from the list in this tool, or say what you `need`.",
                unknown.join(", ")
            ),
            (true, Some(need)) if !need.is_ascii() => "Nothing matched. Say the need once more in English words.".into(),
            _ => NOTHING.into(),
        });
    }
    let note = if outcome.loaded.is_empty() && !outcome.already.is_empty() {
        "Nothing was loaded: you had all of these already and they stay for the whole chat. This step was wasted. Never call load_tools before a tool that is in your list; call the tool itself."
    } else {
        "Ready on your next step, and they stay for the whole chat. Start the work now, and call everything that does not depend on another answer together in that one step. Tools in `dropped` made room and can be loaded again."
    };
    Ok(json!({
        "loaded": outcome.loaded,
        "alreadyAvailable": outcome.already,
        "skipped": outcome.skipped.iter().map(|(name, why)| json!({"name": name, "why": why})).collect::<Vec<_>>(),
        "dropped": outcome.dropped,
        "loadedCount": active,
        "limit": MAX_LOADED,
        "note": note,
    }))
}

/// Runs `unload_tools`: removes session-loaded tools and reports what the worker will offer on the next step.
pub fn unload_result(
    catalog: &[ToolSpec],
    kits: &[Kit],
    pinned: &[String],
    messages: &[Value],
    call_id: &str,
    arguments: &Value,
    allow_ask: bool,
) -> Result<Value, String> {
    let names = arguments["names"].as_array().ok_or("Give a list of tool names you loaded earlier.")?;
    if names.is_empty() {
        return Err("Give at least one tool name.".into());
    }
    let pinned_set: HashSet<String> = pinned_available(catalog, pinned, allow_ask).into_iter().collect();
    let mut simulation = simulate(messages, catalog, kits, pinned, allow_ask);
    let (outcome, active) = match simulation.unload_outcomes.remove(call_id) {
        Some(outcome) => {
            let active = simulation.loaded.len();
            (outcome, active)
        }
        None => {
            let mut loaded = simulation.loaded.clone();
            let outcome = apply_unload(&mut loaded, catalog, &pinned_set, names);
            (outcome, loaded.len())
        }
    };
    Ok(json!({
        "unloaded": outcome.unloaded,
        "notLoaded": outcome.not_loaded,
        "skipped": outcome.skipped.iter().map(|(name, why)| json!({"name": name, "why": why})).collect::<Vec<_>>(),
        "loadedCount": active,
        "limit": MAX_LOADED,
        "note": "Unloaded tools are no longer offered. If you need one again, load it again with load_tools. Always-available (pinned) tools cannot be unloaded.",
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

    fn unload_call(id: &str, names: &[&str]) -> Value {
        json!({
            "role": "assistant",
            "content": "",
            "tool_calls": [{
                "id": id,
                "type": "function",
                "function": {"name": UNLOAD, "arguments": json!({"names": names}).to_string()},
            }],
        })
    }

    #[test]
    fn search_finds_by_name_area_and_description() {
        let catalog = catalog();
        let pinned = vec!["open_app".to_string()];
        let result = search_result(&catalog, &[], &pinned, &[], &json!({"query": "send an email"}), true).unwrap();
        let matches = result["matches"].as_array().unwrap();
        assert_eq!(matches[0]["name"], "email_send");
        assert_eq!(matches[0]["kit"], "platform.email");
        assert!(matches.iter().any(|m| m["name"] == "email_list"));

        let result = search_result(&catalog, &[], &pinned, &[], &json!({"query": "calendar"}), true).unwrap();
        assert_eq!(result["matches"][0]["name"], "calendar_create_event");

        let result = search_result(&catalog, &[], &pinned, &[], &json!({"query": "open_app"}), true).unwrap();
        assert_eq!(result["matches"][0]["name"], "open_app");
        assert_eq!(result["matches"][0]["loaded"], true);
    }

    #[test]
    fn search_hides_ask_first_tools_when_asking_is_impossible() {
        let catalog = catalog();
        let result = search_result(&catalog, &[], &[], &[], &json!({"query": "email"}), false).unwrap();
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
        let loaded = loaded_from_messages(&messages, &catalog, &[], &pinned, false);
        assert_eq!(loaded, vec!["list_notes"]);

        let result = load_result(
            &catalog,
            &[],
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
    fn load_never_exceeds_the_session_limit() {
        let catalog: Vec<ToolSpec> = (0..70).map(|n| spec(&format!("tool_{n}"), "test", "A test tool.", false)).collect();
        let names: Vec<Value> = (0..70).map(|n| json!(format!("tool_{n}"))).collect();
        let mut messages: Vec<Value> = (0..7).map(|call| load_call(&format!("call_{call}"), &[])).collect();
        for (call, message) in messages.iter_mut().enumerate() {
            message["tool_calls"][0]["function"]["arguments"] = json!(json!({"names": &names[call * 10..(call + 1) * 10]}).to_string());
        }
        let loaded = loaded_from_messages(&messages, &catalog, &[], &[], true);
        assert_eq!(loaded.len(), MAX_LOADED);
        assert_eq!(loaded[0], "tool_0");
        assert_eq!(loaded[MAX_LOADED - 1], "tool_57");
    }

    #[test]
    fn unload_removes_a_loaded_tool_and_it_can_be_loaded_again() {
        let catalog = catalog();
        let pinned = vec!["open_app".to_string()];
        let messages = vec![
            load_call("call_1", &["list_notes", "email_list"]),
            unload_call("call_2", &["list_notes", "open_app", "market_prices", "missing"]),
        ];
        assert_eq!(loaded_from_messages(&messages, &catalog, &[], &pinned, false), vec!["email_list"]);
        let result = unload_result(
            &catalog,
            &[],
            &pinned,
            &messages,
            "call_2",
            &json!({"names": ["list_notes", "open_app", "market_prices", "missing"]}),
            false,
        )
        .unwrap();
        assert_eq!(result["unloaded"], json!(["list_notes"]));
        assert_eq!(result["notLoaded"], json!(["market_prices"]));
        assert_eq!(result["skipped"].as_array().unwrap().len(), 2);

        let mut again = messages.clone();
        again.push(load_call("call_3", &["list_notes"]));
        assert_eq!(loaded_from_messages(&again, &catalog, &[], &pinned, false), vec!["email_list", "list_notes"]);
        let search = search_result(&catalog, &[], &pinned, &again, &json!({"query": "list notes"}), false).unwrap();
        let card = search["matches"].as_array().unwrap().iter().find(|m| m["name"] == "list_notes").unwrap();
        assert_eq!(card["loaded"], true);
        let search = search_result(&catalog, &[], &pinned, &messages[..1], &json!({"query": "list notes"}), false).unwrap();
        let card = search["matches"].as_array().unwrap().iter().find(|m| m["name"] == "list_notes").unwrap();
        assert_eq!(card["loaded"], true);
    }

    #[test]
    fn unloading_frees_a_slot_for_another_tool() {
        let catalog: Vec<ToolSpec> = (0..MAX_LOADED + 2).map(|n| spec(&format!("tool_{n}"), "test", "A test tool.", false)).collect();
        let all: Vec<Value> = (0..MAX_LOADED + 2).map(|n| json!(format!("tool_{n}"))).collect();
        let mut messages: Vec<Value> = all
            .chunks(MAX_LOAD_PER_CALL)
            .enumerate()
            .map(|(index, chunk)| {
                let mut message = load_call(&format!("load_{index}"), &[]);
                message["tool_calls"][0]["function"]["arguments"] = json!(json!({"names": chunk}).to_string());
                message
            })
            .collect();
        assert_eq!(loaded_from_messages(&messages, &catalog, &[], &[], true).len(), MAX_LOADED);
        messages.push(unload_call("unload_one", &["tool_0"]));
        assert_eq!(loaded_from_messages(&messages, &catalog, &[], &[], true).len(), MAX_LOADED - 1);
        let next = format!("tool_{}", MAX_LOADED + 1);
        messages.push(load_call("load_next", &[next.as_str()]));
        let loaded = loaded_from_messages(&messages, &catalog, &[], &[], true);
        assert_eq!(loaded.len(), MAX_LOADED);
        assert!(loaded.contains(&next));
        assert!(!loaded.iter().any(|name| name == "tool_0"));
    }

    fn kits() -> Vec<Kit> {
        let kit = |name, names: &[&str], words, ready| Kit {
            name,
            about: "test",
            names: names.iter().map(|name| (*name).to_owned()).collect(),
            words,
            ready,
            guide: "",
        };
        vec![
            kit("mail", &["email_send", "email_list"], &["letter", "อีเมล"], &["email"]),
            kit("calendar", &["calendar_create_event"], &["remind"], &["calendar"]),
        ]
    }

    fn call_with(id: &str, name: &str, arguments: Value) -> Value {
        json!({"role": "assistant", "content": "", "tool_calls": [{"id": id, "type": "function", "function": {"name": name, "arguments": arguments.to_string()}}]})
    }

    #[test]
    fn one_call_loads_a_whole_kit_by_name_or_by_need_in_any_language() {
        let (catalog, kits) = (catalog(), kits());
        for asked in [json!({"kits": ["mail"]}), json!({"need": "write a letter"}), json!({"need": "ส่งอีเมล"})] {
            let result = load_result(&catalog, &kits, &[], &[], "x", &asked, true).unwrap();
            assert_eq!(result["loaded"], json!(["email_send", "email_list"]), "{asked}");
            // The next step offers what the answer said.
            let messages = [call_with("x", LOAD, asked)];
            assert_eq!(loaded_from_messages(&messages, &catalog, &kits, &[], true), ["email_send", "email_list"]);
            assert!(ever_loaded(&messages, &["email_list".into()], &catalog, &kits));
            assert!(!ever_loaded(&messages, &["market_prices".into()], &catalog, &kits));
        }
        // What needs a yes is not loaded where nobody can give one.
        let quiet = load_result(&catalog, &kits, &[], &[], "x", &json!({"kits": ["mail"]}), false).unwrap();
        assert_eq!(quiet["loaded"], json!(["email_list"]));
    }

    #[test]
    fn what_no_tool_does_is_said_and_searching_on_is_stopped() {
        let (catalog, kits) = (catalog(), kits());
        let none = load_result(&catalog, &kits, &[], &[], "x", &json!({"need": "order pizza delivery"}), true).unwrap_err();
        assert!(none.contains("Do not try other words"));
        assert!(
            load_result(&catalog, &kits, &[], &[], "x", &json!({"kits": ["pizza"]}), true)
                .unwrap_err()
                .contains("no kit called pizza")
        );
        assert!(load_result(&catalog, &kits, &[], &[], "x", &json!({}), true).is_err());
        let look = |id: &str| call_with(id, SEARCH, json!({"query": "email"}));
        let note = |messages: &[Value]| search_result(&catalog, &kits, &[], messages, &json!({"query": "email"}), true).unwrap()["note"].to_string();
        assert!(!note(&[look("a"), look("b")]).contains("searched enough"));
        assert!(note(&[look("a"), look("b"), look("c")]).contains("searched enough"));
        assert!(!note(&[look("a"), look("b"), call_with("c", "email_list", json!({})), look("d")]).contains("searched enough"));
    }

    #[test]
    fn a_kit_makes_room_by_dropping_what_was_used_longest_ago() {
        let mut catalog: Vec<ToolSpec> = (0..MAX_LOADED).map(|n| spec(&format!("tool_{n}"), "test", "A test tool.", false)).collect();
        catalog.extend(self::catalog());
        let mut messages: Vec<Value> = (0..MAX_LOADED)
            .collect::<Vec<_>>()
            .chunks(MAX_LOAD_PER_CALL)
            .enumerate()
            .map(|(at, chunk)| {
                call_with(
                    &format!("l{at}"),
                    LOAD,
                    json!({"names": chunk.iter().map(|n| format!("tool_{n}")).collect::<Vec<_>>()}),
                )
            })
            .collect();
        // The first one loaded is the one at work.
        messages.push(call_with("work", "tool_0", json!({})));
        messages.push(call_with("kit", LOAD, json!({"kits": ["mail"]})));
        let result = load_result(&catalog, &kits(), &[], &messages, "kit", &json!({"kits": ["mail"]}), true).unwrap();
        assert_eq!(result["dropped"], json!(["tool_1", "tool_2"]));
        let again = load_result(&catalog, &kits(), &[], &messages, "more", &json!({"kits": ["mail"]}), true).unwrap();
        assert!(again["note"].as_str().unwrap().contains("call the tool itself"));
        let loaded = loaded_from_messages(&messages, &catalog, &kits(), &[], true);
        assert_eq!(loaded.len(), MAX_LOADED);
        assert_eq!(loaded[MAX_LOADED - 2..], ["email_send", "email_list"]);
    }
}
