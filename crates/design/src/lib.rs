//! Designs as a Tara app: vector artwork kept as `.pen` files in `tara-files`, under the person's own account and
//! nowhere else. The `pentool` program (`run.rs`) only ever sees a scratch folder holding the one design, for the
//! seconds a call takes. Edits are free; drawing a picture costs a little credit. Designs are never logged.
#![forbid(unsafe_code)]

mod photo;
mod run;
mod tools;

use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use tara_files::Files;
use tokio::sync::Semaphore;
use uuid::Uuid;

pub use photo::{MAX_EDGE, MAX_STEPS, Step, check as check_steps, edit as edit_photo};
pub use run::{Done, Failure, Job, Runner, program};

/// Calls to the program at once on one core copy, and how long a call may take.
pub const AT_ONCE: usize = 2;
pub const SECONDS: u64 = 20;
/// Wallet units (1,000 = $1) one picture costs. A placeholder until real renders are timed.
pub const PICTURE_CHARGE: i64 = 5;
pub const MAX_DESIGNS: usize = 100;
pub const MAX_CANVAS: u32 = 4096;
pub const MAX_OPERATIONS: usize = 200;
pub const MAX_OPERATION_BYTES: usize = 100_000;
pub const PICTURE_EDGE: u32 = 640;
pub const MAX_PICTURE_EDGE: u32 = 1280;
/// How much of a design Tara is shown before it is cut.
const SHOWN: usize = 60_000;

/// The operations that only draw. The rest (placing images, tokens, components) can name files or other designs.
const ALLOWED: [&str; 8] = [
    "put-shape",
    "put-path",
    "put-text",
    "create-group",
    "set-style",
    "reparent",
    "add-page",
    "set-property",
];
const BANNED_KEYS: [&str; 10] = ["file", "src", "url", "href", "external", "source", "image", "font_file", "fontFile", "files"];

#[derive(Clone)]
pub struct Design {
    files: Files,
    runner: Option<Runner>,
    slots: Arc<Semaphore>,
    db: sqlx::PgPool,
}

pub fn name_ok(name: &str) -> Result<()> {
    if !name.is_empty() && name.len() <= 60 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(())
    } else {
        Err(bad("A design's name is 1 to 60 letters, digits, - or _"))
    }
}

fn path(name: &str) -> String {
    format!("designs/{name}.pen")
}

fn before(name: &str) -> String {
    format!("designs/{name}.before.pen")
}

/// A list of drawing operations that cannot reach a file or a link, as a JSON text for the program.
pub fn operations(value: &Value) -> Result<String> {
    let list = value
        .as_array()
        .filter(|list| !list.is_empty() && list.len() <= MAX_OPERATIONS)
        .ok_or_else(|| bad(&format!("Send 1 to {MAX_OPERATIONS} operations")))?;
    for operation in list {
        let kind = operation.get("type").and_then(Value::as_str).unwrap_or("");
        if !ALLOWED.contains(&kind) {
            return Err(bad(&format!(
                "\"{kind}\" is not an operation you can use here; use one of: {}",
                ALLOWED.join(", ")
            )));
        }
        clean(operation, "")?;
    }
    let text = value.to_string();
    if text.len() > MAX_OPERATION_BYTES {
        return Err(bad("Those operations are too long; send fewer at a time"));
    }
    Ok(text)
}

fn clean(value: &Value, key: &str) -> Result<()> {
    match value {
        Value::Object(map) => {
            for (name, inner) in map {
                if BANNED_KEYS.contains(&name.as_str()) {
                    return Err(bad(&format!("\"{name}\" is not allowed: designs cannot use files or links")));
                }
                clean(inner, name)?;
            }
        }
        Value::Array(list) => list.iter().try_for_each(|inner| clean(inner, key))?,
        Value::String(text) => {
            let words = matches!(key, "text" | "content" | "name");
            let route = text.contains("../")
                || text.contains("..\\")
                || text.contains("file:")
                || text.starts_with("\\\\")
                || text.as_bytes().get(1) == Some(&b':') && text.contains('\\');
            if route || (!words && text.contains("://")) {
                return Err(bad("A value looks like a file path or a link; designs cannot use those"));
            }
        }
        _ => {}
    }
    Ok(())
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such design".into())
}

fn failed(failure: Failure) -> Error {
    match failure {
        Failure::Theirs(said) => bad(&said),
        Failure::Late => Error(StatusCode::GATEWAY_TIMEOUT, "That took too long; try something smaller".into()),
        Failure::Ours(said) => {
            tracing::error!(error = %said, "pentool could not run");
            Error(
                StatusCode::BAD_GATEWAY,
                "Tara could not run the design tool; nothing was charged. Try again later".into(),
            )
        }
    }
}

/// The Postgres channel a design change is announced on (payload `account|name`).
pub const CHANNEL: &str = "design_changed";

impl Design {
    pub fn new(db: sqlx::PgPool, runner: Option<Runner>) -> Self {
        Self {
            files: Files::new(db.clone()),
            runner,
            slots: Arc::new(Semaphore::new(AT_ONCE)),
            db,
        }
    }

    /// Tells every watcher of this design (on any core copy, through Postgres) that it changed. Carries only
    /// the account and name, never content; a failure to tell is not a failure to save.
    async fn changed(&self, account: Uuid, name: &str) {
        let told = sqlx::query("select pg_notify($1, $2)")
            .bind(CHANNEL)
            .bind(format!("{account}|{name}"))
            .execute(&self.db)
            .await;
        if told.is_err() {
            tracing::warn!("could not tell watchers a design changed");
        }
    }

    pub fn available(&self) -> bool {
        self.runner.is_some()
    }

    async fn call(&self, job: Job) -> Result<Done> {
        let runner = self
            .runner
            .clone()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Designs are off on this server".into()))?;
        let slot = tokio::time::timeout(Duration::from_secs(5), self.slots.clone().acquire_owned())
            .await
            .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Tara is busy drawing; try again in a moment".into()))?
            .map_err(|_| Error(StatusCode::SERVICE_UNAVAILABLE, "Designs are off on this server".into()))?;
        let done = runner(job).await.map_err(failed);
        drop(slot);
        done
    }

    async fn read_doc(&self, account: Uuid, name: &str) -> Result<String> {
        name_ok(name)?;
        self.files
            .read(account, account, &path(name))
            .await
            .map(|file| file.content)
            .map_err(|error| if error.0 == StatusCode::NOT_FOUND { missing() } else { error })
    }

    pub async fn list(&self, account: Uuid) -> Result<Vec<Value>> {
        let all = self.files.list(account, account).await?;
        Ok(all
            .iter()
            .filter_map(|entry| {
                let name = entry.path.strip_prefix("designs/")?.strip_suffix(".pen")?;
                (!name.contains('.')).then(|| json!({"name": name, "bytes": entry.bytes, "updatedAt": entry.updated_at}))
            })
            .collect())
    }

    /// A new design, optionally with first operations. A name already in use is refused (409).
    pub async fn create(&self, account: Uuid, name: &str, size: (u32, u32), first: Option<&Value>) -> Result<Value> {
        name_ok(name)?;
        if !(1..=MAX_CANVAS).contains(&size.0) || !(1..=MAX_CANVAS).contains(&size.1) {
            return Err(bad(&format!("The canvas is 1 to {MAX_CANVAS} pixels each way")));
        }
        let operations = first.map(operations).transpose()?;
        let have = self.list(account).await?;
        if have.iter().any(|design| design["name"] == name) {
            return Err(Error(
                StatusCode::CONFLICT,
                "A design with that name exists; pick another name or edit it".into(),
            ));
        }
        if have.len() >= MAX_DESIGNS {
            return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, format!("At most {MAX_DESIGNS} designs")));
        }
        let done = self
            .call(Job {
                doc: None,
                size,
                operations,
                picture: None,
                seconds: SECONDS,
            })
            .await?;
        let entry = self.files.write(account, account, &path(name), &done.doc).await?;
        self.changed(account, name).await;
        Ok(json!({"name": name, "bytes": entry.bytes}))
    }

    /// The design's JSON, cut when long.
    pub async fn read(&self, account: Uuid, name: &str, full: bool) -> Result<Value> {
        let doc = self.read_doc(account, name).await?;
        if full {
            return Ok(json!({"name": name, "bytes": doc.len(), "cut": false, "design": doc}));
        }
        let cut = doc.len() > SHOWN;
        let shown: String = if cut { doc.chars().take(SHOWN).collect() } else { doc.clone() };
        Ok(json!({"name": name, "bytes": doc.len(), "cut": cut, "design": shown}))
    }

    /// Applies operations, all or none, keeping the design as it was to go back to once.
    pub async fn edit(&self, account: Uuid, name: &str, ops: &Value) -> Result<Value> {
        let operations = operations(ops)?;
        let doc = self.read_doc(account, name).await?;
        let done = self
            .call(Job {
                doc: Some(doc.clone()),
                size: (0, 0),
                operations: Some(operations),
                picture: None,
                seconds: SECONDS,
            })
            .await?;
        self.files.write(account, account, &before(name), &doc).await?;
        let entry = self.files.write(account, account, &path(name), &done.doc).await?;
        self.changed(account, name).await;
        Ok(json!({"name": name, "bytes": entry.bytes}))
    }

    /// Puts back the design as it was before the last edit.
    pub async fn undo(&self, account: Uuid, name: &str) -> Result<Value> {
        name_ok(name)?;
        let old = self.files.read(account, account, &before(name)).await.map_err(|error| {
            if error.0 == StatusCode::NOT_FOUND {
                bad("There is nothing to go back to")
            } else {
                error
            }
        })?;
        let entry = self.files.write(account, account, &path(name), &old.content).await?;
        self.files.remove(account, account, &before(name)).await?;
        self.changed(account, name).await;
        Ok(json!({"name": name, "bytes": entry.bytes}))
    }

    pub async fn remove(&self, account: Uuid, name: &str) -> Result<Value> {
        name_ok(name)?;
        self.read_doc(account, name).await?;
        self.files.remove(account, account, &path(name)).await?;
        let _ = self.files.remove(account, account, &before(name)).await;
        Ok(json!({"name": name, "removed": true}))
    }

    /// A PNG of the design as base64, for the person's screen. It costs `PICTURE_CHARGE`, taken only if it was drawn.
    pub async fn picture(&self, account: Uuid, name: &str, edge: Option<u32>, once: &str) -> Result<Value> {
        let doc = self.read_doc(account, name).await?;
        let edge = edge.unwrap_or(PICTURE_EDGE).clamp(16, MAX_PICTURE_EDGE);
        if !self.available() {
            return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Designs are off on this server".into()));
        }
        let operation = tara_wallet::hold(&self.db, account, &format!("design:{once}"), "design", PICTURE_CHARGE, false).await?;
        match self
            .call(Job {
                doc: Some(doc),
                size: (0, 0),
                operations: None,
                picture: Some(edge),
                seconds: SECONDS,
            })
            .await
        {
            Ok(done) => {
                tara_wallet::settle(&self.db, operation, PICTURE_CHARGE).await?;
                let png = done.png.unwrap_or_default();
                Ok(json!({"name": name, "charged": PICTURE_CHARGE, "bytes": png.len(), "png": base64::engine::general_purpose::STANDARD.encode(png)}))
            }
            Err(error) => {
                tara_wallet::refund(&self.db, operation).await?;
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_drawing_without_files_or_links_is_accepted() {
        let fine = json!([{"type": "put-text", "id": "t", "layer": "layer-1", "text": "See https://x.test/a", "x": 1, "y": 2}, {"type": "put-path", "id": "p", "layer": "layer-1", "path": "M 0 0 L 10 10"}]);
        assert!(operations(&fine).is_ok());
        for bad in [
            json!([{"type": "put-image", "id": "i", "layer": "l", "file": "a.png"}]),
            json!([{"type": "put-shape", "id": "i", "layer": "l", "src": "x"}]),
            json!([{"type": "put-shape", "id": "../../etc/passwd", "layer": "l"}]),
            json!([{"type": "put-shape", "id": "a", "layer": "l", "fill": "https://evil.test/x"}]),
            json!([{"type": "put-shape", "id": "a", "layer": "l", "style": {"nested": [{"external": true}]}}]),
            json!([]),
            json!({"type": "put-shape"}),
        ] {
            assert!(operations(&bad).is_err(), "{bad}");
        }
        assert!(operations(&Value::Array(vec![json!({"type": "put-shape"}); MAX_OPERATIONS + 1])).is_err());
    }

    #[test]
    fn names_are_plain() {
        assert!(name_ok("poster-1_a").is_ok());
        for bad in ["", "a b", "a.b", "a/b", &"x".repeat(61)] {
            assert!(name_ok(bad).is_err(), "{bad}");
        }
    }
}
