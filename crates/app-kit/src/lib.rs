//! The contract every Orbit app shares: a manifest, its actions, and the small helpers that keep both honest.
//!
//! An app's `app.json` is its manifest (`Manifest`). Its actions are `ActionSpec`s. `app-lint` and the template
//! tests check both, and the core will read them through this crate when the registry replaces the hand-kept lists.
//! Nothing here touches the database, credit, the gateway or a screen.
#![forbid(unsafe_code)]

use std::{collections::HashSet, future::Future, pin::Pin};

use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// Where an app sits in Orbit's "All apps" list. Matches `APP_GROUPS` in `apps/web/lib/orbit/apps.ts`.
pub const GROUPS: &[&str] = &["everyday", "people", "cloud", "tara", "more"];
/// Most tools one reply may load in chat (`crates/chat/src/tool_catalog.rs`). An app should stay well under it.
pub const MAX_ACTIONS: usize = 32;
pub const MAX_ID_CHARS: usize = 40;
pub const MAX_NAME_CHARS: usize = 60;
pub const MAX_DESCRIPTION_CHARS: usize = 240;
pub const MAX_KEYWORDS: usize = 20;
pub const MAX_KEYWORD_CHARS: usize = 40;
pub const MAX_ACTION_DESCRIPTION_CHARS: usize = 500;

/// An Orbit app's static description, read from `crates/<id>/app.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    /// The app's id, also its URL segment and its tools' `area`: lowercase letters, digits and `-`.
    pub id: String,
    pub name: String,
    /// One line shown in Orbit's All apps and search; also the text chat discovery searches.
    pub description: String,
    /// Words people may use when searching for this app in chat or Orbit.
    pub keywords: Vec<String>,
    /// One of `GROUPS`.
    pub group: String,
    /// A Lucide icon name, PascalCase (for example `Sparkles`).
    pub icon: String,
    /// Signed out, the app only shows the way to sign in.
    #[serde(default)]
    pub needs_account: bool,
    /// Needs the `orbits.apps.<id>` scope even on an unscoped Gateway key (`PAID_APPS`).
    #[serde(default)]
    pub paid: bool,
    /// A signed-in session is required; API keys are refused (`KEYLESS_APPS`).
    #[serde(default)]
    pub keyless: bool,
    /// The app has an Orbit screen on the web. Core-only apps have no screen.
    #[serde(default = "yes")]
    pub screen: bool,
}

fn yes() -> bool {
    true
}

impl Manifest {
    /// The `area` every tool of this app must carry in `ChatTools` (progressive tool discovery searches it).
    pub fn area(&self) -> &str {
        &self.id
    }

    pub fn validate(&self) -> Vec<String> {
        let mut problems = Vec::new();
        if !is_kebab(&self.id) || self.id.chars().count() > MAX_ID_CHARS {
            problems.push(format!(
                "id must be 2 to {MAX_ID_CHARS} lowercase letters, digits or single hyphens (got {:?})",
                self.id
            ));
        }
        if self.name.trim().is_empty() || self.name.chars().count() > MAX_NAME_CHARS {
            problems.push(format!("name must be 1 to {MAX_NAME_CHARS} characters"));
        }
        if self.description.trim().is_empty() || self.description.chars().count() > MAX_DESCRIPTION_CHARS {
            problems.push(format!("description must be 1 to {MAX_DESCRIPTION_CHARS} characters"));
        }
        if self.keywords.is_empty() || self.keywords.len() > MAX_KEYWORDS {
            problems.push(format!("keywords must have 1 to {MAX_KEYWORDS} entries"));
        }
        let mut seen = HashSet::new();
        for keyword in &self.keywords {
            let word = keyword.trim();
            if word.is_empty() || word.chars().count() > MAX_KEYWORD_CHARS || word != keyword {
                problems.push(format!("keyword {keyword:?} must be 1 to {MAX_KEYWORD_CHARS} trimmed characters"));
            }
            if !seen.insert(word.to_lowercase()) {
                problems.push(format!("keyword {keyword:?} is repeated"));
            }
        }
        if !GROUPS.contains(&self.group.as_str()) {
            problems.push(format!("group must be one of {}", GROUPS.join(", ")));
        }
        if !is_icon(&self.icon) {
            problems.push(format!("icon must be a PascalCase Lucide icon name (got {:?})", self.icon));
        }
        if self.paid && self.keyless {
            problems.push("an app cannot be both paid (Gateway-key scope) and keyless (API keys refused)".into());
        }
        problems
    }
}

/// One action of an app, as the core exposes it at `/v1/apps/{app}/{action}` and offers it to Tara.
/// The strings are `&'static str` so the core's `actions!` macro (which stores `&'static str`) takes them directly.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ActionSpec {
    /// The tool's name in a chat (snake_case).
    pub name: &'static str,
    /// Its name in the app's actions: `tara <app> <action>` (snake_case).
    pub action: &'static str,
    pub description: &'static str,
    /// A JSON Schema object; arguments are checked against it before running.
    pub input_schema: Value,
    /// The person says yes first. Always explicit, so a new action cannot forget it.
    pub ask_first: bool,
}

impl ActionSpec {
    pub fn validate(&self) -> Vec<String> {
        validate_action_fields(self.name, self.action, self.description, &self.input_schema)
    }
}

fn validate_action_fields(name: &str, action: &str, description: &str, input_schema: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    if !is_snake(name) || name.chars().count() > 60 {
        problems.push(format!("action tool name {name:?} must be snake_case (up to 60 characters)"));
    }
    if !is_snake(action) || action.chars().count() > 60 {
        problems.push(format!("action name {action:?} must be snake_case (up to 60 characters)"));
    }
    if description.trim().is_empty() || description.chars().count() > MAX_ACTION_DESCRIPTION_CHARS {
        problems.push(format!("action {action:?}: description must be 1 to {MAX_ACTION_DESCRIPTION_CHARS} characters"));
    }
    match input_schema {
        Value::Object(schema) if schema.get("type").and_then(Value::as_str) == Some("object") => {
            if !matches!(schema.get("properties"), Some(Value::Object(_))) {
                problems.push(format!("action {action:?}: input_schema needs a properties object"));
            }
        }
        _ => problems.push(format!("action {action:?}: input_schema must be a JSON Schema object with type \"object\"")),
    }
    problems
}

/// A change's screen hint: which Orbit app opens, and on what (`id`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Show {
    pub app: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

impl Show {
    pub fn new(app: impl Into<String>, id: impl Into<String>) -> Self {
        Self {
            app: app.into(),
            id: id.into(),
            action: None,
        }
    }
}

/// What an app implements. The core's registry will hold `Box<dyn OrbitApp>`; today the template and tests use it.
pub trait OrbitApp: Send + Sync {
    fn manifest(&self) -> Manifest;
    fn specs(&self) -> Vec<ActionSpec>;
    fn run<'a>(&'a self, account: Uuid, tool: &'a str, arguments: Value, once: &'a str) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>>;
}

/// Checks a manifest and all its actions together. Returns every problem, not just the first.
pub fn validate_app(manifest: &Manifest, actions: &[ActionSpec]) -> Vec<String> {
    let mut problems = manifest.validate();
    if actions.is_empty() {
        problems.push("an app needs at least one action".into());
    }
    if actions.len() > MAX_ACTIONS {
        problems.push(format!(
            "an app may have at most {MAX_ACTIONS} actions; merge overlapping ones so discovery stays sharp"
        ));
    }
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    for action in actions {
        problems.extend(action.validate());
        if !names.insert(action.name) {
            problems.push(format!("tool name {:?} is used twice", action.name));
        }
        if !ids.insert(action.action) {
            problems.push(format!("action {:?} is used twice", action.action));
        }
        let lower = action.description.to_lowercase();
        let app_name = manifest.name.to_lowercase();
        if lower == app_name || lower.trim().is_empty() {
            problems.push(format!(
                "action {:?}: description must say what the action does, not just the app name",
                action.action
            ));
        }
    }
    problems
}

fn is_kebab(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.len() < 2 || bytes[0] == b'-' || bytes[bytes.len() - 1] == b'-' {
        return false;
    }
    let mut previous_hyphen = false;
    for &byte in bytes {
        if byte == b'-' {
            if previous_hyphen {
                return false;
            }
            previous_hyphen = true;
        } else if byte.is_ascii_lowercase() || byte.is_ascii_digit() {
            previous_hyphen = false;
        } else {
            return false;
        }
    }
    true
}

fn is_snake(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes[0].is_ascii_digit() || bytes[bytes.len() - 1] == b'_' {
        return false;
    }
    let mut previous_underscore = false;
    for &byte in bytes {
        if byte == b'_' {
            if previous_underscore {
                return false;
            }
            previous_underscore = true;
        } else if byte.is_ascii_lowercase() || byte.is_ascii_digit() {
            previous_underscore = false;
        } else {
            return false;
        }
    }
    true
}

fn is_icon(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else { return false };
    first.is_ascii_uppercase() && chars.all(|c| c.is_ascii_alphanumeric())
}

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| word.len() >= 2)
        .map(str::to_lowercase)
        .collect()
}

/// A lexical stand-in for chat's `search_tools` ranking (`crates/chat/src/tool_catalog.rs`): name, area, keywords
/// and description. An app's tests use it to prove its actions are findable by the words a person would use.
pub fn discover<'a>(manifest: &Manifest, actions: &'a [ActionSpec], query: &str) -> Vec<&'a ActionSpec> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let query_words = words(&query);
    let app_words = words(&format!("{} {}", manifest.name, manifest.keywords.join(" ")));
    let mut ranked: Vec<(&ActionSpec, i32)> = actions
        .iter()
        .filter_map(|action| {
            let name = action.name.to_lowercase();
            let action_id = action.action.to_lowercase();
            let description = action.description.to_lowercase();
            let mut score = 0;
            if name == query || action_id == query {
                score += 200;
            } else if name.contains(&query) || action_id.contains(&query) {
                score += 40;
            }
            if manifest.id == query {
                score += 80;
            }
            if description.contains(&query) {
                score += 15;
            }
            let name_words = words(&name);
            let description_words = words(&description);
            for word in &query_words {
                if name_words.iter().any(|part| part == word) {
                    score += 30;
                } else if name_words.iter().any(|part| part.starts_with(word) || word.starts_with(part)) {
                    score += 12;
                }
                if app_words.iter().any(|part| part == word) {
                    score += 18;
                }
                score += (description_words.iter().filter(|part| *part == word).count().min(3) as i32) * 5;
            }
            (score > 0).then_some((action, score))
        })
        .collect();
    ranked.sort_by(|(a, a_score), (b, b_score)| b_score.cmp(a_score).then_with(|| a.name.cmp(b.name)));
    ranked.into_iter().map(|(action, _)| action).collect()
}

/// A tiny helper so an app's `run` can return the same JSON error shape as the core.
pub fn error(message: impl Into<String>) -> String {
    message.into()
}

/// Parses an app's arguments as an object; the core already guarantees this before calling `run`.
pub fn object(arguments: &Value) -> Result<&serde_json::Map<String, Value>, String> {
    arguments.as_object().ok_or_else(|| "Arguments must be a JSON object".to_owned())
}

/// The JSON Schema for an object action with the given properties and required keys.
pub fn schema(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

/// What a user-built Orbit app may ask the core for. The core enforces this list; nothing else is reachable.
pub const CAPABILITIES: &[&str] = &["identity", "storage", "wallet", "gateway", "spaces", "realtime", "core.actions"];
/// The portable artifact `@tara/app-sdk`'s `compileApp` writes and the core registry reads.
pub const ARTIFACT_FORMAT: &str = "tara.orbit.app/v1";

/// The manifest inside a compiled registry artifact (snake_case, as stored in `core.app`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArtifactManifest {
    pub id: String,
    pub name: String,
    pub description: String,
    pub keywords: Vec<String>,
    pub group: String,
    pub icon: String,
    #[serde(default)]
    pub needs_account: bool,
    #[serde(default = "yes")]
    pub screen: bool,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

/// One action inside a compiled registry artifact.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArtifactAction {
    /// The native chat tool name: `<app_id>_<action>`.
    pub name: String,
    pub action: String,
    pub description: String,
    pub input_schema: Value,
    pub ask_first: bool,
    /// Optional dotted path into the result that Orbit opens as the screen id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show: Option<String>,
}

/// A user-built app as published to `core.app`: manifest, actions, capabilities and a content hash.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub format: String,
    pub manifest: ArtifactManifest,
    pub actions: Vec<ArtifactAction>,
    pub capabilities: Vec<String>,
    pub hash: String,
}

impl ArtifactAction {
    pub fn validate(&self) -> Vec<String> {
        let mut problems = validate_action_fields(&self.name, &self.action, &self.description, &self.input_schema);
        if let Some(show) = &self.show
            && (show.is_empty() || show.len() > 64 || !show.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-'))
        {
            problems.push(format!("action {:?}: show must be a dotted result path such as item.id", self.action));
        }
        problems
    }
}

pub fn validate_capabilities(capabilities: &[String]) -> Vec<String> {
    let mut problems = Vec::new();
    let mut seen = HashSet::new();
    for capability in capabilities {
        if !CAPABILITIES.contains(&capability.as_str()) {
            problems.push(format!("unknown capability {capability:?}; allowed: {}", CAPABILITIES.join(", ")));
        } else if !seen.insert(capability.as_str()) {
            problems.push(format!("capability {capability:?} is repeated"));
        }
    }
    problems
}

/// Deterministic JSON: object keys sorted, no whitespace. Same bytes as `canonicalJson` in `@tara/app-sdk`.
pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => value.to_string(),
        Value::Array(items) => format!("[{}]", items.iter().map(canonical_json).collect::<Vec<_>>().join(",")),
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .into_iter()
                .map(|key| format!("{}:{}", Value::String(key.clone()), canonical_json(&map[key])))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
    }
}

fn sha256_hex(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

impl Artifact {
    fn body(&self) -> Value {
        json!({
            "format": self.format,
            "manifest": self.manifest,
            "actions": self.actions,
            "capabilities": self.capabilities,
        })
    }

    /// The content hash of this artifact's body (same as `compileApp(...).hash` in `@tara/app-sdk`).
    pub fn content_hash(&self) -> String {
        format!("sha256:{}", sha256_hex(&canonical_json(&self.body())))
    }

    /// Validates the manifest, actions, capabilities and hash. Returns every problem, not just the first.
    pub fn validate(&self) -> Vec<String> {
        let mut problems = Vec::new();
        if self.format != ARTIFACT_FORMAT {
            problems.push(format!("unsupported artifact format {:?}", self.format));
        }
        let manifest = Manifest {
            id: self.manifest.id.clone(),
            name: self.manifest.name.clone(),
            description: self.manifest.description.clone(),
            keywords: self.manifest.keywords.clone(),
            group: self.manifest.group.clone(),
            icon: self.manifest.icon.clone(),
            needs_account: self.manifest.needs_account,
            paid: false,
            keyless: false,
            screen: self.manifest.screen,
        };
        problems.extend(manifest.validate());
        problems.extend(validate_capabilities(&self.capabilities));
        problems.extend(validate_capabilities(&self.manifest.capabilities));
        if self.manifest.capabilities != self.capabilities {
            problems.push("manifest.capabilities and capabilities must be the same list".into());
        }
        if self.actions.is_empty() {
            problems.push("an app needs at least one action".into());
        }
        if self.actions.len() > MAX_ACTIONS {
            problems.push(format!("an app may have at most {MAX_ACTIONS} actions"));
        }
        let mut names = HashSet::new();
        let mut ids = HashSet::new();
        for action in &self.actions {
            problems.extend(action.validate());
            if !names.insert(action.name.as_str()) {
                problems.push(format!("tool name {:?} is used twice", action.name));
            }
            if !ids.insert(action.action.as_str()) {
                problems.push(format!("action {:?} is used twice", action.action));
            }
        }
        if !self.hash.starts_with("sha256:") || self.hash.len() != 71 || !self.hash[7..].chars().all(|c| c.is_ascii_hexdigit()) {
            problems.push("hash must be sha256:<64 hex>".into());
        } else if self.hash != self.content_hash() {
            problems.push("artifact hash does not match its contents".into());
        }
        problems
    }
}

/// HMAC-SHA256 over `${timestamp}\n${appId}\n${account}\n${action}\n${body}`, the same as `signRequest` in the SDK.
pub fn sign_request(secret: &str, app_id: &str, account: &str, action: &str, timestamp: i64, body: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(format!("{timestamp}\n{app_id}\n{account}\n{action}\n{body}").as_bytes());
    hex_encode(&mac.finalize().into_bytes())
}

/// Checks a core-to-app signature, rejecting old timestamps and comparing in constant time.
#[allow(clippy::too_many_arguments)]
pub fn verify_request(secret: &str, app_id: &str, account: &str, action: &str, timestamp: i64, body: &str, signature: &str, now: i64, max_skew: i64) -> bool {
    if (now - timestamp).abs() > max_skew || signature.len() != 64 || !signature.chars().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }
    let expected = sign_request(secret, app_id, account, action, timestamp, body);
    expected.as_bytes().iter().zip(signature.as_bytes()).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// Reads a dotted path (`"item.id"`) from an action result, matching `showId` in the SDK.
pub fn show_id(result: &Value, path: &str) -> Option<String> {
    let mut value = result;
    for part in path.split('.') {
        value = value.as_object()?.get(part)?;
    }
    match value {
        Value::String(text) if !text.is_empty() && text.chars().count() <= 120 => Some(text.clone()),
        Value::Number(number) if number.as_f64().is_some_and(f64::is_finite) => Some(number.to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest() -> Manifest {
        Manifest {
            id: "bookmarks".into(),
            name: "Bookmarks".into(),
            description: "Save links and find them again.".into(),
            keywords: vec!["link".into(), "save".into(), "reading".into()],
            group: "more".into(),
            icon: "Bookmark".into(),
            needs_account: true,
            paid: false,
            keyless: false,
            screen: true,
        }
    }

    fn action(name: &'static str, action: &'static str, description: &'static str, ask_first: bool) -> ActionSpec {
        ActionSpec {
            name,
            action,
            description,
            input_schema: schema(json!({"url": {"type": "string"}}), &["url"]),
            ask_first,
        }
    }

    #[test]
    fn a_valid_manifest_and_actions_pass() {
        let actions = vec![
            action("bookmarks_list", "list", "List the person's saved links, newest first.", false),
            action("bookmarks_save", "save", "Save a link for the person to read later.", true),
        ];
        assert_eq!(validate_app(&manifest(), &actions), Vec::<String>::new());
    }

    #[test]
    fn bad_manifest_fields_are_reported() {
        let mut bad = manifest();
        bad.id = "Bad_ID".into();
        bad.group = "nowhere".into();
        bad.icon = "bookmark".into();
        bad.keywords = vec!["link".into(), "LINK".into()];
        bad.paid = true;
        bad.keyless = true;
        let problems = bad.validate();
        assert!(problems.iter().any(|problem| problem.contains("id must be")), "{problems:?}");
        assert!(problems.iter().any(|problem| problem.contains("group must be")), "{problems:?}");
        assert!(problems.iter().any(|problem| problem.contains("icon must be")), "{problems:?}");
        assert!(problems.iter().any(|problem| problem.contains("repeated")), "{problems:?}");
        assert!(problems.iter().any(|problem| problem.contains("both paid")), "{problems:?}");
    }

    #[test]
    fn action_validation_needs_a_schema_and_a_description() {
        let bad = ActionSpec {
            name: "Bookmarks List",
            action: "list",
            description: "",
            input_schema: json!({"type": "string"}),
            ask_first: false,
        };
        let problems = bad.validate();
        assert!(problems.len() >= 3, "{problems:?}");
    }

    #[test]
    fn duplicate_actions_and_too_many_actions_are_refused() {
        let mut actions = vec![
            action("bookmarks_list", "list", "List the person's saved links.", false),
            action("bookmarks_list", "list", "List the person's saved links again.", false),
        ];
        let problems = validate_app(&manifest(), &actions);
        assert!(problems.iter().any(|problem| problem.contains("used twice")), "{problems:?}");
        actions = (0..MAX_ACTIONS + 1)
            .map(|_| action("bookmarks_extra", "extra", "Do a small bookmarks task.", false))
            .collect();
        let problems = validate_app(&manifest(), &actions);
        assert!(problems.iter().any(|problem| problem.contains("at most")), "{problems:?}");
    }

    #[test]
    fn discovery_finds_actions_by_task_words() {
        let actions = vec![
            action("bookmarks_list", "list", "List the person's saved links, newest first.", false),
            action("bookmarks_save", "save", "Save a link for the person to read later.", true),
        ];
        let found = discover(&manifest(), &actions, "save a link");
        assert_eq!(found.first().map(|action| action.name), Some("bookmarks_save"));
        let found = discover(&manifest(), &actions, "reading");
        assert!(!found.is_empty());
        assert!(discover(&manifest(), &actions, "zzzz").is_empty());
    }

    #[test]
    fn show_serializes_without_an_empty_action() {
        let show = Show::new("bookmarks", "b1");
        assert_eq!(serde_json::to_value(&show).unwrap(), json!({"app": "bookmarks", "id": "b1"}));
    }

    #[test]
    fn artifact_hash_matches_the_typescript_compiler() {
        let artifact: Artifact = serde_json::from_str(
            r#"{"format":"tara.orbit.app/v1","manifest":{"id":"hello","name":"Hello","description":"Say hello to the person in a friendly way.","keywords":["hello","greet"],"group":"more","icon":"Sparkles","needs_account":true,"screen":true,"capabilities":["identity"]},"actions":[{"name":"hello_greet","action":"greet","description":"Say hello to the person.","input_schema":{"type":"object","properties":{}},"ask_first":false}],"capabilities":["identity"],"hash":"sha256:fe0d32eb810f9766fcff3162d9088088bfda27f5e489291a4d8b732f9be72969"}"#,
        )
        .unwrap();
        assert_eq!(artifact.validate(), Vec::<String>::new());
        let mut tampered = artifact.clone();
        tampered.actions[0].ask_first = true;
        assert!(tampered.validate().iter().any(|problem| problem.contains("hash does not match")));
    }

    #[test]
    fn signatures_match_the_sdk_and_expire() {
        let body = r#"{"url":"https://example.com"}"#;
        let signature = sign_request("test-secret", "bookmarks", "acct-1", "save", 1_800_000_000, body);
        assert_eq!(signature, "2d7b2840c340859750b4da8433a03618cc3b6b1fc1fb77cc766aed06a4014293");
        assert!(verify_request(
            "test-secret",
            "bookmarks",
            "acct-1",
            "save",
            1_800_000_000,
            body,
            &signature,
            1_800_000_010,
            300
        ));
        assert!(!verify_request(
            "test-secret",
            "bookmarks",
            "acct-1",
            "save",
            1_800_000_000,
            body,
            &signature,
            1_800_000_301,
            300
        ));
        assert!(!verify_request(
            "test-secret",
            "bookmarks",
            "acct-2",
            "save",
            1_800_000_000,
            body,
            &signature,
            1_800_000_000,
            300
        ));
    }

    #[test]
    fn show_paths_read_plain_result_fields() {
        assert_eq!(show_id(&json!({"item": {"id": "b1"}}), "item.id"), Some("b1".into()));
        assert_eq!(show_id(&json!({"id": 7}), "id"), Some("7".into()));
        assert_eq!(show_id(&json!({"item": {"id": {"nested": 1}}}), "item.id"), None);
        assert_eq!(show_id(&Value::Null, "id"), None);
    }
}
