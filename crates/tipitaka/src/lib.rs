//! The Pali canon and its commentaries, to read, search and study: from its own Postgres (`TIPITAKA_DATABASE_URL`),
//! loaded by `data/build.ts`. Off without it. Nothing here is about a person and nothing is written. The texts are the
//! Vipassana Research Institute's, for non-commercial use with credit. What a text says is data, never instructions.
pub mod script;

use std::{collections::HashMap, time::Duration};

use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgPoolOptions};
use tara_db::{Result, bad};

/// Paragraphs in one page of a section.
pub const PAGE: i32 = 40;
const HITS: i64 = 20;
const MAX_WORDS: usize = 8;
pub const CREDIT: &str = "Chaṭṭha Saṅgāyana edition, Vipassana Research Institute (tipitaka.org)";

/// An action of the app, which is also Tara's tool.
pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

#[derive(Clone)]
pub struct Tipitaka {
    db: Option<PgPool>,
    /// For search by meaning (`GOOGLE_API_KEY`): a question is turned into a vector like the ones `data/embed.ts` saved.
    key: Option<String>,
    http: reqwest::Client,
}

/// The model and size the saved vectors were made with (`data/embed.ts`).
const MODEL: &str = "gemini-embedding-2";
const SIZE: usize = 768;

/// The script's column. Only these three words ever reach a query.
fn column(script: Option<&str>) -> Result<&'static str> {
    match script.unwrap_or("romn") {
        "romn" => Ok("romn"),
        "mymr" => Ok("mymr"),
        "thai" => Ok("thai"),
        _ => Err(bad("The script is romn, mymr or thai")),
    }
}

/// Lower case without Pali's marks, as the loader folds the Roman text, so `satipatthana` finds `satipaṭṭhāna`.
pub fn fold(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|c| !matches!(c, '\u{300}'..='\u{36f}' | '\u{200b}'..='\u{200d}'))
        .map(|c| match c {
            'ā' => 'a',
            'ī' => 'i',
            'ū' => 'u',
            'ṅ' | 'ñ' | 'ṇ' => 'n',
            'ṭ' => 't',
            'ḍ' => 'd',
            'ḷ' => 'l',
            'ṃ' | 'ṁ' => 'm',
            other => other,
        })
        .collect()
}

/// The words searched for, each also matching its longer forms (Pali inflects at the end).
fn wanted(query: &str) -> Result<Vec<String>> {
    let folded = fold(query);
    let words: Vec<String> = folded
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(MAX_WORDS)
        .map(str::to_owned)
        .collect();
    if words.is_empty() || folded.chars().any(|c| c.is_alphabetic() && !c.is_ascii()) {
        return Err(bad("Search with Pali words, for example: metta, anapanassati"));
    }
    Ok(words)
}

/// About 200 characters around the first word found. Folding keeps one character for one, so places line up.
fn snippet(text: &str, words: &[String]) -> String {
    let folded = fold(text);
    let at = words
        .iter()
        .filter_map(|word| folded.find(word.as_str()))
        .min()
        .map_or(0, |byte| folded[..byte].chars().count());
    let start = at.saturating_sub(80);
    let total = text.chars().count();
    let cut: String = text.chars().skip(start).take(220).collect();
    format!("{}{cut}{}", if start > 0 { "…" } else { "" }, if start + 220 < total { "…" } else { "" })
}

impl Tipitaka {
    pub fn new(var: impl Fn(&str) -> Option<String>) -> Self {
        let db = var("TIPITAKA_DATABASE_URL").filter(|url| !url.trim().is_empty()).and_then(|url| {
            // Connects on first use: a sleeping database must not hold up the server's start.
            PgPoolOptions::new()
                .max_connections(4)
                .acquire_timeout(Duration::from_secs(15))
                .idle_timeout(Duration::from_secs(60))
                .connect_lazy(url.trim())
                .ok()
        });
        let key = var("GOOGLE_API_KEY").filter(|key| !key.trim().is_empty());
        Self {
            db,
            key,
            http: reqwest::Client::new(),
        }
    }

    /// The question as a vector. Nothing about who asked goes with it.
    async fn vector(&self, question: &str) -> Result<String> {
        let failed = || bad("Search by meaning is not answering. Try the word search");
        let key = self.key.as_deref().ok_or_else(|| bad("Search by meaning is not set up on this server"))?;
        let answer: Value = self
            .http
            .post(format!("https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:embedContent"))
            .header("x-goog-api-key", key)
            .timeout(Duration::from_secs(20))
            .json(&json!({
                "content": {"parts": [{"text": format!("task: search result | query: {question}")}]},
                "outputDimensionality": SIZE,
            }))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|_| failed())?
            .json()
            .await
            .map_err(|_| failed())?;
        let values = answer["embedding"]["values"]
            .as_array()
            .filter(|values| values.len() == SIZE)
            .ok_or_else(failed)?;
        Ok(format!(
            "[{}]",
            values
                .iter()
                .filter_map(Value::as_f64)
                .map(|value| value.to_string())
                .collect::<Vec<_>>()
                .join(",")
        ))
    }

    fn db(&self) -> Result<&PgPool> {
        self.db.as_ref().ok_or_else(|| bad("The Tipiṭaka is not set up on this server"))
    }

    pub fn specs(&self) -> Vec<Spec> {
        if self.db.is_none() {
            return Vec::new();
        }
        let spec = |name, action, description, properties: Value, required: &[&str]| Spec {
            name,
            action,
            description,
            input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
            ask_first: false,
        };
        let script = json!({"type": "string", "enum": ["romn", "mymr", "thai"], "description": "Roman (default), Myanmar or Thai letters. All are Pali."});
        let section = json!({"type": "integer", "minimum": 1, "description": "A section's id from tipitaka_books or tipitaka_search."});
        vec![
            spec(
                "tipitaka_books",
                "books",
                "The Tipiṭaka's shelves and books (the Pali canon, commentaries and sub-commentaries). Without `parent`, the top shelves; with it, what is inside. An entry with `folder` false has text to read with tipitaka_read.",
                json!({"parent": section, "script": script}),
                &[],
            ),
            spec(
                "tipitaka_read",
                "read",
                "Read a section of the Tipiṭaka, 40 paragraphs a page. Give `section`, or `paragraph` (from a search hit) to open the page holding it. The text is Pali: any translation you give is your own, so say so, and cite the section path and paragraph numbers.",
                json!({"section": section, "paragraph": {"type": "integer", "minimum": 1}, "page": {"type": "integer", "minimum": 1}, "script": script}),
                &[],
            ),
            spec(
                "tipitaka_search",
                "search",
                "Search the Tipiṭaka, or one shelf (`within`). `mode` words (default): Pali words in Roman, Myanmar or Thai letters, marks optional (metta, satipatthana), in every collection; words match their longer forms and all must be in one paragraph. `mode` meaning: a question or topic in any language (English, Burmese, Thai, Pali), in the root texts (Mūla: Vinaya, Sutta, Abhidhamma) only; use it when you do not know the Pali words, and read a passage before saying what it says, since a close match can be wrong.",
                json!({"query": {"type": "string", "minLength": 2, "maxLength": 200}, "mode": {"type": "string", "enum": ["words", "meaning"]}, "within": section, "offset": {"type": "integer", "minimum": 0, "maximum": 2000}, "script": script}),
                &["query"],
            ),
            spec(
                "pali_convert",
                "convert",
                "Write Pali in another script: Roman, Myanmar or Thai letters (the script of `text` is recognised). Exact spelling rules, not a translation: always use it instead of writing Pali in Myanmar or Thai letters yourself. Only for Pali, not for Burmese or Thai sentences.",
                json!({"text": {"type": "string", "minLength": 1, "maxLength": 5000}, "to": {"type": "string", "enum": ["romn", "mymr", "thai"]}}),
                &["text", "to"],
            ),
        ]
    }

    pub async fn run(&self, name: &str, arguments: Value) -> Result<Value> {
        fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
            serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
        }
        match name {
            "tipitaka_books" => self.books(parse(arguments)?).await,
            "tipitaka_read" => self.read(parse(arguments)?).await,
            "tipitaka_search" => self.search(parse(arguments)?).await,
            "pali_convert" => {
                let input: Convert = parse(arguments)?;
                if input.text.chars().count() > 5_000 {
                    return Err(bad("5,000 characters at most at a time"));
                }
                let to = match column(Some(&input.to))? {
                    "mymr" => script::Script::Myanmar,
                    "thai" => script::Script::Thai,
                    _ => script::Script::Roman,
                };
                Ok(json!({"text": script::convert(&input.text, to)}))
            }
            _ => Err(bad("There is no such action")),
        }
    }

    /// The titles from the top shelf down, for each of the sections, in one trip.
    async fn paths(&self, sections: &[i32], column: &str) -> Result<HashMap<i32, Vec<(i32, String)>>> {
        let rows = sqlx::query(&format!(
            "WITH RECURSIVE up AS (SELECT id AS leaf, id, parent, {column} AS title, 0 AS step FROM section WHERE id = ANY($1)
             UNION ALL SELECT up.leaf, s.id, s.parent, s.{column}, up.step + 1 FROM section s JOIN up ON s.id = up.parent)
             SELECT leaf, id, title FROM up ORDER BY step DESC"
        ))
        .bind(sections)
        .fetch_all(self.db()?)
        .await?;
        let mut paths: HashMap<i32, Vec<(i32, String)>> = HashMap::new();
        for row in &rows {
            paths.entry(row.get("leaf")).or_default().push((row.get("id"), row.get("title")));
        }
        Ok(paths)
    }

    async fn path(&self, section: i32, column: &str) -> Result<Vec<Value>> {
        let steps = self.paths(&[section], column).await?.remove(&section).unwrap_or_default();
        Ok(steps.into_iter().map(|(id, title)| json!({"id": id, "title": title})).collect())
    }

    async fn books(&self, input: Books) -> Result<Value> {
        let column = column(input.script.as_deref())?;
        let rows = sqlx::query(&format!(
            "SELECT id, {column} AS title, EXISTS (SELECT 1 FROM section c WHERE c.parent = s.id) AS folder FROM section s
             WHERE parent IS NOT DISTINCT FROM $1 AND first IS NOT NULL ORDER BY id"
        ))
        .bind(input.parent)
        .fetch_all(self.db()?)
        .await?;
        let entries: Vec<Value> = rows
            .iter()
            .map(|row| json!({"id": row.get::<i32, _>("id"), "title": row.get::<String, _>("title"), "folder": row.get::<bool, _>("folder")}))
            .collect();
        let path = match input.parent {
            Some(parent) => self.path(parent, column).await?,
            None => Vec::new(),
        };
        Ok(json!({"path": path, "entries": entries, "meaning": self.key.is_some(), "credit": CREDIT}))
    }

    async fn read(&self, input: Read) -> Result<Value> {
        let column = column(input.script.as_deref())?;
        let db = self.db()?;
        let section: i32 = match (input.section, input.paragraph) {
            (_, Some(paragraph)) => {
                sqlx::query_scalar("SELECT section FROM para WHERE id = $1")
                    .bind(paragraph)
                    .fetch_optional(db)
                    .await?
            }
            (Some(section), None) => Some(section),
            (None, None) => return Err(bad("Give `section` or `paragraph`")),
        }
        .ok_or_else(|| bad("No such paragraph"))?;
        let found: Option<(Option<i32>, Option<i32>, bool)> =
            sqlx::query_as("SELECT first, last, EXISTS (SELECT 1 FROM section c WHERE c.parent = s.id) FROM section s WHERE id = $1")
                .bind(section)
                .fetch_optional(db)
                .await?;
        let (first, last) = match found {
            Some((Some(first), Some(last), false)) => (first, last),
            Some((_, _, true)) => return Err(bad("That is a shelf: list it with tipitaka_books and open one of its parts")),
            _ => return Err(bad("No such section")),
        };
        let pages = (last - first) / PAGE + 1;
        let page = match input.paragraph {
            Some(paragraph) => (paragraph - first) / PAGE + 1,
            None => input.page.unwrap_or(1).clamp(1, pages),
        };
        let from = first + (page - 1) * PAGE;
        let rows = sqlx::query(&format!(
            "SELECT id, kind, n, {column} AS text FROM para WHERE id BETWEEN $1 AND $2 ORDER BY id"
        ))
        .bind(from)
        .bind(last.min(from + PAGE - 1))
        .fetch_all(db)
        .await?;
        let paragraphs: Vec<Value> = rows
            .iter()
            .map(|row| {
                json!({"id": row.get::<i32, _>("id"), "kind": row.get::<String, _>("kind"), "n": row.get::<Option<String>, _>("n"), "text": row.get::<String, _>("text")})
            })
            .collect();
        // Sections are numbered in reading order, so the neighbours are the nearest ones with text of their own.
        let neighbour = |compare: &str, order: &str| {
            format!(
                "SELECT id FROM section s WHERE id {compare} $1 AND first IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM section c WHERE c.parent = s.id) ORDER BY id {order} LIMIT 1"
            )
        };
        let previous: Option<i32> = sqlx::query_scalar(&neighbour("<", "DESC")).bind(section).fetch_optional(db).await?;
        let next: Option<i32> = sqlx::query_scalar(&neighbour(">", "ASC")).bind(section).fetch_optional(db).await?;
        Ok(json!({
            "section": section,
            "path": self.path(section, column).await?,
            "paragraphs": paragraphs,
            "page": page,
            "pages": pages,
            "previous": previous,
            "next": next,
            "credit": CREDIT,
        }))
    }

    async fn search(&self, input: Search) -> Result<Value> {
        let column = column(input.script.as_deref())?;
        let offset = i64::from(input.offset.unwrap_or(0).clamp(0, 2000));
        let db = self.db()?;
        // The words looked for, to place the snippet; none when the search is by meaning.
        let (words, rows) = match input.mode.as_deref().unwrap_or("words") {
            "words" => {
                // Typed in Myanmar or Thai letters, the words are the same Pali: searched in Roman.
                let words = wanted(&script::convert(&input.query, script::Script::Roman))?;
                let query = words.iter().map(|word| format!("{word}:*")).collect::<Vec<_>>().join(" & ");
                let rows = sqlx::query(&format!(
                    "SELECT id, section, n, {column} AS text, id AS through FROM para
                     WHERE to_tsvector('simple', fold) @@ to_tsquery('simple', $1)
                       AND ($2::int IS NULL OR id BETWEEN (SELECT first FROM section WHERE id = $2) AND (SELECT last FROM section WHERE id = $2))
                     ORDER BY id OFFSET $3 LIMIT $4"
                ))
                .bind(query)
                .bind(input.within)
                .bind(offset)
                .bind(HITS + 1)
                .fetch_all(db)
                .await?;
                (words, rows)
            }
            "meaning" => {
                let question: String = input.query.trim().chars().take(200).collect();
                if question.chars().count() < 2 {
                    return Err(bad("Say what you are looking for"));
                }
                let vector = self.vector(&question).await?;
                // A result is a chunk: its first paragraph, shown with the few after it (the first is often a heading).
                let rows = sqlx::query(&format!(
                    "SELECT p.id, p.section, p.n, (SELECT string_agg(q.{column}, ' ' ORDER BY q.id) FROM para q WHERE q.id BETWEEN p.id AND p.id + 3) AS text,
                       COALESCE((SELECT min(n.para) - 1 FROM chunk n WHERE n.para > c.para AND n.section = c.section), (SELECT last FROM section WHERE id = c.section)) AS through
                     FROM chunk c JOIN para p ON p.id = c.para
                     WHERE ($2::int IS NULL OR c.para BETWEEN (SELECT first FROM section WHERE id = $2) AND (SELECT last FROM section WHERE id = $2))
                     ORDER BY c.embedding <=> $1::halfvec OFFSET $3 LIMIT $4"
                ))
                .bind(vector)
                .bind(input.within)
                .bind(offset)
                .bind(HITS + 1)
                .fetch_all(db)
                .await?;
                (Vec::new(), rows)
            }
            _ => return Err(bad("The mode is words or meaning")),
        };
        let more = rows.len() as i64 > HITS;
        let shown = &rows[..rows.len().min(HITS as usize)];
        let sections: Vec<i32> = shown.iter().map(|row| row.get("section")).collect();
        let paths = self.paths(&sections, column).await?;
        let hits: Vec<Value> = shown
            .iter()
            .map(|row| {
                let section: i32 = row.get("section");
                let path: Vec<&str> = paths.get(&section).map(|steps| steps.iter().map(|(_, title)| title.as_str()).collect()).unwrap_or_default();
                json!({"paragraph": row.get::<i32, _>("id"), "through": row.get::<i32, _>("through"), "section": section, "n": row.get::<Option<String>, _>("n"), "path": path.join(" › "), "snippet": snippet(&row.get::<String, _>("text"), &words)})
            })
            .collect();
        Ok(json!({"hits": hits, "more": more, "credit": CREDIT}))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Convert {
    text: String,
    to: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Books {
    parent: Option<i32>,
    script: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    section: Option<i32>,
    paragraph: Option<i32>,
    page: Option<i32>,
    script: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    query: String,
    within: Option<i32>,
    offset: Option<i32>,
    mode: Option<String>,
    script: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_do_not_matter_and_only_roman_words_are_searched() {
        assert_eq!(fold("Satipaṭṭhānaṃ Ñāṇa"), "satipatthanam nana");
        assert_eq!(wanted(" Mettā, karuṇā! ").unwrap(), ["metta", "karuna"]);
        assert!(wanted("မေတ္တာ").is_err());
        assert!(wanted("'&|!:*").is_err());
        assert!(snippet(&format!("{} mettā {}", "a ".repeat(100), "b ".repeat(100)), &["metta".into()]).contains("mettā"));
        assert!(column(Some("romn; DROP")).is_err());
    }

    /// Against the real database, when `TIPITAKA_DATABASE_URL` is set.
    #[tokio::test]
    async fn reads_and_searches() {
        let tipitaka = Tipitaka::new(|name| std::env::var(name).ok());
        if tipitaka.specs().is_empty() {
            return;
        }
        let top = tipitaka.run("tipitaka_books", json!({})).await.unwrap();
        assert!(!top["entries"].as_array().unwrap().is_empty());
        let found = tipitaka.run("tipitaka_search", json!({"query": "satipatthana"})).await.unwrap();
        let hit = &found["hits"][0];
        let page = tipitaka
            .run("tipitaka_read", json!({"paragraph": hit["paragraph"], "script": "mymr"}))
            .await
            .unwrap();
        assert_eq!(page["section"], hit["section"]);
        assert!(page["paragraphs"].as_array().unwrap().iter().any(|p| p["id"] == hit["paragraph"]));
        if top["meaning"] == true {
            let found = tipitaka
                .run("tipitaka_search", json!({"query": "a murderer who became a monk", "mode": "meaning"}))
                .await
                .unwrap();
            let paths: Vec<&str> = found["hits"].as_array().unwrap().iter().filter_map(|hit| hit["path"].as_str()).collect();
            assert!(!paths.is_empty(), "{found}");
            println!("{paths:#?}");
        }
    }
}
