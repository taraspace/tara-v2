//! Tool calls on Gemini's OpenAI-shaped API. From Gemini 3 on, the first tool call of an answer carries a signature
//! (`extra_content.google.thought_signature`), and the next request is refused (400) without it. Calls another model made
//! have none, and Google names a value for those. Sources, read 2026-12-28: ai.google.dev "Thought signatures", and
//! developers' reports of the field's place in this API.
use serde_json::{Value, json};

pub const PROVIDER: &str = "gemini";
const UNSIGNED: &str = "skip_thought_signature_validator";

fn calls(body: &mut Value) -> impl Iterator<Item = &mut Vec<Value>> {
    let messages = body["messages"].as_array_mut().into_iter().flatten();
    messages.filter_map(|message| message.get_mut("tool_calls")?.as_array_mut())
}

/// Gives the first call of each answer the value for "not signed", where it has no signature of its own.
pub fn sign(body: &mut Value) {
    for first in calls(body).filter_map(|calls| calls.first_mut()) {
        if first.pointer("/extra_content/google/thought_signature").and_then(Value::as_str).is_none() {
            first["extra_content"] = json!({"google": {"thought_signature": UNSIGNED}});
        }
    }
}

/// For every other provider: some refuse a field they do not know.
pub fn unsign(body: &mut Value) {
    for call in calls(body).flatten().filter_map(Value::as_object_mut) {
        call.remove("extra_content");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_signature_goes_back_to_gemini_and_to_nobody_else() {
        let signed = json!({"google": {"thought_signature": "abc"}});
        let mut body = json!({"messages": [
            {"role": "user", "content": "hi"},
            {"role": "assistant", "tool_calls": [{"id": "1", "extra_content": signed}, {"id": "2"}]},
            {"role": "assistant", "tool_calls": [{"id": "3"}]},
        ]});
        sign(&mut body);
        assert_eq!(body["messages"][1]["tool_calls"][0]["extra_content"], signed);
        assert!(body["messages"][1]["tool_calls"][1].get("extra_content").is_none());
        assert_eq!(body["messages"][2]["tool_calls"][0]["extra_content"]["google"]["thought_signature"], UNSIGNED);
        unsign(&mut body);
        assert!(!body.to_string().contains("extra_content"));
    }
}
