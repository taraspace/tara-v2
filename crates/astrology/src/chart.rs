//! Birth charts: where the planets stood, from XALEN (checked against NASA's JPL Horizons in `tests/horizons.rs`).
use chrono::{DateTime, Datelike, LocalResult, NaiveDate, NaiveTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use xalen_ayanamsa::Ayanamsa;
use xalen_ephem::{Almanac, Body};
use xalen_houses::{GeoLocation, HouseCusps, HouseSystem, compute_houses};
use xalen_time::{DeltaTModel, JdUT1};
use xalen_vedic::compatibility::ashtakoota_match;
use xalen_vedic::dasha::{DashaLevel, DashaPeriod, vimshottari_full_cycle};
use xalen_vedic::nakshatra::Nakshatra;
use xalen_vedic::panchang::{Tithi, Yoga};

pub const SIGNS: [(&str, &str); 12] = [
    ("Aries", "Mesha"),
    ("Taurus", "Vrishabha"),
    ("Gemini", "Mithuna"),
    ("Cancer", "Karka"),
    ("Leo", "Simha"),
    ("Virgo", "Kanya"),
    ("Libra", "Tula"),
    ("Scorpio", "Vrishchika"),
    ("Sagittarius", "Dhanu"),
    ("Capricorn", "Makara"),
    ("Aquarius", "Kumbha"),
    ("Pisces", "Meena"),
];
/// The angle and how far from it still counts, in degrees: the usual Western orbs, kept small.
const ASPECTS: [(&str, f64, f64); 5] = [
    ("conjunction", 0.0, 8.0),
    ("sextile", 60.0, 5.0),
    ("square", 90.0, 7.0),
    ("trine", 120.0, 7.0),
    ("opposition", 180.0, 8.0),
];
const BODIES: [(&str, Body); 11] = [
    ("Sun", Body::Sun),
    ("Moon", Body::Moon),
    ("Mercury", Body::Mercury),
    ("Venus", Body::Venus),
    ("Mars", Body::Mars),
    ("Jupiter", Body::Jupiter),
    ("Saturn", Body::Saturn),
    ("Uranus", Body::Uranus),
    ("Neptune", Body::Neptune),
    ("Pluto", Body::Pluto),
    ("Rahu", Body::MeanNode),
];
const UNIX: f64 = 2440587.5;
const YEAR: f64 = 365.25;

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Zodiac {
    /// Vedic: measured from the stars (Lahiri), whole-sign houses, life periods.
    #[default]
    Sidereal,
    /// Western: measured from the spring equinox, Placidus houses, aspects.
    Tropical,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Birth {
    pub date: String,
    pub time: Option<String>,
    pub time_zone: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

struct Moment {
    jd: f64,
    /// The hour is known, so what turns with the hour can be said.
    timed: bool,
    notes: Vec<&'static str>,
}

/// A date the calendars here are right for.
pub fn date(text: &str) -> Result<NaiveDate> {
    let date = NaiveDate::parse_from_str(text.trim(), "%Y-%m-%d").map_err(|_| bad("A date is written YYYY-MM-DD, in the Gregorian calendar"))?;
    if !(1800..=2099).contains(&date.year()) {
        return Err(bad("Dates from 1800 to 2099 can be worked out"));
    }
    Ok(date)
}

pub fn time(text: &str) -> Result<NaiveTime> {
    NaiveTime::parse_from_str(text.trim(), "%H:%M").map_err(|_| bad("A time is written HH:MM, from 00:00 to 23:59"))
}

fn moment(birth: &Birth) -> Result<Moment> {
    let day = date(&birth.date)?;
    let zone: Tz = birth.time_zone.trim().parse().map_err(|_| bad("timeZone is a name such as Asia/Yangon"))?;
    let hour = birth.time.as_deref().map(time).transpose()?;
    let mut notes = Vec::new();
    if hour.is_none() {
        notes.push("The birth time is not known: positions are for noon, the Moon may be up to 7 degrees off, and the rising sign, houses and life periods are left out.");
    }
    let local = day.and_time(hour.unwrap_or(NaiveTime::from_hms_opt(12, 0, 0).unwrap_or_default()));
    let at = match zone.from_local_datetime(&local) {
        LocalResult::Single(at) => at,
        LocalResult::Ambiguous(first, _) => {
            notes.push("Clocks went back that night and this time came twice: the first is used.");
            first
        }
        LocalResult::None => return Err(bad("Clocks went forward that day and this time never came: check the birth time")),
    };
    let utc = at.with_timezone(&Utc);
    Ok(Moment {
        jd: UNIX + (f64::from(utc.num_days_from_ce()) - 719_163.0) + f64::from(utc.num_seconds_from_midnight()) / 86_400.0,
        timed: hour.is_some(),
        notes,
    })
}

/// Ecliptic longitude of date, in degrees.
pub fn longitude(almanac: &Almanac, body: Body, jd: f64) -> Option<f64> {
    let at = almanac.geocentric_ecliptic(body, JdUT1(jd)).ok()?;
    Some(at.longitude.to_degrees().rem_euclid(360.0))
}

/// Terrestrial time, by the same model the almanac uses.
fn terrestrial(jd: f64) -> f64 {
    JdUT1(jd).to_tt(&DeltaTModel::StephensonMorrisonHohenkerk2016).0
}

pub fn ayanamsa(jd: f64) -> f64 {
    Ayanamsa::Lahiri.compute_deg(terrestrial(jd))
}

fn round(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// Which sign a longitude is in, and how far into it. Rounded down, so 29.999 is never shown as the next sign's 30.
fn place(longitude: f64, zodiac: Zodiac) -> Value {
    let longitude = longitude.rem_euclid(360.0);
    let (english, vedic) = SIGNS[(longitude / 30.0) as usize % 12];
    let degrees = (longitude % 30.0 * 100.0).floor() / 100.0;
    let mut out = json!({"sign": english, "degrees": degrees});
    if zodiac == Zodiac::Sidereal {
        out["rashi"] = vedic.into();
        out["nakshatra"] = Nakshatra::from_longitude_deg(longitude).to_string().into();
        out["pada"] = Nakshatra::pada(longitude).into();
    }
    out
}

fn day_text(jd: f64) -> String {
    DateTime::from_timestamp(((jd - UNIX) * 86_400.0) as i64, 0).map_or_else(String::new, |at| at.format("%Y-%m-%d").to_string())
}

/// The 120 years of life periods, from the Moon at birth.
fn periods(moon: f64, jd: f64) -> Vec<DashaPeriod> {
    let part = 360.0 / 27.0;
    let lord = Nakshatra::from_longitude_deg(moon).lord();
    // The first period began before birth. XALEN's `vimshottari_dasha` squeezes all nine sub-periods into what is left of it,
    // so the full cycle is taken from its real start instead.
    let begun = jd - moon % part / part * lord.vimshottari_years() * YEAR;
    vimshottari_full_cycle(lord, begun, DashaLevel::Antardasha)
}

fn period(item: &DashaPeriod) -> Value {
    json!({"lord": item.lord.to_string(), "from": day_text(item.start_jd), "to": day_text(item.end_jd)})
}

pub fn houses(jd: f64, latitude: f64, longitude: f64) -> HouseCusps {
    let centuries = (terrestrial(jd) - 2_451_545.0) / 36_525.0;
    let spot = GeoLocation::new(latitude, longitude);
    compute_houses(jd, &spot, xalen_coords::mean_obliquity(centuries), HouseSystem::Placidus)
}

/// A birth chart. `today` says which life period is running.
pub fn chart(birth: &Birth, zodiac: Zodiac, today: f64) -> Result<Value> {
    let mut at = moment(birth)?;
    let spot = match (birth.latitude, birth.longitude) {
        (Some(latitude), Some(longitude)) if latitude.abs() <= 90.0 && longitude.abs() <= 180.0 => Some((latitude, longitude)),
        (None, None) => None,
        _ => return Err(bad("Give both latitude (-90 to 90) and longitude (-180 to 180), or neither")),
    };
    let almanac = Almanac::default_vedic();
    let shift = if zodiac == Zodiac::Sidereal { ayanamsa(at.jd) } else { 0.0 };
    let cusps = spot.filter(|_| at.timed).map(|(latitude, longitude)| houses(at.jd, latitude, longitude));
    if spot.is_none() && at.timed {
        at.notes.push("The birth place is not known, so the rising sign and houses are left out.");
    }
    let rising = cusps.as_ref().map(|cusps| (cusps.ascendant.to_degrees() - shift).rem_euclid(360.0));
    let house = |longitude: f64| match (&cusps, rising, zodiac) {
        // Whole signs: the rising sign is the first house.
        (_, Some(rising), Zodiac::Sidereal) => Some(((longitude / 30.0) as usize + 12 - (rising / 30.0) as usize) % 12 + 1),
        (Some(cusps), _, Zodiac::Tropical) => Some(cusps.planet_in_house(longitude.to_radians())),
        _ => None,
    };

    let mut found: Vec<(&str, f64, f64)> = Vec::new();
    for (name, body) in BODIES {
        // Pluto is known only from 1885 on: a planet that cannot be worked out is left out.
        let (Some(now), Some(before), Some(after)) = (
            longitude(&almanac, body, at.jd),
            longitude(&almanac, body, at.jd - 0.5),
            longitude(&almanac, body, at.jd + 0.5),
        ) else {
            continue;
        };
        let speed = (after - before + 540.0).rem_euclid(360.0) - 180.0;
        found.push((name, (now - shift).rem_euclid(360.0), speed));
    }
    let Some(&(_, rahu, speed)) = found.iter().find(|item| item.0 == "Rahu") else {
        return Err(bad("The planets cannot be worked out for this date"));
    };
    found.push(("Ketu", (rahu + 180.0) % 360.0, speed));

    let planets: Vec<Value> = found
        .iter()
        .map(|&(name, longitude, speed)| {
            let mut out = place(longitude, zodiac);
            out["planet"] = name.into();
            out["longitude"] = round(longitude).into();
            // The lunar nodes always go backwards, so it says nothing of them.
            if speed < 0.0 && !matches!(name, "Rahu" | "Ketu") {
                out["retrograde"] = true.into();
            }
            if let Some(house) = house(longitude) {
                out["house"] = house.into();
            }
            out
        })
        .collect();

    let mut out = json!({
        "zodiac": if zodiac == Zodiac::Sidereal { "sidereal (Lahiri), whole-sign houses" } else { "tropical, Placidus houses" },
        "planets": planets,
    });
    if let (Some(rising), Some(cusps)) = (rising, &cusps) {
        out["ascendant"] = place(rising, zodiac);
        out["midheaven"] = place(cusps.mc.to_degrees() - shift, zodiac);
        if zodiac == Zodiac::Tropical && cusps.fallback_used {
            at.notes.push("Placidus houses do not exist this far north or south: Porphyry houses are used.");
        }
    }
    let (sun, moon) = (found[0].1, found[1].1);
    if zodiac == Zodiac::Tropical {
        out["aspects"] = aspects(&found).into();
    } else if at.timed {
        out["lunarDay"] = json!({"tithi": Tithi::from_sun_moon_deg(sun, moon).name(), "yoga": Yoga::from_sun_moon_deg(sun, moon).name()});
        let all = periods(moon, at.jd);
        out["lifePeriods"] = all.iter().map(period).collect::<Vec<_>>().into();
        if let Some(main) = all.iter().find(|item| (item.start_jd..item.end_jd).contains(&today)) {
            out["now"] = json!({"period": period(main), "subPeriods": main.sub_periods.iter().map(period).collect::<Vec<_>>()});
        }
    }
    out["notes"] = at.notes.into();
    Ok(out)
}

fn aspects(found: &[(&str, f64, f64)]) -> Vec<Value> {
    // Ketu only mirrors Rahu.
    let bodies: Vec<_> = found.iter().filter(|item| item.0 != "Ketu").collect();
    let mut out = Vec::new();
    for (at, one) in bodies.iter().enumerate() {
        for other in &bodies[at + 1..] {
            let apart = (one.1 - other.1).abs();
            let apart = apart.min(360.0 - apart);
            if let Some((name, angle, _)) = ASPECTS.iter().find(|(_, angle, orb)| (apart - angle).abs() <= *orb) {
                out.push(json!({"between": [one.0, other.0], "aspect": name, "orb": round((apart - angle).abs())}));
            }
        }
    }
    out
}

/// The eight-fold Vedic match of two Moons, out of 36.
pub fn matched(groom: &Birth, bride: &Birth) -> Result<Value> {
    let almanac = Almanac::default_vedic();
    let moon = |birth: &Birth| -> Result<f64> {
        let at = moment(birth)?;
        if !at.timed {
            return Err(bad("Matching needs both birth times: the Moon changes its star about once a day"));
        }
        let moon = longitude(&almanac, Body::Moon, at.jd).ok_or_else(|| bad("The Moon cannot be worked out for this date"))?;
        Ok((moon - ayanamsa(at.jd)).rem_euclid(360.0))
    };
    let (one, two) = (moon(groom)?, moon(bride)?);
    let score = ashtakoota_match(
        Nakshatra::from_longitude_deg(one),
        Nakshatra::from_longitude_deg(two),
        (one / 30.0) as usize,
        (two / 30.0) as usize,
    );
    let row = |name: &str, points: u8, of: u8| json!({"name": name, "points": points, "of": of});
    Ok(json!({
        "groomMoon": place(one, Zodiac::Sidereal),
        "brideMoon": place(two, Zodiac::Sidereal),
        "total": score.total,
        "of": 36,
        "parts": [
            row("varna", score.varna, 1), row("vashya", score.vashya, 2), row("tara", score.tara, 3), row("yoni", score.yoni, 4),
            row("graha maitri", score.graha_maitri, 5), row("gana", score.gana, 6), row("bhakoot", score.bhakoot, 7), row("nadi", score.nadi, 8),
        ],
        "note": "Traditions count some parts differently, so another calculator can be a few points away.",
    }))
}
