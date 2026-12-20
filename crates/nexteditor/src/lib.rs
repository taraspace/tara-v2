//! NextEditor: a live course catalog (nexteditor.dev) Tara searches for people who want to study something.
//!
//! The core only reads its public JSON (`/api/search`, `/api/gallery`, `/api/playlists/{slug}`, `/api/lessons/{slug}`):
//! no key, no account, nothing of a member's is sent (only the words searched). Answers are kept for a few minutes so a
//! busy chat does not hammer their server. What comes back is cleaned in `rules.rs` and every link is built from a
//! checked slug on `https://nexteditor.dev`, so the person opens the course on their site. It holds nothing per person.
#![forbid(unsafe_code)]

mod rules;
mod tools;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};

pub use tools::Spec;

/// Said in every search and browse answer, so the model keeps the two apart.
const NOTE: &str = "A course (kind course) is a series that holds ordered lessons; a lesson (kind lesson) is one video-length unit and may belong to a course. A lesson found here does not say which course it is in: call nexteditor_playlist on a course to see its lessons, each marked with its course and position. Link a course with its url and a lesson with its own url.";
const TIMEOUT: Duration = Duration::from_secs(8);
const KEEP: Duration = Duration::from_secs(300);
/// The most answers kept at once, and the most bytes read from one.
const KEPT: usize = 200;
const LIMIT: usize = 2 * 1024 * 1024;

#[derive(Clone)]
pub struct Nexteditor {
    base: String,
    http: reqwest::Client,
    seen: Arc<Mutex<HashMap<String, (Instant, Value)>>>,
}

impl Nexteditor {
    /// `base` is `NEXTEDITOR_BASE` (https only; default the public site).
    pub fn new(base: Option<String>) -> Self {
        let base = base
            .map(|text| text.trim().trim_end_matches('/').to_owned())
            .filter(|text| text.starts_with("https://") || text.starts_with("http://127.0.0.1") || text.starts_with("http://localhost"));
        Self {
            base: base.unwrap_or_else(|| rules::SITE.to_owned()),
            http: reqwest::Client::builder()
                .timeout(TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
            seen: Arc::default(),
        }
    }

    /// A GET of the site's JSON, kept for a few minutes. A 404 is "not found"; any other failure says the catalog is unavailable.
    async fn get(&self, path: &str, query: &[(&str, String)]) -> Result<Value> {
        let key = format!(
            "{path}?{}",
            query.iter().map(|(name, value)| format!("{name}={value}")).collect::<Vec<_>>().join("&")
        );
        if let Some((at, value)) = self.seen.lock().map_err(|_| unavailable())?.get(&key)
            && at.elapsed() < KEEP
        {
            return Ok(value.clone());
        }
        let mut response = self
            .http
            .get(format!("{}{path}", self.base))
            .query(query)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|error| {
                tracing::warn!(%error, "nexteditor is not reachable");
                unavailable()
            })?;
        match response.status() {
            status if status.is_success() => {}
            reqwest::StatusCode::NOT_FOUND => return Err(Error(StatusCode::NOT_FOUND, "NextEditor has no such course or lesson".into())),
            status => {
                tracing::warn!(%status, "nexteditor answered with an error");
                return Err(unavailable());
            }
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
            body.extend_from_slice(&chunk);
            if body.len() > LIMIT {
                return Err(unavailable());
            }
        }
        let value: Value = serde_json::from_slice(&body).map_err(|_| unavailable())?;
        if let Ok(mut seen) = self.seen.lock() {
            if seen.len() >= KEPT {
                seen.retain(|_, (at, _)| at.elapsed() < KEEP);
            }
            if seen.len() < KEPT {
                seen.insert(key, (Instant::now(), value.clone()));
            }
        }
        Ok(value)
    }

    /// Courses and lessons for what the person wants to study. The site matches whole phrases in titles, so a sentence finds
    /// nothing: if the phrase has no hit, each word is tried alone and what more words hit comes first.
    pub async fn search(&self, query: &str, page: u32) -> Result<Value> {
        let words = rules::words(query);
        if words.is_empty() {
            return Err(bad("Give at least one word of two letters or more"));
        }
        let phrase = words.join(" ");
        let mut tries = vec![phrase.clone()];
        if words.len() > 1 {
            tries.extend(words.iter().cloned());
        }
        let mut lessons: Vec<(Value, u32)> = Vec::new();
        let mut playlists: Vec<(Value, u32)> = Vec::new();
        let (mut total, mut next, mut found) = (0, false, false);
        for (at, term) in tries.iter().enumerate() {
            if at > 0 && found && at == 1 && tries.len() > 1 && lessons.len() + playlists.len() >= 6 {
                break;
            }
            let answer = self.get("/api/search", &[("q", term.clone()), ("page", page.to_string())]).await?;
            let weight = if at == 0 { words.len() as u32 } else { 1 };
            total = total.max(answer["lessonTotal"].as_u64().unwrap_or(0));
            next |= !answer["nextPage"].is_null();
            for (list, key, build) in [
                (&mut playlists, "playlists", rules::playlist as fn(&Value) -> Option<Value>),
                (&mut lessons, "lessons", rules::lesson),
            ] {
                for item in answer[key].as_array().into_iter().flatten() {
                    let Some(item) = build(item) else { continue };
                    match list.iter_mut().find(|(have, _)| have["slug"] == item["slug"]) {
                        Some((_, score)) => *score += weight,
                        None => list.push((item, weight)),
                    }
                }
            }
            found = !lessons.is_empty() || !playlists.is_empty();
            if at == 0 && found {
                break;
            }
        }
        lessons.sort_by_key(|a| std::cmp::Reverse(a.1));
        playlists.sort_by_key(|a| std::cmp::Reverse(a.1));
        Ok(json!({
            "query": phrase,
            "playlists": playlists.into_iter().take(6).map(|(item, _)| item).collect::<Vec<_>>(),
            "lessons": lessons.into_iter().take(12).map(|(item, _)| item).collect::<Vec<_>>(),
            "lessonTotal": total,
            "note": NOTE,
            "nextPage": next.then_some(page + 1),
            "source": "nexteditor.dev",
        }))
    }

    /// The catalog a page at a time.
    pub async fn browse(&self, page: u32) -> Result<Value> {
        let answer = self.get("/api/gallery", &[("page", page.to_string())]).await?;
        let items: Vec<Value> = answer["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| match item["kind"].as_str() {
                Some("playlist") => rules::playlist(&item["playlist"]),
                Some("lesson") => rules::lesson(&item["lesson"]),
                _ => None,
            })
            .collect();
        Ok(json!({"note": NOTE, "items": items, "nextPage": answer["nextPage"].as_u64().map(|next| next as u32), "source": "nexteditor.dev"}))
    }

    pub async fn playlist(&self, slug: &str) -> Result<Value> {
        let slug = rules::slug(slug).ok_or_else(|| bad("That is not a course slug"))?;
        let answer = self.get(&format!("/api/playlists/{slug}"), &[]).await?;
        let mut playlist = rules::playlist(&answer).ok_or_else(unavailable)?;
        let lessons: Vec<Value> = answer["lessons"].as_array().into_iter().flatten().filter_map(rules::lesson).take(200).collect();
        let course = json!({"slug": playlist["slug"], "title": playlist["title"], "url": playlist["url"]});
        let lessons: Vec<Value> = lessons
            .into_iter()
            .enumerate()
            .map(|(at, mut lesson)| {
                lesson["course"] = course.clone();
                lesson["position"] = json!(at + 1);
                lesson
            })
            .collect();
        playlist["lessonCount"] = json!(lessons.len());
        playlist["lessons"] = json!(lessons);
        Ok(playlist)
    }

    pub async fn lesson(&self, slug: &str) -> Result<Value> {
        let slug = rules::slug(slug).ok_or_else(|| bad("That is not a lesson slug"))?;
        let answer = self.get(&format!("/api/lessons/{slug}"), &[]).await?;
        rules::lesson(&answer).ok_or_else(unavailable)
    }
}

fn unavailable() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "The NextEditor catalog is not reachable right now".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// A stand-in site: answers by path and counts the calls.
    async fn site(hits: Arc<Mutex<Vec<String>>>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let hits = hits.clone();
                tokio::spawn(async move {
                    let mut buffer = vec![0; 4096];
                    let n = stream.read(&mut buffer).await.unwrap_or(0);
                    let line = String::from_utf8_lossy(&buffer[..n]).lines().next().unwrap_or_default().to_owned();
                    let target = line.split_whitespace().nth(1).unwrap_or_default().to_owned();
                    hits.lock().unwrap().push(target.clone());
                    let lesson = json!({"slug": "life-01", "title": "Life 01: Feynman", "description": "d", "author": "A", "duration": "13:02", "tags": ["studio"], "thumbnail": "media/a/b.webp", "ne": "media/a/b.ne", "publishedAt": "2026-12-09"});
                    let (status, body) = if target.starts_with("/api/search?q=feynman&") {
                        (
                            "200 OK",
                            json!({"authors": [], "playlists": [], "lessons": [lesson], "lessonTotal": 1, "nextPage": null}),
                        )
                    } else if target.starts_with("/api/search") {
                        (
                            "200 OK",
                            json!({"authors": [], "playlists": [], "lessons": [], "lessonTotal": 0, "nextPage": null}),
                        )
                    } else if target.starts_with("/api/lessons/life-01") {
                        ("200 OK", lesson.clone())
                    } else if target.starts_with("/api/playlists/boom") {
                        ("500 Internal Server Error", json!({}))
                    } else {
                        ("404 Not Found", json!({"error": "not found"}))
                    };
                    let body = body.to_string();
                    let _ = stream
                        .write_all(
                            format!(
                                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                body.len()
                            )
                            .as_bytes(),
                        )
                        .await;
                });
            }
        });
        format!("http://127.0.0.1:{}", address.port())
    }

    #[tokio::test]
    async fn a_sentence_with_no_hit_is_tried_word_by_word_and_answers_are_kept() {
        let hits: Arc<Mutex<Vec<String>>> = Arc::default();
        let nexteditor = Nexteditor::new(Some(site(hits.clone()).await));
        let found = nexteditor.search("I want the Feynman technique", 0).await.unwrap();
        assert_eq!(found["lessons"][0]["url"], "https://nexteditor.dev/learn/life-01");
        let calls = hits.lock().unwrap().len();
        nexteditor.search("I want the Feynman technique", 0).await.unwrap();
        assert_eq!(hits.lock().unwrap().len(), calls, "the second ask is answered from what was kept");
        assert!(nexteditor.search("?", 0).await.is_err());
    }

    #[tokio::test]
    async fn missing_failing_and_bad_slugs() {
        let nexteditor = Nexteditor::new(Some(site(Arc::default()).await));
        assert_eq!(nexteditor.lesson("life-01").await.unwrap()["title"], "Life 01: Feynman");
        assert_eq!(nexteditor.lesson("nope").await.unwrap_err().0, StatusCode::NOT_FOUND);
        assert_eq!(nexteditor.playlist("boom").await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(nexteditor.lesson("../etc/passwd").await.unwrap_err().0, StatusCode::BAD_REQUEST);
        // The tool takes no address, only a slug.
        let spec = nexteditor.specs();
        assert!(spec.iter().all(|tool| !tool.input_schema.to_string().contains("url")));
    }

    #[tokio::test]
    async fn an_unreachable_site_says_so() {
        let nexteditor = Nexteditor::new(Some("http://127.0.0.1:1".into()));
        assert_eq!(nexteditor.browse(0).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }
}
