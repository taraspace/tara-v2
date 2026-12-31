//! `show_table`: Tara opens a table of the person's Spaces on their screen, narrowed and ordered, or several compared.
//! The screen does the work (`apps/web/lib/spaces/table.ts`); here the files and columns named are checked to be real,
//! so she never says something is shown that is not.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::Spaces;

pub(crate) const MOST: usize = 6;
/// What goes to the screen, in letters; `MAX_SHOWN_STEPS` in the core is the most it sends.
const LONGEST: usize = 3500;
const KINDS: [&str; 6] = ["csv", "tsv", "xlsx", "json", "jsonl", "ndjson"];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Input {
    files: Vec<String>,
    space: Option<String>,
    key: Option<String>,
    words: Option<String>,
    #[serde(default)]
    filters: Vec<Filter>,
    sort: Option<Sort>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Filter {
    column: String,
    is: String,
    #[serde(default)]
    value: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sort {
    column: String,
    #[serde(default)]
    down: bool,
}

pub(crate) fn properties(space: &Value) -> Value {
    json!({
        "files": {"type": "array", "minItems": 1, "maxItems": MOST, "items": {"type": "string"}, "description": "Names or ids of .csv, .tsv, .xlsx or .json files, all in one Space. One is shown as a table. Two or more are compared, each with the first: put the older or trusted one first."},
        "space": space,
        "key": {"type": "string", "description": "When comparing: the column that names a row in every file, such as id. Found by itself if left out."},
        "words": {"type": "string", "maxLength": 200, "description": "Show only rows with all these words."},
        "filters": {"type": "array", "maxItems": 10, "description": "For one file. Several `same` on one column mean any of them; all else must hold.", "items": {
            "type": "object",
            "properties": {
                "column": {"type": "string"},
                "is": {"type": "string", "enum": ["same", "has", "filled", "empty", "least", "most"], "description": "same: exactly `value`. least and most: a number of at least or at most `value`."},
                "value": {"type": "string", "maxLength": 200}
            },
            "required": ["column", "is"], "additionalProperties": false
        }},
        "sort": {"type": "object", "description": "For one file.", "properties": {"column": {"type": "string"}, "down": {"type": "boolean", "description": "Largest first."}}, "required": ["column"], "additionalProperties": false}
    })
}

/// The names in a CSV's first line, read as the screen reads them.
fn header(text: &str) -> Vec<String> {
    let text = text.trim_start_matches('\u{feff}');
    let mut quoted = false;
    let mut counts = [(',', 0), (';', 0), ('\t', 0), ('|', 0)];
    let mut end = text.len();
    for (at, letter) in text.char_indices() {
        match letter {
            '"' => quoted = !quoted,
            '\n' if !quoted => {
                end = at;
                break;
            }
            _ if !quoted => counts.iter_mut().filter(|(mark, _)| *mark == letter).for_each(|(_, count)| *count += 1),
            _ => {}
        }
    }
    let mark = counts.iter().rev().max_by_key(|(_, count)| *count).map_or(',', |(mark, _)| *mark);
    let mut names = vec![String::new()];
    let mut letters = text[..end].trim_end_matches('\r').chars().peekable();
    quoted = false;
    while let Some(letter) = letters.next() {
        let name = names.last_mut().expect("starts with one");
        match letter {
            '"' if quoted && letters.peek() == Some(&'"') => {
                letters.next();
                name.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if name.is_empty() => quoted = true,
            _ if letter == mark && !quoted => names.push(String::new()),
            _ => name.push(letter),
        }
    }
    names.iter().map(|name| name.trim().to_owned()).collect()
}

impl Spaces {
    pub(crate) async fn show_table(&self, account: Uuid, input: Input) -> Result<Value> {
        let several = input.files.len() > 1;
        if input.files.is_empty() || input.files.len() > MOST {
            return Err(bad(&format!("Name 1 to {MOST} files")));
        }
        if several && (!input.filters.is_empty() || input.sort.is_some()) {
            return Err(bad("filters and sort are for one file. Compared files can be narrowed with words"));
        }
        if !several && input.key.is_some() {
            return Err(bad("key is for comparing two or more files"));
        }
        if input
            .filters
            .iter()
            .any(|one| matches!(one.is.as_str(), "has" | "least" | "most") && one.value.trim().is_empty())
        {
            return Err(bad("This filter needs a value"));
        }
        let mut wanted: Vec<&str> = input.filters.iter().map(|one| one.column.as_str()).collect();
        wanted.extend(input.key.as_deref());
        wanted.extend(input.sort.as_ref().map(|sort| sort.column.as_str()));

        let mut slug: Option<String> = None;
        let mut files: Vec<Value> = Vec::new();
        let mut unchecked = false;
        for named in &input.files {
            let found = self.own_file(account, input.space.as_deref(), named).await?;
            let ending = found.name.rsplit_once('.').map(|(_, ending)| ending.to_lowercase()).unwrap_or_default();
            if !KINDS.contains(&ending.as_str()) {
                return Err(bad(&format!("{} is not a table", found.name)));
            }
            if slug.as_ref().is_some_and(|slug| *slug != found.slug) {
                return Err(bad("The files are in different Spaces. Put them in one with copy_space_file first"));
            }
            let id = found.id.to_string();
            if files.iter().any(|file| file["id"] == id.as_str()) {
                return Err(bad(&format!("{} is named twice", found.name)));
            }
            if !wanted.is_empty() {
                if matches!(ending.as_str(), "csv" | "tsv") {
                    let body = self.own_bytes(&found).await?;
                    let names = header(&String::from_utf8_lossy(&body));
                    if let Some(lost) = wanted.iter().find(|name| !names.iter().any(|there| there == *name)) {
                        let there: String = names.join(", ").chars().take(1500).collect();
                        return Err(bad(&format!("{} has no column {lost:?}. Its columns: {there}", found.name)));
                    }
                } else {
                    unchecked = true;
                }
            }
            files.push(json!({"id": id, "name": found.name}));
            slug = Some(found.slug);
        }

        let mut view = json!({"space": slug, "files": files});
        if let Some(key) = input.key {
            view["key"] = json!(key);
        }
        if let Some(words) = input.words.filter(|words| !words.trim().is_empty()) {
            view["words"] = json!(words);
        }
        if !input.filters.is_empty() {
            view["filters"] = input
                .filters
                .iter()
                .map(|one| json!({"column": one.column, "is": one.is, "value": one.value}))
                .collect();
        }
        if let Some(sort) = input.sort {
            view["sort"] = json!({"column": sort.column, "down": sort.down});
        }
        if view.to_string().len() > LONGEST {
            return Err(bad("That is too much to show at once. Use fewer or shorter filters"));
        }
        let mut note = "Open where the person has Orbit on screen (the web); a terminal has none. You have read nothing by this: numbers you tell come from a command you ran.".to_owned();
        if unchecked {
            note.push_str(" The columns named were not checked for this kind of file.");
        }
        Ok(json!({"view": view, "note": note}))
    }
}

#[cfg(test)]
mod tests {
    use super::header;

    #[test]
    fn a_header_is_read_as_the_screen_reads_it() {
        assert_eq!(header("\u{feff}id, title ,\"a, \"\"b\"\"\"\r\n1,2,3"), ["id", "title", "a, \"b\""]);
        assert_eq!(header("a;b,c;d\n1;2;3"), ["a", "b,c", "d"]);
        assert_eq!(header("x\ty"), ["x", "y"]);
        assert_eq!(header("only"), ["only"]);
    }
}
