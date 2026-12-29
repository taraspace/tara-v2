//! What Tara does as tools and programs do at `/v1/apps/astrology`. All of it only calculates.
use chrono::{Datelike, Days, NaiveDate, Timelike, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::burmese::{self, HOUSES, RAHU, SIGNS, WEEKDAYS};
use crate::chart::{self, Birth, Zodiac};

/// The most days looked at in one call.
const DAYS: u64 = 62;

pub struct Spec {
    pub name: &'static str,
    /// Its name in the app's actions: `tara astrology <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

#[derive(Clone, Default)]
pub struct Astrology;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Burmese {
    date: String,
    time: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Range {
    from: String,
    days: Option<u64>,
}

/// Flat, so the plain screen can ask for it with one form.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Chart {
    date: String,
    time: Option<String>,
    time_zone: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
    #[serde(default)]
    zodiac: Zodiac,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Match {
    groom_date: String,
    groom_time: String,
    groom_time_zone: String,
    bride_date: String,
    bride_time: String,
    bride_time_zone: String,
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

impl Astrology {
    pub fn specs(&self) -> Vec<Spec> {
        let date = json!({"type": "string", "description": "YYYY-MM-DD, Gregorian, 1800 to 2099"});
        let time = json!({"type": "string", "description": "HH:MM, 24 hours, the clock at the birth place. Leave out if not known; never guess it"});
        let zone = json!({"type": "string", "maxLength": 64, "description": "Time zone name of the birth place, such as Asia/Yangon"});
        vec![
            spec(
                "astrology_burmese",
                "burmese",
                "Burmese astrology (ဗေဒင်) of a birth date: the Myanmar calendar date, the birth weekday with its animal, planet and direction (Wednesday from noon is Rahu, so a Wednesday needs the time), the Mahabote house the person is born in, and the remainder of the year by 7. The full seven-house Mahabote square is not worked out.",
                json!({"date": date, "time": time}),
                &["date"],
            ),
            spec(
                "astrology_days",
                "days",
                "The Myanmar calendar for up to 62 days: each day's Myanmar date, moon phase, and the marked days of the traditional almanac (yatyaza is held good for starting things, pyathada bad, and the others by name). For choosing a date by tradition, or turning Gregorian dates into Myanmar ones.",
                json!({"from": date, "days": {"type": "integer", "minimum": 1, "maximum": DAYS, "description": "How many days, 1 if left out"}}),
                &["from"],
            ),
            spec(
                "astrology_chart",
                "chart",
                "A birth chart. `sidereal` (Vedic, Lahiri; the default): each planet's sign, nakshatra, pada and house, the rising sign, and the life periods (Vimshottari dasha) with the one running now. `tropical` (Western): signs, Placidus houses and aspects. The rising sign and houses need the birth time and the place's latitude and longitude.",
                json!({
                    "date": date, "time": time, "timeZone": zone,
                    "latitude": {"type": "number", "minimum": -90, "maximum": 90, "description": "Of the birth place, north is positive"},
                    "longitude": {"type": "number", "minimum": -180, "maximum": 180, "description": "Of the birth place, east is positive"},
                    "zodiac": {"type": "string", "enum": ["sidereal", "tropical"]}
                }),
                &["date", "timeZone"],
            ),
            spec(
                "astrology_match",
                "match",
                "The Vedic marriage match (ashtakoota, guna milan) of two people from their Moons: eight parts, 36 points in all. Both birth times are needed. The tradition scores a groom and a bride, and a few parts change if they are swapped.",
                json!({
                    "groomDate": date, "groomTime": time, "groomTimeZone": zone,
                    "brideDate": date, "brideTime": time, "brideTimeZone": zone
                }),
                &["groomDate", "groomTime", "groomTimeZone", "brideDate", "brideTime", "brideTimeZone"],
            ),
        ]
    }

    /// It only calculates and keeps nothing, so who asks changes nothing.
    pub fn run(&self, _account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        match name {
            "astrology_burmese" => {
                let input: Burmese = parse(arguments)?;
                let hour = input.time.as_deref().map(chart::time).transpose()?.map(|time| time.hour());
                Ok(birth(chart::date(&input.date)?, hour))
            }
            "astrology_days" => {
                let input: Range = parse(arguments)?;
                let from = chart::date(&input.from)?;
                let days = input.days.unwrap_or(1);
                if !(1..=DAYS).contains(&days) {
                    return Err(bad("days is 1 to 62"));
                }
                let list: Vec<Value> = (0..days).filter_map(|add| from.checked_add_days(Days::new(add))).map(almanac).collect();
                Ok(json!({"days": list}))
            }
            "astrology_chart" => {
                let input: Chart = parse(arguments)?;
                let birth = Birth {
                    date: input.date,
                    time: input.time,
                    time_zone: input.time_zone,
                    latitude: input.latitude,
                    longitude: input.longitude,
                };
                chart::chart(&birth, input.zodiac, 2_440_587.5 + Utc::now().timestamp() as f64 / 86_400.0)
            }
            "astrology_match" => {
                let input: Match = parse(arguments)?;
                let birth = |date, time, time_zone| Birth {
                    date,
                    time: Some(time),
                    time_zone,
                    latitude: None,
                    longitude: None,
                };
                chart::matched(
                    &birth(input.groom_date, input.groom_time, input.groom_time_zone),
                    &birth(input.bride_date, input.bride_time, input.bride_time_zone),
                )
            }
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        }
    }
}

/// The Julian day number of a date: day 1 of the common era is 1,721,426.
fn number(date: NaiveDate) -> i64 {
    i64::from(date.num_days_from_ce()) + 1_721_425
}

fn both((english, burmese): (&str, &str)) -> Value {
    json!({"en": english, "my": burmese})
}

fn almanac(date: NaiveDate) -> Value {
    let day = burmese::day(number(date));
    json!({
        "date": date.to_string(),
        "weekday": both(WEEKDAYS[day.weekday as usize]),
        "myanmarYear": day.year,
        "month": both(day.month_name()),
        "moon": both(day.phase_name()),
        "dayOfHalf": day.half_day(),
        "nagaHead": day.naga_head(),
        "marks": day.marks(),
    })
}

fn birth(date: NaiveDate, hour: Option<u32>) -> Value {
    let day = burmese::day(number(date));
    let mut out = almanac(date);
    let sign = |(animal, planet, direction): (&str, &str, &str)| json!({"animal": animal, "planet": planet, "direction": direction});
    let usual = sign(SIGNS[day.weekday as usize]);
    match (day.weekday, hour) {
        (4, None) => {
            out["sign"] = json!({"morning": usual, "fromNoon": sign(RAHU)});
            out["note"] = "Born on a Wednesday: before noon and from noon are different signs, so ask for the time.".into();
        }
        (4, Some(12..)) => out["sign"] = sign(RAHU),
        _ => out["sign"] = usual,
    }
    out["mahabote"] = json!({"house": both(HOUSES[day.house()]), "remainder": day.year.rem_euclid(7)});
    out["days"] = "The day is counted from midnight; some astrologers count it from sunrise.".into();
    out
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}
