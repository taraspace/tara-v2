//! A billed request that is not a chat: hold credit, try the model's routes, then charge or give it all back.
use std::{
    future::Future,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Json,
    http::header,
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use serde_json::Value;
use tara_auth::{User, Via};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    Gateway, REQUEST_ID, Slot,
    config::{Provider, Route},
    record,
    route::provider_request_id,
    table::Table,
};

/// Titan takes one text per call, so one request can make many.
const CALLS_AT_ONCE: usize = 8;
const MAX_REPLY_BYTES: usize = 32 * 1024 * 1024;

/// One provider answer.
pub struct Reply {
    pub headers: reqwest::header::HeaderMap,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn json(&self) -> Option<Value> {
        serde_json::from_slice(&self.body).ok()
    }
}

/// Held credit and what will be logged about the request. A meter that is dropped keeps its hold, which the
/// reconciler returns.
pub struct Meter {
    gateway: Arc<Gateway>,
    operation: Uuid,
    /// The key this call was made on and what it holds against the key's cap, when the key has one.
    cap: Option<(Uuid, i64)>,
    started: Instant,
    record: record::Generation,
    _slot: Slot,
}

/// The routes for `model`, refusing a name that is unknown or belongs to another kind of work.
pub fn expect(table: &Table, model: &str, kind: &str) -> Result<()> {
    if !table.routes_for(model, kind).is_empty() {
        return Ok(());
    }
    if table.routes.iter().any(|r| r.enabled && r.alias == model) {
        return Err(bad("That model cannot do this"));
    }
    Err(Error(StatusCode::NOT_FOUND, "No such model".into()))
}

/// A model without a price is refused, never served free.
pub fn unpriced() -> Error {
    Error(StatusCode::NOT_FOUND, "This model has no price".into())
}

/// Runs the rest of a request on its own task, so a caller who hangs up cannot cancel the billing half way.
pub async fn detached<T: Send + 'static>(work: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    tokio::spawn(work)
        .await
        .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "The request failed; any held credit will be returned".into()))?
}

pub fn answer(id: Uuid, payload: Value) -> Response {
    ([(header::CACHE_CONTROL, "no-cache, no-store")], [(REQUEST_ID, id.to_string())], Json(payload)).into_response()
}

pub async fn open(gateway: Arc<Gateway>, user: &User, model: &str, held: i64) -> Result<Meter> {
    let slot = gateway.slot(user.id)?;
    let id = Uuid::new_v4();
    // There is no free credit any more (tara_wallet::FREE_WEEKLY is 0); `use_free` only names where the call came from.
    let (source, use_free) = match user.via {
        Via::Session | Via::Service => ("app", true),
        Via::Key => ("api", false),
    };
    let held = held.max(1);
    let cap = reserve(&gateway, user, held).await?;
    let operation = match tara_wallet::hold_as(&gateway.db, user.id, user.actor, &format!("ai:{id}"), "ai", held, use_free, None).await {
        Ok(operation) => operation,
        Err(error) => {
            give_back(&gateway, cap, 0).await;
            return Err(error);
        }
    };
    let record = record::Generation {
        id,
        account: user.id,
        source,
        model: model.to_owned(),
        provider: None,
        upstream_model: None,
        status: 0,
        latency_ms: 0,
        ttfb_ms: None,
        attempts: 0,
        streamed: false,
        error: None,
        provider_request_id: None,
        input_tokens: None,
        output_tokens: None,
        reasoning_tokens: None,
        cost: None,
        finish_reason: None,
    };
    Ok(Meter {
        gateway,
        operation,
        cap,
        started: Instant::now(),
        record,
        _slot: slot,
    })
}

/// Holds `held` against the cap of the key the call came on, if it has one (a sandbox's key does).
pub(crate) async fn reserve(gateway: &Gateway, user: &User, held: i64) -> Result<Option<(Uuid, i64)>> {
    let Some(key) = user.key_id else { return Ok(None) };
    tara_auth::reserve_spend(&gateway.db, key, held).await?;
    Ok(Some((key, held)))
}

/// After the call: counts `charged` instead of what was held (0 when it was refunded).
pub(crate) async fn give_back(gateway: &Gateway, cap: Option<(Uuid, i64)>, charged: i64) {
    if let Some((key, held)) = cap {
        tara_auth::settle_spend(&gateway.db, key, held, charged).await;
    }
}

/// Why a provider call failed. It holds nothing of what was sent.
struct Failure {
    status: u16,
    note: &'static str,
    request_id: Option<String>,
    /// The provider's own words for a refused request (400, 413, 422), cut short; shown to the caller, never logged.
    detail: Option<String>,
}

fn failed(status: u16, note: &'static str) -> Failure {
    Failure {
        status,
        note,
        request_id: None,
        detail: None,
    }
}

async fn send(request: reqwest::RequestBuilder) -> std::result::Result<Reply, Failure> {
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            failed(504, "timeout")
        } else {
            failed(502, "network error")
        }
    })?;
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    if !response.status().is_success() {
        let detail = if matches!(status, 400 | 413 | 422) {
            let text = response.text().await.unwrap_or_default();
            Some(text.chars().take(600).collect::<String>()).filter(|text| !text.trim().is_empty())
        } else {
            None
        };
        return Err(Failure {
            status,
            note: "refused by the provider",
            request_id: provider_request_id(&headers),
            detail,
        });
    }
    let mut body = Vec::new();
    let mut chunks = response.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|_| failed(502, "answer broke off"))?;
        if body.len() + chunk.len() > MAX_REPLY_BYTES {
            return Err(failed(502, "answer too large"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Reply { headers, body })
}

impl Meter {
    pub fn id(&self) -> Uuid {
        self.record.id
    }

    /// The provider's name for the model that answered.
    pub fn upstream_model(&self) -> Option<&str> {
        self.record.upstream_model.as_deref()
    }

    /// Tries the routes of this model, best first, falling back on provider faults. `build` makes the requests
    /// for one route; all of them must succeed for the route to have answered.
    pub async fn call(
        &mut self,
        table: &Table,
        kind: &str,
        timeout: Duration,
        build: impl Fn(&reqwest::Client, &Route, &Provider) -> Result<Vec<reqwest::RequestBuilder>>,
    ) -> Result<Vec<Reply>> {
        let gateway = self.gateway.clone();
        let model = self.record.model.clone();
        for route in gateway.health.order(table.routes_for(&model, kind)) {
            let Some(provider) = gateway.provider_for(route) else { continue };
            let requests = build(&gateway.client, route, provider)?;
            self.record.attempts += 1;
            self.record.provider = Some(route.provider.clone());
            self.record.upstream_model = Some(route.upstream_model.clone());
            let begun = Instant::now();
            let (mut replies, mut failure) = (Vec::new(), None);
            let mut results = futures_util::stream::iter(requests.into_iter().map(|r| send(r.timeout(timeout)))).buffered(CALLS_AT_ONCE);
            while let Some(result) = results.next().await {
                match result {
                    Ok(reply) => replies.push(reply),
                    Err(error) => {
                        failure = Some(error);
                        break;
                    }
                }
            }
            drop(results);
            let took = begun.elapsed().as_millis() as i64;
            let status = failure.as_ref().map_or(200, |f| f.status);
            let error = failure.as_ref().map(|f| format!("HTTP {status}: {}", f.note));
            let request_id = match &failure {
                Some(f) => f.request_id.clone(),
                None => replies.first().and_then(|reply| provider_request_id(&reply.headers)),
            };
            // A 4xx other than auth, billing and rate limits means the request was bad, not the provider.
            let fault = failure.is_some() && matches!(status, 401 | 402 | 403 | 429 | 500..=599);
            gateway.health.record(route, !fault, took);
            record::attempt(
                &gateway.db,
                record::Attempt {
                    generation: self.record.id,
                    attempt: self.record.attempts,
                    provider: route.provider.clone(),
                    upstream_model: route.upstream_model.clone(),
                    status,
                    ttfb_ms: took,
                    error: error.clone(),
                    provider_request_id: request_id.clone(),
                },
            );
            self.record.status = status;
            self.record.error = error;
            self.record.provider_request_id = request_id;
            if failure.is_none() {
                self.record.ttfb_ms = Some(self.started.elapsed().as_millis() as i64);
                return Ok(replies);
            }
            if !fault {
                let said = failure
                    .as_ref()
                    .and_then(|f| f.detail.as_deref())
                    .map(|d| format!(" The provider said: {d}"))
                    .unwrap_or_default();
                return Err(bad(&format!(
                    "The provider rejected the request. Check the model and parameters.{said} You were not charged."
                )));
            }
        }
        if self.record.attempts == 0 {
            self.record.status = 502;
            self.record.error = Some("no configured provider".into());
        }
        Err(Error(
            StatusCode::BAD_GATEWAY,
            "This model is unavailable right now. Try again shortly. You were not charged.".into(),
        ))
    }

    /// Charges `cost` and returns what was taken.
    pub async fn charge(mut self, cost: i64, input_tokens: Option<i64>) -> i64 {
        let charged = match tara_wallet::settle(&self.gateway.db, self.operation, cost).await {
            Ok(charged) => {
                self.record.cost = Some(charged);
                charged
            }
            // The hold stays; the reconciler returns it.
            Err(error) => {
                tracing::error!(error = %error.1, operation = %self.operation, "could not settle a hold");
                0
            }
        };
        give_back(&self.gateway, self.cap, charged).await;
        self.record.input_tokens = input_tokens;
        self.write().await;
        charged
    }

    /// `charge`, for work counted in tokens both ways.
    pub async fn charge_tokens(mut self, cost: i64, input: i64, output: i64) -> i64 {
        self.record.output_tokens = Some(output);
        self.charge(cost, Some(input)).await
    }

    /// Gives the hold back and returns `error` for the caller.
    pub async fn refund(mut self, error: Error) -> Error {
        if let Err(failed) = tara_wallet::refund(&self.gateway.db, self.operation).await {
            tracing::error!(error = %failed.1, operation = %self.operation, "could not return a hold");
        }
        give_back(&self.gateway, self.cap, 0).await;
        // The provider said yes but what it sent was no use.
        if self.record.status == 200 {
            self.record.status = error.0.as_u16();
            self.record.error = Some("provider answer unusable".into());
        }
        self.write().await;
        error
    }

    async fn write(&mut self) {
        self.record.latency_ms = self.started.elapsed().as_millis() as i64;
        record::generation(&self.gateway.db, &self.record).await;
    }
}
