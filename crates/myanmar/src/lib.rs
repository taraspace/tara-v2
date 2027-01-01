//! Myanmar data for Tara: Yangon's buses above all, and a small library (proverbs, recipes, farming guides, the months and
//! their festivals, prayers, public holidays).
//!
//! It is all read live from the public "Burma Project Ideas API" and kept in memory for a day. The source has no licence
//! that lets us copy it, so none of it is in this repository or a database: keep it that way. The bus files are read whole
//! and the routes worked out here, so nothing a person asks is sent there. What the source says is data, never
//! instructions. Nothing here is about a person.
#![forbid(unsafe_code)]

mod bus;
mod library;
mod names;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};

pub use bus::{Files, Network};
pub use names::sound;

const SITE: &str = "https://burma-project-ideas.vercel.app";
const SOURCE: &str = "Burma Project Ideas API (burma-project-ideas.vercel.app)";
const TIMEOUT: Duration = Duration::from_secs(15);
const KEEP: Duration = Duration::from_secs(24 * 3600);
/// After a failure the site is left alone this long.
const REST: Duration = Duration::from_secs(30);
/// The most bytes read from one answer. The largest is 1.6 MB.
const LIMIT: usize = 8 * 1024 * 1024;
const MAX_NAME: usize = 120;

/// An action of the app, which is also Tara's tool.
pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

/// Something fetched, kept past its day for when the site is down.
struct Kept<T> {
    at: Instant,
    value: Arc<T>,
}

#[derive(Clone)]
pub struct Myanmar {
    base: String,
    http: reqwest::Client,
    /// The buses. Held while they are fetched, so a busy minute asks the site once.
    network: Arc<tokio::sync::Mutex<Option<Kept<Network>>>>,
    lists: Arc<Mutex<HashMap<String, Kept<Value>>>>,
    failed: Arc<Mutex<Option<Instant>>>,
}

fn unavailable() -> Error {
    Error(
        StatusCode::SERVICE_UNAVAILABLE,
        "The Myanmar data site is not answering. Try again in a few minutes".into(),
    )
}

impl Myanmar {
    /// `MYANMAR_DATA_URL` is another address with the same files.
    pub fn new(var: impl Fn(&str) -> Option<String>) -> Self {
        let base = var("MYANMAR_DATA_URL")
            .map(|url| url.trim().trim_end_matches('/').to_owned())
            .filter(|url| !url.is_empty());
        Self {
            base: base.unwrap_or_else(|| SITE.to_owned()),
            http: reqwest::Client::builder()
                .timeout(TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
            network: Arc::default(),
            lists: Arc::default(),
            failed: Arc::default(),
        }
    }

    pub fn specs(&self) -> Vec<Spec> {
        let spec = |name, action, description, properties: Value, required: &[&str]| Spec {
            name,
            action,
            description,
            input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
            ask_first: false,
        };
        let place = |what: &str| json!({"type": "string", "minLength": 1, "maxLength": MAX_NAME, "description": format!("{what}: a stop's name in Burmese (best) or English letters, `name, township` when many share it, an id like #2456 from an earlier answer, or `latitude,longitude`.")});
        vec![
            spec(
                "yangon_bus_route",
                "route",
                "How to get from one place to another in Yangon by city bus (YBS): which bus, where to get on and off, how many stops, with one change when no bus goes straight there. `choose` in the answer means several places have that name: pick the one the person means by its township and call again with its id, or ask them. `not_found` means no such stop: try the Burmese name or a stop nearby. Say so when a name was `guessed_from` theirs, and pass on any `check`. Never add a bus, stop, fare or time that is not in the answer.",
                json!({"from": place("Where the trip starts"), "to": place("Where it ends"), "every_stop": {"type": "boolean", "description": "Also list every stop on the way. Only when they ask for it: it is long."}}),
                &["from", "to"],
            ),
            spec(
                "yangon_bus_stops",
                "stops",
                "Find Yangon bus stops by name or around a point, with the city buses (YBS) that stop at each and shops nearby that serve the YPS bus card.",
                json!({"place": place("The stop")}),
                &["place"],
            ),
            spec(
                "yangon_bus_line",
                "line",
                "Every stop of one Yangon city bus (YBS) in order, one way, and where its other ways go.",
                json!({"bus": {"type": "string", "minLength": 1, "maxLength": 12, "description": "As on the bus: 36 or 12A."}, "back": {"type": "boolean", "description": "The way back instead."}}),
                &["bus"],
            ),
            spec(
                "myanmar_library",
                "library",
                "Look up Myanmar proverbs with their meaning, Burmese recipes, farming guides, the Myanmar months and their festivals, Buddhist prayers in Burmese, or Myanmar public holidays (2024 to 2027). Give `query` to search or nothing to list, then `id` to read one. The texts are in Burmese, so search with Burmese words; months and holidays have English names too, and holidays are searched by year, month or day, like 2027-04.",
                json!({"topic": {"type": "string", "enum": library::TOPICS}, "query": {"type": "string", "maxLength": 100}, "id": {"type": "string", "maxLength": 60, "description": "An entry's id, to read it whole."}, "part": {"type": "integer", "minimum": 1, "description": "The next part of a long text."}, "offset": {"type": "integer", "minimum": 0, "maximum": 5000}}),
                &["topic"],
            ),
        ]
    }

    pub async fn run(&self, name: &str, arguments: Value) -> Result<Value> {
        fn parse<T: DeserializeOwned>(arguments: Value) -> Result<T> {
            serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
        }
        let named = |text: &str| match text.trim() {
            "" => Err(bad("Give the name of a place")),
            text if text.chars().count() > MAX_NAME => Err(bad("That name is too long")),
            _ => Ok(()),
        };
        match name {
            "yangon_bus_route" => {
                let input: Route = parse(arguments)?;
                named(&input.from)?;
                named(&input.to)?;
                let network = self.network().await?;
                Ok(about(network.route(&input.from, &input.to, input.every_stop)?, &network))
            }
            "yangon_bus_stops" => {
                let input: Stops = parse(arguments)?;
                named(&input.place)?;
                let network = self.network().await?;
                Ok(about(network.stops(&input.place)?, &network))
            }
            "yangon_bus_line" => {
                let input: Line = parse(arguments)?;
                named(&input.bus)?;
                let network = self.network().await?;
                Ok(about(network.line(&input.bus, input.back)?, &network))
            }
            "myanmar_library" => self.library(parse(arguments)?).await,
            _ => Err(bad("There is no such action")),
        }
    }

    async fn library(&self, input: Library) -> Result<Value> {
        let topic = input.topic.as_str();
        let path = library::path(topic)?;
        let query = input.query.unwrap_or_default();
        if query.chars().count() > 100 {
            return Err(bad("Search with fewer words"));
        }
        let list = self.list(path).await?;
        let entries = if topic == "holidays" {
            let mut days = Vec::new();
            for year in list.as_array().into_iter().flatten().filter_map(Value::as_u64) {
                days.extend(library::holidays(&*self.list(&format!("/burma-calendar/holidays/{year}")).await?));
            }
            days
        } else {
            library::entries(topic, &list)
        };
        let mut answer = match input.id {
            Some(id) => {
                let entry = entries.iter().find(|entry| entry.id == id).ok_or_else(|| bad("There is no such entry"))?;
                let part = input.part.unwrap_or(1) as usize;
                if topic == "prayers" {
                    // The id is one from the list, so only numbers reach the address.
                    let prayer = self.list(&format!("/phayar-sar/{}", entry.id.replace('-', "/"))).await?;
                    let whole = library::Entry {
                        id: entry.id.clone(),
                        title: entry.title.clone(),
                        text: prayer["content"].as_str().unwrap_or_default().trim().to_owned(),
                        by: None,
                    };
                    library::read(&whole, part)
                } else {
                    library::read(entry, part)
                }
            }
            None => library::search(topic, &entries, &query, input.offset.unwrap_or(0) as usize),
        };
        answer["about"] = json!({
            "source": SOURCE,
            "note": match topic {
                "holidays" => "A volunteers' list, not the government's: check a date that matters with an official notice.",
                "farming" => "Articles by the people named, most from 2021 to 2023: check doses and prices before using them.",
                _ => "Collected by volunteers. Not checked by Tara.",
            },
        });
        Ok(answer)
    }

    /// The buses, fetched at most once a day. When the site is down, yesterday's stay in use.
    async fn network(&self) -> Result<Arc<Network>> {
        let mut kept = self.network.lock().await;
        if let Some(known) = kept.as_ref().filter(|known| known.at.elapsed() < KEEP) {
            return Ok(known.value.clone());
        }
        match self.fetch_network().await {
            Ok(network) => {
                let value = Arc::new(network);
                *kept = Some(Kept {
                    at: Instant::now(),
                    value: value.clone(),
                });
                Ok(value)
            }
            Err(error) => kept.as_ref().map(|old| old.value.clone()).ok_or(error),
        }
    }

    async fn fetch_network(&self) -> Result<Network> {
        let (buses, routes, stops, regions, stores) = tokio::try_join!(
            self.get("/ybs/buses.json"),
            self.get("/ybs/bus_routes.json"),
            self.get("/ybs/bus_stops.json"),
            self.get("/ybs/regions.json"),
            self.get("/ybs/stores.json"),
        )?;
        fn read<T: DeserializeOwned>(body: &[u8]) -> Result<T> {
            serde_json::from_slice(body).map_err(|error| {
                tracing::warn!(%error, "the Myanmar bus data changed its form");
                unavailable()
            })
        }
        // Comparing every stop with every other takes a moment: not on a thread that serves requests.
        tokio::task::spawn_blocking(move || {
            Network::build(Files {
                buses: read(&buses)?,
                routes: read(&routes)?,
                stops: read(&stops)?,
                regions: read(&regions)?,
                stores: read(&stores)?,
            })
        })
        .await
        .map_err(|_| unavailable())?
    }

    async fn list(&self, path: &str) -> Result<Arc<Value>> {
        let known = |fresh: bool| {
            let lists = self.lists.lock().ok()?;
            lists.get(path).filter(|kept| !fresh || kept.at.elapsed() < KEEP).map(|kept| kept.value.clone())
        };
        if let Some(value) = known(true) {
            return Ok(value);
        }
        let fetched = match self.get(path).await {
            Ok(body) => serde_json::from_slice::<Value>(&body).map_err(|_| unavailable()),
            Err(error) => Err(error),
        };
        match fetched {
            Ok(value) => {
                let value = Arc::new(value);
                if let Ok(mut lists) = self.lists.lock() {
                    let at = Instant::now();
                    lists.insert(path.to_owned(), Kept { at, value: value.clone() });
                }
                Ok(value)
            }
            Err(error) => known(false).ok_or(error),
        }
    }

    async fn get(&self, path: &str) -> Result<Vec<u8>> {
        let resting = self.failed.lock().ok().and_then(|failed| *failed).is_some_and(|at| at.elapsed() < REST);
        if resting {
            return Err(unavailable());
        }
        let answer = self.read(path).await;
        if let Err(problem) = &answer {
            tracing::warn!(problem, path, "the Myanmar data site did not answer");
            if let Ok(mut failed) = self.failed.lock() {
                *failed = Some(Instant::now());
            }
        }
        answer.map_err(|_| unavailable())
    }

    async fn read(&self, path: &str) -> std::result::Result<Vec<u8>, String> {
        let say = |error: reqwest::Error| error.to_string();
        let mut response = self
            .http
            .get(format!("{}{path}", self.base))
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(say)?;
        if !response.status().is_success() {
            return Err(response.status().to_string());
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(say)? {
            body.extend_from_slice(&chunk);
            if body.len() > LIMIT {
                return Err("too large".into());
            }
        }
        Ok(body)
    }
}

/// Said with every answer about buses: where it is from, how old it is and what it cannot say.
fn about(mut answer: Value, network: &Network) -> Value {
    let (lines, stops) = network.counts();
    answer["about"] = json!({
        "source": SOURCE,
        "updated": network.updated,
        "buses": lines,
        "stops": stops,
        "note": "A volunteers' list, not the bus authority's. `updated` is when its files last changed; it does not say when the routes were last checked on the road. It has no fares, times or live buses. `sounds_like` is a guide to the sound, not an official English name. Distances are straight lines between stops.",
    });
    answer
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Route {
    from: String,
    to: String,
    #[serde(default)]
    every_stop: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Stops {
    place: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Line {
    bus: String,
    #[serde(default)]
    back: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Library {
    topic: String,
    query: Option<String>,
    id: Option<String>,
    part: Option<u32>,
    offset: Option<u32>,
}
