//! Sends one chat request through a model's providers: best route first, falling back on provider faults.
//! Adapted from akmrouter's `chat_routed`.
use std::time::{Duration, Instant};

use axum::body::Body;
use serde_json::{Value, json};
use tara_db::{Error, StatusCode, bad};

use crate::{Gateway, bedrock, config::Api, gemini, nvidia, opencode, record};

/// A streamed answer sends its headers as soon as the provider starts, so a long wait means it is stuck.
const STREAM_HEADER_TIMEOUT: Duration = Duration::from_secs(30);

/// A successful answer, in the OpenAI format whatever the provider speaks.
pub struct Answer {
    pub status: u16,
    pub body: Body,
}

/// Sarvam's chat models read text only and refuse a picture, which would end a chat that ever held one. Each message
/// made of parts becomes plain text, with a note where a picture was.
fn words_only(mut body: Value) -> Value {
    const UNSEEN: &str = "[A picture was here. You cannot see pictures with this model: say so if it matters, and suggest another model.]";
    for message in body["messages"].as_array_mut().into_iter().flatten() {
        let Some(parts) = message["content"].as_array() else { continue };
        let text: Vec<&str> = parts
            .iter()
            .map(|part| {
                if part["type"] == "image_url" {
                    UNSEEN
                } else {
                    part["text"].as_str().unwrap_or_default()
                }
            })
            .collect();
        message["content"] = Value::String(text.join("\n"));
    }
    body
}

/// Some programs write `"tool_calls": null` on a message that calls nothing. Most providers read it as none, but strict ones
/// refuse the whole request, so it is left out.
fn drop_null_calls(body: &mut Value) {
    for message in body.get_mut("messages").and_then(Value::as_array_mut).into_iter().flatten() {
        if let Some(message) = message.as_object_mut()
            && message.get("tool_calls").is_some_and(Value::is_null)
        {
            message.remove("tool_calls");
        }
    }
}

/// Tries the routes of `record.model` and fills `record` with what happened, success or not.
pub async fn send(gateway: &Gateway, mut body: Value, record: &mut record::Generation, started: Instant) -> Result<Answer, Error> {
    drop_null_calls(&mut body);
    let model = record.model.clone();
    let streamed = record.streamed;
    let table = gateway.table();
    // Only a model that Gemini serves needs the signed copy; everyone else gets the calls without it.
    let signed = table
        .routes_for(&model, "chat")
        .iter()
        .any(|route| route.provider == gemini::PROVIDER)
        .then(|| {
            let mut signed = body.clone();
            gemini::sign(&mut signed);
            signed
        });
    gemini::unsign(&mut body);
    for route in gateway.health.order(table.routes_for(&model, "chat")) {
        let Some(provider) = gateway.provider_for(route) else { continue };
        record.attempts += 1;
        record.provider = Some(route.provider.clone());
        record.upstream_model = Some(route.upstream_model.clone());
        body["model"] = json!(route.upstream_model);
        let attempt_started = Instant::now();
        let native = provider.api == Api::Bedrock;
        let request = if native {
            let mut converse = bedrock::to_converse(&body).map_err(|message| bad(&message))?;
            bedrock::cap_output(&mut converse, &route.upstream_model);
            if let Some(effort) = body["reasoning_effort"].as_str() {
                bedrock::add_reasoning(&mut converse, &route.upstream_model, effort);
            }
            gateway
                .client
                .post(bedrock::url(&provider.base, &route.upstream_model, streamed))
                .json(&converse)
        } else if route.provider == nvidia::PROVIDER {
            // Its own copy: a fallback to another route still gets the body as the caller sent it.
            let mut sent = body.clone();
            nvidia::add_reasoning(&mut sent, &route.upstream_model);
            gateway
                .client
                .post(format!("{}/chat/completions", provider.base.trim_end_matches('/')))
                .json(&sent)
        } else if route.provider == gemini::PROVIDER {
            let mut sent = signed.clone().unwrap_or_else(|| body.clone());
            sent["model"] = json!(route.upstream_model);
            gateway
                .client
                .post(format!("{}/chat/completions", provider.base.trim_end_matches('/')))
                .json(&sent)
        } else if provider.api == Api::Sarvam {
            // Its current chat API is under /v2; its speech and translation APIs are not.
            gateway
                .client
                .post(format!("{}/v2/chat/completions", provider.base.trim_end_matches('/')))
                .json(&words_only(body.clone()))
        } else {
            gateway
                .client
                .post(format!("{}/chat/completions", provider.base.trim_end_matches('/')))
                .json(&body)
        };
        let mut request = request.bearer_auth(&provider.key);
        for (name, value) in &provider.headers {
            request = request.header(*name, value);
        }
        if route.provider == opencode::PROVIDER {
            request = request
                .header(reqwest::header::USER_AGENT, opencode::USER_AGENT)
                .header("x-opencode-session", opencode::session(record.account, &body));
        }
        // A cold-starting provider gets its own first-byte budget, and a longer whole-request timeout with it.
        let request = match provider.first_byte_timeout {
            Some(wait) => request.timeout(wait + Duration::from_secs(150)),
            None => request,
        };
        let response = if streamed {
            tokio::time::timeout(provider.first_byte_timeout.unwrap_or(STREAM_HEADER_TIMEOUT), request.send())
                .await
                .ok()
        } else {
            Some(request.send().await)
        };
        let ttfb = attempt_started.elapsed().as_millis() as i64;
        let (upstream, status, error, request_id, timed_out) = match response {
            None => (None, 504, Some("timeout waiting for first byte".to_string()), None, true),
            Some(Err(e)) => {
                let kind = if e.is_timeout() {
                    "timeout"
                } else if e.is_connect() {
                    "connection failed"
                } else {
                    "network error"
                };
                (None, 502, Some(kind.to_string()), None, e.is_timeout() || e.is_connect())
            }
            Some(Ok(up)) => {
                let status = up.status().as_u16();
                let id = provider_request_id(up.headers());
                if up.status().is_success() {
                    (Some(up), status, None, id, false)
                } else {
                    let text: String = up.text().await.unwrap_or_default().chars().take(300).collect();
                    (None, status, Some(format!("HTTP {status}: {text}")), id, false)
                }
            }
        };
        // A 4xx other than auth, billing and rate limits means the request was bad, not the provider.
        let provider_fault = upstream.is_none() && matches!(status, 401 | 402 | 403 | 429 | 500..=599);
        // A scale-to-zero provider that merely timed out is waking up: leave its health alone.
        if !(provider.serverless && timed_out) {
            gateway.health.record(route, !provider_fault, ttfb);
        }
        record::attempt(
            &gateway.db,
            record::Attempt {
                generation: record.id,
                attempt: record.attempts,
                provider: route.provider.clone(),
                upstream_model: route.upstream_model.clone(),
                status,
                ttfb_ms: ttfb,
                error: error.clone(),
                provider_request_id: request_id.clone(),
            },
        );
        record.status = status;
        record.error = error;
        record.provider_request_id = request_id;
        record.latency_ms = started.elapsed().as_millis() as i64;
        let Some(up) = upstream else {
            if provider_fault {
                continue;
            }
            return Err(Error(
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                "The provider rejected the request. Check the model and parameters.".into(),
            ));
        };
        record.ttfb_ms = Some(record.latency_ms);
        let body = match (native, streamed) {
            (false, true) => Body::from_stream(ensure_done(up.bytes_stream())),
            (false, false) => Body::from_stream(up.bytes_stream()),
            (true, true) => Body::from_stream(bedrock::translate_stream(up.bytes_stream(), &model)),
            (true, false) => {
                let unreadable = || Error(StatusCode::BAD_GATEWAY, "The provider returned an unreadable response.".into());
                let bytes = up.bytes().await.map_err(|_| unreadable())?;
                let converse: Value = serde_json::from_slice(&bytes).map_err(|_| unreadable())?;
                Body::from(bedrock::from_converse(&converse, &model).to_string())
            }
        };
        return Ok(Answer { status, body });
    }
    record.status = 502;
    record.latency_ms = started.elapsed().as_millis() as i64;
    record.error.get_or_insert_with(|| "no configured provider".into());
    Err(Error(StatusCode::BAD_GATEWAY, "This model is unavailable right now. Try again shortly.".into()))
}

/// Appends `data: [DONE]` when a provider ends its stream without it.
fn ensure_done<S>(up: S) -> impl futures_util::Stream<Item = Result<bytes::Bytes, reqwest::Error>>
where
    S: futures_util::Stream<Item = Result<bytes::Bytes, reqwest::Error>> + Unpin,
{
    use futures_util::StreamExt;
    futures_util::stream::unfold((up, Vec::<u8>::new(), false), |(mut up, mut tail, finished)| async move {
        if finished {
            return None;
        }
        match up.next().await {
            Some(Ok(chunk)) => {
                tail.extend_from_slice(&chunk);
                if tail.len() > 64 {
                    tail.drain(..tail.len() - 64);
                }
                Some((Ok(chunk), (up, tail, false)))
            }
            Some(Err(error)) => Some((Err(error), (up, tail, true))),
            None if String::from_utf8_lossy(&tail).contains("[DONE]") => None,
            None => Some((Ok(bytes::Bytes::from_static(b"data: [DONE]\n\n")), (up, tail, true))),
        }
    })
}

/// The provider's own id for a call, so a charge or an error can be matched to its logs.
pub fn provider_request_id(headers: &reqwest::header::HeaderMap) -> Option<String> {
    ["x-amzn-requestid", "x-request-id", "request-id", "x-goog-request-id"]
        .iter()
        .find_map(|name| headers.get(*name))
        .and_then(|value| value.to_str().ok())
        .map(|value| value.chars().filter(|c| !c.is_control()).take(128).collect::<String>())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_null_list_of_calls_is_left_out_and_a_real_one_kept() {
        let call = json!([{"id": "1", "type": "function", "function": {"name": "t", "arguments": "{}"}}]);
        let mut body = json!({"messages": [
            {"role": "assistant", "content": "Hi", "tool_calls": null},
            {"role": "assistant", "content": null, "tool_calls": call}]});
        drop_null_calls(&mut body);
        assert_eq!(body["messages"][0], json!({"role": "assistant", "content": "Hi"}));
        assert_eq!(body["messages"][1]["tool_calls"], call);
        let mut empty = json!({"model": "m"});
        drop_null_calls(&mut empty);
        assert_eq!(empty, json!({"model": "m"}));
    }

    #[test]
    fn a_text_only_model_gets_a_note_in_place_of_a_picture() {
        let body = words_only(json!({"messages": [
            {"role": "system", "content": "be brief"},
            {"role": "user", "content": [{"type": "text", "text": "what is this?"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]}]}));
        assert_eq!(body["messages"][0]["content"], "be brief");
        let said = body["messages"][1]["content"].as_str().unwrap();
        assert!(said.starts_with("what is this?\n[A picture was here") && !said.contains("base64"));
    }
}
