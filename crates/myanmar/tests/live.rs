//! Against the real site, only when asked: `MYANMAR_LIVE=1 cargo test -p tara-myanmar --test live -- --nocapture`.
use serde_json::{Value, json};
use tara_myanmar::Myanmar;

#[tokio::test]
async fn the_real_data() {
    if std::env::var("MYANMAR_LIVE").is_err() {
        return;
    }
    let myanmar = Myanmar::new(|name| std::env::var(name).ok());
    let started = std::time::Instant::now();
    let first = myanmar.run("yangon_bus_stops", json!({"place": "Hledan"})).await.unwrap();
    println!("loaded in {:?}", started.elapsed());
    println!("{}", serde_json::to_string(&first).unwrap());
    let asked = std::env::var("MYANMAR_ASK").unwrap_or_default();
    for line in asked.lines().filter(|line| !line.trim().is_empty()) {
        let (tool, arguments) = line.split_once(' ').unwrap();
        let started = std::time::Instant::now();
        let answer = myanmar.run(tool, serde_json::from_str::<Value>(arguments).unwrap()).await;
        println!("\n== {line} ({:?})", started.elapsed());
        match answer {
            Ok(answer) => println!("{}", serde_json::to_string(&answer).unwrap()),
            Err(error) => println!("ERROR {}", error.1),
        }
    }
}
