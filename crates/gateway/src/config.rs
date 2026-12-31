//! `config/routes.json` (from akmrouter): which provider serves which model, and what a token costs.
use std::{collections::HashMap, time::Duration};

use serde::Deserialize;

use crate::{bedrock, nexus, request::rate_micros};

#[derive(Clone, Debug, Deserialize)]
pub struct Route {
    pub alias: String,
    pub provider: String,
    pub upstream_model: String,
    /// Lower is tried first.
    #[serde(default)]
    pub priority: i32,
    #[serde(default = "enabled")]
    pub enabled: bool,
    /// One of [`KINDS`]; `chat` when not said.
    #[serde(default = "chat")]
    pub kind: String,
}

pub const KINDS: [&str; 11] = [
    "chat",
    "embedding",
    "rerank",
    "image",
    "speech",
    "search",
    "segment",
    "transcribe",
    "translate",
    "document",
    "bulk",
];

fn enabled() -> bool {
    true
}

fn chat() -> String {
    "chat".into()
}

/// USD per million tokens, as decimal strings so no price passes through a float.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Price {
    pub input_usd_per_million: Option<String>,
    pub output_usd_per_million: Option<String>,
    /// Wallet units for one request, for what is not priced by size.
    #[serde(default, rename = "request_millicredits")]
    pub request_units: Option<i64>,
}

impl Price {
    /// Rates in millionths of a dollar per million tokens. `None` when the model is not priced per token.
    pub fn rates(&self) -> Option<(i64, i64)> {
        Some((
            rate_micros(self.input_usd_per_million.as_deref()?)?,
            rate_micros(self.output_usd_per_million.as_deref()?)?,
        ))
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ProviderSpec {
    #[serde(default)]
    base_url: String,
    /// `openai` (default), `bedrock`, `google` (Gemini's own image API), `aws` (signed with a key pair), `searxng`, `exa`, `meta`, `sarvam` or `bulk`.
    #[serde(default)]
    api: String,
    /// A provider that cold-starts gets longer to send its first byte.
    first_byte_timeout_secs: Option<u64>,
    /// A scale-to-zero provider that times out is waking up, not unwell.
    #[serde(default)]
    serverless: bool,
}

#[derive(Debug, Deserialize)]
pub struct RoutingConfig {
    pub routes: Vec<Route>,
    #[serde(default)]
    pub prices: HashMap<String, Price>,
    #[serde(default)]
    pub disabled_providers: Vec<String>,
    #[serde(default)]
    pub providers: HashMap<String, ProviderSpec>,
}

pub fn parse_routing(text: &str) -> Result<RoutingConfig, String> {
    let mut config: RoutingConfig = serde_json::from_str(text).map_err(|e| format!("Invalid routing configuration: {e}"))?;
    for route in &config.routes {
        if [&route.alias, &route.provider, &route.upstream_model]
            .iter()
            .any(|v| v.trim().is_empty() || v.len() > 200)
        {
            return Err("A route needs an alias, a provider and an upstream model".into());
        }
        if !KINDS.contains(&route.kind.as_str()) {
            return Err(format!("Unknown kind `{}` for `{}`", route.kind, route.alias));
        }
        if config.routes.iter().any(|other| other.alias == route.alias && other.kind != route.kind) {
            return Err(format!("`{}` has routes of different kinds", route.alias));
        }
    }
    for (alias, price) in &config.prices {
        let half = price.input_usd_per_million.is_some() != price.output_usd_per_million.is_some();
        let odd_request = price.request_units.is_some_and(|units| !(1..=1_000_000).contains(&units));
        if half || odd_request || (price.input_usd_per_million.is_some() && price.rates().is_none()) {
            return Err(format!("Invalid price for `{alias}`"));
        }
    }
    for route in &mut config.routes {
        route.enabled &= !config.disabled_providers.contains(&route.provider);
    }
    config
        .routes
        .sort_by(|a, b| (&a.alias, a.priority, &a.provider).cmp(&(&b.alias, b.priority, &b.provider)));
    Ok(config)
}

/// How a provider is spoken to, which also says what it can serve.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Api {
    OpenAi,
    Bedrock,
    /// Gemini's native API (`generateContent`). Images.
    Google,
    /// An AWS service signed with a key pair. Speech.
    Aws,
    Searxng,
    Exa,
    /// Meta's hosted models (api.meta.ai): chat (Muse Spark), images, segmentation (SAM) and transcription.
    Meta,
    /// Sarvam, for India's languages: chat, speech, translation and document reading.
    Sarvam,
    /// Our own GPU, for one instruction over many texts (`bulk.rs`). Never a chat.
    Bulk,
}

impl Api {
    pub fn serves(self, kind: &str) -> bool {
        match self {
            // An OpenAI-compatible provider whose models hear sound (Gemini) writes down speech through chat.
            Api::OpenAi => matches!(kind, "chat" | "transcribe" | "speech"),
            Api::Bedrock => matches!(kind, "chat" | "embedding" | "rerank" | "image"),
            Api::Google => kind == "image",
            Api::Aws => kind == "speech",
            Api::Searxng | Api::Exa => kind == "search",
            // Chat (Muse Spark) is OpenAI-compatible, so it goes the same way as any other chat provider.
            Api::Meta => matches!(kind, "chat" | "image" | "segment" | "transcribe"),
            Api::Sarvam => matches!(kind, "chat" | "transcribe" | "speech" | "translate" | "document"),
            Api::Bulk => kind == "bulk",
        }
    }

    /// Speech, search and bulk work are set up by their own keys, whatever `PROVIDERS` lists.
    fn tool(self) -> bool {
        matches!(self, Api::Aws | Api::Searxng | Api::Exa | Api::Bulk)
    }
}

#[derive(Clone)]
pub struct Provider {
    pub base: String,
    pub key: String,
    /// The public half of an AWS key pair, and its region. Empty for everything else.
    pub key_id: String,
    pub region: String,
    pub api: Api,
    pub first_byte_timeout: Option<Duration>,
    pub serverless: bool,
    /// Extra headers sent with every request to this provider (Nexus Auto's closed-model keys). Empty for most.
    pub headers: Vec<(&'static str, String)>,
}

fn api(id: &str, said: &str) -> Result<Api, String> {
    Ok(match said {
        "" if id == bedrock::PROVIDER => Api::Bedrock,
        "" | "openai" => Api::OpenAi,
        "bedrock" => Api::Bedrock,
        "google" => Api::Google,
        "aws" => Api::Aws,
        "searxng" => Api::Searxng,
        "exa" => Api::Exa,
        "meta" => Api::Meta,
        "sarvam" => Api::Sarvam,
        "bulk" => Api::Bulk,
        other => return Err(format!("Unknown api `{other}` for provider `{id}`")),
    })
}

/// `list` is `PROVIDERS` (comma separated ids; unset means every provider with a base URL). Each takes
/// `<ID>_BASE_URL` (optional override) and `<ID>_API_KEY` from `env`; an `aws` one takes `<ID>_ACCESS_KEY_ID`,
/// `<ID>_SECRET_ACCESS_KEY` and `<ID>_REGION`.
pub fn build_providers(
    specs: &HashMap<String, ProviderSpec>,
    list: Option<&str>,
    env: impl Fn(&str) -> Option<String>,
) -> Result<HashMap<String, Provider>, String> {
    let mut ids: Vec<String> = match list {
        Some(list) => list.split(',').map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect(),
        None => specs.keys().cloned().collect(),
    };
    for (id, spec) in specs {
        if api(id, &spec.api)?.tool() && !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    let env = |name: String| env(&name).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    let mut providers = HashMap::new();
    for id in ids {
        let prefix = id.to_uppercase();
        let spec = specs.get(&id).cloned().unwrap_or_default();
        let api = api(&id, &spec.api)?;
        let region = if api == Api::Aws {
            env(format!("{prefix}_REGION")).unwrap_or_else(|| "us-east-1".into())
        } else {
            String::new()
        };
        let mut base = env(format!("{prefix}_BASE_URL")).unwrap_or(spec.base_url);
        if base.is_empty() && api == Api::Aws {
            base = format!("https://{id}.{region}.amazonaws.com");
        }
        if base.is_empty() {
            // One provider that is not set up must not stop the others.
            if list.is_some() && !api.tool() {
                tracing::warn!("provider `{id}` is skipped: set {prefix}_BASE_URL");
            }
            continue;
        }
        let url = reqwest::Url::parse(&base).map_err(|_| format!("Invalid URL for provider `{id}`"))?;
        if !["http", "https"].contains(&url.scheme()) || !url.username().is_empty() || url.password().is_some() {
            return Err(format!("Invalid URL for provider `{id}`"));
        }
        let (key_id, key) = match api {
            Api::Aws => match (env(format!("{prefix}_ACCESS_KEY_ID")), env(format!("{prefix}_SECRET_ACCESS_KEY"))) {
                (Some(key_id), Some(key)) => (key_id, key),
                // Half a key pair is no key.
                _ => Default::default(),
            },
            _ => (String::new(), env(format!("{prefix}_API_KEY")).unwrap_or_default()),
        };
        let headers = if id == nexus::PROVIDER {
            nexus::headers(|name| env(name.to_owned()))
        } else {
            Vec::new()
        };
        providers.insert(
            id,
            Provider {
                base,
                key,
                key_id,
                region,
                api,
                first_byte_timeout: spec.first_byte_timeout_secs.map(Duration::from_secs),
                serverless: spec.serverless,
                headers,
            },
        );
    }
    Ok(providers)
}

/// Who made a model, from its upstream id. It names the creator, never the provider that serves it.
pub fn maker(upstream_model: &str) -> &'static str {
    let org = upstream_model.split_once('/').map(|(org, _)| org);
    let mut parts = upstream_model.split('.');
    let mut first = parts.next().unwrap_or_default();
    if matches!(first, "global" | "us" | "eu" | "apac" | "jp" | "au") {
        first = parts.next().unwrap_or_default();
    }
    match org.unwrap_or(first) {
        "amazon" => "Amazon",
        "anthropic" => "Anthropic",
        "cohere" => "Cohere",
        "deepseek" => "DeepSeek",
        "google" => "Google",
        "meta" => "Meta",
        "minimax" | "minimaxai" => "MiniMax",
        "mistral" | "mistralai" => "Mistral AI",
        "moonshotai" => "Moonshot AI",
        "nvidia" => "NVIDIA",
        "openai" => "OpenAI",
        "qwen" => "Qwen",
        "stability" => "Stability AI",
        "zai" | "z-ai" => "Z.ai",
        _ => "Tara",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nexus_takes_its_closed_model_keys_into_extra_headers() {
        let mut specs = HashMap::new();
        specs.insert(
            "nexus".into(),
            ProviderSpec {
                base_url: "https://api.fireworks.ai/inference/v1".into(),
                ..Default::default()
            },
        );
        specs.insert(
            "other".into(),
            ProviderSpec {
                base_url: "https://x.test/v1".into(),
                ..Default::default()
            },
        );
        let env = |name: &str| match name {
            "NEXUS_API_KEY" => Some("fw_key".into()),
            "NEXUS_ANTHROPIC_API_KEY" => Some("sk-ant".into()),
            "NEXUS_OPENAI_API_KEY" => Some("sk-openai".into()),
            "OTHER_API_KEY" => Some("other-key".into()),
            _ => None,
        };
        let providers = build_providers(&specs, Some("nexus,other"), env).unwrap();
        let nexus = &providers["nexus"];
        assert_eq!(nexus.key, "fw_key");
        assert_eq!(nexus.base, "https://api.fireworks.ai/inference/v1");
        assert_eq!(
            nexus.headers,
            [("x-anthropic-api-key", "sk-ant".into()), ("x-openai-api-key", "sk-openai".into())]
        );
        assert!(providers["other"].headers.is_empty());
    }
}
