//! Native Amazon Bedrock (Converse and InvokeModel), copied from akmrouter.
//! Native AWS Bedrock provider (Converse API).
//!
//! Clients speak the OpenAI chat API to us. This module converts the request to Converse and the answer back,
//! so routing and billing see an ordinary OpenAI-shaped provider. It is the only AWS provider: Claude,
//! Amazon Nova, embeddings, rerank and image models are all served through it.
use bytes::{Bytes, BytesMut};
use futures_util::{Stream, StreamExt};
use serde_json::{Map, Value, json};
use std::{
    collections::{HashMap, VecDeque},
    pin::Pin,
    time::{SystemTime, UNIX_EPOCH},
};

pub const PROVIDER: &str = "bedrock";

/// `POST {base}/model/{id}/converse[-stream]`. Ids contain `:` (and sometimes `/`), which must be escaped.
pub fn url(base: &str, upstream_model: &str, streamed: bool) -> String {
    let id = upstream_model.replace('%', "%25").replace(':', "%3A").replace('/', "%2F");
    let action = if streamed { "converse-stream" } else { "converse" };
    format!("{}/model/{id}/{action}", base.trim_end_matches('/'))
}

/// `POST {base}/model/{id}/invoke`: the model-specific API used by embedding and rerank models.
pub fn invoke_url(base: &str, upstream_model: &str) -> String {
    let id = upstream_model.replace('%', "%25").replace(':', "%3A").replace('/', "%2F");
    format!("{}/model/{id}/invoke", base.trim_end_matches('/'))
}

fn push(messages: &mut Vec<(String, Vec<Value>)>, role: &str, content: Vec<Value>) {
    if content.is_empty() {
        return;
    }
    // Converse requires strictly alternating roles, so consecutive turns of one role are merged.
    match messages.last_mut() {
        Some((last, blocks)) if last == role => blocks.extend(content),
        _ => messages.push((role.to_owned(), content)),
    }
}

fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| p["type"] == "text")
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn image_block(url: &str) -> Result<Value, String> {
    let rest = url
        .strip_prefix("data:image/")
        .ok_or("Claude and Nova models accept images only as base64 data, not as URLs")?;
    let (format, data) = rest.split_once(";base64,").ok_or("Invalid image data")?;
    if !matches!(format, "png" | "jpeg" | "webp" | "gif") || data.is_empty() {
        return Err("Image must be base64 png, jpeg, webp or gif".into());
    }
    Ok(json!({"image":{"format":format,"source":{"bytes":data}}}))
}

fn user_blocks(content: &Value) -> Result<Vec<Value>, String> {
    match content {
        Value::String(s) if !s.is_empty() => Ok(vec![json!({"text":s})]),
        Value::Array(parts) => {
            let mut blocks = vec![];
            for part in parts {
                match part["type"].as_str() {
                    Some("text") => {
                        let t = part["text"].as_str().unwrap_or_default();
                        if !t.is_empty() {
                            blocks.push(json!({"text":t}));
                        }
                    }
                    Some("image_url") => blocks.push(image_block(part["image_url"]["url"].as_str().unwrap_or_default())?),
                    _ => return Err("Unsupported content part".into()),
                }
            }
            Ok(blocks)
        }
        _ => Ok(vec![]),
    }
}

/// Explicit prompt caching (`cachePoint`) is only sent where the model documents it on
/// Converse. Claude takes checkpoints in `system`, `tools` and `messages`; Kimi K3.1's explicit
/// caching lives on the OpenAI-compatible APIs, not Converse (Converse stays on best-effort
/// implicit caching, which already reports cache reads), and Nova/GLM document no explicit
/// form. An unsupported checkpoint risks a 400 the router will not retry, so when in doubt
/// nothing is sent.
fn explicit_cache(upstream_model: &str) -> bool {
    let id = upstream_model.to_ascii_lowercase();
    id.contains("anthropic") || id.contains("claude")
}

/// OpenAI chat request -> Converse request. The stable prefix (`tools`, then `system`) stays
/// first so implicit caches keep hitting; explicit checkpoints are added only where supported.
pub fn to_converse(body: &Value) -> Result<Value, String> {
    let mut system = vec![];
    let mut messages: Vec<(String, Vec<Value>)> = vec![];
    for m in body["messages"].as_array().ok_or("messages required")? {
        match m["role"].as_str() {
            Some("system" | "developer") => {
                let t = text_of(&m["content"]);
                if !t.is_empty() {
                    system.push(json!({"text":t}));
                }
            }
            Some("user") => push(&mut messages, "user", user_blocks(&m["content"])?),
            Some("assistant") => {
                let mut blocks = user_blocks(&m["content"])?;
                for call in m["tool_calls"].as_array().into_iter().flatten() {
                    let args = call["function"]["arguments"].as_str().unwrap_or("{}");
                    let input: Value = serde_json::from_str(args).unwrap_or_else(|_| json!({}));
                    blocks.push(json!({"toolUse":{
                        "toolUseId": call["id"], "name": call["function"]["name"],
                        "input": if input.is_object() { input } else { json!({}) }}}));
                }
                push(&mut messages, "assistant", blocks);
            }
            Some("tool") => {
                let t = text_of(&m["content"]);
                let t = if t.is_empty() { "(empty)".to_owned() } else { t };
                push(
                    &mut messages,
                    "user",
                    vec![json!({"toolResult":{"toolUseId": m["tool_call_id"], "content":[{"text":t}]}})],
                );
            }
            _ => return Err("Unsupported message role".into()),
        }
    }
    let mut out = Map::new();
    out.insert(
        "messages".into(),
        messages.into_iter().map(|(role, content)| json!({"role":role,"content":content})).collect(),
    );
    if !system.is_empty() {
        if explicit_cache(body["model"].as_str().unwrap_or("")) {
            system.push(json!({"cachePoint": {"type": "default"}}));
        }
        out.insert("system".into(), json!(system));
    }
    let mut config = Map::new();
    if let Some(v) = body.get("max_completion_tokens").or(body.get("max_tokens")) {
        config.insert("maxTokens".into(), v.clone());
    }
    if let Some(v) = body.get("temperature") {
        config.insert("temperature".into(), v.clone());
    }
    if let Some(v) = body.get("top_p") {
        config.insert("topP".into(), v.clone());
    }
    match body.get("stop") {
        Some(Value::String(s)) => {
            config.insert("stopSequences".into(), json!([s]));
        }
        Some(Value::Array(a)) => {
            config.insert("stopSequences".into(), json!(a));
        }
        _ => {}
    }
    if !config.is_empty() {
        out.insert("inferenceConfig".into(), Value::Object(config));
    }
    let choice = &body["tool_choice"];
    if let Some(tools) = body["tools"].as_array().filter(|t| !t.is_empty())
        && choice != "none"
    {
        let mut specs: Vec<Value> = tools
            .iter()
            .map(|t| {
                let f = &t["function"];
                let mut spec = json!({"name": f["name"], "inputSchema": {"json": if f["parameters"].is_object() { f["parameters"].clone() } else { json!({"type":"object","properties":{}}) }}});
                if let Some(d) = f["description"].as_str().filter(|d| !d.is_empty()) {
                    spec["description"] = json!(d);
                }
                json!({"toolSpec": spec})
            })
            .collect();
        if explicit_cache(body["model"].as_str().unwrap_or("")) {
            specs.push(json!({"cachePoint": {"type": "default"}}));
        }
        let mut cfg = json!({"tools": specs});
        if choice == "required" {
            cfg["toolChoice"] = json!({"any":{}});
        } else if let Some(name) = choice.pointer("/function/name") {
            cfg["toolChoice"] = json!({"tool":{"name":name}});
        }
        out.insert("toolConfig".into(), cfg);
    }
    Ok(Value::Object(out))
}

/// The thinking levels a chat offers for this model: each one the model was measured to treat differently.
/// Empty when it has no documented control; the switch is then not shown. Kimi K3.1 (measured
/// 2026-12-24, three calls each): `none` stops thinking, and `low`, `medium` and `high` each think more on average;
/// `xhigh` and `max` are not offered.
/// Nova 2 takes `low` and `medium` (see below).
pub fn efforts(upstream_model: &str) -> &'static [&'static str] {
    if upstream_model.contains("amazon.nova-2") {
        &["low", "medium"]
    } else if upstream_model.contains("moonshotai.kimi-k3.1") {
        &["none", "low", "medium", "high"]
    } else {
        &[]
    }
}

/// The first Nova models refuse a request that asks for more than this in one answer (Amazon's own message, 2026-12-04).
const NOVA_1_OUTPUT: u64 = 10_000;

/// Lowers `maxTokens` to what the model takes, where asking for more is refused instead of cut.
pub fn cap_output(converse: &mut Value, upstream_model: &str) {
    let first = ["amazon.nova-micro-v1", "amazon.nova-lite-v1", "amazon.nova-pro-v1"];
    let most = &mut converse["inferenceConfig"]["maxTokens"];
    if first.iter().any(|model| upstream_model.contains(model)) && most.as_u64().is_some_and(|asked| asked > NOVA_1_OUTPUT) {
        *most = json!(NOVA_1_OUTPUT);
    }
}

/// Turns `reasoning_effort` into what the model takes. Only models whose AWS documentation names a control get
/// one; the others reason, or not, on their own. Converse does not check these fields, so none is guessed.
pub fn add_reasoning(converse: &mut Value, upstream_model: &str, effort: &str) {
    let fields = if upstream_model.contains("amazon.nova-2") {
        // `high` refuses `maxTokens`, which is what keeps a call within the credit held for it.
        let effort = match effort {
            "low" => "low",
            "medium" | "high" | "xhigh" | "max" => "medium",
            _ => return,
        };
        json!({"reasoningConfig": {"type": "enabled", "maxReasoningEffort": effort}})
    } else if upstream_model.contains("moonshotai.kimi-k3.1") {
        json!({"reasoning_effort": if effort == "minimal" { "low" } else { effort }})
    } else {
        return;
    };
    converse["additionalModelRequestFields"] = fields;
}

fn finish_reason(stop: &str) -> &'static str {
    match stop {
        "max_tokens" | "model_context_window_exceeded" => "length",
        "tool_use" => "tool_calls",
        "content_filtered" | "guardrail_intervened" => "content_filter",
        _ => "stop",
    }
}

/// Bedrock's `inputTokens` excludes prompt-cache reads and writes, while `totalTokens` includes them. Report
/// them as prompt tokens (the OpenAI shape: `prompt_tokens` includes cached ones) and keep `total_tokens` equal
/// to prompt + completion. Passing `totalTokens` through made `with_hidden_reasoning` bill the cached prompt as
/// reasoning output.
fn usage(u: &Value) -> Value {
    let fresh = u["inputTokens"].as_u64().unwrap_or(0);
    let read = u["cacheReadInputTokens"].as_u64().unwrap_or(0);
    let write = u["cacheWriteInputTokens"].as_u64().unwrap_or(0);
    let input = fresh + read + write;
    let output = u["outputTokens"].as_u64().unwrap_or(0);
    let mut out = json!({"prompt_tokens": input, "completion_tokens": output, "total_tokens": input + output});
    if read + write > 0 {
        out["prompt_tokens_details"] = json!({"cached_tokens": read, "cache_write_tokens": write});
    }
    out
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn tool_arguments(input: &Value) -> String {
    if input.is_null() { "{}".into() } else { input.to_string() }
}

/// Converse response -> OpenAI chat completion.
pub fn from_converse(resp: &Value, model: &str) -> Value {
    let mut text = String::new();
    let mut reasoning = String::new();
    let mut calls = vec![];
    for block in resp.pointer("/output/message/content").and_then(Value::as_array).into_iter().flatten() {
        if let Some(t) = block["text"].as_str() {
            text.push_str(t);
        } else if let Some(t) = block.pointer("/reasoningContent/reasoningText/text").and_then(Value::as_str) {
            reasoning.push_str(t);
        } else if let Some(tool) = block.get("toolUse") {
            calls.push(json!({"id":tool["toolUseId"],"type":"function",
                "function":{"name":tool["name"],"arguments":tool_arguments(&tool["input"])}}));
        }
    }
    let mut message = json!({"role":"assistant","content": if text.is_empty() && !calls.is_empty() { Value::Null } else { json!(text) }});
    if !calls.is_empty() {
        message["tool_calls"] = json!(calls);
    }
    if !reasoning.is_empty() {
        message["reasoning_content"] = json!(reasoning);
    }
    json!({
        "id": format!("chatcmpl-{}", uuid::Uuid::new_v4()),
        "object": "chat.completion", "created": now(), "model": model,
        "choices": [{"index":0,"message":message,"finish_reason": finish_reason(resp["stopReason"].as_str().unwrap_or("end_turn"))}],
        "usage": usage(&resp["usage"]),
    })
}

pub struct Event {
    pub kind: String,
    pub exception: bool,
    pub payload: Value,
}

/// Decodes the AWS event-stream binary framing. CRCs are not checked: the stream is already inside TLS.
#[derive(Default)]
pub struct EventDecoder {
    buf: BytesMut,
}

fn parse_headers(mut h: &[u8]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    while h.len() >= 2 {
        let name_len = h[0] as usize;
        if h.len() < name_len + 2 {
            break;
        }
        let name = String::from_utf8_lossy(&h[1..=name_len]).into_owned();
        let ty = h[name_len + 1];
        h = &h[name_len + 2..];
        let fixed = match ty {
            0 | 1 => Some(0),
            2 => Some(1),
            3 => Some(2),
            4 => Some(4),
            5 | 8 => Some(8),
            9 => Some(16),
            6 | 7 => None,
            _ => return out,
        };
        let len = match fixed {
            Some(n) => n,
            None if h.len() >= 2 => 2 + u16::from_be_bytes([h[0], h[1]]) as usize,
            None => return out,
        };
        if h.len() < len {
            return out;
        }
        if ty == 7 {
            out.insert(name, String::from_utf8_lossy(&h[2..len]).into_owned());
        }
        h = &h[len..];
    }
    out
}

impl EventDecoder {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<Event> {
        self.buf.extend_from_slice(chunk);
        let mut events = vec![];
        while self.buf.len() >= 12 {
            let total = u32::from_be_bytes(self.buf[0..4].try_into().unwrap()) as usize;
            let headers_len = u32::from_be_bytes(self.buf[4..8].try_into().unwrap()) as usize;
            if total < 16 + headers_len || total > 16 * 1024 * 1024 {
                self.buf.clear(); // corrupt framing: nothing after this can be trusted
                break;
            }
            if self.buf.len() < total {
                break;
            }
            let frame = self.buf.split_to(total);
            let headers = parse_headers(&frame[12..12 + headers_len]);
            let exception = headers.get(":message-type").is_some_and(|t| t == "exception");
            let kind = headers
                .get(if exception { ":exception-type" } else { ":event-type" })
                .cloned()
                .unwrap_or_default();
            let payload = serde_json::from_slice(&frame[12 + headers_len..total - 4]).unwrap_or(Value::Null);
            events.push(Event { kind, exception, payload });
        }
        events
    }
}

/// Converse stream events -> OpenAI `chat.completion.chunk` SSE frames.
pub struct StreamTranslator {
    id: String,
    model: String,
    created: u64,
    tools: usize,
    tool_for_block: HashMap<u64, usize>,
    done: bool,
}

impl StreamTranslator {
    pub fn new(model: &str) -> Self {
        Self {
            id: format!("chatcmpl-{}", uuid::Uuid::new_v4()),
            model: model.to_owned(),
            created: now(),
            tools: 0,
            tool_for_block: HashMap::new(),
            done: false,
        }
    }
    fn frame(&self, choices: Value, usage: Option<Value>) -> String {
        let mut chunk = json!({"id":self.id,"object":"chat.completion.chunk","created":self.created,"model":self.model,"choices":choices});
        if let Some(u) = usage {
            chunk["usage"] = u;
        }
        format!("data: {chunk}\n\n")
    }
    fn delta(&self, delta: Value, finish: Value) -> String {
        self.frame(json!([{"index":0,"delta":delta,"finish_reason":finish}]), None)
    }
    pub fn event(&mut self, e: Event) -> Vec<String> {
        if self.done {
            return vec![];
        }
        if e.exception {
            self.done = true;
            let message = e.payload["message"].as_str().unwrap_or("Provider stream error");
            return vec![
                format!("data: {}\n\n", json!({"error":{"message":message,"type":e.kind}})),
                "data: [DONE]\n\n".into(),
            ];
        }
        let block = e.payload["contentBlockIndex"].as_u64().unwrap_or(0);
        match e.kind.as_str() {
            "messageStart" => {
                vec![self.delta(json!({"role":"assistant","content":""}), Value::Null)]
            }
            "contentBlockStart" => {
                let Some(tool) = e.payload.pointer("/start/toolUse") else {
                    return vec![];
                };
                let index = self.tools;
                self.tools += 1;
                self.tool_for_block.insert(block, index);
                vec![self.delta(
                    json!({"tool_calls":[{"index":index,"id":tool["toolUseId"],"type":"function","function":{"name":tool["name"],"arguments":""}}]}),
                    Value::Null,
                )]
            }
            "contentBlockDelta" => {
                let d = &e.payload["delta"];
                if let Some(t) = d["text"].as_str() {
                    vec![self.delta(json!({"content":t}), Value::Null)]
                } else if let Some(t) = d.pointer("/reasoningContent/text").and_then(Value::as_str) {
                    vec![self.delta(json!({"reasoning_content":t}), Value::Null)]
                } else if let (Some(input), Some(index)) = (d.pointer("/toolUse/input").and_then(Value::as_str), self.tool_for_block.get(&block)) {
                    vec![self.delta(json!({"tool_calls":[{"index":index,"function":{"arguments":input}}]}), Value::Null)]
                } else if d.get("toolUse").is_none() {
                    // A kind of piece we do not translate (a signature, a citation): kept as it came.
                    vec![self.delta(json!({"bedrock": [d]}), Value::Null)]
                } else {
                    vec![]
                }
            }
            "messageStop" => {
                let reason = e.payload["stopReason"].as_str().unwrap_or("end_turn");
                let mut chunk = json!([{"index":0,"delta":{},"finish_reason":finish_reason(reason)}]);
                // Bedrock's own word for it, which says more than ours.
                chunk[0]["stop_reason"] = json!(reason);
                vec![self.frame(chunk, None)]
            }
            "metadata" => {
                self.done = true;
                let mut chunk = json!({"id":self.id,"object":"chat.completion.chunk","created":self.created,"model":self.model,
                    "choices":[],"usage":usage(&e.payload["usage"]),"provider_usage":e.payload["usage"]});
                if let Some(metrics) = e.payload.get("metrics") {
                    chunk["metrics"] = metrics.clone();
                }
                vec![format!("data: {chunk}\n\n"), "data: [DONE]\n\n".into()]
            }
            _ => vec![],
        }
    }
    /// Called when the provider closes the stream.
    pub fn finish(&mut self) -> Vec<String> {
        if std::mem::replace(&mut self.done, true) {
            vec![]
        } else {
            vec!["data: [DONE]\n\n".into()]
        }
    }
}

type Upstream = Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send>>;
struct State {
    up: Upstream,
    decoder: EventDecoder,
    translator: StreamTranslator,
    queue: VecDeque<Bytes>,
    over: bool,
}

/// Wraps a Converse event stream as an OpenAI SSE byte stream.
pub fn translate_stream(
    up: impl Stream<Item = reqwest::Result<Bytes>> + Send + 'static,
    model: &str,
) -> impl Stream<Item = Result<Bytes, std::io::Error>> + Send + 'static {
    let state = State {
        up: Box::pin(up),
        decoder: EventDecoder::default(),
        translator: StreamTranslator::new(model),
        queue: VecDeque::new(),
        over: false,
    };
    futures_util::stream::unfold(state, |mut s| async move {
        loop {
            if let Some(bytes) = s.queue.pop_front() {
                return Some((Ok(bytes), s));
            }
            if s.over {
                return None;
            }
            match s.up.next().await {
                Some(Ok(chunk)) => {
                    for event in s.decoder.push(&chunk) {
                        for frame in s.translator.event(event) {
                            s.queue.push_back(Bytes::from(frame));
                        }
                    }
                }
                Some(Err(e)) => {
                    s.over = true;
                    return Some((Err(std::io::Error::other(e)), s));
                }
                None => {
                    s.over = true;
                    for frame in s.translator.finish() {
                        s.queue.push_back(Bytes::from(frame));
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Usage shape captured from Kimi K3 on 2026-12-01: cache reads/writes are excluded from `inputTokens` but
    /// included in `totalTokens`. They must bill as input, never as hidden reasoning output.
    #[test]
    fn the_first_novas_are_not_asked_for_more_than_they_give() {
        let asked = |model: &str, tokens: u64| {
            let mut body = json!({"inferenceConfig": {"maxTokens": tokens}});
            cap_output(&mut body, model);
            body["inferenceConfig"]["maxTokens"].as_u64().unwrap()
        };
        assert_eq!(asked("us.amazon.nova-pro-v1:0", 32_768), 10_000);
        assert_eq!(asked("us.amazon.nova-pro-v1:0", 500), 500);
        assert_eq!(asked("us.amazon.nova-2-lite-v1:0", 32_768), 32_768);
    }

    #[test]
    fn prompt_cache_tokens_are_input_not_hidden_reasoning() {
        for raw in [
            json!({"cacheReadInputTokens":0,"cacheWriteInputTokens":12592,"inputTokens":7,"outputTokens":50,"totalTokens":12649}),
            json!({"cacheReadInputTokens":12592,"cacheWriteInputTokens":0,"inputTokens":7,"outputTokens":36,"totalTokens":12635}),
        ] {
            let u = usage(&raw);
            let input = u["prompt_tokens"].as_i64().unwrap();
            let output = u["completion_tokens"].as_i64().unwrap();
            assert_eq!(input, 12599);
            assert_eq!(u["total_tokens"].as_i64().unwrap(), raw["totalTokens"].as_i64().unwrap());
            assert_eq!(crate::request::with_hidden_reasoning(&u, input, output, None), (output, None));
        }
        let plain = usage(&json!({"inputTokens":7,"outputTokens":3,"totalTokens":10}));
        assert_eq!(plain["prompt_tokens"], 7);
        assert_eq!(plain["total_tokens"], 10);
    }

    /// One event-stream frame with zeroed CRCs (the decoder does not check them).
    fn frame(headers: &[(&str, &str)], payload: &Value) -> Vec<u8> {
        let mut h = vec![];
        for (name, value) in headers {
            h.push(name.len() as u8);
            h.extend(name.as_bytes());
            h.push(7);
            h.extend((value.len() as u16).to_be_bytes());
            h.extend(value.as_bytes());
        }
        let p = payload.to_string().into_bytes();
        let total = 16 + h.len() + p.len();
        let mut out = vec![];
        out.extend((total as u32).to_be_bytes());
        out.extend((h.len() as u32).to_be_bytes());
        out.extend([0; 4]);
        out.extend(h);
        out.extend(p);
        out.extend([0; 4]);
        out
    }
    fn event(kind: &str, payload: Value) -> Vec<u8> {
        frame(&[(":message-type", "event"), (":event-type", kind)], &payload)
    }

    #[test]
    fn escapes_model_ids_in_urls() {
        assert_eq!(
            url("https://x.com/", "global.anthropic.claude-haiku-4-5-20251001-v1:0", true),
            "https://x.com/model/global.anthropic.claude-haiku-4-5-20251001-v1%3A0/converse-stream"
        );
    }

    #[test]
    fn translates_request_with_system_tools_images_and_merges_turns() {
        let body = json!({
            "model":"m","max_completion_tokens":100,"temperature":0.5,"top_p":0.9,"stop":"END",
            "tool_choice":"required",
            "tools":[{"type":"function","function":{"name":"w","description":"d","parameters":{"type":"object"}}}],
            "messages":[
                {"role":"system","content":"be brief"},
                {"role":"user","content":[{"type":"text","text":"look"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA"}}]},
                {"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"w","arguments":"{\"a\":1}"}}]},
                {"role":"tool","tool_call_id":"c1","content":"31C"},
                {"role":"user","content":"thanks"}
            ]
        });
        let out = to_converse(&body).unwrap();
        assert_eq!(out["system"][0]["text"], "be brief");
        assert_eq!(
            out["inferenceConfig"],
            json!({"maxTokens":100,"temperature":0.5,"topP":0.9,"stopSequences":["END"]})
        );
        assert_eq!(out["toolConfig"]["toolChoice"], json!({"any":{}}));
        assert_eq!(out["toolConfig"]["tools"][0]["toolSpec"]["inputSchema"]["json"]["type"], "object");
        let m = out["messages"].as_array().unwrap();
        // user, assistant(toolUse), user(toolResult + "thanks" merged)
        assert_eq!(m.len(), 3);
        assert_eq!(m[0]["content"][1]["image"]["format"], "png");
        assert_eq!(m[0]["content"][1]["image"]["source"]["bytes"], "AAAA");
        assert_eq!(m[1]["content"][0]["toolUse"]["input"], json!({"a":1}));
        assert_eq!(m[2]["content"][0]["toolResult"]["toolUseId"], "c1");
        assert_eq!(m[2]["content"][1]["text"], "thanks");
    }

    /// Explicit checkpoints go after the stable prefix, and only where documented: Claude on
    /// Converse. Kimi's explicit caching is an OpenAI-API shape, so Converse must not send it
    /// (a provider 400 there is not retried); Nova and GLM stay implicit.
    #[test]
    fn cache_points_are_sent_only_where_converse_supports_them() {
        let body = |model: &str| {
            json!({"model": model, "messages": [{"role": "system", "content": "be brief"}, {"role": "user", "content": "hi"}],
                "tools": [{"type": "function", "function": {"name": "w", "parameters": {"type": "object"}}}]})
        };
        let claude = to_converse(&body("global.anthropic.claude-haiku-4-5-20251001-v1:0")).unwrap();
        assert_eq!(claude["system"].as_array().unwrap().last(), Some(&json!({"cachePoint": {"type": "default"}})));
        assert_eq!(
            claude["toolConfig"]["tools"].as_array().unwrap().last(),
            Some(&json!({"cachePoint": {"type": "default"}}))
        );
        for model in ["global.moonshotai.kimi-k3.1", "global.amazon.nova-2-lite-v1:0", "zai.glm-5"] {
            let out = to_converse(&body(model)).unwrap();
            assert!(out["system"].as_array().unwrap().iter().all(|b| b.get("cachePoint").is_none()), "{model}");
            assert!(
                out["toolConfig"]["tools"].as_array().unwrap().iter().all(|b| b.get("cachePoint").is_none()),
                "{model}"
            );
        }
    }

    #[test]
    fn refuses_image_urls_and_unknown_roles() {
        let url = json!({"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://a.com/x.png"}}]}]});
        assert!(to_converse(&url).is_err());
        assert!(to_converse(&json!({"messages":[{"role":"function","content":"x"}]})).is_err());
    }

    #[test]
    fn tool_choice_none_drops_tools() {
        let body = json!({"tool_choice":"none","tools":[{"type":"function","function":{"name":"w"}}],"messages":[{"role":"user","content":"hi"}]});
        assert!(to_converse(&body).unwrap().get("toolConfig").is_none());
    }

    #[test]
    fn translates_response() {
        let resp = json!({"output":{"message":{"role":"assistant","content":[
            {"text":"hi"},{"toolUse":{"toolUseId":"t","name":"w","input":{"a":1}}}]}},
            "stopReason":"tool_use","usage":{"inputTokens":10,"outputTokens":5,"totalTokens":15}});
        let out = from_converse(&resp, "claude-haiku-4.5");
        assert_eq!(out["model"], "claude-haiku-4.5");
        assert_eq!(out["choices"][0]["finish_reason"], "tool_calls");
        assert_eq!(out["choices"][0]["message"]["content"], "hi");
        assert_eq!(out["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"], "{\"a\":1}");
        assert_eq!(out["usage"], json!({"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}));
    }

    #[test]
    fn decodes_frames_split_across_chunks() {
        let mut bytes = event("messageStart", json!({"role":"assistant"}));
        bytes.extend(event("contentBlockDelta", json!({"contentBlockIndex":0,"delta":{"text":"hello"}})));
        let mut dec = EventDecoder::default();
        let (a, b) = bytes.split_at(30);
        assert!(dec.push(a).is_empty());
        let events = dec.push(b);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, "messageStart");
        assert_eq!(events[1].payload["delta"]["text"], "hello");
    }

    #[test]
    fn streams_text_tool_call_and_usage() {
        let mut t = StreamTranslator::new("claude");
        let mut frames = vec![];
        for (kind, payload) in [
            ("messageStart", json!({"role":"assistant"})),
            ("contentBlockDelta", json!({"contentBlockIndex":0,"delta":{"text":"Hi"}})),
            (
                "contentBlockStart",
                json!({"contentBlockIndex":1,"start":{"toolUse":{"toolUseId":"t1","name":"w"}}}),
            ),
            ("contentBlockDelta", json!({"contentBlockIndex":1,"delta":{"toolUse":{"input":"{\"a\":1}"}}})),
            ("messageStop", json!({"stopReason":"tool_use"})),
            ("metadata", json!({"usage":{"inputTokens":7,"outputTokens":3,"totalTokens":10}})),
        ] {
            frames.extend(t.event(Event {
                kind: kind.into(),
                exception: false,
                payload,
            }));
        }
        frames.extend(t.finish());
        let joined = frames.join("");
        assert!(joined.contains("\"content\":\"Hi\""));
        assert!(joined.contains("\"id\":\"t1\""));
        assert!(joined.contains("\"arguments\":\"{\\\"a\\\":1}\""));
        assert!(joined.contains("\"finish_reason\":\"tool_calls\""));
        assert!(joined.contains("\"prompt_tokens\":7"));
        assert_eq!(joined.matches("[DONE]").count(), 1);
    }

    #[test]
    fn reasoning_is_passed_on_whole_and_streamed() {
        let resp = json!({"output":{"message":{"role":"assistant","content":[
            {"reasoningContent":{"reasoningText":{"text":"First, ","signature":"s"}}},{"text":"hi"}]}},
            "stopReason":"end_turn","usage":{"inputTokens":1,"outputTokens":2,"totalTokens":3}});
        let message = &from_converse(&resp, "m")["choices"][0]["message"];
        assert_eq!((&message["reasoning_content"], &message["content"]), (&json!("First, "), &json!("hi")));

        let mut t = StreamTranslator::new("m");
        let frames = t.event(Event {
            kind: "contentBlockDelta".into(),
            exception: false,
            payload: json!({"contentBlockIndex":0,"delta":{"reasoningContent":{"text":"First, "}}}),
        });
        assert!(frames[0].contains("\"reasoning_content\":\"First, \""));
    }

    #[test]
    fn what_bedrock_says_beyond_the_reply_is_passed_on() {
        let mut t = StreamTranslator::new("m");
        let mut said = |kind: &str, payload: Value| {
            t.event(Event {
                kind: kind.into(),
                exception: false,
                payload,
            })
            .join("")
        };
        let piece = said("contentBlockDelta", json!({"delta":{"reasoningContent":{"signature":"s"}}}));
        assert!(piece.contains("\"bedrock\":[{\"reasoningContent\":{\"signature\":\"s\"}}]"));
        assert!(said("messageStop", json!({"stopReason":"guardrail_intervened"})).contains("\"stop_reason\":\"guardrail_intervened\""));
        let end = said(
            "metadata",
            json!({"metrics":{"latencyMs":9},"usage":{"inputTokens":1,"outputTokens":2,"totalTokens":3}}),
        );
        assert!(end.contains("\"metrics\":{\"latencyMs\":9}") && end.contains("\"inputTokens\":1"));
    }

    #[test]
    fn reasoning_effort_is_sent_only_in_a_documented_form() {
        let fields = |model: &str, effort: &str| {
            let mut converse = json!({});
            add_reasoning(&mut converse, model, effort);
            converse["additionalModelRequestFields"].clone()
        };
        let nova = |effort: &str| json!({"reasoningConfig":{"type":"enabled","maxReasoningEffort":effort}});
        assert_eq!(fields("global.amazon.nova-2-lite-v1:0", "low"), nova("low"));
        assert_eq!(fields("global.amazon.nova-2-lite-v1:0", "max"), nova("medium"));
        assert_eq!(fields("global.amazon.nova-2-lite-v1:0", "none"), Value::Null);
        assert_eq!(fields("global.moonshotai.kimi-k3.1", "max"), json!({"reasoning_effort":"max"}));
        assert_eq!(fields("global.moonshotai.kimi-k3.1", "minimal"), json!({"reasoning_effort":"low"}));
        assert_eq!(fields("zai.glm-5", "high"), Value::Null);
    }

    #[test]
    fn every_offered_effort_reaches_the_model() {
        for model in ["global.amazon.nova-2-lite-v1:0", "global.moonshotai.kimi-k3.1"] {
            for effort in efforts(model) {
                let mut converse = json!({});
                add_reasoning(&mut converse, model, effort);
                assert!(!converse["additionalModelRequestFields"].is_null(), "{model} {effort}");
            }
        }
        assert!(efforts("zai.glm-5").is_empty());
    }

    #[test]
    fn exceptions_end_the_stream_with_an_error() {
        let mut t = StreamTranslator::new("claude");
        let frames = t.event(Event {
            kind: "throttlingException".into(),
            exception: true,
            payload: json!({"message":"slow down"}),
        });
        assert!(frames[0].contains("slow down"));
        assert!(t.finish().is_empty());
    }
}
