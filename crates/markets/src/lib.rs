//! Markets: live prices, charts and coin pages from CoinGecko, and the coins a member follows. This crate owns
//! `core.market_watch`; prices are read live and never stored.
//!
//! - **Whose key.** Always Taraspace's: the shared key (`COINGECKO_API_KEY` in the core's environment) answers behind a
//!   per-person limit and a short cache; without it, CoinGecko's keyless public API does, at a low limit. Members
//!   do not bring a key of their own.
//! - **The key never leaves the core.** Not to a browser, a log, a model or a sandbox.
//! - **Live updates** are in `stream`: one upstream feed for everyone, fanned out to screens.
#![forbid(unsafe_code)]

pub mod indicators;
mod stream;
mod tools;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use reqwest::Client;
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use stream::router;
pub use tools::Spec;

/// The environment variable that holds Taraspace's CoinGecko key.
pub const KEY_NAME: &str = "COINGECKO_API_KEY";
/// Most coins a member can follow.
pub const MAX_WATCHED: i64 = 50;
const PRO: &str = "https://pro-api.coingecko.com/api/v3";
const DEMO: &str = "https://api.coingecko.com/api/v3";
/// Uncached calls one person may make a minute on our key, and everyone together on the keyless public API.
const SHARED_PER_PERSON: u32 = 40;
const PUBLIC_IN_TOTAL: u32 = 20;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Plan {
    Pro,
    Demo,
}

impl Plan {
    fn base(self) -> &'static str {
        match self {
            Plan::Pro => PRO,
            Plan::Demo => DEMO,
        }
    }
    fn header(self) -> &'static str {
        match self {
            Plan::Pro => "x-cg-pro-api-key",
            Plan::Demo => "x-cg-demo-api-key",
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Plan::Pro => "pro",
            Plan::Demo => "demo",
        }
    }
}

/// Whose key an answer used.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Source {
    Shared,
    Public,
}

impl Source {
    pub fn name(self) -> &'static str {
        match self {
            Source::Shared => "shared",
            Source::Public => "public",
        }
    }
}

#[derive(Clone)]
pub struct Markets {
    inner: Arc<Inner>,
}

struct Inner {
    db: PgPool,
    http: Client,
    shared: Option<(Plan, String)>,
    cache: Mutex<HashMap<String, (Instant, Value)>>,
    hits: Mutex<HashMap<String, (Instant, u32)>>,
    hub: stream::Hub,
}

/// What one call to CoinGecko came to.
enum Reply {
    Ok(Value),
    /// The key was not accepted for this plan.
    Refused,
}

fn busy() -> Error {
    Error(StatusCode::TOO_MANY_REQUESTS, "CoinGecko is busy. Try again in a minute.".into())
}

fn secs(n: u64) -> Duration {
    Duration::from_secs(n)
}

impl Markets {
    pub fn new(db: PgPool, http: Client, var: impl Fn(&str) -> Option<String>) -> Self {
        let shared = var(KEY_NAME).filter(|key| !key.trim().is_empty()).map(|key| {
            let plan = if var("COINGECKO_PLAN").is_some_and(|plan| plan.eq_ignore_ascii_case("demo")) {
                Plan::Demo
            } else {
                Plan::Pro
            };
            (plan, key.trim().to_owned())
        });
        let stream_key = shared.as_ref().filter(|(plan, _)| *plan == Plan::Pro).map(|(_, key)| key.clone());
        Self {
            inner: Arc::new(Inner {
                db,
                http,
                shared,
                cache: Mutex::default(),
                hits: Mutex::default(),
                hub: stream::Hub::new(stream_key),
            }),
        }
    }

    /// Starts the live feed. It reads nothing until a screen is watching a coin.
    pub fn start(&self) {
        stream::start(self.clone());
    }

    // ---------- the key, the cache and the limit ----------

    fn cached(&self, key: &str, ttl: Duration) -> Option<Value> {
        let cache = self.inner.cache.lock().ok()?;
        cache.get(key).filter(|(at, _)| at.elapsed() < ttl).map(|(_, value)| value.clone())
    }

    fn remember(&self, key: String, value: &Value) {
        if let Ok(mut cache) = self.inner.cache.lock() {
            if cache.len() > 2000 {
                cache.retain(|_, (at, _)| at.elapsed() < secs(120));
            }
            cache.insert(key, (Instant::now(), value.clone()));
        }
    }

    /// A fixed window of a minute. False when `who` has used up `most` calls in it.
    fn allow(&self, who: &str, most: u32) -> bool {
        let Ok(mut hits) = self.inner.hits.lock() else { return true };
        let entry = hits.entry(who.to_owned()).or_insert((Instant::now(), 0));
        if entry.0.elapsed() > secs(60) {
            *entry = (Instant::now(), 0);
        }
        entry.1 += 1;
        entry.1 <= most
    }

    async fn send(&self, plan: Plan, key: Option<&str>, path: &str, query: &[(&str, String)]) -> Result<Reply> {
        let mut request = self.inner.http.get(format!("{}{path}", plan.base())).query(query).timeout(secs(12));
        if let Some(key) = key {
            request = request.header(plan.header(), key);
        }
        let response = request
            .send()
            .await
            .map_err(|_| Error(StatusCode::BAD_GATEWAY, "CoinGecko did not answer".into()))?;
        let status = response.status().as_u16();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        match status {
            200 => Ok(Reply::Ok(body)),
            401 | 403 => Ok(Reply::Refused),
            400 if body.to_string().contains("1001") => Ok(Reply::Refused),
            404 => Err(Error(StatusCode::NOT_FOUND, "CoinGecko has no such coin".into())),
            429 => Err(busy()),
            _ => Err(Error(StatusCode::BAD_GATEWAY, format!("CoinGecko answered {status}"))),
        }
    }

    /// One GET, from the cache when it is fresh. `account` is None for the live feed, which is never a member's.
    pub(crate) async fn get(&self, account: Option<Uuid>, path: &str, query: &[(&str, String)], ttl: Duration) -> Result<Value> {
        let cache_key = format!(
            "{path}?{}",
            query.iter().map(|(name, value)| format!("{name}={value}")).collect::<Vec<_>>().join("&")
        );
        if let Some(value) = self.cached(&cache_key, ttl) {
            return Ok(value);
        }
        let who = account.map_or_else(|| "feed".to_owned(), |account| account.to_string());
        if let Some((plan, shared)) = &self.inner.shared {
            if !self.allow(&who, SHARED_PER_PERSON) {
                return Err(busy());
            }
            if let Reply::Ok(value) = self.send(*plan, Some(shared), path, query).await? {
                self.remember(cache_key.clone(), &value);
                return Ok(value);
            }
            tracing::warn!("CoinGecko refused the shared key; using the public API");
        }
        if !self.allow("public", PUBLIC_IN_TOTAL) {
            return Err(busy());
        }
        match self.send(Plan::Demo, None, path, query).await? {
            Reply::Ok(value) => {
                self.remember(cache_key.clone(), &value);
                Ok(value)
            }
            Reply::Refused => Err(Error(StatusCode::BAD_GATEWAY, "CoinGecko refused the request".into())),
        }
    }

    /// Whose key would answer this person now, and whether CoinGecko accepts it.
    pub async fn status(&self, account: Uuid) -> Result<Value> {
        let source = if self.inner.shared.is_some() { Source::Shared } else { Source::Public };
        let probe = self.get(Some(account), "/ping", &[("t", Uuid::new_v4().to_string())], secs(0)).await;
        Ok(json!({
            "source": source.name(),
            "plan": self.inner.shared.as_ref().map(|(plan, _)| plan.name()),
            "ok": probe.is_ok(),
            "problem": probe.err().map(|error| error.1),
            "live": self.inner.hub.upstream(),
        }))
    }

    // ---------- coins ----------

    /// "bitcoin", "BTC", "sol", "SOL/USDT" or "solana" to the one CoinGecko id.
    pub async fn resolve(&self, account: Uuid, term: &str) -> Result<String> {
        let term = term.trim().to_lowercase();
        let base = term.split('/').next().unwrap_or("").trim();
        if base.is_empty() || base.chars().count() > 60 || !base.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ')) {
            return Err(bad("Name a coin, such as bitcoin, ETH or SOL/USDT"));
        }
        let found = self.get(Some(account), "/search", &[("query", base.to_owned())], secs(3600)).await?;
        let coins = found["coins"].as_array().cloned().unwrap_or_default();
        let by = |wanted: &dyn Fn(&Value) -> bool| {
            coins
                .iter()
                .filter(|coin| wanted(coin))
                .min_by_key(|coin| coin["market_cap_rank"].as_u64().unwrap_or(u64::MAX))
                .cloned()
        };
        let hit = by(&|coin| coin["id"].as_str() == Some(base))
            .or_else(|| by(&|coin| coin["symbol"].as_str().is_some_and(|symbol| symbol.eq_ignore_ascii_case(base))))
            .or_else(|| by(&|coin| coin["name"].as_str().is_some_and(|name| name.eq_ignore_ascii_case(base))))
            .or_else(|| coins.first().cloned());
        hit.and_then(|coin| coin["id"].as_str().map(str::to_owned))
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, format!("There is no coin called {base}")))
    }

    pub(crate) async fn resolve_all(&self, account: Uuid, terms: &[String]) -> Result<Vec<String>> {
        let mut ids: Vec<String> = Vec::new();
        for term in terms {
            let id = self.resolve(account, term).await?;
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        Ok(ids)
    }

    /// The rows of `/coins/markets`, as screens and Tara read them.
    pub(crate) async fn rows(&self, account: Option<Uuid>, ids: &[String], currency: &str, top: Option<u32>) -> Result<Vec<Value>> {
        let mut query = vec![
            ("vs_currency", currency.to_owned()),
            ("order", "market_cap_desc".to_owned()),
            ("sparkline", "true".to_owned()),
            ("price_change_percentage", "24h,7d".to_owned()),
            ("per_page", top.unwrap_or(ids.len() as u32).clamp(1, 100).to_string()),
        ];
        if !ids.is_empty() {
            query.push(("ids", ids.join(",")));
        }
        let ttl = secs(if account.is_some() { 20 } else { 8 });
        let found = self.get(account, "/coins/markets", &query, ttl).await?;
        Ok(found.as_array().map(|coins| coins.iter().map(row).collect()).unwrap_or_default())
    }

    // ---------- the watchlist ----------

    pub async fn watched(&self, account: Uuid) -> Result<Vec<String>> {
        Ok(
            sqlx::query_scalar("SELECT coin_id FROM core.market_watch WHERE account_id = $1 ORDER BY created_at, coin_id")
                .bind(account)
                .fetch_all(&self.inner.db)
                .await?,
        )
    }

    pub async fn watch(&self, account: Uuid, coin: &str, on: bool) -> Result<()> {
        if on {
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.market_watch WHERE account_id = $1")
                .bind(account)
                .fetch_one(&self.inner.db)
                .await?;
            if count >= MAX_WATCHED {
                return Err(bad(&format!("You can follow at most {MAX_WATCHED} coins")));
            }
            sqlx::query("INSERT INTO core.market_watch (account_id, coin_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(account)
                .bind(coin)
                .execute(&self.inner.db)
                .await?;
        } else {
            sqlx::query("DELETE FROM core.market_watch WHERE account_id = $1 AND coin_id = $2")
                .bind(account)
                .bind(coin)
                .execute(&self.inner.db)
                .await?;
        }
        Ok(())
    }
}

/// At most `n` points of a series, evenly picked, the last always kept.
pub(crate) fn thin(values: &[Value], n: usize) -> Vec<Value> {
    if values.len() <= n || n < 2 {
        return values.to_vec();
    }
    let step = (values.len() - 1) as f64 / (n - 1) as f64;
    (0..n)
        .map(|at| values[((at as f64 * step).round() as usize).min(values.len() - 1)].clone())
        .collect()
}

fn row(coin: &Value) -> Value {
    let spark: Vec<Value> = coin["sparkline_in_7d"]["price"].as_array().map(|prices| thin(prices, 40)).unwrap_or_default();
    json!({
        "id": coin["id"], "symbol": coin["symbol"], "name": coin["name"], "image": coin["image"],
        "rank": coin["market_cap_rank"], "price": coin["current_price"],
        "change24h": coin["price_change_percentage_24h"],
        "change7d": coin["price_change_percentage_7d_in_currency"],
        "marketCap": coin["market_cap"], "volume24h": coin["total_volume"],
        "high24h": coin["high_24h"], "low24h": coin["low_24h"], "spark": spark,
    })
}

/// The change and spread of a price series, for a person or a model to read. `prices` are `[time, price]` pairs.
pub fn summarize(prices: &[(f64, f64)]) -> Value {
    let values: Vec<f64> = prices.iter().map(|(_, price)| *price).collect();
    let (Some(first), Some(last)) = (values.first().copied(), values.last().copied()) else {
        return Value::Null;
    };
    let high = values.iter().cloned().fold(f64::MIN, f64::max);
    let low = values.iter().cloned().fold(f64::MAX, f64::min);
    let returns: Vec<f64> = values
        .windows(2)
        .filter(|pair| pair[0] > 0.0)
        .map(|pair| (pair[1] / pair[0] - 1.0) * 100.0)
        .collect();
    let mean = if returns.is_empty() {
        0.0
    } else {
        returns.iter().sum::<f64>() / returns.len() as f64
    };
    let spread = if returns.len() < 2 {
        0.0
    } else {
        (returns.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / (returns.len() - 1) as f64).sqrt()
    };
    json!({
        "first": first, "last": last, "high": high, "low": low,
        "changePercent": if first > 0.0 { Some((last / first - 1.0) * 100.0) } else { None },
        "fromHighPercent": if high > 0.0 { Some((last / high - 1.0) * 100.0) } else { None },
        "volatilityPercent": spread,
        "rsi14": rsi(&values, 14),
        "sma20": sma(&values, 20),
    })
}

fn sma(values: &[f64], n: usize) -> Option<f64> {
    (values.len() >= n).then(|| values[values.len() - n..].iter().sum::<f64>() / n as f64)
}

/// Wilder's relative strength index of the last `n` changes, 0 to 100.
fn rsi(values: &[f64], n: usize) -> Option<f64> {
    if values.len() <= n {
        return None;
    }
    let (mut gain, mut loss) = (0.0, 0.0);
    for pair in values.windows(2).skip(values.len() - 1 - n) {
        let change = pair[1] - pair[0];
        if change >= 0.0 {
            gain += change;
        } else {
            loss -= change;
        }
    }
    if gain + loss == 0.0 {
        return Some(50.0);
    }
    Some(100.0 - 100.0 / (1.0 + gain / loss.max(f64::MIN_POSITIVE)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thin_keeps_the_ends_and_the_size() {
        let values: Vec<Value> = (0..1000).map(|n| json!(n)).collect();
        let few = thin(&values, 10);
        assert_eq!(few.len(), 10);
        assert_eq!(few[0], json!(0));
        assert_eq!(few[9], json!(999));
        assert_eq!(thin(&values[..5], 10).len(), 5);
    }

    #[test]
    fn a_rising_series_reads_as_overbought_and_up() {
        let prices: Vec<(f64, f64)> = (0..40).map(|n| (n as f64, 100.0 + n as f64)).collect();
        let summary = summarize(&prices);
        assert_eq!(summary["first"], json!(100.0));
        assert_eq!(summary["last"], json!(139.0));
        assert!(summary["changePercent"].as_f64().unwrap() > 38.9);
        assert_eq!(summary["rsi14"].as_f64().unwrap().round(), 100.0);
        assert_eq!(summary["fromHighPercent"].as_f64().unwrap(), 0.0);
        assert_eq!(summarize(&[]), Value::Null);
    }

    #[test]
    fn a_flat_series_is_neutral() {
        let prices: Vec<(f64, f64)> = (0..30).map(|n| (n as f64, 5.0)).collect();
        assert_eq!(summarize(&prices)["rsi14"], json!(50.0));
    }
}
