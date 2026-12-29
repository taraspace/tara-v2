//! The actions as Tara calls them, on days whose answers are known.
use serde_json::{Value, json};
use tara_astrology::Astrology;
use uuid::Uuid;

fn run(name: &str, arguments: Value) -> Result<Value, String> {
    Astrology.run(Uuid::nil(), name, arguments).map_err(|error| error.1)
}

fn planet<'a>(chart: &'a Value, name: &str) -> &'a Value {
    chart["planets"].as_array().unwrap().iter().find(|item| item["planet"] == name).unwrap()
}

#[test]
fn a_burmese_birth() {
    // Myanmar's independence: Sunday 4 January 1948, the 9th waning of Pyatho 1309.
    let day = run("astrology_burmese", json!({"date": "1948-01-04"})).unwrap();
    assert_eq!(
        (&day["myanmarYear"], &day["month"]["en"], &day["moon"]["en"], &day["dayOfHalf"]),
        (&json!(1309), &json!("Pyatho"), &json!("waning"), &json!(9))
    );
    assert_eq!((&day["weekday"]["en"], &day["sign"]["animal"]), (&json!("Sunday"), &json!("Garuda")));
    // 1309 less 1 for Sunday leaves 6 by 7: the seventh house.
    assert_eq!(day["mahabote"], json!({"house": {"en": "Puti", "my": "ပုတိ"}, "remainder": 0}));

    // A Wednesday is two signs, parted at noon.
    let wednesday = |time: Option<&str>| run("astrology_burmese", json!({"date": "1990-03-14", "time": time})).unwrap()["sign"].clone();
    assert_eq!(wednesday(Some("11:59"))["planet"], "Mercury");
    assert_eq!(wednesday(Some("12:00"))["planet"], "Rahu");
    assert_eq!(wednesday(None)["fromNoon"]["planet"], "Rahu");
}

#[test]
fn a_vedic_chart() {
    // India's independence, a chart printed in many books: Taurus rising, Moon in Pushya, born in Saturn's period.
    let birth = json!({"date": "1947-08-15", "time": "00:00", "timeZone": "Asia/Kolkata", "latitude": 28.6139, "longitude": 77.209});
    let chart = run("astrology_chart", birth.clone()).unwrap();
    assert_eq!(chart["ascendant"]["sign"], "Taurus");
    let rising = chart["ascendant"]["degrees"].as_f64().unwrap();
    assert!((7.5..8.0).contains(&rising), "{rising}");
    let moon = planet(&chart, "Moon");
    assert_eq!(
        (&moon["sign"], &moon["nakshatra"], &moon["house"]),
        (&json!("Cancer"), &json!("Pushya"), &json!(3))
    );
    assert_eq!(planet(&chart, "Rahu")["sign"], "Taurus");
    assert_eq!(planet(&chart, "Ketu")["sign"], "Scorpio");
    let periods = chart["lifePeriods"].as_array().unwrap();
    assert_eq!(
        (periods.len(), &periods[0]["lord"], &periods[1]["lord"]),
        (9, &json!("Saturn"), &json!("Mercury"))
    );
    // The first period began before birth and keeps its whole 19 years.
    let year = |text: &Value| text.as_str().unwrap()[..4].parse::<i32>().unwrap();
    assert!(year(&periods[0]["from"]) < 1947 && year(&periods[0]["to"]) - year(&periods[0]["from"]) == 19);

    let mut western = birth;
    western["zodiac"] = "tropical".into();
    let western = run("astrology_chart", western).unwrap();
    assert_eq!(planet(&western, "Sun")["sign"], "Leo");
    assert!(!western["aspects"].as_array().unwrap().is_empty() && western.get("lifePeriods").is_none());
}

#[test]
fn what_is_not_known_is_left_out() {
    let chart = run(
        "astrology_chart",
        json!({"date": "1990-03-15", "timeZone": "Asia/Yangon", "latitude": 16.8, "longitude": 96.15}),
    )
    .unwrap();
    assert!(chart.get("ascendant").is_none() && chart.get("lifePeriods").is_none());
    assert!(planet(&chart, "Sun").get("house").is_none());
    assert!(chart["notes"][0].as_str().unwrap().contains("birth time is not known"));
}

#[test]
fn a_match_is_out_of_36() {
    let pair = json!({
        "groomDate": "1990-03-15", "groomTime": "06:30", "groomTimeZone": "Asia/Yangon",
        "brideDate": "1992-07-20", "brideTime": "18:05", "brideTimeZone": "Asia/Bangkok"
    });
    let found = run("astrology_match", pair).unwrap();
    let parts = found["parts"].as_array().unwrap();
    let sum = |key: &str| parts.iter().map(|part| part[key].as_u64().unwrap()).sum::<u64>();
    assert_eq!((sum("points"), sum("of")), (found["total"].as_u64().unwrap(), 36));
}

#[test]
fn a_month_of_days() {
    let list = run("astrology_days", json!({"from": "2026-12-29", "days": 31})).unwrap();
    assert_eq!(list["days"].as_array().unwrap().len(), 31);
    assert_eq!(list["days"][30]["date"], "2027-01-28");
}

#[test]
fn wrong_input_is_refused() {
    let refused = |name: &str, arguments: Value| run(name, arguments).unwrap_err();
    assert!(refused("astrology_burmese", json!({"date": "15/03/1990"})).contains("YYYY-MM-DD"));
    assert!(refused("astrology_burmese", json!({"date": "1799-12-31"})).contains("1800"));
    assert!(refused("astrology_burmese", json!({"date": "1990-03-15", "time": "24:00"})).contains("HH:MM"));
    assert!(refused("astrology_days", json!({"from": "2026-01-01", "days": 63})).contains("62"));
    assert!(refused("astrology_chart", json!({"date": "1990-03-15", "timeZone": "Yangon"})).contains("Asia/Yangon"));
    assert!(
        refused(
            "astrology_chart",
            json!({"date": "1990-03-15", "timeZone": "Asia/Yangon", "latitude": 95, "longitude": 0})
        )
        .contains("latitude")
    );
    assert!(refused("astrology_chart", json!({"date": "1990-03-15", "timeZone": "Asia/Yangon", "latitude": 10})).contains("both"));
    // The clocks in New York went from 02:00 to 03:00 that night.
    assert!(
        refused(
            "astrology_chart",
            json!({"date": "2024-03-10", "time": "02:30", "timeZone": "America/New_York"})
        )
        .contains("never came")
    );
    assert!(refused("astrology_nothing", json!({})).contains("no such action"));
}
