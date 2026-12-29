//! A billed chat request: hold credit, run it, charge what the provider reports, give the rest back.
//! Adapted from akmrouter's `token_billed_chat` and `stream_settled`.
use std::{sync::Arc, time::Instant};

use axum::{body::Body, http::header, response::Response};
use serde_json::{Value, json};
use tara_auth::{User, Via};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    Gateway, call, record,
    request::{DEFAULT_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS, show_billed_usage, token_cost, token_request_body, token_request_input_bytes, with_hidden_reasoning},
    route::{self, Answer},
};

pub const REQUEST_ID: &str = "x-tara-request-id";
/// What we told Google: its data never reaches a model that trains on it (`docs/google-verification.md`).
const GOOGLE_DATA: &str = "This model trains on what it is sent, and you have used Google apps in Tara, so it is off for your account. Pick another model.";
const MAX_ANSWER_BYTES: usize = 4 * 1024 * 1024;

/// Everything needed to bill a request once the provider has answered.
struct Bill {
    gateway: Arc<Gateway>,
    operation: Uuid,
    held: i64,
    cap: Option<(Uuid, i64)>,
    input_bytes: usize,
    rates: (i64, i64),
    started: Instant,
    record: record::Generation,
}

impl Bill {
    fn cost(&self, input: i64, output: i64) -> Option<i64> {
        token_cost(input, output, self.rates.0, self.rates.1)
    }

    /// Charges `cost`, or nothing when `None`, and writes the request log.
    async fn close(mut self, cost: Option<i64>) {
        let db = &self.gateway.db;
        let charged = match cost {
            Some(cost) => tara_wallet::settle(db, self.operation, cost).await,
            None => tara_wallet::refund(db, self.operation).await.map(|()| 0),
        };
        call::give_back(&self.gateway, self.cap, *charged.as_ref().unwrap_or(&0)).await;
        match charged {
            Ok(charged) => self.record.cost = Some(charged),
            // The hold stays; the reconciler returns it.
            Err(error) => tracing::error!(error = %error.1, operation = %self.operation, "could not settle a hold"),
        }
        self.record.latency_ms = self.started.elapsed().as_millis() as i64;
        record::generation(db, &self.record).await;
    }
}

/// `limit`: whether this request counts against the account's requests in progress on this copy.
pub async fn complete(gateway: Arc<Gateway>, user: User, body: Value, limit: bool) -> Result<Response> {
    let input_bytes = token_request_input_bytes(&body)?;
    let model = body.get("model").and_then(Value::as_str).ok_or_else(|| bad("model is required"))?.to_owned();
    let table = gateway.table();
    call::expect(&table, &model, "chat")?;
    if table.routes_for(&model, "chat").into_iter().any(crate::trains) {
        let accounts: Vec<Uuid> = [Some(user.id), user.actor].into_iter().flatten().collect();
        if tara_db::google_data::used(&gateway.db, &accounts).await? {
            return Err(Error(StatusCode::FORBIDDEN, GOOGLE_DATA.into()));
        }
    }
    // A model without a price is refused, never served free.
    let rates = table.price(&model).and_then(|price| price.rates()).ok_or_else(call::unpriced)?;
    let max_output = body
        .get("max_completion_tokens")
        .or_else(|| body.get("max_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_OUTPUT_TOKENS);
    if max_output == 0 {
        return Err(bad("max_completion_tokens must be at least 1"));
    }
    let max_output = max_output.min(MAX_OUTPUT_TOKENS);
    let streamed = body["stream"] == true;
    let mut body = token_request_body(&body)?;
    body["max_completion_tokens"] = json!(max_output);
    if streamed {
        body["stream_options"] = json!({"include_usage": true});
    }

    let slot = limit.then(|| gateway.slot(user.id)).transpose()?;
    // About 3 to 4 bytes make a token; assuming 2 keeps the hold generous. The charge uses real usage.
    let held = token_cost(input_bytes as i64 / 2 + 1024, max_output as i64, rates.0, rates.1)
        .ok_or_else(|| bad("Request is too large"))?
        .max(1);
    let id = Uuid::new_v4();
    // There is no free credit any more (tara_wallet::FREE_WEEKLY is 0); `use_free` only names where the call came from.
    let (source, use_free) = match user.via {
        Via::Session | Via::Service => ("app", true),
        Via::Key => ("api", false),
    };
    let cap = call::reserve(&gateway, &user, held).await?;
    let operation = match tara_wallet::hold_as(&gateway.db, user.id, user.actor, &format!("ai:{id}"), "ai", held, use_free, None).await {
        Ok(operation) => operation,
        Err(error) => {
            call::give_back(&gateway, cap, 0).await;
            return Err(error);
        }
    };
    let record = record::Generation {
        id,
        account: user.id,
        source,
        model,
        provider: None,
        upstream_model: None,
        status: 0,
        latency_ms: 0,
        ttfb_ms: None,
        attempts: 0,
        streamed,
        error: None,
        provider_request_id: None,
        input_tokens: None,
        output_tokens: None,
        reasoning_tokens: None,
        cost: None,
        finish_reason: None,
    };
    let bill = Bill {
        gateway,
        operation,
        held,
        cap,
        input_bytes,
        rates,
        started: Instant::now(),
        record,
    };

    // Spawned, so a caller who hangs up cannot cancel the billing half way.
    tokio::spawn(run(bill, body, slot))
        .await
        .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "The request failed; any held credit will be returned".into()))?
}

async fn run(mut bill: Bill, body: Value, slot: Option<crate::Slot>) -> Result<Response> {
    let streamed = bill.record.streamed;
    let gateway = bill.gateway.clone();
    let answer = match route::send(&gateway, body, &mut bill.record, bill.started).await {
        Ok(answer) => answer,
        Err(error) => {
            bill.close(None).await;
            return Err(error);
        }
    };
    let id = bill.record.id.to_string();
    let (status, body, content_type) = if streamed {
        (answer.status, stream(bill, answer, slot), "text/event-stream")
    } else {
        (answer.status, whole(bill, answer).await?, "application/json")
    };
    Ok(Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "no-cache, no-store")
        .header("x-accel-buffering", "no")
        .header(REQUEST_ID, id)
        .body(body)
        .expect("static headers"))
}

/// Input, output and reasoning tokens from a `usage` object, as they are billed.
fn tokens(usage: &Value) -> (Option<i64>, Option<i64>, Option<i64>) {
    let input = usage.get("prompt_tokens").and_then(Value::as_i64);
    let output = usage.get("completion_tokens").and_then(Value::as_i64);
    let reasoning = usage.pointer("/completion_tokens_details/reasoning_tokens").and_then(Value::as_i64);
    match (input, output) {
        (Some(i), Some(o)) => {
            let (o, reasoning) = with_hidden_reasoning(usage, i, o, reasoning);
            (input, Some(o), reasoning)
        }
        _ => (input, output, reasoning),
    }
}

async fn whole(mut bill: Bill, answer: Answer) -> Result<Body> {
    let parsed = match axum::body::to_bytes(answer.body, MAX_ANSWER_BYTES).await {
        Ok(bytes) => serde_json::from_slice::<Value>(&bytes).ok(),
        Err(_) => None,
    };
    let billed = parsed.and_then(|data| {
        let (input, output, reasoning) = tokens(data.get("usage")?);
        let cost = bill.cost(input?, output?)?;
        Some((data, input?, output?, reasoning, cost))
    });
    // Without usage there is nothing honest to charge, so the caller pays nothing and gets an error.
    let Some((mut data, input, output, reasoning, cost)) = billed else {
        bill.record.status = 502;
        bill.record.error = Some("provider answer unreadable or without usage".into());
        bill.close(None).await;
        return Err(Error(StatusCode::BAD_GATEWAY, "The provider returned an invalid response.".into()));
    };
    bill.record.input_tokens = Some(input);
    bill.record.output_tokens = Some(output);
    bill.record.reasoning_tokens = reasoning;
    bill.record.finish_reason = data.pointer("/choices/0/finish_reason").and_then(Value::as_str).map(str::to_owned);
    show_billed_usage(&mut data["usage"], output, reasoning);
    data["model"] = json!(bill.record.model);
    bill.close(Some(cost)).await;
    Ok(Body::from(data.to_string()))
}

/// What a stream has told us so far.
#[derive(Default)]
struct Seen {
    input: Option<i64>,
    output: Option<i64>,
    reasoning: Option<i64>,
    finish_reason: Option<String>,
    output_bytes: usize,
}

impl Seen {
    /// Rewrites one server-sent line for the caller, noting usage on the way.
    fn line(&mut self, line: &str, model: &str, out: &mut String) {
        let Some(payload) = line.strip_prefix("data:").map(str::trim) else {
            if !line.is_empty() {
                out.push_str(line);
                out.push('\n');
            }
            return;
        };
        let Ok(mut event) = serde_json::from_str::<Value>(payload) else {
            out.push_str(line);
            out.push_str("\n\n");
            return;
        };
        if let Some(usage) = event.get("usage").filter(|usage| usage.is_object()) {
            let (input, output, reasoning) = tokens(usage);
            self.input = input.or(self.input);
            self.output = output.or(self.output);
            self.reasoning = reasoning.or(self.reasoning);
        }
        let delta = event.pointer("/choices/0/delta");
        let text = delta.and_then(|d| d.get("content")).and_then(Value::as_str).map_or(0, str::len);
        let calls = delta.and_then(|d| d.get("tool_calls")).and_then(Value::as_array);
        let arguments: usize = calls
            .into_iter()
            .flatten()
            .filter_map(|call| call.pointer("/function/arguments").and_then(Value::as_str))
            .map(str::len)
            .sum();
        self.output_bytes += text + arguments;
        if let Some(reason) = event.pointer("/choices/0/finish_reason").and_then(Value::as_str) {
            self.finish_reason = Some(reason.to_owned());
        }
        if let Some(output) = self.output
            && event.get("usage").is_some_and(Value::is_object)
        {
            show_billed_usage(&mut event["usage"], output, self.reasoning);
        }
        if event.get("model").is_some() {
            event["model"] = json!(model);
        }
        out.push_str(&format!("data: {event}\n\n"));
    }
}

/// Relays the stream while billing it. If the caller hangs up, the rest is still read and billed.
fn stream(mut bill: Bill, answer: Answer, slot: Option<crate::Slot>) -> Body {
    use futures_util::StreamExt;
    let (tx, rx) = tokio::sync::mpsc::channel::<std::result::Result<bytes::Bytes, std::io::Error>>(32);
    tokio::spawn(async move {
        // The account's slot is held until the stream is drained and billed.
        let _slot = slot;
        let mut upstream = answer.body.into_data_stream();
        // Bytes, not text: a chunk can end in the middle of a multi-byte character.
        let mut pending = Vec::<u8>::new();
        let mut seen = Seen::default();
        let mut first_chunk_ms = None;
        let (mut caller_gone, mut failed) = (false, false);
        while let Some(chunk) = upstream.next().await {
            let Ok(chunk) = chunk else {
                failed = true;
                break;
            };
            first_chunk_ms.get_or_insert(bill.started.elapsed().as_millis() as i64);
            pending.extend_from_slice(&chunk);
            let mut out = String::new();
            while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                let line: Vec<u8> = pending.drain(..=end).collect();
                let line = String::from_utf8_lossy(&line);
                seen.line(line.trim_end_matches(['\r', '\n']), &bill.record.model, &mut out);
            }
            if !out.is_empty() && !caller_gone && tx.send(Ok(out.into())).await.is_err() {
                caller_gone = true;
            }
        }
        drop(tx);
        // Prefer the provider's numbers. Without them, charge an estimate that never exceeds the hold.
        let estimated = seen.input.is_none() || seen.output.is_none();
        let input = seen.input.unwrap_or(bill.input_bytes as i64 / 4 + 256);
        let output = seen.output.unwrap_or(seen.output_bytes as i64 / 3 + 1);
        let cost = bill.cost(input, output).unwrap_or(bill.held).max(1);
        let cost = if estimated { cost.min(bill.held) } else { cost };
        bill.record.ttfb_ms = first_chunk_ms.or(bill.record.ttfb_ms);
        if failed {
            bill.record.error = Some("stream broke off".into());
        }
        if failed && seen.output_bytes == 0 && estimated {
            bill.close(None).await;
            return;
        }
        bill.record.input_tokens = Some(input);
        bill.record.output_tokens = Some(output);
        bill.record.reasoning_tokens = seen.reasoning;
        bill.record.finish_reason = seen.finish_reason.or_else(|| failed.then(|| "error".into()));
        bill.close(Some(cost)).await;
    });
    Body::from_stream(futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|item| (item, rx)) }))
}
