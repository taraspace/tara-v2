//! Meta's own API (`https://api.meta.ai/v1`): what its chat models take beyond the common OpenAI shape.

/// The provider id in `config/routes.json`.
pub const PROVIDER: &str = "meta";

/// The thinking levels each model takes, weakest first, as the API itself names them when it refuses `none` (2026-12-30).
pub fn efforts(upstream_model: &str) -> &'static [&'static str] {
    match upstream_model {
        "muse-spark-1.3" => &["minimal", "low", "medium", "high", "xhigh", "max"],
        _ => &[],
    }
}

/// What a chat asks for when the person chose nothing. Left to itself Muse Spark thinks for 16 to 22 s before the first word
/// of a plain question; on `minimal` it was 2 to 3 s, with the right tools called and the same care (2026-12-30).
pub fn usual_effort(upstream_model: &str) -> Option<&'static str> {
    (upstream_model == "muse-spark-1.3").then_some("minimal")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_chat_asks_for_is_a_level_the_model_takes() {
        assert!(efforts("muse-spark-1.3").contains(&usual_effort("muse-spark-1.3").unwrap()));
        assert_eq!(usual_effort("sam-3.1"), None);
    }
}
