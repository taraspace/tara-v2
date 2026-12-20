//! One request to the core's OpenAI-style `/v1/chat/completions`, with tools. Not streamed: a research step is
//! a tool-using turn, and the tool results matter more than watching words arrive.

use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// The model's arguments, parsed. Bad JSON becomes an empty object and the tool reports what it is missing.
    pub args: Value,
}

#[derive(Debug, Clone, Default)]
pub struct Reply {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub tokens: u64,
}

/// Anything that can answer a chat turn. The real one is `ChatClient`; tests use a script.
pub trait Chat {
    fn complete(&self, messages: &[Value], tools: &[Value]) -> Result<Reply, String>;
}

pub struct ChatClient {
    core: String,
    token: String,
    pub model: String,
    agent: ureq::Agent,
}

impl ChatClient {
    pub fn new(core: &str, token: &str, model: &str) -> ChatClient {
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(120)).build();
        ChatClient {
            core: core.trim_end_matches('/').to_string(),
            token: token.to_string(),
            model: model.to_string(),
            agent,
        }
    }

    /// The chat model to use: `TARALAB_MODEL`, else the first chat model the core lists.
    pub fn pick_model(core: &str, token: &str) -> Result<String, String> {
        if let Ok(m) = std::env::var("TARALAB_MODEL") {
            return Ok(m);
        }
        Self::list_models(core, token)?
            .into_iter()
            .next()
            .ok_or_else(|| "The core lists no chat model.".to_string())
    }

    /// Every chat model the core's `/v1/models` offers, in its order.
    pub fn list_models(core: &str, token: &str) -> Result<Vec<String>, String> {
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build();
        let r = agent
            .get(&format!("{}/v1/models", core.trim_end_matches('/')))
            .set("authorization", &format!("Bearer {token}"))
            .call()
            .map_err(explain)?;
        let v: Value = r.into_json().map_err(|e| e.to_string())?;
        Ok(v["data"]
            .as_array()
            .map(|m| {
                m.iter()
                    .filter(|m| m["kind"] == "chat")
                    .filter_map(|m| m["id"].as_str())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default())
    }
}

fn explain(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401, r) => {
            let url = r.get_url().to_string();
            let body = r.into_string().unwrap_or_default();
            format!("Tara refused the AI request (401) at {url}: {}", body.chars().take(200).collect::<String>())
        }
        ureq::Error::Status(402, _) => "Not enough Tara credit for this request.".into(),
        ureq::Error::Status(429, _) => "Too many requests just now. Wait a moment.".into(),
        ureq::Error::Status(code, r) => {
            let v: Value = r.into_json().unwrap_or_default();
            let m = v["error"]["message"].as_str().or(v["error"].as_str()).or(v["message"].as_str()).unwrap_or("");
            format!("Tara said no ({code}): {m}")
        }
        ureq::Error::Transport(t) => format!("Cannot reach Tara: {t}"),
    }
}

impl Chat for ChatClient {
    fn complete(&self, messages: &[Value], tools: &[Value]) -> Result<Reply, String> {
        let mut body = json!({ "model": self.model, "messages": messages, "stream": false, "max_tokens": 2048 });
        if !tools.is_empty() {
            body["tools"] = json!(tools);
        }
        let r = self
            .agent
            .post(&format!("{}/v1/chat/completions", self.core))
            .set("authorization", &format!("Bearer {}", self.token))
            .send_json(body)
            .map_err(explain)?;
        let v: Value = r.into_json().map_err(|e| e.to_string())?;
        let m = &v["choices"][0]["message"];
        if m.is_null() {
            return Err("The model gave no answer.".into());
        }
        let tool_calls = m["tool_calls"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|c| ToolCall {
                        id: c["id"].as_str().unwrap_or("call").to_string(),
                        name: c["function"]["name"].as_str().unwrap_or("").to_string(),
                        args: c["function"]["arguments"]
                            .as_str()
                            .and_then(|s| serde_json::from_str(s).ok())
                            .unwrap_or_else(|| json!({})),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Reply {
            content: m["content"].as_str().unwrap_or("").to_string(),
            tool_calls,
            tokens: v["usage"]["total_tokens"].as_u64().unwrap_or(0),
        })
    }
}
