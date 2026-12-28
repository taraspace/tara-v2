//! OpenCode Go (opencode.ai/docs/console/go, read 2026-12-29): a flat monthly plan that serves models from several
//! makers behind one OpenAI-compatible address. Every call must name its conversation in `x-opencode-session`, or it is
//! refused (400 `MissingSessionID`), and apps say who they are in `user-agent`.
use serde_json::Value;
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// The provider id in `config/routes.json` and the prefix of its environment variables.
pub const PROVIDER: &str = "opencode";

pub const USER_AGENT: &str = "taraspace/1.0";

/// The thinking levels each model takes, weakest first. Measured against the live API on 2026-12-29: MiMo spent no
/// reasoning tokens on `none` and the same on every other level, so it is only on or off; Muse Ember names its own
/// levels when it refuses `none`.
pub fn efforts(upstream_model: &str) -> &'static [&'static str] {
    match upstream_model {
        "mimo-v2.6-flash" => &["none", "high"],
        "muse-ember-1.1" => &["minimal", "low", "medium", "high", "xhigh", "max"],
        "hy4-flash" => &["none", "high"],
        "deepseek-v4.1-flash" | "glm-5.3-flash" => &["none", "low", "high", "max"],
        "qwen3.8-flash" => &["none", "low", "medium", "xhigh"],
        "gpt-6-luna" | "minimax-m3.1-flash" => &["none", "low", "medium", "high", "xhigh", "max"],
        "beam-contributor" | "iceman-contributor-free" => &["low", "medium", "high", "xhigh", "max"],
        _ => &[],
    }
}

/// Free, because their makers train on what they are sent. The model list says so (`trains`), and Settings shows it.
pub fn trains(upstream_model: &str) -> bool {
    upstream_model.contains("contributor")
}

/// Its model names do not say whose they are.
pub fn maker(upstream_model: &str) -> &'static str {
    match upstream_model.split('-').next().unwrap_or_default() {
        "mimo" => "Xiaomi",
        "muse" => "Meta",
        "hy4" => "Tencent",
        "gpt" => "OpenAI",
        "qwen3.8" => "Qwen",
        "glm" => "Z.ai",
        "deepseek" => "DeepSeek",
        "minimax" => "MiniMax",
        _ => "OpenCode",
    }
}

/// The same for every call of one conversation, so its prompt cache is found again: made from the account and the first
/// thing the person said, which later calls send again. A hash, so OpenCode learns neither.
pub fn session(account: Uuid, body: &Value) -> String {
    let first = body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|message| message["role"] == "user")
        .map(|message| message["content"].to_string())
        .unwrap_or_default();
    let digest = Sha256::new().chain_update(account.as_bytes()).chain_update(first.as_bytes()).finalize();
    let hex: String = digest.iter().take(16).map(|byte| format!("{byte:02x}")).collect();
    format!("ses_{hex}")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_conversation_keeps_its_session_and_shares_it_with_no_one() {
        let (one, other) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let first = json!({"messages": [{"role": "system", "content": "It is 9:00"}, {"role": "user", "content": "Plan a trip"}]});
        let later = json!({"messages": [{"role": "system", "content": "It is 9:05"}, {"role": "user", "content": "Plan a trip"},
            {"role": "assistant", "content": "Where to?"}, {"role": "user", "content": "Bagan"}]});
        let id = session(one, &first);
        assert_eq!(id, session(one, &later));
        assert_ne!(id, session(other, &first));
        assert_ne!(id, session(one, &json!({"messages": [{"role": "user", "content": "Something else"}]})));
        assert!(id.starts_with("ses_") && id.len() == 36 && !id.contains("Plan"), "{id}");
    }

    #[test]
    fn every_opencode_route_names_its_maker() {
        let file: Value = serde_json::from_str(include_str!("../../../config/routes.json")).unwrap();
        let ours: Vec<&str> = file["routes"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|route| route["provider"] == PROVIDER)
            .filter_map(|route| route["upstream_model"].as_str())
            .collect();
        assert!(!ours.is_empty());
        for model in ours {
            // Nobody says who makes the two that train on what they are sent.
            assert_eq!(maker(model) == "OpenCode", trains(model), "{model}");
            assert!(!efforts(model).is_empty(), "{model}");
        }
        for route in file["routes"].as_array().unwrap().iter().filter(|route| route["provider"] == PROVIDER) {
            let (model, label) = (route["upstream_model"].as_str().unwrap(), route["provider_costs"][0]["label"].as_str().unwrap());
            assert_eq!(trains(model), !label.contains("no training"), "{model}");
        }
    }
}
