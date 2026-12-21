//! What may be saved. Pure, so it is tested without a database.
use std::collections::BTreeMap;

/// A path to its source.
pub type Files = BTreeMap<String, String>;

pub const ENTRY_FILE: &str = "App.jsx";
pub const MAX_FILES: usize = 20;
pub const MAX_SOURCE_BYTES: usize = 200_000;
pub const MAX_TOTAL_BYTES: usize = 500_000;
pub const MAX_ACTIVE: i64 = 50;
pub const MAX_TITLE_CHARS: usize = 80;
pub const MAX_NOTE_CHARS: usize = 200;

pub fn clean_title(title: &str) -> Option<String> {
    let title: String = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let title: String = title.chars().filter(|c| *c != '\0').take(MAX_TITLE_CHARS).collect();
    let title = title.trim_end().to_owned();
    (!title.is_empty()).then_some(title)
}

pub fn check_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > 120 {
        return Err("File paths are at most 120 characters.".into());
    }
    let named =
        |part: &str| part.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') && part.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
    if !path.split('/').all(named) || ![".jsx", ".js", ".css"].iter().any(|end| path.ends_with(end)) {
        return Err(format!("Use paths like App.jsx, components/Board.jsx, lib/game.js or styles.css: {path}."));
    }
    Ok(())
}

/// Layout, size and imports. Run on every save, so Tara hears what is wrong instead of the person seeing a
/// broken preview.
pub fn check_files(files: &Files) -> Result<(), String> {
    let Some(entry) = files.get(ENTRY_FILE) else {
        return Err(format!("An artifact needs {ENTRY_FILE} with the App component."));
    };
    if entry.trim().is_empty() {
        return Err("The code is empty.".into());
    }
    if files.len() > MAX_FILES {
        return Err(format!("An artifact holds at most {MAX_FILES} files. Split it or remove one."));
    }
    let mut total = 0;
    for (path, source) in files {
        check_path(path)?;
        if source.len() > MAX_SOURCE_BYTES {
            return Err(format!("{path} is over {} KB. Split it into smaller files.", MAX_SOURCE_BYTES / 1000));
        }
        if source.contains('\0') {
            return Err(format!("{path} holds a character that cannot be saved."));
        }
        total += source.len();
    }
    if total > MAX_TOTAL_BYTES {
        return Err(format!(
            "The project is over {} KB in total. Split it or remove a file.",
            MAX_TOTAL_BYTES / 1000
        ));
    }
    check_imports(files)
}

/// Every relative import must match a project file, and every other import must be one the runner has.
fn check_imports(files: &Files) -> Result<(), String> {
    for (path, source) in files.iter().filter(|(path, _)| !path.ends_with(".css")) {
        for (name, dynamic) in imports(source) {
            if name.starts_with('.') {
                if dynamic {
                    return Err(format!("{path}: use a static import instead of import(\"{name}\")."));
                }
                if resolve(path, &name, files).is_none() {
                    return Err(format!("{path} imports \"{name}\", which matches no file."));
                }
            } else if !allowed(&name) {
                return Err(format!(
                    "Cannot import \"{name}\" in {path}. Only react, react-dom, recharts, tone, tara/beat, tara/mic, @builderstack/react, three, three/addons/..., @dimforge/rapier3d-compat, @dimforge/rapier2d-compat and cannon-es are available."
                ));
            }
        }
    }
    Ok(())
}

fn allowed(name: &str) -> bool {
    matches!(
        name,
        "react"
            | "react-dom"
            | "react-dom/client"
            | "recharts"
            | "tone"
            | "tara/beat"
            | "tara/mic"
            | "@builderstack/react"
            | "three"
            | "@dimforge/rapier3d-compat"
            | "@dimforge/rapier2d-compat"
            | "cannon-es"
    ) || (name.starts_with("three/addons/") && name.ends_with(".js") && !name.contains(".."))
}

fn resolve<'a>(from: &str, name: &str, files: &'a Files) -> Option<&'a str> {
    if !name.starts_with("./") && !name.starts_with("../") {
        return None;
    }
    let folder = from.rsplit_once('/').map_or("", |(folder, _)| folder);
    let mut parts = Vec::new();
    for part in folder.split('/').chain(name.split('/')) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    let base = parts.join("/");
    ["", ".jsx", ".js", "/index.jsx", "/index.js"]
        .iter()
        .find_map(|end| files.get_key_value(&format!("{base}{end}")).map(|(path, _)| path.as_str()))
}

#[derive(PartialEq)]
enum Token {
    Word(String),
    Text(String),
    Mark(char),
}

/// The module names a source asks for, and whether each is a dynamic `import()`. It reads words, strings and
/// comments only, which is enough to tell an import from prose.
fn imports(source: &str) -> Vec<(String, bool)> {
    let mut found = Vec::new();
    let mut before: [Option<Token>; 2] = [None, None];
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        let token = if c.is_whitespace() {
            continue;
        } else if c == '/' && chars.peek() == Some(&'/') {
            while chars.next().is_some_and(|c| c != '\n') {}
            continue;
        } else if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut star = false;
            for c in chars.by_ref() {
                if star && c == '/' {
                    break;
                }
                star = c == '*';
            }
            continue;
        } else if matches!(c, '"' | '\'' | '`') {
            let mut text = String::new();
            let mut closed = false;
            while let Some(next) = chars.next() {
                if next == c {
                    closed = true;
                    break;
                }
                // Only a template may run over lines; an apostrophe in prose ends with its line.
                if next == '\n' && c != '`' {
                    break;
                }
                if next == '\\' {
                    text.extend(chars.next());
                } else {
                    text.push(next);
                }
            }
            if !closed {
                continue;
            }
            Token::Text(text)
        } else if c.is_alphanumeric() || c == '_' || c == '$' {
            let mut word = String::from(c);
            while let Some(next) = chars.next_if(|c| c.is_alphanumeric() || *c == '_' || *c == '$') {
                word.push(next);
            }
            Token::Word(word)
        } else {
            Token::Mark(c)
        };
        if let Token::Text(name) = &token {
            let word = |token: &Option<Token>, expected: &str| matches!(token, Some(Token::Word(word)) if word == expected);
            let call = before[1] == Some(Token::Mark('('));
            if word(&before[1], "from") || word(&before[1], "import") || (call && word(&before[0], "require")) {
                found.push((name.clone(), false));
            } else if call && word(&before[0], "import") {
                found.push((name.clone(), true));
            }
        }
        before = [before[1].take(), Some(token)];
    }
    found
}

pub struct Edit {
    pub path: String,
    pub old: String,
    pub new: String,
}

/// Search-and-replace edits in order. Each `old` must appear exactly once in its file, so an edit never lands
/// in the wrong place. All of them apply or none does.
pub fn apply_edits(mut files: Files, edits: &[Edit]) -> Result<Files, String> {
    for (at, edit) in edits.iter().enumerate() {
        let n = at + 1;
        let Some(source) = files.get_mut(&edit.path) else {
            return Err(format!("Edit {n}: there is no file {}.", edit.path));
        };
        if edit.old.is_empty() {
            return Err(format!("Edit {n}: oldText is empty."));
        }
        match source.matches(&edit.old).count() {
            1 => *source = source.replacen(&edit.old, &edit.new, 1),
            0 => return Err(format!("Edit {n}: oldText was not found. Read the artifact again and copy the text exactly.")),
            times => {
                return Err(format!(
                    "Edit {n}: oldText appears {times} times. Include more surrounding text so it is unique."
                ));
            }
        }
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(list: &[(&str, &str)]) -> Files {
        list.iter().map(|(path, source)| (path.to_string(), source.to_string())).collect()
    }

    #[test]
    fn a_project_with_allowed_imports_is_saved() {
        let project = files(&[
            (
                "App.jsx",
                "import { useState } from 'react';\nimport Board from './components/Board';\nimport * as THREE from \"three\";\n\
                 import { startMic } from 'tara/mic';\n                 import { Bell, IconProvider, IconDefs } from '@builderstack/react';\n                 import RAPIER from '@dimforge/rapier3d-compat';\n                 import * as CANNON from 'cannon-es';
\n                 import { LineChart, ResponsiveContainer } from \"recharts\";\n\
                 import { OrbitControls } from 'three/addons/controls/OrbitControls.js';\n// import x from 'lodash'\n\
                 export default function App() { return <p>Don't import from 'here'?</p>; }",
            ),
            (
                "components/Board.jsx",
                "import { size } from '../lib/game'; export default () => null; const a = Array.from('ab');",
            ),
            ("lib/game.js", "export const size = 3; /* require('fs') */"),
            ("styles.css", "body { color: red }"),
        ]);
        assert_eq!(check_files(&project), Ok(()));
    }

    #[test]
    fn wrong_imports_and_layouts_are_refused() {
        let app = |source: &str| check_files(&files(&[("App.jsx", source)]));
        assert!(app("import _ from 'lodash'").unwrap_err().contains("lodash"));
        assert!(app("const fs = require('fs')").is_err());
        // Prose that reads like an import is refused too, which is the price of not parsing JavaScript.
        assert!(app("export default () => <p>Copy from \"here\"</p>").is_err());
        assert!(app("import x from './missing'").unwrap_err().contains("matches no file"));
        assert!(app("await import('./App.jsx')").unwrap_err().contains("static import"));
        assert!(app("import x from '../../out'").is_err());
        assert!(app("  ").is_err());
        assert!(app(&"a".repeat(MAX_SOURCE_BYTES + 1)).is_err());
        assert!(check_files(&files(&[("main.jsx", "1")])).is_err());
        for bad in ["../x.js", "/x.js", ".env", "a/.x.js", "x.ts", "a//b.js", "a b.js"] {
            assert!(check_path(bad).is_err(), "{bad}");
        }
        assert_eq!(clean_title("  My \n game "), Some("My game".into()));
        assert_eq!(clean_title("   "), None);
    }

    #[test]
    fn edits_apply_only_where_the_text_is_unique() {
        let edit = |old: &str| Edit {
            path: "App.jsx".into(),
            old: old.into(),
            new: "z".into(),
        };
        let before = files(&[("App.jsx", "a b a")]);
        assert_eq!(apply_edits(before.clone(), &[edit("b")]).unwrap()["App.jsx"], "a z a");
        assert!(apply_edits(before.clone(), &[edit("a")]).unwrap_err().contains("2 times"));
        assert!(apply_edits(before.clone(), &[edit("q")]).is_err());
        assert!(apply_edits(before, &[edit("")]).is_err());
    }
}
