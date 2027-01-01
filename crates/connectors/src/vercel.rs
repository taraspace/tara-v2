//! What a Code project needs of the member's Vercel to go live, through Vercel's own MCP server with their sign-in.
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use super::Connectors;

/// What a tool answered, as data: the structured answer, or the JSON in its words, out of the `result` Vercel puts
/// around it.
fn answer(result: &Value) -> Value {
    let whole = if result["structuredContent"].is_object() {
        result["structuredContent"].clone()
    } else {
        let text = result["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|piece| piece["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        // Some answers say a line of words before the data.
        serde_json::from_str(&text)
            .ok()
            .or_else(|| serde_json::from_str(text.get(text.find('{')?..)?).ok())
            .unwrap_or(json!({"text": text}))
    };
    let inner = if whole["result"].is_object() { whole["result"].clone() } else { whole };
    // One thing may be under its own name: {"deployment": {...}}.
    ["deployment", "project"]
        .iter()
        .map(|name| &inner[*name])
        .find(|one| one.is_object())
        .cloned()
        .unwrap_or(inner)
}

impl Connectors {
    /// One of Vercel's tools. A refusal carries Vercel's own words, without what was sent.
    pub async fn vercel(&self, account: Uuid, tool: &str, arguments: Value) -> Result<Value> {
        let result = self
            .call(account, "connector_act", json!({"connector": "vercel", "tool": tool, "arguments": arguments}))
            .await?;
        let said = answer(&result);
        let error = &said["error"];
        if result["isError"] == true || error.is_object() {
            let why = error["message"]
                .as_str()
                .or(said["message"].as_str())
                .or(said["text"].as_str())
                .unwrap_or("it refused");
            let why: String = why.chars().take(400).collect();
            return Err(Error(StatusCode::BAD_GATEWAY, format!("Vercel: {why}")));
        }
        Ok(said)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_is_read_from_its_data_or_its_words() {
        assert_eq!(answer(&json!({"structuredContent": {"id": "a"}}))["id"], "a");
        assert_eq!(answer(&json!({"content": [{"type": "text", "text": "{\"id\":\"b\"}"}]}))["id"], "b");
        assert_eq!(answer(&json!({"content": [{"type": "text", "text": "Made it.\n{\"id\":\"c\"}"}]}))["id"], "c");
        assert_eq!(answer(&json!({"content": [{"type": "text", "text": "no"}]}))["text"], "no");
        assert_eq!(
            answer(&json!({"content": [{"type": "text", "text": "{\"result\":{\"id\":\"d\"}}"}]}))["id"],
            "d"
        );
    }
}
