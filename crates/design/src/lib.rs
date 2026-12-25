//! Designs as a Tara app: vector artwork kept as `.pen` files in `tara-files`, under the person's own account and
//! nowhere else. The engine is the `pentool` library, inside the core: no program, no scratch folder. A person in the
//! editor and Tara in the chat change a design with the same operations, and neither loses the other's change.
//! Edits are free; drawing a finished file costs a little credit. Designs are never logged.
#![forbid(unsafe_code)]

mod assets;
mod tools;

use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use pentool::{Deadline, Doc, Drawn, Format, OPERATIONS, Options, Pictures};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use tara_files::Files;
use tara_spaces::Spaces;
use tokio::sync::Semaphore;
use uuid::Uuid;

pub use assets::KINDS as ASSET_KINDS;
pub use pentool::{CompareLayout, Compared, STEPS, Step, limits::STEPS as MAX_STEPS};

/// Drawing at once on one core copy (designs and photos together), and how long one call may take.
pub const AT_ONCE: usize = 2;
pub const SECONDS: u64 = 20;
/// Wallet units (1,000 = $1) one drawn file costs.
pub const PICTURE_CHARGE: i64 = 5;
pub const MAX_DESIGNS: usize = 100;
pub const MAX_CANVAS: u32 = 4096;
/// The longest side of an edited photo.
pub const MAX_EDGE: u32 = 4096;
pub const MAX_OPERATIONS: usize = 200;
pub const MAX_OPERATION_BYTES: usize = 500_000;
pub const PICTURE_EDGE: u32 = 640;
pub const MAX_PICTURE_EDGE: u32 = 1280;
/// Pictures from Spaces in one design.
pub const MAX_PICTURES: usize = 12;
const PICTURE_BYTES: usize = 8 * 1024 * 1024;
/// How much of a design Tara is shown before it is cut.
const SHOWN: usize = 60_000;
/// How often an edit is redone on a design somebody else has just changed.
const TRIES: usize = 8;
/// What would name a file or an address. A picture is named only by `picture`, and only from the person's Spaces.
const BANNED_KEYS: [&str; 10] = ["file", "src", "url", "href", "external", "source", "image", "font_file", "fontFile", "files"];

static SLOTS: Semaphore = Semaphore::const_new(AT_ONCE);

#[derive(Clone)]
pub struct Design {
    files: Files,
    spaces: Option<Spaces>,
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

/// Runs the engine off the async threads, a few at a time. The slot is held until the work really ends, even if the
/// caller has gone. A crash in the engine is an error for this caller only.
async fn work<T: Send + 'static>(job: impl FnOnce(&Deadline) -> pentool::Result<T> + Send + 'static) -> Result<T> {
    let slot = tokio::time::timeout(Duration::from_secs(5), SLOTS.acquire())
        .await
        .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Tara is busy drawing; try again in a moment".into()))?
        .map_err(|_| Error(StatusCode::SERVICE_UNAVAILABLE, "Drawing is off on this server".into()))?;
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        job(&Deadline::after(Duration::from_secs(SECONDS)))
    })
    .await
    .map_err(|error| {
        tracing::error!(panic = error.is_panic(), "the drawing engine stopped");
        Error(StatusCode::BAD_GATEWAY, "Tara could not draw that; nothing was charged".into())
    })?
    .map_err(|said| bad(&said))
}

/// Fixed edits of one photo (JPEG, PNG or WebP), as a PNG. No model and no credit; the same steps give the same bytes.
pub async fn edit_photo(source: Vec<u8>, steps: Vec<Step>) -> Result<Vec<u8>> {
    pentool::check_steps(&steps).map_err(|said| bad(&said))?;
    work(move |deadline| pentool::edit_photo(&source, &steps, MAX_EDGE, Format::Png, deadline).map(|done| done.bytes)).await
}

/// A photo made ready for a model: upright, no side over `edge`.
pub async fn prepare_photo(source: Vec<u8>, edge: u32) -> Result<Vec<u8>> {
    work(move |_| pentool::prepare(&source, edge)).await
}

/// A small copy for a model to look at (see-through parts as grey squares), and the see-through share in percent.
pub async fn preview_photo(source: Vec<u8>, edge: u32) -> Result<(Vec<u8>, u32)> {
    work(move |_| pentool::preview(&source, edge)).await
}

/// A mask the size of the photo, white inside `area` (fractions of the photo).
pub async fn mask_photo(source: Vec<u8>, area: [f64; 4]) -> Result<Vec<u8>> {
    work(move |_| pentool::mask(&source, area)).await
}

/// Whether every step can run, before a picture is at hand.
pub fn check_steps(steps: &[Step]) -> std::result::Result<(), String> {
    pentool::check_steps(steps)
}

/// Makes a before/after comparison PNG and measures both pictures, off the async threads.
pub async fn compare_photos(before: Vec<u8>, after: Vec<u8>, layout: CompareLayout) -> Result<Compared> {
    work(move |deadline| pentool::compare(&before, &after, layout, deadline)).await
}

/// A list of drawing operations that cannot reach a file or a link. `op` is accepted as an alias for `type` and
/// removed, so a model that slips once does not lose the edit.
pub fn operations(value: &Value) -> Result<Vec<Value>> {
    let list = value
        .as_array()
        .filter(|list| !list.is_empty() && list.len() <= MAX_OPERATIONS)
        .ok_or_else(|| bad(&format!("Send 1 to {MAX_OPERATIONS} operations")))?;
    let mut out = Vec::with_capacity(list.len());
    for raw in list {
        if !raw.is_object() {
            return Err(bad(
                "Each operation is an object with \"type\", for example {\"type\":\"put-text\", \"id\":\"title\", \"content\":\"Hello\", \"x\":540, \"y\":600, \"font_size\":96, \"fill\":\"#ffffff\", \"align\":\"center\"}",
            ));
        }
        let mut operation = raw.clone();
        let kind = if let Some(kind) = operation.get("type").and_then(Value::as_str).filter(|kind| !kind.is_empty()) {
            kind.to_owned()
        } else if let Some(alias) = operation.get("op").and_then(Value::as_str).filter(|alias| !alias.is_empty()) {
            alias.to_owned()
        } else {
            return Err(bad(&format!("Each operation needs \"type\" (not \"op\"), one of: {}", OPERATIONS.join(", "))));
        };
        if let Some(map) = operation.as_object_mut() {
            map.remove("op");
            map.insert("type".into(), Value::String(kind.clone()));
        }
        if !OPERATIONS.contains(&kind.as_str()) {
            return Err(bad(&format!(
                "\"{kind}\" is not an operation; use one of: {} (each operation is {{\"type\":\"put-text\", ...}})",
                OPERATIONS.join(", ")
            )));
        }
        clean(&operation, "")?;
        out.push(operation);
    }
    if value.to_string().len() > MAX_OPERATION_BYTES {
        return Err(bad("Those operations are too long; send fewer at a time"));
    }
    Ok(out)
}

fn clean(value: &Value, key: &str) -> Result<()> {
    match value {
        Value::Object(map) => {
            for (name, inner) in map {
                if BANNED_KEYS.contains(&name.as_str()) {
                    return Err(bad(&format!(
                        "\"{name}\" is not allowed: designs cannot use files or links. A picture is put-image with picture, from the person's Spaces"
                    )));
                }
                clean(inner, name)?;
            }
        }
        Value::Array(list) => list.iter().try_for_each(|inner| clean(inner, key))?,
        // The engine reads the drawing itself and refuses links in it; a namespace is not a link.
        Value::String(_) if key == "svg" => {}
        Value::String(text) => {
            let words = matches!(key, "text" | "content" | "name");
            let route = text.contains("../")
                || text.contains("..\\")
                || text.contains("file:")
                || text.starts_with("\\\\")
                || text.as_bytes().get(1) == Some(&b':') && text.contains('\\');
            if !words && (route || text.contains("://")) {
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

/// The Postgres channel a design change is announced on (payload `account|name|revision`).
pub const CHANNEL: &str = "design_changed";

impl Design {
    /// `spaces` is where the pictures a design shows come from and where a finished file is saved.
    pub fn new(db: sqlx::PgPool, spaces: Option<Spaces>) -> Self {
        Self {
            files: Files::new(db.clone()),
            spaces,
            db,
        }
    }

    /// Tells every watcher of this design (on any core copy, through Postgres) that it changed. Carries only the
    /// account, name and revision, never content; a failure to tell is not a failure to save.
    async fn changed(&self, account: Uuid, name: &str, revision: u64) {
        let told = sqlx::query("select pg_notify($1, $2)")
            .bind(CHANNEL)
            .bind(format!("{account}|{name}|{revision}"))
            .execute(&self.db)
            .await;
        if told.is_err() {
            tracing::warn!("could not tell watchers a design changed");
        }
    }

    async fn read_doc(&self, account: Uuid, name: &str) -> Result<String> {
        name_ok(name)?;
        self.files
            .read(account, account, &path(name))
            .await
            .map(|file| file.content)
            .map_err(|error| if error.0 == StatusCode::NOT_FOUND { missing() } else { error })
    }

    /// One picture from the person's own Spaces: `space/file name`, or just the name for their "Sandbox files" Space.
    async fn fetch(&self, account: Uuid, picture: &str) -> Result<Arc<Vec<u8>>> {
        let spaces = self.spaces.as_ref().ok_or_else(|| bad("Pictures from Spaces are not set up on this server"))?;
        let (space, file) = picture.split_once('/').map_or((None, picture), |(space, file)| (Some(space), file));
        spaces
            .read_own_file(account, space, file, PICTURE_BYTES)
            .await
            .map(Arc::new)
            .map_err(|error| Error(error.0, format!("The picture \"{picture}\": {}", error.1)))
    }

    /// One picture object of a design: its id and the picture's own bytes. Without `id`, the only one there is.
    pub async fn photo(&self, account: Uuid, name: &str, id: Option<&str>) -> Result<(String, Arc<Vec<u8>>)> {
        let source = self.read_doc(account, name).await?;
        let photos = Doc::parse(&source).map_err(|said| bad(&said))?.photos();
        let found = match id {
            Some(id) => photos.iter().find(|(one, _)| one == id),
            None if photos.len() == 1 => photos.first(),
            None => None,
        };
        let Some((id, picture)) = found else {
            let ids: Vec<&str> = photos.iter().map(|(id, _)| id.as_str()).collect();
            return Err(bad(&if ids.is_empty() {
                "That design holds no picture. Put one in with put-image or generate_image first".to_owned()
            } else {
                format!("Say which picture, by id: {}", ids.join(", "))
            }));
        };
        Ok((id.clone(), self.fetch(account, picture).await?))
    }

    /// The design with the pictures it shows. One that is gone from Spaces is left out, and the engine notes it.
    async fn open(&self, account: Uuid, source: &str) -> Result<(Doc, Pictures)> {
        let doc = Doc::parse(source).map_err(|said| bad(&said))?;
        let mut pictures = Pictures::new();
        for picture in doc.pictures().into_iter().take(MAX_PICTURES) {
            if let Ok(bytes) = self.fetch(account, &picture).await {
                pictures.insert(picture, bytes);
            }
        }
        Ok((doc, pictures))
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

    /// Every picture this change brought in must be there now, so a wrong name is told at once.
    async fn check_pictures(&self, account: Uuid, had: &[String], doc: &Doc) -> Result<()> {
        let now = doc.pictures();
        if now.len() > MAX_PICTURES {
            return Err(bad(&format!("A design shows at most {MAX_PICTURES} pictures")));
        }
        for picture in now.iter().filter(|picture| !had.contains(picture)) {
            self.fetch(account, picture).await?;
        }
        Ok(())
    }

    /// A new design, saved at once, optionally with first operations. Without a name it gets a free one; a name
    /// already in use is refused (409).
    pub async fn create(&self, account: Uuid, name: Option<&str>, size: (u32, u32), first: Option<&Value>) -> Result<Value> {
        if !(1..=MAX_CANVAS).contains(&size.0) || !(1..=MAX_CANVAS).contains(&size.1) {
            return Err(bad(&format!("The canvas is 1 to {MAX_CANVAS} pixels each way")));
        }
        let list = first.map(operations).transpose()?.unwrap_or_default();
        let have = self.list(account).await?;
        if have.len() >= MAX_DESIGNS {
            return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, format!("At most {MAX_DESIGNS} designs")));
        }
        let name = match name {
            Some(name) => name.to_owned(),
            None => (1..=MAX_DESIGNS + 1)
                .map(|n| format!("design-{n}"))
                .find(|name| have.iter().all(|design| design["name"] != name.as_str()))
                .unwrap_or_default(),
        };
        name_ok(&name)?;
        let (doc, applied) = work(move |deadline| {
            let mut doc = Doc::new(size.0, size.1)?;
            let applied = if list.is_empty() { None } else { Some(doc.apply(&list, deadline)?) };
            Ok((doc, applied))
        })
        .await?;
        self.check_pictures(account, &[], &doc).await?;
        let entry = self
            .files
            .swap(account, account, &path(&name), None, &doc.to_json(), None)
            .await?
            .ok_or_else(|| Error(StatusCode::CONFLICT, "A design with that name exists; pick another name or edit it".into()))?;
        self.changed(account, &name, doc.revision).await;
        Ok(json!({
            "name": name, "bytes": entry.bytes, "revision": doc.revision, "width": size.0, "height": size.1,
            "changed": applied.as_ref().map(|applied| json!(applied.changed)).unwrap_or_else(|| json!([])),
            "notes": applied.map(|applied| applied.notes).unwrap_or_default(),
        }))
    }

    /// The design's JSON, cut when long.
    pub async fn read(&self, account: Uuid, name: &str) -> Result<Value> {
        let doc = self.read_doc(account, name).await?;
        let cut = doc.len() > SHOWN;
        let shown: String = if cut { doc.chars().take(SHOWN).collect() } else { doc.clone() };
        Ok(json!({"name": name, "bytes": doc.len(), "cut": cut, "design": shown}))
    }

    /// For the editor: the whole design, and a small drawing of each object its own canvas cannot draw. A drawing whose
    /// key the editor already `has` is not sent again.
    pub async fn read_full(&self, account: Uuid, name: &str, has: HashSet<String>) -> Result<Value> {
        let source = self.read_doc(account, name).await?;
        let (doc, pictures) = self.open(account, &source).await?;
        let revision = doc.revision;
        let (parts, ground) = work(move |deadline| Ok((doc.parts(None, &pictures, deadline)?, doc.ground(None)?))).await?;
        let parts: Vec<Value> = parts
            .into_iter()
            .map(|part| {
                let mut hasher = DefaultHasher::new();
                part.svg.hash(&mut hasher);
                let key = format!("{:016x}", hasher.finish());
                let svg = (!has.contains(&key)).then_some(part.svg);
                json!({"id": part.id, "x": part.x, "y": part.y, "width": part.width, "height": part.height, "box": part.frame, "key": key, "svg": svg})
            })
            .collect();
        Ok(json!({"name": name, "bytes": source.len(), "cut": false, "revision": revision, "design": source, "parts": parts, "ground": ground}))
    }

    /// Applies operations, all or none, keeping the design as it was to go back to once. When somebody else saved in
    /// the meantime, the operations are applied again to what they saved, so both changes stay.
    pub async fn edit(&self, account: Uuid, name: &str, ops: &Value) -> Result<Value> {
        let list = Arc::new(operations(ops)?);
        for _ in 0..TRIES {
            let was = self.read_doc(account, name).await?;
            let (source, list) = (was.clone(), list.clone());
            let (had, doc, applied) = work(move |deadline| {
                let mut doc = Doc::parse(&source)?;
                let had = doc.pictures();
                let applied = doc.apply(&list, deadline)?;
                Ok((had, doc, applied))
            })
            .await?;
            self.check_pictures(account, &had, &doc).await?;
            let saved = self
                .files
                .swap(account, account, &path(name), Some(&was), &doc.to_json(), Some(&before(name)))
                .await?;
            if let Some(entry) = saved {
                self.changed(account, name, doc.revision).await;
                return Ok(json!({
                    "name": name, "bytes": entry.bytes, "revision": doc.revision,
                    "changed": applied.changed, "removed": applied.removed, "notes": applied.notes,
                }));
            }
        }
        Err(Error(
            StatusCode::CONFLICT,
            "The design is being changed by someone else; try again in a moment".into(),
        ))
    }

    /// Puts back the design as it was before the last edit.
    pub async fn undo(&self, account: Uuid, name: &str) -> Result<Value> {
        let was = self.read_doc(account, name).await?;
        let old = self.files.read(account, account, &before(name)).await.map_err(|error| {
            if error.0 == StatusCode::NOT_FOUND {
                bad("There is nothing to go back to")
            } else {
                error
            }
        })?;
        let mut doc = Doc::parse(&old.content).map_err(|said| bad(&said))?;
        // Going back is a change too: watchers tell old from new by the revision.
        doc.revision = Doc::parse(&was).map_or(doc.revision, |now| now.revision) + 1;
        let entry = self
            .files
            .swap(account, account, &path(name), Some(&was), &doc.to_json(), None)
            .await?
            .ok_or_else(|| Error(StatusCode::CONFLICT, "The design was just changed; look at it before going back".into()))?;
        self.files.remove(account, account, &before(name)).await?;
        self.changed(account, name, doc.revision).await;
        Ok(json!({"name": name, "bytes": entry.bytes, "revision": doc.revision}))
    }

    pub async fn remove(&self, account: Uuid, name: &str) -> Result<Value> {
        self.read_doc(account, name).await?;
        self.files.remove(account, account, &path(name)).await?;
        let _ = self.files.remove(account, account, &before(name)).await;
        Ok(json!({"name": name, "removed": true}))
    }

    /// Draws the design. It costs `PICTURE_CHARGE`, taken only if it was drawn.
    async fn draw(&self, account: Uuid, name: &str, options: Options, once: &str) -> Result<Drawn> {
        let source = self.read_doc(account, name).await?;
        let (doc, pictures) = self.open(account, &source).await?;
        let operation = tara_wallet::hold(&self.db, account, &format!("design:{once}"), "design", PICTURE_CHARGE, false).await?;
        match work(move |deadline| doc.draw(&options, &pictures, deadline)).await {
            Ok(drawn) => {
                tara_wallet::settle(&self.db, operation, PICTURE_CHARGE).await?;
                Ok(drawn)
            }
            Err(error) => {
                tara_wallet::refund(&self.db, operation).await?;
                Err(error)
            }
        }
    }

    /// A PNG of the design as base64, for the person's screen.
    pub async fn picture(&self, account: Uuid, name: &str, edge: Option<u32>, once: &str) -> Result<Value> {
        let mut options = Options::new(Format::Png);
        options.edge = Some(edge.unwrap_or(PICTURE_EDGE).clamp(16, MAX_PICTURE_EDGE));
        let drawn = self.draw(account, name, options, once).await?;
        Ok(json!({"name": name, "charged": PICTURE_CHARGE, "bytes": drawn.bytes.len(), "png": encoded(&drawn.bytes)}))
    }

    /// The design as a finished file: saved in the person's Spaces, or handed back (base64) to a screen that asked.
    pub async fn export(&self, account: Uuid, name: &str, options: Options, to: Target, once: &str) -> Result<Value> {
        let format = options.format;
        if matches!(to, Target::Space { .. }) && !self.spaces.as_ref().is_some_and(Spaces::storing) {
            return Err(bad("Saving files is not set up on this server"));
        }
        let drawn = self.draw(account, name, options, once).await?;
        let mut answer = json!({
            "name": name, "charged": PICTURE_CHARGE, "bytes": drawn.bytes.len(), "width": drawn.width, "height": drawn.height,
            "mime": format.mime(), "notes": drawn.notes,
        });
        match to {
            Target::Screen => answer["data"] = json!(encoded(&drawn.bytes)),
            Target::Space { space, file } => {
                let spaces = self.spaces.as_ref().ok_or_else(|| bad("Saving files is not set up on this server"))?;
                answer["file"] = spaces.save_file(account, space.as_deref(), &file, &drawn.bytes, once).await?;
            }
        }
        Ok(answer)
    }
}

/// Where an exported file goes.
pub enum Target {
    Screen,
    Space { space: Option<String>, file: String },
}

fn encoded(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_drawing_without_files_or_links_is_accepted() {
        let fine = json!([
            {"type": "put-text", "id": "t", "text": "See https://x.test/a", "x": 1, "y": 2},
            {"type": "put-path", "id": "p", "d": "M 0 0 L 10 10"},
            {"type": "put-image", "id": "i", "picture": "my-space/cat.png", "x": 0, "y": 0, "width": 10, "height": 10},
            {"type": "put-svg", "id": "s", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"},
            {"type": "delete", "ids": ["p"]}
        ]);
        assert!(operations(&fine).is_ok());
        for bad in [
            json!([{"type": "put-image", "id": "i", "file": "a.png"}]),
            json!([{"type": "put-image", "id": "i", "picture": "../a.png"}]),
            json!([{"type": "put-image", "id": "i", "picture": "https://evil.test/a.png"}]),
            json!([{"type": "put-shape", "id": "i", "src": "x"}]),
            json!([{"type": "put-shape", "id": "../../etc/passwd"}]),
            json!([{"type": "put-shape", "id": "a", "fill": "https://evil.test/x"}]),
            json!([{"type": "put-shape", "id": "a", "style": {"nested": [{"external": true}]}}]),
            json!([{"type": "run-program", "id": "a"}]),
            json!([]),
            json!({"type": "put-shape"}),
        ] {
            assert!(operations(&bad).is_err(), "{bad}");
        }
        assert!(operations(&Value::Array(vec![json!({"type": "put-shape"}); MAX_OPERATIONS + 1])).is_err());

        // Models sometimes write `op` instead of `type`; it is accepted once and removed before the engine sees it.
        let fixed = operations(&json!([{"op": "put-text", "id": "t", "content": "Hi", "x": 10, "y": 20}])).unwrap();
        assert_eq!(fixed[0]["type"], "put-text");
        assert!(fixed[0].get("op").is_none());
        let missing = operations(&json!([{"content": "Hi"}])).unwrap_err().1;
        assert!(missing.contains("\"type\"") && missing.contains("\"op\""), "{missing}");
    }

    #[test]
    fn names_are_plain() {
        assert!(name_ok("poster-1_a").is_ok());
        for bad in ["", "a b", "a.b", "a/b", &"x".repeat(61)] {
            assert!(name_ok(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn a_photo_that_is_not_one_is_refused() {
        let steps = || serde_json::from_value::<Vec<Step>>(json!([{"op": "grayscale"}])).unwrap();
        assert_eq!(edit_photo(b"not a picture".to_vec(), steps()).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert!(edit_photo(vec![], vec![]).await.is_err());
    }
}
