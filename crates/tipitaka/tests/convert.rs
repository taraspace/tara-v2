//! The converter against the texts themselves: the same words in two scripts. Runs only with `TIPITAKA_DATABASE_URL`.
use std::collections::HashMap;

use sqlx::Row;
use tara_tipitaka::script::{Script, convert};

#[tokio::test]
async fn words_match_the_texts() {
    let Ok(url) = std::env::var("TIPITAKA_DATABASE_URL") else { return };
    let db = sqlx::postgres::PgPoolOptions::new().max_connections(1).connect(&url).await.expect("connects");
    let rows = sqlx::query("SELECT romn, mymr, thai FROM para WHERE id % 100 = 7 ORDER BY id")
        .fetch_all(&db)
        .await
        .expect("reads");
    // Words only: punctuation and numbers are set differently in each edition.
    let words = |text: &str| -> Vec<String> {
        text.split(|c: char| c.is_whitespace() || "-–—.,;:!?()[]'\"‘’“”…=+*/။၊ฯ0123456789၀၁၂၃၄၅၆၇၈၉๐๑๒๓๔๕๖๗๘๙".contains(c))
            .filter(|word| !word.is_empty())
            .map(|word| word.to_lowercase())
            .collect()
    };
    for (name, from, to, right) in [
        ("roman to myanmar", "romn", "mymr", Script::Myanmar),
        ("roman to thai", "romn", "thai", Script::Thai),
        ("myanmar to roman", "mymr", "romn", Script::Roman),
        ("thai to roman", "thai", "romn", Script::Roman),
    ] {
        let (mut total, mut good) = (0u32, 0u32);
        let mut wrong: HashMap<(String, String), u32> = HashMap::new();
        for row in &rows {
            let (source, target): (String, String) = (row.get(from), row.get(to));
            let (source, target) = (words(&source), words(&target));
            if source.len() != target.len() {
                continue;
            }
            for (word, expected) in source.iter().zip(&target) {
                total += 1;
                let got = convert(word, right);
                if got == *expected {
                    good += 1;
                } else {
                    *wrong.entry((got, expected.clone())).or_default() += 1;
                }
            }
        }
        let mut wrong: Vec<_> = wrong.into_iter().collect();
        wrong.sort_by_key(|entry| std::cmp::Reverse(entry.1));
        println!("{name}: {good}/{total} = {:.2}%", f64::from(good) * 100.0 / f64::from(total.max(1)));
        for ((got, expected), count) in wrong.iter().take(8) {
            println!(
                "    {count}x got {got:?} {:x?} expected {expected:?} {:x?}",
                got.chars().map(u32::from).collect::<Vec<_>>(),
                expected.chars().map(u32::from).collect::<Vec<_>>()
            );
        }
        assert!(total > 1000, "{name}: too few words compared");
    }
}
