//! What a chat request may contain and what it costs. Copied from akmrouter's billing code.
use serde_json::{Value, json};
use tara_db::{Result, bad};

pub fn rate_micros(s: &str) -> Option<i64> {
    let (whole, fraction) = s.split_once('.').unwrap_or((s, ""));
    if whole.is_empty() || !whole.bytes().all(|b| b.is_ascii_digit()) || fraction.len() > 6 || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let whole: i64 = whole.parse().ok()?;
    let frac: i64 = if fraction.is_empty() {
        0
    } else {
        fraction.parse::<i64>().ok()?.checked_mul(10_i64.pow(6 - fraction.len() as u32))?
    };
    whole.checked_mul(1_000_000)?.checked_add(frac)
}
pub fn token_cost(input: i64, output: i64, input_rate: i64, output_rate: i64) -> Option<i64> {
    if input < 0 || output < 0 {
        return None;
    }
    let n = (input as i128)
        .checked_mul(input_rate as i128)?
        .checked_add((output as i128).checked_mul(output_rate as i128)?)?;
    i64::try_from((n + 999_999_999) / 1_000_000_000).ok()
}
/// Prompt-size charge for one image, in bytes-equivalent (the reservation prices 1 byte as 4 tokens). Image data
/// itself is never counted, so a large base64 payload does not inflate the reservation. Settlement bills the
/// provider's reported usage.
const IMAGE_BYTES_EQUIVALENT: usize = 3_000;
/// Enough for reading a document page by page. A model with a lower limit of its own refuses at the provider.
const MAX_IMAGES_PER_REQUEST: usize = 20;
/// The same flat charge for one sound clip (a few minutes of speech is a few thousand tokens), so the base64 size
/// is not counted. Settlement bills the provider's reported usage.
const AUDIO_BYTES_EQUIVALENT: usize = 6_000;
const MAX_AUDIO_PER_REQUEST: usize = 1;
/// Coding harnesses (Claude Code, opencode) send long histories, big system prompts and many tools, and ask for
/// large outputs. These bound a request well above that, below the 2 MB body limit.
const MAX_MESSAGES: usize = 2000;
const MAX_MESSAGE_BYTES: usize = 3_000_000;
const MAX_TOOLS: usize = 256;
const MAX_TOOL_BYTES: usize = 400_000;
pub const DEFAULT_OUTPUT_TOKENS: u64 = 4096;
/// Larger requests are lowered to this rather than refused: harnesses ask for 32k to 64k and handle a short
/// answer better than an error. It also bounds the output part of the reservation.
pub const MAX_OUTPUT_TOKENS: u64 = 32_768;
/// An image part is `{"type":"image_url","image_url":{"url": ...}}` with an https URL or a base64 data URI.
fn image_url(part: &Value) -> Option<&str> {
    if part.get("type").and_then(Value::as_str) != Some("image_url") {
        return None;
    }
    let url = part.pointer("/image_url/url").and_then(Value::as_str)?;
    let ok = url.starts_with("https://")
        || ["png", "jpeg", "webp", "gif"]
            .iter()
            .any(|kind| url.starts_with(&format!("data:image/{kind};base64,")));
    ok.then_some(url)
}
/// A sound part is `{"type":"input_audio","input_audio":{"data": base64, "format": "wav" | "mp3"}}`; returns the data.
fn input_audio(part: &Value) -> Option<&str> {
    if part.get("type").and_then(Value::as_str) != Some("input_audio") {
        return None;
    }
    let format = part.pointer("/input_audio/format").and_then(Value::as_str)?;
    let data = part.pointer("/input_audio/data").and_then(Value::as_str)?;
    let ok = matches!(format, "wav" | "mp3") && !data.is_empty() && data.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
    ok.then_some(data)
}
fn content_part_ok(part: &Value) -> bool {
    match part.get("type").and_then(Value::as_str) {
        Some("text") => part.get("text").is_some_and(Value::is_string),
        Some("image_url") => image_url(part).is_some(),
        Some("input_audio") => input_audio(part).is_some(),
        _ => false,
    }
}
/// A message is plain text, a user turn made of text and image parts, or an assistant turn that only carries tool
/// calls (`content: null`). Tool results use the `tool` role with string content, so they pass the first branch.
fn token_message_ok(message: &Value) -> bool {
    match message.get("content") {
        Some(Value::String(_)) => true,
        Some(Value::Array(parts)) => message.get("role").and_then(Value::as_str) == Some("user") && !parts.is_empty() && parts.iter().all(content_part_ok),
        Some(Value::Null) | None => {
            message.get("role").and_then(Value::as_str) == Some("assistant")
                && message.get("tool_calls").and_then(Value::as_array).is_some_and(|calls| !calls.is_empty())
        }
        _ => false,
    }
}
/// (image count, bytes of image URLs) across all messages.
fn image_stats(messages: &[Value]) -> (usize, usize) {
    let urls = messages
        .iter()
        .filter_map(|m| m.get("content").and_then(Value::as_array))
        .flatten()
        .filter_map(image_url);
    urls.fold((0, 0), |(n, bytes), url| (n + 1, bytes + url.len()))
}
/// (sound count, bytes of sound data) across all messages.
fn audio_stats(messages: &[Value]) -> (usize, usize) {
    let clips = messages
        .iter()
        .filter_map(|m| m.get("content").and_then(Value::as_array))
        .flatten()
        .filter_map(input_audio);
    clips.fold((0, 0), |(n, bytes), data| (n + 1, bytes + data.len()))
}
/// Validates a token-priced request and returns the prompt size in bytes (messages plus tool definitions),
/// which drives the reservation. Tools are passed through to the upstream untouched.
pub fn token_request_input_bytes(body: &Value) -> Result<usize> {
    let messages = body.get("messages").and_then(Value::as_array).ok_or(bad("messages required"))?;
    if messages.is_empty() || messages.len() > MAX_MESSAGES || !messages.iter().all(token_message_ok) {
        return Err(bad("Token-priced requests support up to 2000 text, image, sound or tool-call messages"));
    }
    let (images, image_bytes) = image_stats(messages);
    if images > MAX_IMAGES_PER_REQUEST {
        return Err(bad("At most 20 images per request"));
    }
    let (clips, audio_bytes) = audio_stats(messages);
    if clips > MAX_AUDIO_PER_REQUEST {
        return Err(bad("At most 1 sound clip per request"));
    }
    let raw_bytes = serde_json::to_vec(messages).map_err(|_| bad("Invalid messages"))?.len();
    let message_bytes = raw_bytes.saturating_sub(image_bytes).saturating_sub(audio_bytes) + images * IMAGE_BYTES_EQUIVALENT + clips * AUDIO_BYTES_EQUIVALENT;
    if message_bytes > MAX_MESSAGE_BYTES {
        return Err(bad("Messages are too large for token billing"));
    }
    if body.get("functions").is_some() || body.get("function_call").is_some() {
        return Err(bad("Use tools instead of the legacy functions parameter"));
    }
    let tool_bytes = match body.get("tools") {
        None => 0,
        Some(Value::Array(tools))
            if !tools.is_empty()
                && tools.len() <= MAX_TOOLS
                && tools.iter().all(|tool| {
                    tool.get("type").and_then(Value::as_str) == Some("function")
                        && tool.pointer("/function/name").and_then(Value::as_str).is_some_and(|name| !name.is_empty())
                }) =>
        {
            serde_json::to_vec(tools).map_err(|_| bad("Invalid tools"))?.len()
        }
        Some(_) => {
            return Err(bad("tools must be a list of up to 256 function definitions"));
        }
    };
    if tool_bytes > MAX_TOOL_BYTES {
        return Err(bad("Tool definitions are too large for token billing"));
    }
    Ok(message_bytes + tool_bytes)
}
/// Request fields that reach the provider on token-priced models. Anything else is dropped, so a caller cannot
/// add provider-side options that raise cost beyond what the reservation and settlement account for.
const TOKEN_REQUEST_FIELDS: &[&str] = &[
    "model",
    "messages",
    "stream",
    "max_completion_tokens",
    "temperature",
    "top_p",
    "stop",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    "presence_penalty",
    "frequency_penalty",
    "seed",
    "response_format",
    "reasoning_effort",
];
/// Some providers (Gemini) report thinking tokens only in `total_tokens`, not in `completion_tokens`. They are
/// still output tokens the provider charges for, so bill them: output becomes `total - prompt` when that is
/// larger, and the difference is recorded as reasoning. Never lowers a reported number.
pub fn with_hidden_reasoning(usage: &Value, input: i64, output: i64, reasoning: Option<i64>) -> (i64, Option<i64>) {
    let hidden = usage
        .get("total_tokens")
        .and_then(Value::as_i64)
        .map_or(0, |total| total.saturating_sub(input).saturating_sub(output))
        .max(0);
    if hidden == 0 {
        (output, reasoning)
    } else {
        (output.saturating_add(hidden), Some(reasoning.unwrap_or(0).max(hidden)))
    }
}
/// Makes the usage we return match what we bill, so a customer's numbers add up to their charge.
pub fn show_billed_usage(usage: &mut Value, output: i64, reasoning: Option<i64>) {
    let Some(object) = usage.as_object_mut() else {
        return;
    };
    object.insert("completion_tokens".into(), json!(output));
    if let Some(tokens) = reasoning {
        let details = object.entry("completion_tokens_details").or_insert_with(|| json!({}));
        if let Some(details) = details.as_object_mut() {
            details.insert("reasoning_tokens".into(), json!(tokens));
        }
    }
}
/// Keeps only supported fields. `n` is refused outright: several choices multiply output tokens, while the
/// reservation covers one.
pub fn token_request_body(body: &Value) -> Result<Value> {
    let object = body.as_object().ok_or(bad("Request must be an object"))?;
    if object.get("n").is_some_and(|n| n.as_u64() != Some(1)) {
        return Err(bad("Only n=1 is supported"));
    }
    let mut clean = serde_json::Map::new();
    for key in TOKEN_REQUEST_FIELDS {
        if let Some(value) = object.get(*key) {
            clean.insert((*key).to_string(), value.clone());
        }
    }
    Ok(Value::Object(clean))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rates_and_usage_round_up_to_millicredits() {
        let input = rate_micros("0.20").unwrap();
        let output = rate_micros("0.80").unwrap();
        assert_eq!(token_cost(1_000_000, 1_000_000, input, output), Some(1000));
        assert_eq!(token_cost(100, 50, input, output), Some(1));
        assert_eq!(token_cost(0, 0, input, output), Some(0));
        assert!(token_cost(-1, 0, input, output).is_none());
        assert!(rate_micros("1e2").is_none());
        assert!(rate_micros("0.0000001").is_none());
    }

    fn weather_tool() -> Value {
        json!({"type":"function","function":{"name":"get_weather","parameters":{"type":"object"}}})
    }

    #[test]
    fn token_requests_accept_tools_and_tool_turns() {
        let body = json!({
            "model": "tara/mid",
            "tools": [weather_tool()],
            "messages": [
                {"role":"user","content":"Weather in Yangon?"},
                {"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"get_weather","arguments":"{}"}}]},
                {"role":"tool","tool_call_id":"c1","content":"31C"}
            ]
        });
        let bytes = token_request_input_bytes(&body).unwrap();
        let without_tools = {
            let mut b = body.clone();
            b.as_object_mut().unwrap().remove("tools");
            token_request_input_bytes(&b).unwrap()
        };
        assert!(bytes > without_tools, "tool definitions count toward the reservation");
    }

    #[test]
    fn token_requests_reject_malformed_tools_and_content() {
        let msg = json!([{"role":"user","content":"hi"}]);
        for tools in [json!([]), json!("x"), json!([{"type":"function"}]), json!([{"type":"retrieval"}])] {
            assert!(token_request_input_bytes(&json!({"messages": msg, "tools": tools})).is_err());
        }
        assert!(token_request_input_bytes(&json!({"messages": msg, "functions": []})).is_err());
        // null content is only allowed on an assistant turn that carries tool calls
        assert!(token_request_input_bytes(&json!({"messages":[{"role":"user","content":null}]})).is_err());
        assert!(token_request_input_bytes(&json!({"messages":[{"role":"assistant","content":null}]})).is_err());
        // image parts: only user turns, only https or base64 data URIs, at most 4
        let png = "data:image/png;base64,iVBORw0KGgo=";
        let img = |url: &str| json!({"type":"image_url","image_url":{"url":url}});
        let with = |parts: Vec<Value>| json!({"messages":[{"role":"user","content":parts}]});
        assert!(token_request_input_bytes(&with(vec![json!({"type":"text","text":"hi"}), img(png)])).is_ok());
        assert!(token_request_input_bytes(&with(vec![img("https://example.com/a.png")])).is_ok());
        assert!(token_request_input_bytes(&with(vec![img("http://example.com/a.png")])).is_err());
        assert!(token_request_input_bytes(&with(vec![img("file:///etc/passwd")])).is_err());
        assert!(token_request_input_bytes(&with(vec![img("data:text/html;base64,AAAA")])).is_err());
        assert!(token_request_input_bytes(&with(vec![json!({"type":"input_audio"})])).is_err());
        // sound: only wav or mp3 base64, one clip, charged flat like an image
        let clip = |format: &str, data: &str| json!({"type":"input_audio","input_audio":{"data":data,"format":format}});
        assert!(token_request_input_bytes(&with(vec![json!({"type":"text","text":"hi"}), clip("wav", "UklGRg==")])).is_ok());
        assert!(token_request_input_bytes(&with(vec![clip("mp3", "SUQz")])).is_ok());
        assert!(token_request_input_bytes(&with(vec![clip("ogg", "SUQz")])).is_err());
        assert!(token_request_input_bytes(&with(vec![clip("wav", "")])).is_err());
        assert!(token_request_input_bytes(&with(vec![clip("wav", "not base64!")])).is_err());
        assert!(token_request_input_bytes(&with(vec![clip("wav", "UklGRg=="), clip("wav", "UklGRg==")])).is_err());
        let loud = "A".repeat(4_000_000);
        let one = token_request_input_bytes(&with(vec![clip("wav", "UklGRg==")])).unwrap();
        assert!(token_request_input_bytes(&with(vec![clip("wav", &loud)])).unwrap().abs_diff(one) < 100);
        assert!(token_request_input_bytes(&with(vec![])).is_err());
        assert!(token_request_input_bytes(&with(vec![img(png); 21])).is_err());
        assert!(token_request_input_bytes(&json!({"messages":[{"role":"assistant","content":[{"type":"text","text":"x"}]}]})).is_err());
        // a huge base64 payload counts as one flat image, not by its size
        let big = format!("data:image/png;base64,{}", "A".repeat(500_000));
        let small = token_request_input_bytes(&with(vec![img(png)])).unwrap();
        assert!(token_request_input_bytes(&with(vec![img(&big)])).unwrap().abs_diff(small) < 100);
    }
}
