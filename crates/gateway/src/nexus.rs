//! Fireworks Nexus Auto: one model ID (`auto`) that picks a Fireworks open model or an Anthropic/OpenAI model
//! for each user turn. Chat is OpenAI-compatible at `https://api.fireworks.ai/inference/v1`: the Fireworks key
//! goes as the bearer token, and closed-model turns take an Anthropic or OpenAI key in their own header unless
//! the Fireworks account has Provider Keys connected (docs.fireworks.ai/nexus, read 2026-12-18).

/// The provider id in `config/routes.json` and the prefix of its environment variables.
pub const PROVIDER: &str = "nexus";

/// The maker shown in `/v1/models` for the router's `auto` model.
pub const MAKER: &str = "Fireworks";

/// The thinking levels Nexus Auto takes on `auto`, weakest first. Measured against the live API on 2026-12-18:
/// `none`, `low`, `medium`, `high`, `xhigh` and `max` all returned 200; on one arithmetic prompt `none` and `low`
/// spent no reasoning tokens while `medium`, `high`, `xhigh` and `max` spent 20, 29, 23 and 122, and the model
/// chosen changed with the level (`deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3-flash`, `glm-5p3`). `minimal` is
/// not a Fireworks level and `adaptive` is only for MiniMax M3, so neither is offered.
pub fn efforts(upstream_model: &str) -> &'static [&'static str] {
    if upstream_model == "auto" {
        &["none", "low", "medium", "high", "xhigh", "max"]
    } else {
        &[]
    }
}

/// Closed-model credentials sent with each request, when set: `x-anthropic-api-key` and `x-openai-api-key`.
/// A request header takes precedence over a Provider Key stored in the Fireworks account.
pub fn headers(env: impl Fn(&str) -> Option<String>) -> Vec<(&'static str, String)> {
    [("NEXUS_ANTHROPIC_API_KEY", "x-anthropic-api-key"), ("NEXUS_OPENAI_API_KEY", "x-openai-api-key")]
        .into_iter()
        .filter_map(|(variable, header)| {
            let value = env(variable)?.trim().to_owned();
            (!value.is_empty()).then_some((header, value))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closed_model_keys_go_in_their_own_headers_and_are_optional() {
        assert!(headers(|_| None).is_empty());
        let both = headers(|name| match name {
            "NEXUS_ANTHROPIC_API_KEY" => Some("sk-ant".into()),
            "NEXUS_OPENAI_API_KEY" => Some(" sk-openai ".into()),
            _ => None,
        });
        assert_eq!(both, [("x-anthropic-api-key", "sk-ant".into()), ("x-openai-api-key", "sk-openai".into())]);
        assert!(headers(|name| (name == "NEXUS_ANTHROPIC_API_KEY").then(|| "  ".into())).is_empty());
    }

    #[test]
    fn auto_offers_the_levels_fireworks_measured() {
        assert_eq!(efforts("auto"), ["none", "low", "medium", "high", "xhigh", "max"]);
        assert!(efforts("accounts/fireworks/models/glm-5p3").is_empty());
        assert!(!efforts("auto").contains(&"minimal"));
    }
}
