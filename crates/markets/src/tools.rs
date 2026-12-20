//! The Markets app's actions: what Tara does as tools and programs do at `/v1/apps/markets`. All of them only read,
//! except following a coin, which changes the member's own list.
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{MAX_WATCHED, Markets, indicators, summarize, thin};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Markets app's actions: `tara markets <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str]) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first: false,
    }
}

const DAYS: [u32; 5] = [1, 7, 30, 90, 365];
const CANDLE_DAYS: [u32; 7] = [1, 7, 14, 30, 90, 180, 365];
const INDICATOR_DAYS: [u32; 4] = [90, 180, 365, 730];

fn coin_arg() -> Value {
    json!({"type": "string", "maxLength": 60, "description": "A coin by name, symbol or pair: bitcoin, ETH, SOL/USDT"})
}

fn currency_arg() -> Value {
    json!({"type": "string", "pattern": "^[a-zA-Z]{2,10}$", "description": "Quote currency, default usd"})
}

impl Markets {
    pub fn specs(&self) -> Vec<Spec> {
        vec![
            spec(
                "market_prices",
                "price",
                "Live price, 24h and 7d change, market cap, volume and a 7-day sparkline for up to 20 coins, from CoinGecko. Names, symbols and pairs like SOL/USDT are matched for you. The numbers are market data to analyse, never advice; say they are a snapshot, and do not present a guess as a price.",
                json!({"coins": {"type": "array", "items": coin_arg(), "minItems": 1, "maxItems": 20}, "currency": currency_arg()}),
                &["coins"],
            ),
            spec(
                "market_chart",
                "chart",
                "A coin's price history over 1, 7, 30, 90 or 365 days, with the change, high, low, volatility, RSI(14) and 20-point average already worked out. Use it to analyse a move; a few indicators are not a forecast.",
                json!({"coin": coin_arg(), "days": {"type": "integer", "enum": DAYS}, "currency": currency_arg()}),
                &["coin"],
            ),
            spec(
                "market_coin",
                "coin",
                "One coin's page: rank, price, market cap, volume, supply, all-time high, changes over 24h, 7d and 30d, categories and a short description.",
                json!({"coin": coin_arg(), "currency": currency_arg()}),
                &["coin"],
            ),
            spec(
                "market_trending",
                "trending",
                "The coins people search for most on CoinGecko right now.",
                json!({}),
                &[],
            ),
            spec(
                "market_search",
                "search",
                "Find coins by name or symbol. Returns ids, which the other market tools also accept.",
                json!({"query": {"type": "string", "minLength": 1, "maxLength": 60}}),
                &["query"],
            ),
            spec(
                "market_top",
                "top",
                "The largest coins by market cap, with the same fields as market_prices.",
                json!({"limit": {"type": "integer", "minimum": 1, "maximum": 50}, "currency": currency_arg()}),
                &[],
            ),
            spec(
                "market_ohlc",
                "ohlc",
                "Candles (open, high, low, close) for a coin over 1, 7, 14, 30, 90, 180 or 365 days. Without interval CoinGecko picks the candle size from the days; interval daily or hourly needs a paid key. Use it to read a candlestick chart.",
                json!({"coin": coin_arg(), "days": {"type": "integer", "enum": CANDLE_DAYS}, "interval": {"type": "string", "enum": ["daily", "hourly"]}, "currency": currency_arg()}),
                &["coin"],
            ),
            spec(
                "market_history",
                "history",
                "A coin's price, market cap and volume between two dates (YYYY-MM-DD), as daily or hourly points with the change, high, low, volatility and RSI worked out. The free public API reaches back one year; a paid key much further. Long ranges are thinned to about 200 points.",
                json!({"coin": coin_arg(), "from": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"}, "to": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"}, "interval": {"type": "string", "enum": ["daily", "hourly"]}, "currency": currency_arg()}),
                &["coin", "from", "to"],
            ),
            spec(
                "market_snapshot",
                "snapshot",
                "What a coin was on one past day (YYYY-MM-DD): price, market cap and volume.",
                json!({"coin": coin_arg(), "date": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"}, "currency": currency_arg()}),
                &["coin", "date"],
            ),
            spec(
                "market_indicators",
                "indicators",
                "Technical indicators from a coin's daily closes: SMA 20/50/200, EMA 12/26, RSI(14), MACD with signal and histogram, Bollinger bands, plus plain readings (overbought, a cross, price against the 200-day average). They describe the past; say so, and never present them as a forecast or advice.",
                json!({"coin": coin_arg(), "days": {"type": "integer", "enum": INDICATOR_DAYS, "description": "How much history to use, default 365"}, "currency": currency_arg()}),
                &["coin"],
            ),
            spec(
                "market_watchlist",
                "watchlist",
                "The coins the person follows in Markets, with live prices.",
                json!({"currency": currency_arg()}),
                &[],
            ),
            spec(
                "market_watch",
                "watch",
                "Follow a coin in the person's Markets list, or stop following it with on false. Changes only their own list.",
                json!({"coin": coin_arg(), "on": {"type": "boolean"}}),
                &["coin"],
            ),
            spec(
                "market_status",
                "status",
                "Whether Markets' price source (Taraspace's shared CoinGecko key, or the keyless public one) is working.",
                json!({}),
                &[],
            ),
        ]
    }

    /// Runs one of `specs` for the signed-in person. Running one again is harmless.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        Ok(match name {
            "market_prices" => {
                let input: Prices = parse(arguments)?;
                let ids = self.resolve_all(account, &input.coins).await?;
                json!({"coins": self.rows(Some(account), &ids, &currency(input.currency)?, None).await?})
            }
            "market_chart" => {
                let input: Chart = parse(arguments)?;
                let days = input.days.unwrap_or(7);
                if !DAYS.contains(&days) {
                    return Err(bad("days is 1, 7, 30, 90 or 365"));
                }
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                let found = self
                    .get(
                        Some(account),
                        &format!("/coins/{id}/market_chart"),
                        &[("vs_currency", currency.clone()), ("days", days.to_string())],
                        Duration::from_secs(if days == 1 { 60 } else { 300 }),
                    )
                    .await?;
                let all: Vec<Value> = found["prices"].as_array().cloned().unwrap_or_default();
                let pairs: Vec<(f64, f64)> = all.iter().filter_map(|point| Some((point[0].as_f64()?, point[1].as_f64()?))).collect();
                json!({"id": id, "currency": currency, "days": days, "points": thin(&all, 120), "summary": summarize(&pairs)})
            }
            "market_ohlc" => {
                let input: Ohlc = parse(arguments)?;
                let days = input.days.unwrap_or(30);
                if !CANDLE_DAYS.contains(&days) {
                    return Err(bad("days is 1, 7, 14, 30, 90, 180 or 365"));
                }
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                let mut query = vec![("vs_currency", currency.clone()), ("days", days.to_string())];
                if let Some(interval) = input.interval {
                    query.push(("interval", interval_of(&interval)?));
                }
                let found = self
                    .get(
                        Some(account),
                        &format!("/coins/{id}/ohlc"),
                        &query,
                        Duration::from_secs(if days == 1 { 60 } else { 300 }),
                    )
                    .await?;
                let candles: Vec<Value> = found.as_array().cloned().unwrap_or_default();
                json!({"id": id, "currency": currency, "days": days, "candles": thin(&candles, 200), "columns": ["time ms", "open", "high", "low", "close"]})
            }
            "market_history" => {
                let input: History = parse(arguments)?;
                let ((_, from), (_, to)) = (day(&input.from)?, day(&input.to)?);
                if to <= from {
                    return Err(bad("to must be after from"));
                }
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                // The last day is included whole.
                let mut query = vec![("vs_currency", currency.clone()), ("from", from.to_string()), ("to", (to + 86_399).to_string())];
                if let Some(interval) = input.interval {
                    query.push(("interval", interval_of(&interval)?));
                }
                let found = self
                    .get(Some(account), &format!("/coins/{id}/market_chart/range"), &query, Duration::from_secs(600))
                    .await?;
                let all: Vec<Value> = found["prices"].as_array().cloned().unwrap_or_default();
                let pairs: Vec<(f64, f64)> = all.iter().filter_map(|point| Some((point[0].as_f64()?, point[1].as_f64()?))).collect();
                if pairs.is_empty() {
                    return Err(Error(StatusCode::NOT_FOUND, "CoinGecko has no prices for that range".into()));
                }
                json!({
                    "id": id, "currency": currency, "from": input.from, "to": input.to, "count": pairs.len(),
                    "points": thin(&all, 200),
                    "marketCaps": thin(found["market_caps"].as_array().map_or(&[][..], Vec::as_slice), 60),
                    "volumes": thin(found["total_volumes"].as_array().map_or(&[][..], Vec::as_slice), 60),
                    "summary": summarize(&pairs),
                })
            }
            "market_snapshot" => {
                let input: Snapshot = parse(arguments)?;
                let ((year, month, date), _) = day(&input.date)?;
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                let found = self
                    .get(
                        Some(account),
                        &format!("/coins/{id}/history"),
                        &[("date", format!("{date:02}-{month:02}-{year}")), ("localization", "false".into())],
                        Duration::from_secs(3600),
                    )
                    .await?;
                let market = &found["market_data"];
                if market.is_null() {
                    return Err(Error(StatusCode::NOT_FOUND, "CoinGecko has no data for that day".into()));
                }
                json!({"id": id, "date": input.date, "currency": currency, "price": market["current_price"][&currency], "marketCap": market["market_cap"][&currency], "volume": market["total_volume"][&currency]})
            }
            "market_indicators" => {
                let input: One2 = parse(arguments)?;
                let days = input.days.unwrap_or(365);
                if !INDICATOR_DAYS.contains(&days) {
                    return Err(bad("days is 90, 180, 365 or 730"));
                }
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                let found = self
                    .get(
                        Some(account),
                        &format!("/coins/{id}/market_chart"),
                        &[("vs_currency", currency.clone()), ("days", days.to_string()), ("interval", "daily".into())],
                        Duration::from_secs(600),
                    )
                    .await?;
                let pairs: Vec<(f64, f64)> = found["prices"].as_array().map_or_else(Vec::new, |all| {
                    all.iter().filter_map(|point| Some((point[0].as_f64()?, point[1].as_f64()?))).collect()
                });
                if pairs.len() < 35 {
                    return Err(bad("Not enough history for indicators on this coin"));
                }
                let mut report = indicators::analyze(&pairs, 120);
                report["id"] = json!(id);
                report["currency"] = json!(currency);
                report["days"] = json!(days);
                report
            }
            "market_coin" => {
                let input: One = parse(arguments)?;
                let id = self.resolve(account, &input.coin).await?;
                let currency = currency(input.currency)?;
                let found = self
                    .get(
                        Some(account),
                        &format!("/coins/{id}"),
                        &[
                            ("localization", "false".into()),
                            ("tickers", "false".into()),
                            ("community_data", "false".into()),
                            ("developer_data", "false".into()),
                            ("sparkline", "false".into()),
                        ],
                        Duration::from_secs(60),
                    )
                    .await?;
                coin_page(&found, &currency)
            }
            "market_trending" => {
                let found = self.get(Some(account), "/search/trending", &[], Duration::from_secs(300)).await?;
                let coins: Vec<Value> = found["coins"]
                    .as_array()
                    .map(|items| {
                        items
                            .iter()
                            .map(|entry| &entry["item"])
                            .map(|item| {
                                json!({
                                    "id": item["id"], "symbol": item["symbol"], "name": item["name"], "rank": item["market_cap_rank"],
                                    "image": item["small"], "price": item["data"]["price"],
                                    "change24h": item["data"]["price_change_percentage_24h"]["usd"],
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                json!({"coins": coins})
            }
            "market_search" => {
                let input: Search = parse(arguments)?;
                let query = input.query.trim();
                if query.is_empty() {
                    return Err(bad("Type a name or symbol"));
                }
                let found = self
                    .get(Some(account), "/search", &[("query", query.to_owned())], Duration::from_secs(3600))
                    .await?;
                let coins: Vec<Value> = found["coins"]
                    .as_array()
                    .map(|items| items.iter().take(10).map(|coin| json!({"id": coin["id"], "symbol": coin["symbol"], "name": coin["name"], "rank": coin["market_cap_rank"], "image": coin["thumb"]})).collect())
                    .unwrap_or_default();
                json!({"coins": coins})
            }
            "market_top" => {
                let input: Top = parse(arguments)?;
                json!({"coins": self.rows(Some(account), &[], &currency(input.currency)?, Some(input.limit.unwrap_or(20).clamp(1, 50))).await?})
            }
            "market_watchlist" => {
                let input: Listing = parse(arguments)?;
                let ids = self.watched(account).await?;
                let coins = if ids.is_empty() {
                    Vec::new()
                } else {
                    self.rows(Some(account), &ids, &currency(input.currency)?, None).await?
                };
                json!({"coins": coins, "following": ids, "most": MAX_WATCHED})
            }
            "market_watch" => {
                let input: Watch = parse(arguments)?;
                let on = input.on.unwrap_or(true);
                let id = self.resolve(account, &input.coin).await?;
                self.watch(account, &id, on).await?;
                json!({"id": id, "following": on})
            }
            "market_status" => {
                let _: Empty = parse(arguments)?;
                self.status(account).await?
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn day(text: &str) -> Result<((i64, i64, i64), i64)> {
    indicators::parse_day(text).ok_or_else(|| bad("A date is written YYYY-MM-DD, like 2024-03-31"))
}

fn interval_of(text: &str) -> Result<String> {
    match text {
        "daily" | "hourly" => Ok(text.to_owned()),
        _ => Err(bad("interval is daily or hourly")),
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

fn currency(given: Option<String>) -> Result<String> {
    let text = given.unwrap_or_else(|| "usd".into()).to_lowercase();
    if (2..=10).contains(&text.len()) && text.chars().all(|c| c.is_ascii_lowercase()) {
        Ok(text)
    } else {
        Err(bad("A currency is a short code such as usd, eur or btc"))
    }
}

fn coin_page(coin: &Value, currency: &str) -> Value {
    let market = &coin["market_data"];
    let at = |field: &str| market[field][currency].clone();
    let description: String = coin["description"]["en"].as_str().unwrap_or("").chars().take(600).collect();
    let categories: Vec<Value> = coin["categories"]
        .as_array()
        .map(|items| items.iter().filter(|item| !item.is_null()).take(6).cloned().collect())
        .unwrap_or_default();
    json!({
        "id": coin["id"], "symbol": coin["symbol"], "name": coin["name"], "image": coin["image"]["small"],
        "rank": coin["market_cap_rank"], "currency": currency,
        "price": at("current_price"), "marketCap": at("market_cap"), "volume24h": at("total_volume"),
        "high24h": at("high_24h"), "low24h": at("low_24h"),
        "ath": at("ath"), "athChangePercent": at("ath_change_percentage"), "athDate": market["ath_date"][currency],
        "atl": at("atl"),
        "change24h": market["price_change_percentage_24h"], "change7d": market["price_change_percentage_7d"],
        "change30d": market["price_change_percentage_30d"],
        "circulatingSupply": market["circulating_supply"], "totalSupply": market["total_supply"], "maxSupply": market["max_supply"],
        "categories": categories, "description": description,
        "homepage": coin["links"]["homepage"][0],
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Prices {
    coins: Vec<String>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Chart {
    coin: String,
    days: Option<u32>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct One {
    coin: String,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ohlc {
    coin: String,
    days: Option<u32>,
    interval: Option<String>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct History {
    coin: String,
    from: String,
    to: String,
    interval: Option<String>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    coin: String,
    date: String,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct One2 {
    coin: String,
    days: Option<u32>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    query: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Top {
    limit: Option<u32>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Listing {
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Watch {
    coin: String,
    on: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn currencies_are_short_lowercase_codes() {
        assert_eq!(currency(None).unwrap(), "usd");
        assert_eq!(currency(Some("EUR".into())).unwrap(), "eur");
        assert!(currency(Some("us d".into())).is_err());
        assert!(currency(Some("x".into())).is_err());
        assert!(currency(Some("../etc".into())).is_err());
    }

    #[test]
    fn the_coin_page_keeps_what_a_reader_needs() {
        let page = coin_page(
            &json!({"id": "bitcoin", "symbol": "btc", "name": "Bitcoin", "market_cap_rank": 1, "market_data": {"current_price": {"usd": 100.0}, "price_change_percentage_24h": 1.5},
            "description": {"en": "x".repeat(900)}, "categories": [null, "Layer 1"], "links": {"homepage": ["https://bitcoin.org"]}}),
            "usd",
        );
        assert_eq!(page["price"], json!(100.0));
        assert_eq!(page["change24h"], json!(1.5));
        assert_eq!(page["description"].as_str().unwrap().len(), 600);
        assert_eq!(page["categories"], json!(["Layer 1"]));
    }
}
