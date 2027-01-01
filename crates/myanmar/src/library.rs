//! The source's other collections worth asking about, each turned into the same kind of entry.
use serde_json::{Value, json};
use tara_db::{Result, bad};

use crate::names::normal;

pub const TOPICS: &[&str] = &["proverbs", "recipes", "farming", "months", "prayers", "holidays"];
const SHOWN: usize = 20;
/// Characters of one entry in one answer.
const PART: usize = 8_000;

pub struct Entry {
    pub id: String,
    pub title: String,
    pub text: String,
    /// Who wrote it and when, as far as the source says.
    pub by: Option<String>,
}

fn text(value: &Value) -> String {
    match value {
        Value::String(text) => text.trim().replace("\r\n", "\n"),
        Value::Number(number) => number.to_string(),
        _ => String::new(),
    }
}

/// Where a topic's list is.
pub fn path(topic: &str) -> Result<&'static str> {
    Ok(match topic {
        "proverbs" => "/myanmar-proverbs",
        "recipes" => "/burmese-recipes",
        "farming" => "/burmese-agriculture",
        "months" => "/myanmar-months",
        "prayers" => "/phayar-sar",
        "holidays" => "/burma-calendar/years",
        _ => return Err(bad(&format!("The topic is one of: {}", TOPICS.join(", ")))),
    })
}

pub fn entries(topic: &str, list: &Value) -> Vec<Entry> {
    let items = || list.as_array().into_iter().flatten();
    let entry = |id: String, title: String, text: String| Entry { id, title, text, by: None };
    let found: Vec<Entry> = match topic {
        "proverbs" => items()
            .map(|item| {
                entry(
                    format!("{}-{}", item["TitleId"], item["ProverbId"]),
                    text(&item["ProverbName"]),
                    text(&item["ProverbDesp"]),
                )
            })
            .collect(),
        "recipes" => items()
            .map(|item| {
                let body = format!(
                    "ပါဝင်ပစ္စည်းများ\n{}\n\nချက်ပြုတ်နည်း\n{}",
                    text(&item["Ingredients"]),
                    text(&item["CookingInstructions"])
                );
                entry(text(&item["Guid"]), text(&item["Name"]), body)
            })
            .collect(),
        "farming" => items()
            .map(|item| {
                let date: String = text(&item["Date"]).chars().take(10).collect();
                let by: Vec<String> = [text(&item["Author"]), date].into_iter().filter(|part| !part.is_empty()).collect();
                Entry {
                    by: (!by.is_empty()).then(|| by.join(", ")),
                    ..entry(text(&item["Id"]), text(&item["Title"]), text(&item["Content"]))
                }
            })
            .collect(),
        "months" => items()
            .map(|item| {
                let body = format!(
                    "{} ({})\n\n{}\n\n{}",
                    text(&item["FestivalMm"]),
                    text(&item["FestivalEn"]),
                    text(&item["Description"]),
                    text(&item["Detail"])
                );
                entry(text(&item["Id"]), format!("{} ({})", text(&item["MonthMm"]), text(&item["MonthEn"])), body)
            })
            .collect(),
        // The list has the titles; a prayer's words are fetched when it is opened.
        "prayers" => items()
            .flat_map(|group| group["data"].as_array().into_iter().flatten().map(move |item| (group, item)))
            .map(|(group, item)| entry(format!("{}-{}", group["groupId"], item["id"]), text(&item["title"]), text(&group["title"])))
            .collect(),
        _ => Vec::new(),
    };
    found.into_iter().filter(|entry| !entry.title.is_empty()).collect()
}

/// One year's holidays, a day each, with the date as the id.
pub fn holidays(year: &Value) -> Vec<Entry> {
    const MONTHS: [&str; 12] = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    let mut days = Vec::new();
    for item in year["holidays"].as_array().into_iter().flatten() {
        let Some(month) = MONTHS.iter().position(|month| item["month"] == **month) else {
            continue;
        };
        for day in item["dates"].as_array().into_iter().flatten().filter_map(|day| text(day).parse::<u8>().ok()) {
            let (english, burmese) = (text(&item["nameEn"]), text(&item["name"]));
            days.push(Entry {
                id: format!("{}-{:02}-{day:02}", year["year"], month + 1),
                title: if english.is_empty() { burmese.clone() } else { english },
                text: [burmese, text(&item["type"])]
                    .into_iter()
                    .filter(|part| !part.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · "),
                by: None,
            });
        }
    }
    days
}

/// The entries with every word asked for, those with it in the title first. Without words, all of them in order.
pub fn search(topic: &str, entries: &[Entry], query: &str, offset: usize) -> Value {
    let words: Vec<String> = query.split_whitespace().map(normal).filter(|word| !word.is_empty()).collect();
    let mut found: Vec<(bool, &Entry)> = entries
        .iter()
        .filter_map(|entry| {
            let title = normal(&format!("{} {}", entry.title, entry.id));
            let all = format!("{title}{}", normal(&entry.text));
            words
                .iter()
                .all(|word| all.contains(word.as_str()))
                .then(|| (!words.iter().all(|word| title.contains(word.as_str())), entry))
        })
        .collect();
    found.sort_by_key(|(only_inside, _)| *only_inside);
    // A proverb's meaning and a holiday's name are a line or two; the rest is read by id.
    let whole = matches!(topic, "proverbs" | "holidays");
    // A year of holidays is one list.
    let page = if topic == "holidays" { 60 } else { SHOWN };
    let shown: Vec<Value> = found
        .iter()
        .skip(offset)
        .take(page)
        .map(|(_, entry)| {
            let mut answer = json!({"id": entry.id, "title": entry.title});
            if whole {
                answer["text"] = json!(entry.text);
            }
            answer
        })
        .collect();
    json!({"total": found.len(), "more": found.len() > offset + shown.len(), "entries": shown})
}

/// One entry to read, a part at a time when it is long.
pub fn read(entry: &Entry, part: usize) -> Value {
    let chars: Vec<char> = entry.text.chars().collect();
    let parts = chars.len().div_ceil(PART).max(1);
    let part = part.clamp(1, parts);
    let text: String = chars.iter().skip((part - 1) * PART).take(PART).collect();
    json!({"id": entry.id, "title": entry.title, "text": text, "by": entry.by, "part": part, "parts": parts})
}
