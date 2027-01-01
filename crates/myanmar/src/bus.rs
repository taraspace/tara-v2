//! Yangon's buses: the stops, the lines and how to get from one place to another, all worked out here from the source's
//! files. Nothing is filled in: what the files do not hold (fares, times, live buses) is not answered.
use std::collections::HashMap;

use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};

use crate::names::{AIRPORT, Asked, Name, airport, normal, sound};

/// How far a person walks to another stop, as the crow flies, in metres.
const WALK: f64 = 300.0;
/// The same from a point on a map, where no stop was named.
const WALK_FROM_POINT: f64 = 800.0;
/// Stops with one name this close are one place: the two sides of a road, or a big junction.
const SAME_PLACE: f64 = 500.0;
/// Places that fit a name equally well and are this close count as one.
const TOGETHER: f64 = 1200.0;
/// Two stops in a row this far apart (km) are doubtful: a mistake in the source, or a long run without a stop.
const GAP: f64 = 5.0;
/// Changing buses costs as much as riding this many stops.
const CHANGE: f64 = 12.0;
const DOUBT: f64 = 40.0;
const OPTIONS: usize = 5;
/// Below this a name is not the one asked for.
const LEAST: f32 = 0.62;
/// Below this a journey is not planned on a guess: the closest names are offered instead.
const GUESS: f32 = 0.72;
/// At this, no need to say that the name was guessed.
const SURE: f32 = 0.93;

/// The source's files, as they are served. Every value is text.
#[derive(Deserialize)]
pub struct Files {
    pub buses: Vec<RawBus>,
    pub routes: Vec<RawRoute>,
    pub stops: Vec<RawStop>,
    pub regions: Vec<RawRegion>,
    pub stores: Vec<RawStore>,
}

#[derive(Deserialize)]
pub struct RawBus {
    id: String,
    bus_number: String,
    #[serde(default)]
    variant_id: String,
    is_reversed: String,
    is_card_accepted: String,
    #[serde(default)]
    delete_flag: String,
    #[serde(default)]
    updated_at: String,
}

#[derive(Deserialize)]
pub struct RawRoute {
    bus_id: String,
    bus_stop_id: String,
    stop_order: String,
}

#[derive(Deserialize)]
pub struct RawStop {
    id: String,
    stop_name: String,
    lat: String,
    lon: String,
    #[serde(default)]
    region_id: String,
    #[serde(default)]
    delete_flag: String,
    #[serde(default)]
    updated_at: String,
}

#[derive(Deserialize)]
pub struct RawRegion {
    id: String,
    region_name: String,
}

#[derive(Deserialize)]
pub struct RawStore {
    eng_name: String,
    mm_name: String,
    lat: String,
    lon: String,
    #[serde(default)]
    delete_flag: String,
}

/// The townships in the files, in English.
const TOWNSHIPS: &[(&str, &str)] = &[
    ("ကမာရွတ်", "Kamayut"),
    ("ကိုကိုးကျွန်း", "Cocokyun"),
    ("ကော့မှူး", "Kawhmu"),
    ("ကျောက်တန်း", "Kyauktan"),
    ("ကျောက်တံတား", "Kyauktada"),
    ("ကြည့်မြင်တိုင်", "Kyimyindaing"),
    ("ကွမ်းခြံကုန်း", "Kungyangon"),
    ("ခရမ်း", "Kayan"),
    ("စမ်းချောင်း", "Sanchaung"),
    ("ဆိပ်ကြီးခနောင်တို", "Seikkyi Kanaungto"),
    ("တာမွေ", "Tamwe"),
    ("တိုက်ကြီး", "Taikkyi"),
    ("တောင်ဥက္ကလာပ", "South Okkalapa"),
    ("တွံတေး", "Twante"),
    ("ထန်းတပင်", "Htantabin"),
    ("ဒဂုံ", "Dagon"),
    ("ဒဂုံဆိပ်ကမ်း", "Dagon Seikkan"),
    ("ဒဂုံမြို့သစ်တောင်ပိုင်း", "South Dagon"),
    ("ဒဂုံမြို့သစ်မြောက်ပိုင်း", "North Dagon"),
    ("ဒဂုံမြို့သစ်အရှေ့ပိုင်း", "East Dagon"),
    ("ဒလ", "Dala"),
    ("ဒေါပုံ", "Dawbon"),
    ("ပန်းဘဲတန်း", "Pabedan"),
    ("ပုဇွန်တောင်", "Pazundaung"),
    ("ဗဟန်း", "Bahan"),
    ("ဗိုလ်တထောင်", "Botahtaung"),
    ("မင်္ဂလာဒုံ", "Mingaladon"),
    ("မင်္ဂလာတောင်ညွန့်", "Mingala Taungnyunt"),
    ("မရမ်းကုန်း", "Mayangone"),
    ("မှော်ဘီ", "Hmawbi"),
    ("မြောက်ဥက္ကလာပ", "North Okkalapa"),
    ("ရန်ကင်း", "Yankin"),
    ("ရွှေပြည်သာ", "Shwepyitha"),
    ("လမ်းမတော်", "Lanmadaw"),
    ("လသာ", "Latha"),
    ("လှည်းကူး", "Hlegu"),
    ("လှိုင်", "Hlaing"),
    ("လှိုင်သာယာ (အနောက်ပိုင်း)", "Hlaingthaya West"),
    ("လှိုင်သာယာ (အရှေ့ပိုင်း)", "Hlaingthaya East"),
    ("သန်လျင်", "Thanlyin"),
    ("သာကေတ", "Thaketa"),
    ("သင်္ဃန်းကျွန်း", "Thingangyun"),
    ("သုံးခွ", "Thongwa"),
    ("အင်းစိန်", "Insein"),
    ("အလုံ", "Ahlone"),
];

fn english(township: &str) -> Option<&'static str> {
    let name = normal(township.strip_suffix("မြို့နယ်").unwrap_or(township));
    TOWNSHIPS.iter().find(|(burmese, _)| normal(burmese) == name).map(|(_, english)| *english)
}

struct Stop {
    id: u32,
    name: String,
    sound: String,
    township: Option<usize>,
    at: (f64, f64),
    /// The place it belongs to.
    place: usize,
}

struct Line {
    number: u32,
    variant: String,
    back: bool,
    card: bool,
    stops: Vec<usize>,
    /// Doubtful gaps before each stop, counted from the first.
    gaps: Vec<u16>,
    /// The source named a stop across town; its namesake on the way is used instead.
    corrected: bool,
}

impl Line {
    fn label(&self) -> String {
        format!("{}{}", self.number, self.variant)
    }
}

/// Stops with one name, close together. The first stop's id names it.
struct Place {
    name: Name,
    stops: Vec<usize>,
}

struct Shop {
    english: String,
    name: [Name; 2],
    at: (f64, f64),
    /// A branch of a chain is no landmark: there are dozens with one name.
    chain: bool,
}

pub struct Network {
    stops: Vec<Stop>,
    lines: Vec<Line>,
    places: Vec<Place>,
    townships: Vec<(String, Option<&'static str>, Name)>,
    shops: Vec<Shop>,
    /// The lines at each stop, and where on them it is.
    calls: Vec<Vec<(usize, usize)>>,
    /// Stops to walk to from each, itself first.
    near: Vec<Vec<(usize, f64)>>,
    by_id: HashMap<u32, usize>,
    /// The newest change in the files, a date.
    pub updated: String,
}

/// Metres between two points, as the crow flies.
fn metres(a: (f64, f64), b: (f64, f64)) -> f64 {
    let (lat, lon) = ((b.0 - a.0).to_radians() / 2.0, (b.1 - a.1).to_radians() / 2.0);
    let h = lat.sin().powi(2) + a.0.to_radians().cos() * b.0.to_radians().cos() * lon.sin().powi(2);
    12_742_000.0 * h.sqrt().min(1.0).asin()
}

fn point(lat: &str, lon: &str) -> Option<(f64, f64)> {
    let (lat, lon): (f64, f64) = (lat.trim().parse().ok()?, lon.trim().parse().ok()?);
    (lat.abs() <= 90.0 && lon.abs() <= 180.0 && (lat, lon) != (0.0, 0.0)).then_some((lat, lon))
}

fn km(metres: f64) -> f64 {
    (metres / 100.0).round() / 10.0
}

/// Where a journey starts or ends: stops, and the walk to each.
struct End {
    stops: Vec<(usize, f64)>,
    shown: Value,
}

enum Found {
    Here(End),
    /// Several places of that name, far apart.
    Which(Vec<Value>),
    Nowhere(Vec<Value>),
}

/// One bus of a journey: a line, and where to get on and off.
#[derive(Clone, Copy)]
struct Ride {
    line: usize,
    on: usize,
    off: usize,
}

struct Journey {
    cost: f64,
    rides: Vec<Ride>,
    /// Other buses that do just the same: whichever comes first.
    also: Vec<String>,
}

impl Network {
    pub fn build(files: Files) -> Result<Self> {
        let broken = || bad("The bus data came in a form I cannot read");
        let townships: Vec<(String, Option<&'static str>, Name)> = files
            .regions
            .iter()
            .map(|region| {
                let short = region.region_name.strip_suffix("မြို့နယ်").unwrap_or(&region.region_name);
                (region.region_name.clone(), english(&region.region_name), Name::new(short))
            })
            .collect();
        let region: HashMap<&str, usize> = files.regions.iter().enumerate().map(|(at, region)| (region.id.as_str(), at)).collect();
        let mut updated = String::new();
        let mut stops: Vec<Stop> = Vec::new();
        let mut by_id = HashMap::new();
        for raw in files.stops.iter().filter(|raw| raw.delete_flag != "true") {
            let (Ok(id), Some(at)) = (raw.id.parse::<u32>(), point(&raw.lat, &raw.lon)) else {
                continue;
            };
            by_id.insert(id, stops.len());
            updated = updated.max(raw.updated_at.chars().take(10).collect());
            stops.push(Stop {
                id,
                name: raw.stop_name.trim().to_owned(),
                sound: sound(&raw.stop_name),
                township: region.get(raw.region_id.as_str()).copied(),
                at,
                place: 0,
            });
        }
        let mut places: Vec<Place> = Vec::new();
        let mut named: HashMap<String, Vec<usize>> = HashMap::new();
        for at in 0..stops.len() {
            let same = named.entry(normal(&stops[at].name)).or_default();
            let found = same
                .iter()
                .copied()
                .find(|place| metres(stops[places[*place].stops[0]].at, stops[at].at) <= SAME_PLACE);
            let place = found.unwrap_or_else(|| {
                places.push(Place {
                    name: Name::new(&stops[at].name),
                    stops: Vec::new(),
                });
                same.push(places.len() - 1);
                places.len() - 1
            });
            places[place].stops.push(at);
            stops[at].place = place;
        }

        let mut order: HashMap<&str, Vec<(u32, usize)>> = HashMap::new();
        for raw in &files.routes {
            let stop = raw.bus_stop_id.parse().ok().and_then(|id: u32| by_id.get(&id));
            if let (Ok(at), Some(stop)) = (raw.stop_order.parse(), stop) {
                order.entry(raw.bus_id.as_str()).or_default().push((at, *stop));
            }
        }
        let mut lines = Vec::new();
        for raw in files.buses.iter().filter(|raw| raw.delete_flag != "true") {
            let Ok(number) = raw.bus_number.parse() else { continue };
            let mut on_way = order.remove(raw.id.as_str()).unwrap_or_default();
            on_way.sort_unstable();
            let mut way: Vec<usize> = on_way.into_iter().map(|(_, stop)| stop).collect();
            let corrected = correct(&mut way, &stops, &places, &named);
            let mut gaps = vec![0u16];
            for pair in way.windows(2) {
                let far = metres(stops[pair[0]].at, stops[pair[1]].at) > GAP * 1000.0;
                gaps.push(gaps[gaps.len() - 1] + u16::from(far));
            }
            updated = updated.max(raw.updated_at.chars().take(10).collect());
            lines.push(Line {
                number,
                variant: raw.variant_id.trim().to_owned(),
                back: raw.is_reversed == "true",
                card: raw.is_card_accepted == "true",
                stops: way,
                gaps,
                corrected,
            });
        }
        if stops.is_empty() || lines.iter().all(|line| line.stops.len() < 2) {
            return Err(broken());
        }
        lines.sort_by(|a, b| (a.number, &a.variant, a.back).cmp(&(b.number, &b.variant, b.back)));
        let mut calls = vec![Vec::new(); stops.len()];
        for (line, at) in lines
            .iter()
            .enumerate()
            .flat_map(|(at, line)| line.stops.iter().enumerate().map(move |stop| (at, stop)))
        {
            calls[*at.1].push((line, at.0));
        }
        let near = (0..stops.len())
            .map(|at| {
                let here = stops[at].at;
                let mut near: Vec<(usize, f64)> = stops
                    .iter()
                    .enumerate()
                    // About 400 m either way, so the exact distance is worked out for a few only.
                    .filter(|(other, stop)| *other != at && (stop.at.0 - here.0).abs() < 0.004 && (stop.at.1 - here.1).abs() < 0.004)
                    .map(|(other, stop)| (other, metres(here, stop.at)))
                    .filter(|(_, far)| *far <= WALK)
                    .collect();
                near.sort_by(|a, b| a.1.total_cmp(&b.1));
                near.insert(0, (at, 0.0));
                near
            })
            .collect();
        let shops = files
            .stores
            .iter()
            .filter(|raw| raw.delete_flag != "true")
            .filter_map(|raw| {
                let english = raw.eng_name.trim();
                // "AYA-X Counter (Junction City)": the place is in the brackets.
                let inside = english.strip_prefix("AYA-X Counter (").and_then(|rest| rest.strip_suffix(')'));
                let english = inside.unwrap_or(english).to_owned();
                Some(Shop {
                    name: [Name::new(&english), Name::new(&raw.mm_name)],
                    chain: english.starts_with("G&G") || english.starts_with("Capital"),
                    english,
                    at: point(&raw.lat, &raw.lon)?,
                })
            })
            .collect();
        Ok(Self {
            stops,
            lines,
            places,
            townships,
            shops,
            calls,
            near,
            by_id,
            updated,
        })
    }

    pub fn counts(&self) -> (usize, usize) {
        let mut labels: Vec<String> = self.lines.iter().map(Line::label).collect();
        labels.dedup();
        (labels.len(), self.stops.len())
    }

    fn stop_json(&self, at: usize) -> Value {
        let stop = &self.stops[at];
        json!({"id": format!("#{}", stop.id), "name": stop.name, "sounds_like": stop.sound})
    }

    fn township(&self, stop: usize) -> Value {
        match self.stops[stop].township.map(|at| &self.townships[at]) {
            Some((_, Some(english), _)) => json!(english),
            Some((burmese, None, _)) => json!(burmese),
            None => Value::Null,
        }
    }

    fn place_json(&self, place: usize) -> Value {
        let first = self.places[place].stops[0];
        let mut answer = self.stop_json(first);
        answer["township"] = self.township(first);
        answer["buses"] = json!(self.labels(&self.places[place].stops));
        answer
    }

    /// The buses at any of these stops, in order, each once.
    fn labels(&self, stops: &[usize]) -> Vec<String> {
        let mut lines: Vec<usize> = stops.iter().flat_map(|stop| self.calls[*stop].iter().map(|(line, _)| *line)).collect();
        lines.sort_unstable();
        let mut labels: Vec<String> = lines.into_iter().map(|line| self.lines[line].label()).collect();
        labels.dedup();
        labels
    }

    /// Places whose name fits, best first. "School road, Tamwe" keeps to one township.
    fn places_like(&self, query: &str) -> Vec<(usize, f32)> {
        let (name, within) = match query.rsplit_once([',', '၊']) {
            Some((name, township)) if !name.trim().is_empty() => (name, Some(Asked::new(township))),
            _ => (query, None),
        };
        let asked = Asked::new(name);
        if asked.empty() || self.no_airport(name) {
            return Vec::new();
        }
        let inside: Option<Vec<usize>> = within.filter(|within| !within.empty()).map(|within| {
            let fits: Vec<f32> = self.townships.iter().map(|(_, _, name)| within.fits(name)).collect();
            let best = fits.iter().copied().fold(0.0, f32::max);
            (0..fits.len()).filter(|at| best >= LEAST && fits[*at] >= best - 0.01).collect()
        });
        let mut found: Vec<(usize, f32)> = self
            .places
            .iter()
            .enumerate()
            .filter(|(_, place)| {
                let township = self.stops[place.stops[0]].township;
                inside.as_ref().is_none_or(|inside| township.is_some_and(|at| inside.contains(&at)))
            })
            .map(|(at, place)| (at, asked.fits(&place.name)))
            .filter(|(_, fit)| *fit >= LEAST)
            .collect();
        found.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        found
    }

    /// A shop or cinema of that name, when it fits much better than any stop.
    fn landmark(&self, query: &str, least: f32) -> Option<&Shop> {
        let asked = Asked::new(query);
        self.shops
            .iter()
            .filter(|shop| !shop.chain)
            .map(|shop| (shop, shop.name.iter().map(|name| asked.fits(name)).fold(0.0, f32::max)))
            .filter(|(_, fit)| *fit > (least + 0.1).max(0.75))
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(shop, _)| shop)
    }

    fn around(&self, at: (f64, f64), within: f64) -> Vec<(usize, f64)> {
        let mut near: Vec<(usize, f64)> = (0..self.stops.len())
            .map(|stop| (stop, metres(at, self.stops[stop].at)))
            .filter(|(_, far)| *far <= within)
            .collect();
        near.sort_by(|a, b| a.1.total_cmp(&b.1));
        near
    }

    fn find(&self, query: &str) -> Result<Found> {
        let query = query.trim();
        if let Some(id) = query.strip_prefix('#') {
            let stop = id
                .parse()
                .ok()
                .and_then(|id: u32| self.by_id.get(&id))
                .ok_or_else(|| bad("There is no stop with that id"))?;
            let place = self.stops[*stop].place;
            return Ok(Found::Here(self.end(&self.places[place].stops, self.place_json(place))));
        }
        if let Some((lat, lon)) = query.split_once(',')
            && let Some(at) = point(lat, lon)
        {
            let stops = self.around(at, WALK_FROM_POINT);
            if stops.is_empty() {
                return Err(bad("There is no bus stop within 800 metres of that point"));
            }
            return Ok(Found::Here(End {
                stops,
                shown: json!({"name": query}),
            }));
        }
        let found = self.places_like(query);
        let best = found.first().map_or(0.0, |found| found.1);
        if let Some(shop) = self.landmark(query, best) {
            let stops = self.around(shop.at, WALK_FROM_POINT);
            if !stops.is_empty() {
                return Ok(Found::Here(End {
                    stops,
                    shown: json!({"name": shop.english, "township": self.township(self.around(shop.at, WALK_FROM_POINT)[0].0), "landmark": true}),
                }));
            }
        }
        let Some(&(first, _)) = found.first().filter(|_| best >= GUESS) else {
            return Ok(Found::Nowhere(self.nearly(query)));
        };
        let here = self.stops[self.places[first].stops[0]].at;
        let ties: Vec<usize> = found.iter().take_while(|(_, fit)| *fit >= best - 0.04).map(|(place, _)| *place).collect();
        let far = |place: &usize| metres(here, self.stops[self.places[*place].stops[0]].at) > TOGETHER;
        if ties.iter().any(far) {
            return Ok(Found::Which(ties.iter().take(10).map(|place| self.place_json(*place)).collect()));
        }
        let stops: Vec<usize> = ties.iter().flat_map(|place| self.places[*place].stops.iter().copied()).collect();
        let mut shown = self.place_json(first);
        if best < SURE {
            shown["guessed_from"] = json!(query);
        }
        Ok(Found::Here(self.end(&stops, shown)))
    }

    fn no_airport(&self, query: &str) -> bool {
        airport(query) && !self.stops.iter().any(|stop| stop.name.contains(AIRPORT))
    }

    /// The closest names when none fits well enough.
    fn nearly(&self, query: &str) -> Vec<Value> {
        if self.no_airport(query) {
            return Vec::new();
        }
        let asked = Asked::new(query);
        let mut all: Vec<(usize, f32)> = self.places.iter().enumerate().map(|(at, place)| (at, asked.fits(&place.name))).collect();
        all.sort_by(|a, b| b.1.total_cmp(&a.1));
        all.iter()
            .filter(|(_, fit)| *fit > 0.45)
            .take(5)
            .map(|(place, _)| self.place_json(*place))
            .collect()
    }

    /// These stops, and those a short walk from them.
    fn end(&self, stops: &[usize], shown: Value) -> End {
        let mut walk: HashMap<usize, f64> = stops.iter().map(|stop| (*stop, 0.0)).collect();
        for (stop, far) in stops.iter().flat_map(|stop| &self.near[*stop]) {
            let known = walk.entry(*stop).or_insert(f64::MAX);
            *known = known.min(*far);
        }
        let mut stops: Vec<(usize, f64)> = walk.into_iter().collect();
        stops.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
        End { stops, shown }
    }

    /// How to get from one place to another: one bus, or two with one change. `lists` adds every stop on the way.
    pub fn route(&self, from: &str, to: &str, lists: bool) -> Result<Value> {
        let (from, to) = match (self.find(from)?, self.find(to)?) {
            (Found::Here(from), Found::Here(to)) => (from, to),
            (from, to) => {
                let mut answer = json!({});
                for (side, found) in [("from", from), ("to", to)] {
                    match found {
                        Found::Here(end) => answer[side] = end.shown,
                        Found::Which(places) => answer["choose"][side] = json!(places),
                        Found::Nowhere(places) => answer["not_found"][side] = json!({"closest": places}),
                    }
                }
                return Ok(answer);
            }
        };
        let start = self.stops[from.stops[0].0].at;
        let goal = self.stops[to.stops[0].0].at;
        let straight = metres(start, goal);
        let mut answer = json!({"from": from.shown, "to": to.shown, "straight_km": km(straight)});
        if straight < WALK {
            answer["options"] = json!([]);
            answer["note"] = json!("These are next to each other: walk.");
            return Ok(answer);
        }
        let options: Vec<Value> = self
            .journeys(&from.stops, &to.stops)
            .iter()
            .map(|journey| self.journey_json(journey, &from, &to, lists))
            .collect();
        if options.is_empty() {
            answer["note"] = json!("The data has no way there with one bus or with one change.");
        }
        answer["options"] = json!(options);
        Ok(answer)
    }

    fn journeys(&self, from: &[(usize, f64)], to: &[(usize, f64)]) -> Vec<Journey> {
        // The cheapest walk to each place on each line, from the start and to the end.
        let on_lines = |ends: &[(usize, f64)]| {
            let mut lines: HashMap<usize, Vec<(usize, f64)>> = HashMap::new();
            for (stop, walk) in ends {
                for (line, at) in &self.calls[*stop] {
                    lines.entry(*line).or_default().push((*at, walk / 50.0));
                }
            }
            lines
        };
        let (starts, goals) = (on_lines(from), on_lines(to));
        let ride = |line: usize, on: usize, off: usize| {
            let gaps = &self.lines[line].gaps;
            (off - on) as f64 + DOUBT * f64::from(gaps[off] - gaps[on])
        };
        let mut direct: HashMap<String, Journey> = HashMap::new();
        for (line, ons) in &starts {
            for (on, before) in ons {
                for (off, after) in goals.get(line).into_iter().flatten().filter(|(off, _)| off > on) {
                    let cost = before + ride(*line, *on, *off) + after;
                    keep(&mut direct, self.lines[*line].label(), cost, || {
                        vec![Ride {
                            line: *line,
                            on: *on,
                            off: *off,
                        }]
                    });
                }
            }
        }
        let mut direct = self.grouped(cheapest(direct));
        direct.truncate(OPTIONS);

        // For each line that reaches the end: from each of its stops, the cheapest place to get off.
        let mut onward: HashMap<usize, Vec<Option<(f64, usize)>>> = HashMap::new();
        for (line, offs) in &goals {
            let best = (0..self.lines[*line].stops.len())
                .map(|on| {
                    offs.iter()
                        .filter(|(off, _)| *off > on)
                        .map(|(off, after)| (ride(*line, on, *off) + after, *off))
                        .min_by(|a, b| a.0.total_cmp(&b.0))
                })
                .collect();
            onward.insert(*line, best);
        }
        let mut changed: HashMap<(String, String), Journey> = HashMap::new();
        for (first, ons) in &starts {
            let way = &self.lines[*first].stops;
            for off in 1..way.len() {
                let begun = ons
                    .iter()
                    .filter(|(on, _)| *on < off)
                    .map(|(on, before)| (before + ride(*first, *on, off), *on))
                    .min_by(|a, b| a.0.total_cmp(&b.0));
                let Some((cost, on)) = begun else { continue };
                for (stop, walk) in &self.near[way[off]] {
                    for (second, at) in &self.calls[*stop] {
                        let Some((rest, end)) = onward.get(second).and_then(|best| best[*at]) else {
                            continue;
                        };
                        if self.lines[*second].number == self.lines[*first].number {
                            continue;
                        }
                        let total = cost + CHANGE + walk / 50.0 + rest;
                        let labels = (self.lines[*first].label(), self.lines[*second].label());
                        keep(&mut changed, labels, total, || {
                            vec![
                                Ride { line: *first, on, off },
                                Ride {
                                    line: *second,
                                    on: *at,
                                    off: end,
                                },
                            ]
                        });
                    }
                }
            }
        }
        let changed = cheapest(changed);
        if let Some(best) = direct.first().map(|journey| journey.cost) {
            // Changing is worth showing only when it saves much.
            if let Some(quick) = changed.into_iter().next().filter(|journey| journey.cost < best * 0.6) {
                direct.truncate(OPTIONS - 1);
                direct.push(quick);
            }
            return direct;
        }
        // At most two that begin with the same bus, so the choices differ.
        let mut begun: HashMap<String, usize> = HashMap::new();
        changed
            .into_iter()
            .filter(|journey| {
                let times = begun.entry(self.lines[journey.rides[0].line].label()).or_default();
                *times += 1;
                *times <= 2
            })
            .take(OPTIONS)
            .collect()
    }

    /// Buses that run from the same stop to the same stop, with as many stops between, are one choice.
    fn grouped(&self, journeys: Vec<Journey>) -> Vec<Journey> {
        let trip = |journey: &Journey| {
            let ride = journey.rides[0];
            let line = &self.lines[ride.line];
            (line.stops[ride.on], line.stops[ride.off], ride.off - ride.on, line.card)
        };
        let mut groups: Vec<Journey> = Vec::new();
        for journey in journeys {
            match groups.iter_mut().find(|group| trip(group) == trip(&journey)) {
                Some(group) => group.also.push(self.lines[journey.rides[0].line].label()),
                None => groups.push(journey),
            }
        }
        groups
    }

    fn journey_json(&self, journey: &Journey, from: &End, to: &End, lists: bool) -> Value {
        let walk = |end: &End, stop: usize| end.stops.iter().find(|(at, _)| *at == stop).map_or(0.0, |(_, far)| *far).round();
        let mut before = walk(from, self.lines[journey.rides[0].line].stops[journey.rides[0].on]);
        let mut rides = Vec::new();
        let mut stops = 0;
        for (at, ride) in journey.rides.iter().enumerate() {
            let line = &self.lines[ride.line];
            let way = &line.stops[ride.on..=ride.off];
            if at > 0 {
                let last = journey.rides[at - 1];
                let off = self.lines[last.line].stops[last.off];
                before = metres(self.stops[off].at, self.stops[way[0]].at).round();
            }
            stops += way.len() - 1;
            let mut answer = json!({
                "bus": line.label(),
                "towards": self.stop_json(line.stops[line.stops.len() - 1]),
                "takes_card": line.card,
                "walk_to_stop_m": before,
                "get_on": self.stop_json(way[0]),
                "get_off": self.stop_json(way[way.len() - 1]),
                "stops": way.len() - 1,
                "km": km(self.length(way)),
            });
            if line.gaps[ride.off] > line.gaps[ride.on] {
                answer["check"] = json!(GAP_NOTE);
            }
            if !journey.also.is_empty() {
                answer["or_bus"] = json!(journey.also);
            }
            if lists {
                answer["way"] = way.iter().map(|stop| self.stop_json(*stop)).collect();
            }
            rides.push(answer);
        }
        let last = journey.rides[journey.rides.len() - 1];
        json!({
            "changes": journey.rides.len() - 1,
            "stops": stops,
            "rides": rides,
            "walk_at_end_m": walk(to, self.lines[last.line].stops[last.off]),
        })
    }

    fn length(&self, way: &[usize]) -> f64 {
        way.windows(2).map(|pair| metres(self.stops[pair[0]].at, self.stops[pair[1]].at)).sum()
    }

    /// Stops by name, or around a point, each with its buses and the shops near it that serve the bus card.
    pub fn stops(&self, query: &str) -> Result<Value> {
        let query = query.trim();
        let places: Vec<(usize, Option<f64>)> = match query.split_once(',').and_then(|(lat, lon)| point(lat, lon)) {
            Some(at) => {
                let mut places: Vec<(usize, Option<f64>)> = Vec::new();
                for (stop, far) in self.around(at, WALK_FROM_POINT) {
                    if places.iter().all(|(place, _)| *place != self.stops[stop].place) {
                        places.push((self.stops[stop].place, Some(far)));
                    }
                }
                places
            }
            None if query.starts_with('#') => match self.find(query)? {
                Found::Here(end) => vec![(self.stops[end.stops[0].0].place, None)],
                _ => Vec::new(),
            },
            None => {
                let mut found = self.places_like(query);
                found.retain(|(_, fit)| *fit >= GUESS);
                let best = found.first().map_or(0.0, |found| found.1);
                match self.landmark(query, best) {
                    Some(shop) => return self.stops(&format!("{},{}", shop.at.0, shop.at.1)),
                    // Names that fit much worse than the best are noise.
                    None => found
                        .into_iter()
                        .take_while(|(_, fit)| *fit >= best - 0.12)
                        .map(|(place, _)| (place, None))
                        .collect(),
                }
            }
        };
        let more = places.len() > 12;
        let shown: Vec<Value> = places
            .iter()
            .take(12)
            .map(|(place, far)| {
                let mut answer = self.place_json(*place);
                let at = self.stops[self.places[*place].stops[0]].at;
                answer["lat"] = json!(at.0);
                answer["lon"] = json!(at.1);
                if let Some(far) = far {
                    answer["away_m"] = json!(far.round());
                }
                let mut shops: Vec<(f64, &Shop)> = self
                    .shops
                    .iter()
                    .map(|shop| (metres(at, shop.at), shop))
                    .filter(|(far, _)| *far <= 500.0)
                    .collect();
                shops.sort_by(|a, b| a.0.total_cmp(&b.0));
                let shops: Vec<Value> = shops
                    .iter()
                    .take(2)
                    .map(|(far, shop)| json!({"name": shop.english, "away_m": far.round()}))
                    .collect();
                if !shops.is_empty() {
                    answer["card_shops"] = json!(shops);
                }
                answer
            })
            .collect();
        let mut answer = json!({"stops": shown, "more": more});
        if places.is_empty() {
            answer["closest"] = json!(self.nearly(query));
        }
        Ok(answer)
    }

    /// Every stop of a bus, one way. `number` is as on the bus: 36, 36A, YBS-36, ၃၆.
    pub fn line(&self, number: &str, back: bool) -> Result<Value> {
        let text = normal(number).to_uppercase();
        let text = text.trim_start_matches("YBS").trim_start_matches("BUS");
        let digits: String = text.chars().take_while(char::is_ascii_digit).collect();
        let variant = &text[digits.len()..];
        let asked: u32 = digits.parse().map_err(|_| bad("Give the bus number, for example 36"))?;
        let ways: Vec<&Line> = self.lines.iter().filter(|line| line.number == asked).collect();
        if ways.is_empty() {
            return Err(bad(&format!("The data has no bus {asked}")));
        }
        let chosen = ways
            .iter()
            .filter(|line| variant.is_empty() || line.variant == variant)
            .min_by_key(|line| (line.back != back, line.stops.len() < 2, line.variant.clone()))
            .ok_or_else(|| bad(&format!("The data has no bus {asked}{variant}. It has: {}", self.variants(asked).join(", "))))?;
        let all: Vec<Value> = ways
            .iter()
            .map(|line| {
                let end = |at: Option<&usize>| at.map_or(Value::Null, |stop| self.stop_json(*stop));
                json!({"bus": line.label(), "back": line.back, "from": end(line.stops.first()), "to": end(line.stops.last()), "stops": line.stops.len()})
            })
            .collect();
        let stops: Vec<Value> = chosen
            .stops
            .iter()
            .enumerate()
            .map(|(at, stop)| {
                let mut answer = self.stop_json(*stop);
                answer["township"] = self.township(*stop);
                if at > 0 && chosen.gaps[at] > chosen.gaps[at - 1] {
                    answer["check"] = json!(GAP_NOTE);
                }
                answer
            })
            .collect();
        let mut answer = json!({
            "bus": chosen.label(),
            "back": chosen.back,
            "takes_card": chosen.card,
            "km": km(self.length(&chosen.stops)),
            "stops": stops,
            "ways": all,
        });
        if chosen.stops.len() < 2 {
            answer["note"] = json!("The data holds only one stop for this bus this way, so its route is not known.");
        } else if chosen.corrected {
            answer["note"] = json!("The source lists a stop across town on this bus; the stop of the same name that lies on its way is shown instead.");
        }
        Ok(answer)
    }

    fn variants(&self, number: u32) -> Vec<String> {
        let mut labels: Vec<String> = self.lines.iter().filter(|line| line.number == number).map(Line::label).collect();
        labels.dedup();
        labels
    }
}

const GAP_NOTE: &str = "Two stops in a row here are over 5 km apart in the data. It may be a long run or a mistake: ask at the stop.";

/// Puts right a stop that is far off a line's way when one of the same name lies on it: the source mixes up a few such
/// pairs ("Emergency department" downtown and in Insein). Nothing else is changed.
fn correct(way: &mut [usize], stops: &[Stop], places: &[Place], named: &HashMap<String, Vec<usize>>) -> bool {
    let mut corrected = false;
    for at in 0..way.len() {
        let before = at.checked_sub(1).map(|at| stops[way[at]].at);
        let after = way.get(at + 1).map(|stop| stops[*stop].at);
        let detour = |stop: usize| match (before, after) {
            (Some(a), Some(b)) => metres(a, stops[stop].at) + metres(stops[stop].at, b) - metres(a, b),
            (Some(a), None) | (None, Some(a)) => metres(a, stops[stop].at),
            (None, None) => 0.0,
        };
        if detour(way[at]) <= 3000.0 {
            continue;
        }
        let same = named.get(&normal(&stops[way[at]].name)).into_iter().flatten();
        let better = same
            .flat_map(|place| places[*place].stops.iter().copied())
            .min_by(|a, b| detour(*a).total_cmp(&detour(*b)));
        if let Some(better) = better.filter(|stop| detour(*stop) < 1000.0) {
            way[at] = better;
            corrected = true;
        }
    }
    corrected
}

fn keep<K: std::hash::Hash + Eq>(best: &mut HashMap<K, Journey>, key: K, cost: f64, rides: impl FnOnce() -> Vec<Ride>) {
    if best.get(&key).is_none_or(|known| cost < known.cost) {
        let also = Vec::new();
        best.insert(key, Journey { cost, rides: rides(), also });
    }
}

/// Cheapest first. Ties go by line, so the same question has the same answer.
fn cheapest<K>(found: HashMap<K, Journey>) -> Vec<Journey> {
    let mut all: Vec<Journey> = found.into_values().collect();
    all.sort_by(|a, b| {
        a.cost
            .total_cmp(&b.cost)
            .then_with(|| a.rides.iter().map(|ride| ride.line).cmp(b.rides.iter().map(|ride| ride.line)))
    });
    all
}
