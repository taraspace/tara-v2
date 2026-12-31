//! One instruction over many texts at once, on our own GPU (`POST {base}/batch`). It is no chat model and has no public
//! route: only `crates/bulk` calls it, and what it may be asked is decided there. One hold covers a whole job, and the
//! charge is made once, on the tokens of the texts the caller says were done.
use std::{sync::Arc, time::Duration};

use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway,
    call::{self, Meter},
    request::token_cost,
    table::Table,
};

pub const BULK_MODEL: &str = "tara-bulk";
const KIND: &str = "bulk";
/// The most tokens one text, its instruction and its answer take together (the engine's `--max-seq`).
pub const BULK_TEXT_TOKENS: usize = 1792;
/// Texts in one HTTP request. `call::CALLS_AT_ONCE` requests go at once, which keeps the GPU's 512 places full.
const PER_REQUEST: usize = 128;
/// Texts to hand to `BulkMeter::ask` at a time.
pub const BULK_WAVE: usize = PER_REQUEST * 8;
/// A cold start is about 20 seconds; Modal ends a request at 150.
const TIMEOUT: Duration = Duration::from_secs(145);

/// What came back for one text. `text` is `None` when it was too long to read.
pub struct BulkAnswer {
    pub text: Option<String>,
    /// The answer was cut at its limit.
    pub cut: bool,
    pub input: i64,
    pub output: i64,
}

pub struct BulkMeter {
    meter: Meter,
    table: Arc<Table>,
    rates: (i64, i64),
    held: i64,
    system: String,
    max_tokens: usize,
}

impl Gateway {
    /// Whether bulk work is set up here: a route, a price, an address and a key.
    pub fn bulk_ready(&self) -> bool {
        let table = self.table();
        table.price(BULK_MODEL).and_then(|price| price.rates()).is_some()
            && table.routes_for(BULK_MODEL, KIND).iter().any(|route| self.provider_for(route).is_some())
    }

    /// Wallet units for this many tokens.
    pub fn bulk_cost(&self, input: i64, output: i64) -> Result<i64> {
        let rates = self.table().price(BULK_MODEL).and_then(|price| price.rates()).ok_or_else(call::unpriced)?;
        token_cost(input, output, rates.0, rates.1).ok_or_else(|| bad("That is too much work at once"))
    }

    /// The most these texts can cost. A token is at least one byte, so this is a limit and not a guess.
    pub fn bulk_most(&self, system: &str, texts: &[String], max_tokens: usize) -> Result<i64> {
        let room = BULK_TEXT_TOKENS.saturating_sub(max_tokens);
        let input: usize = texts.iter().map(|text| (system.len() + text.len() + 32).min(room)).sum();
        Ok(self.bulk_cost(input as i64, (texts.len() * max_tokens) as i64)?.max(1))
    }
}

/// Holds `most` for a job. Dropped without `close`, the hold goes back by itself.
pub async fn bulk(gateway: Arc<Gateway>, user: &User, system: String, max_tokens: usize, most: i64) -> Result<BulkMeter> {
    let table = gateway.table();
    call::expect(&table, BULK_MODEL, KIND)?;
    let rates = table.price(BULK_MODEL).and_then(|price| price.rates()).ok_or_else(call::unpriced)?;
    let held = most.max(1);
    let meter = call::open(gateway, user, BULK_MODEL, held).await?;
    Ok(BulkMeter {
        meter,
        table,
        rates,
        held,
        system,
        max_tokens,
    })
}

fn read(reply: &Value, wanted: usize) -> Option<Vec<BulkAnswer>> {
    let results = reply["results"].as_array().filter(|results| results.len() == wanted)?;
    results
        .iter()
        .map(|result| {
            if result["error"].is_string() {
                return Some(BulkAnswer {
                    text: None,
                    cut: false,
                    input: 0,
                    output: 0,
                });
            }
            Some(BulkAnswer {
                text: Some(result["text"].as_str()?.to_owned()),
                cut: result["finish_reason"] == "length",
                input: result["prompt_tokens"].as_i64()?,
                output: result["completion_tokens"].as_i64()?,
            })
        })
        .collect()
}

impl BulkMeter {
    /// One wave (at most `BULK_WAVE` texts), answered in their order.
    pub async fn ask(&mut self, texts: &[String]) -> Result<Vec<BulkAnswer>> {
        let (system, max_tokens) = (&self.system, self.max_tokens);
        let replies = self
            .meter
            .call(&self.table, KIND, TIMEOUT, |client, route, provider| {
                let url = format!("{}/batch", provider.base.trim_end_matches('/'));
                Ok(texts
                    .chunks(PER_REQUEST)
                    .map(|part| {
                        client
                            .post(&url)
                            .bearer_auth(&provider.key)
                            .json(&json!({"model": route.upstream_model, "system": system, "inputs": part, "max_tokens": max_tokens}))
                    })
                    .collect())
            })
            .await?;
        let mut answers = Vec::with_capacity(texts.len());
        for (part, reply) in texts.chunks(PER_REQUEST).zip(replies) {
            let read = reply.json().and_then(|reply| read(&reply, part.len()));
            answers.extend(read.ok_or_else(|| Error(StatusCode::BAD_GATEWAY, "The answer could not be read".into()))?);
        }
        Ok(answers)
    }

    /// Charges for these tokens, never more than was held, and returns what was taken.
    pub async fn close(self, input: i64, output: i64) -> i64 {
        let cost = token_cost(input, output, self.rates.0, self.rates.1).unwrap_or(self.held).clamp(1, self.held);
        self.meter.charge_tokens(cost, input, output).await
    }

    /// Nothing was done: everything goes back.
    pub async fn refund(self, error: Error) -> Error {
        self.meter.refund(error).await
    }
}
