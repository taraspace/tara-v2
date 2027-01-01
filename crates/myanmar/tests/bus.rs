//! Finding the way on a small made-up network: no network is used, and none of the source's data is here.
use serde_json::{Value, json};
use tara_myanmar::{Files, Myanmar, Network};

/// Stops in a row, about 1.1 km apart from west to east; `lat` tells the two sides of a road and other streets apart.
const STOPS: &[(u32, &str, f64, f64, &str)] = &[
    (1, "လှည်းတန်း", 16.80, 96.10, "1"),
    (2, "လှည်းတန်း", 16.8005, 96.10, "1"),
    (3, "မြေနီကုန်း", 16.80, 96.11, "1"),
    (4, "တာမွေဈေး", 16.80, 96.12, "2"),
    (5, "ဆူးလေ(ပန်းခြံ)", 16.80, 96.13, "2"),
    // A short walk from 4, on another line.
    (6, "၈မိုင်", 16.8015, 96.12, "2"),
    (7, "အင်းစိန်", 16.85, 96.12, "1"),
    // Two school roads, far apart.
    (8, "ကျောင်းလမ်း", 16.87, 96.12, "1"),
    (9, "ကျောင်းလမ်း", 16.70, 96.40, "2"),
    (10, "သန်လျင်", 16.71, 96.40, "2"),
    // On no line with the others.
    (11, "ဒလ", 16.60, 96.00, "2"),
    (12, "တွံတေး", 16.60, 96.01, "2"),
    // The same name as 3, across town.
    (13, "မြေနီကုန်း", 16.95, 96.30, "1"),
];
/// (id, number, variant, back, stops)
const LINES: &[(u32, u32, &str, bool, &[u32])] = &[
    (1, 36, "", false, &[1, 3, 4, 5]),
    (2, 36, "", true, &[5, 4, 3, 2]),
    (3, 12, "A", false, &[6, 7, 8]),
    (4, 20, "", false, &[11, 12]),
    // Names the wrong 3.
    (5, 61, "", false, &[1, 13, 4]),
    (6, 9, "", false, &[1]),
    // A jump of more than 5 km.
    (7, 50, "", false, &[5, 9, 10]),
    // The same way as 36.
    (8, 37, "", false, &[1, 3, 4, 5]),
];

fn files() -> Value {
    let routes: Vec<Value> = LINES
        .iter()
        .flat_map(|(id, .., stops)| {
            stops
                .iter()
                .enumerate()
                .map(move |(at, stop)| json!({"bus_id": id.to_string(), "bus_stop_id": stop.to_string(), "stop_order": at.to_string()}))
        })
        .collect();
    json!({
        "buses": LINES.iter().map(|(id, number, variant, back, _)| json!({
            "id": id.to_string(), "bus_number": number.to_string(), "variant_id": variant, "is_reversed": back.to_string(),
            "is_card_accepted": "true", "delete_flag": "false", "updated_at": "2026-11-20",
        })).collect::<Vec<_>>(),
        "routes": routes,
        "stops": STOPS.iter().map(|(id, name, lat, lon, region)| json!({
            "id": id.to_string(), "stop_name": name, "lat": lat.to_string(), "lon": lon.to_string(), "region_id": region,
            "delete_flag": "false", "updated_at": "2026-08-25",
        })).collect::<Vec<_>>(),
        "regions": [{"id": "1", "region_name": "ကမာရွတ်"}, {"id": "2", "region_name": "တာမွေ"}],
        "stores": [{"eng_name": "AYA-X Counter (Junction Example)", "mm_name": "ဆိုင်", "lat": "16.8001", "lon": "96.1301"},
            {"eng_name": "G&G YPS Store Tamwe", "mm_name": "ဆိုင်", "lat": "16.8", "lon": "96.1201"}],
    })
}

fn network() -> Network {
    Network::build(serde_json::from_value::<Files>(files()).unwrap()).unwrap()
}

fn buses(option: &Value) -> Vec<&str> {
    option["rides"].as_array().unwrap().iter().map(|ride| ride["bus"].as_str().unwrap()).collect()
}

#[test]
fn a_bus_goes_one_way_and_the_way_back_is_another_stop() {
    let network = network();
    let there = network.route("Hledan", "Sule", true).unwrap();
    let option = &there["options"][0];
    assert_eq!(buses(option), ["36"]);
    assert_eq!(option["rides"][0]["or_bus"], json!(["37"]));
    assert_eq!(there["options"].as_array().unwrap().len(), 1);
    assert_eq!((option["changes"].as_u64(), option["stops"].as_u64()), (Some(0), Some(3)));
    assert_eq!(option["rides"][0]["get_on"]["id"], "#1");
    assert_eq!(option["rides"][0]["towards"]["name"], "ဆူးလေ(ပန်းခြံ)");
    assert_eq!(option["rides"][0]["way"].as_array().unwrap().len(), 4);
    let back = network.route("ဆူးလေ", "လှည်းတန်း", false).unwrap();
    assert_eq!(back["options"][0]["rides"][0]["get_off"]["id"], "#2");
    assert!(back["options"][0]["rides"][0].get("way").is_none(), "the long list only when asked");
}

#[test]
fn with_no_direct_bus_it_changes_once_and_says_the_walk() {
    let answer = network().route("မြေနီကုန်း, Kamayut", "Insein", false);
    // Two places have that name in the township, so it asks.
    assert_eq!(answer.unwrap()["choose"]["from"].as_array().unwrap().len(), 2);
    let answer = network().route("#3", "Insein", false).unwrap();
    let option = &answer["options"][0];
    assert_eq!(option["changes"], 1);
    assert_eq!(buses(option)[1], "12A");
    let walk = option["rides"][1]["walk_to_stop_m"].as_f64().unwrap();
    assert!((150.0..190.0).contains(&walk), "{walk}");
}

#[test]
fn no_way_is_said_and_never_made_up() {
    let network = network();
    let answer = network.route("Sule", "ဒလ", false).unwrap();
    assert_eq!(answer["options"], json!([]));
    assert!(answer["note"].as_str().unwrap().contains("no way there"));
    // The bus does not run backwards.
    assert_eq!(network.route("တွံတေး", "ဒလ", false).unwrap()["options"], json!([]));
    for nowhere in ["Yangon airport", "လေဆိပ်", "Buckingham Palace"] {
        let answer = network.route(nowhere, "Sule", false).unwrap();
        assert!(
            answer["not_found"]["from"].is_object() && answer.get("options").is_none(),
            "{nowhere}: {answer}"
        );
    }
    assert!(network.route("#999", "Sule", false).is_err());
    assert_eq!(network.route("Sule", "ဆူးလေ", false).unwrap()["options"], json!([]));
}

#[test]
fn a_name_many_places_share_is_asked_about() {
    let network = network();
    let answer = network.route("ကျောင်းလမ်း", "Sule", false).unwrap();
    let places = answer["choose"]["from"].as_array().unwrap();
    assert_eq!(places.len(), 2);
    assert_eq!((places[0]["id"].as_str(), places[0]["township"].as_str()), (Some("#8"), Some("Kamayut")));
    assert!(answer.get("options").is_none());
    let one = network.route("Sule", "ကျောင်းလမ်း, Tamwe", false).unwrap();
    assert_eq!(one["to"]["id"], "#9");
    // The jump to it is pointed out.
    assert!(one["options"][0]["rides"][0]["check"].is_string(), "{one}");
}

#[test]
fn stops_are_found_by_name_by_point_and_by_landmark() {
    let network = network();
    let found = network.stops("လှဲတန်း").unwrap();
    assert_eq!(found["stops"][0]["id"], "#1");
    // Every bus at either side of the road.
    assert_eq!(found["stops"][0]["buses"], json!(["9", "36", "37", "61"]));
    let near = network.stops("16.8001, 96.1201").unwrap();
    assert_eq!(near["stops"][0]["name"], "တာမွေဈေး");
    assert_eq!(near["stops"][0]["card_shops"][0]["name"], "G&G YPS Store Tamwe");
    assert_eq!(network.route("Hledan", "Junction Example", false).unwrap()["to"]["landmark"], true);
    let none = network.stops("Buckingham Palace").unwrap();
    assert_eq!(none["stops"], json!([]));
}

#[test]
fn a_line_is_read_as_people_write_it() {
    let network = network();
    for number in ["36", "YBS-36", "ybs 36", "၃၆"] {
        assert_eq!(network.line(number, false).unwrap()["stops"].as_array().unwrap().len(), 4, "{number}");
    }
    assert_eq!(network.line("36", true).unwrap()["stops"][0]["id"], "#5");
    assert_eq!(network.line("12", false).unwrap()["bus"], "12A");
    assert!(network.line("12B", false).unwrap_err().1.contains("12A"));
    assert!(network.line("999", false).unwrap_err().1.contains("no bus 999"));
    assert!(network.line("Hledan", false).is_err());
    assert!(network.line("9", false).unwrap()["note"].as_str().unwrap().contains("only one stop"));
    // The wrong twin across town is put right, and said.
    let corrected = network.line("61", false).unwrap();
    assert_eq!(corrected["stops"][1]["id"], "#3");
    assert!(corrected["note"].is_string());
}

/// A tiny site that serves the made-up files, counts what is asked and can go away.
async fn site() -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>, tokio::task::JoinHandle<()>) {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    let files = files();
    let task = tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            count.fetch_add(1, Ordering::SeqCst);
            let mut request = vec![0; 4096];
            let read = socket.read(&mut request).await.unwrap_or(0);
            let request = String::from_utf8_lossy(&request[..read]).into_owned();
            let path = request.split(' ').nth(1).unwrap_or("");
            let body = match path {
                "/ybs/buses.json" => files["buses"].clone(),
                "/ybs/bus_routes.json" => files["routes"].clone(),
                "/ybs/bus_stops.json" => files["stops"].clone(),
                "/ybs/regions.json" => files["regions"].clone(),
                "/ybs/stores.json" => files["stores"].clone(),
                "/myanmar-proverbs" => json!([{"TitleId": 1, "ProverbId": 2, "ProverbName": "ကျားရှေ့ မှောက်လျက် လဲ", "ProverbDesp": "အဓိပ္ပာယ်"}, {"TitleId": 1, "ProverbId": 3, "ProverbName": "ခေါင်းသွား", "ProverbDesp": "ကျား"}]),
                "/phayar-sar" => json!([{"groupId": 1, "title": "ဘုရားရှိခိုး", "data": [{"id": 2, "title": "သြကာသ"}]}]),
                "/phayar-sar/1/2" => json!({"content": "သြကာသ၊ သြကာသ"}),
                "/burma-calendar/years" => json!([2027]),
                "/burma-calendar/holidays/2027" => json!({"year": 2027, "holidays": [{"month": "January", "name": "လွတ်လပ်ရေးနေ့", "nameEn": "Independence Day", "dates": ["4"], "type": "Public Holiday"}]}),
                _ => Value::Null,
            }
            .to_string();
            let answer = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            let _ = socket.write_all(answer.as_bytes()).await;
        }
    });
    (url, asked, task)
}

#[tokio::test]
async fn the_site_is_asked_once_and_every_answer_says_its_age() {
    let (url, asked, task) = site().await;
    let myanmar = Myanmar::new(|_| Some(url.clone()));
    let question = json!({"from": "Hledan", "to": "Sule"});
    let (one, two) = tokio::join!(
        myanmar.run("yangon_bus_route", question.clone()),
        myanmar.run("yangon_bus_line", json!({"bus": "36"}))
    );
    assert_eq!(one.unwrap()["about"]["updated"], "2026-11-20");
    assert_eq!(two.unwrap()["about"]["buses"], 7);
    assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 5, "the five files, once");

    let found = myanmar.run("myanmar_library", json!({"topic": "proverbs", "query": "ကျား"})).await.unwrap();
    assert_eq!(
        (found["total"].as_u64(), found["entries"][0]["id"].as_str()),
        (Some(2), Some("1-2")),
        "a title first"
    );
    let prayer = myanmar.run("myanmar_library", json!({"topic": "prayers", "id": "1-2"})).await.unwrap();
    assert_eq!(prayer["text"], "သြကာသ၊ သြကာသ");
    let day = myanmar
        .run("myanmar_library", json!({"topic": "holidays", "query": "2027-01-04"}))
        .await
        .unwrap();
    assert_eq!(day["entries"][0]["title"], "Independence Day");
    assert!(myanmar.run("myanmar_library", json!({"topic": "prayers", "id": "../ybs"})).await.is_err());
    assert!(myanmar.run("myanmar_library", json!({"topic": "dreams"})).await.is_err());

    // Gone: what is known still answers, what is not says so plainly.
    task.abort();
    let _ = task.await;
    assert!(myanmar.run("yangon_bus_route", question).await.is_ok());
    let error = myanmar.run("myanmar_library", json!({"topic": "recipes"})).await.unwrap_err();
    assert!(error.1.contains("not answering"), "{}", error.1);
}

#[tokio::test]
async fn arguments_are_checked_before_anything_is_fetched() {
    let myanmar = Myanmar::new(|_| Some("http://127.0.0.1:1".into()));
    for (tool, arguments) in [
        ("yangon_bus_route", json!({"from": "Hledan"})),
        ("yangon_bus_route", json!({"from": " ", "to": "Sule"})),
        ("yangon_bus_route", json!({"from": "Hledan", "to": "x".repeat(500)})),
        ("yangon_bus_stops", json!({"place": "Hledan", "user": "someone"})),
        ("yangon_bus_fares", json!({})),
    ] {
        let error = myanmar.run(tool, arguments).await.unwrap_err();
        assert!(!error.1.contains("not answering"), "{tool}: {}", error.1);
    }
    let down = myanmar.run("yangon_bus_line", json!({"bus": "36"})).await.unwrap_err();
    assert!(down.1.contains("not answering"));
}
