//! The Images screen's routes: make a picture and send it back to the person to look at, and keep the one they
//! accept in their own Spaces. Signed-in session only (API keys are refused; a program makes pictures at the Gateway's
//! `/v1/images`). The person's own Space gets a picture only at `keep`, and the picture never goes through a model's
//! context. Every picture made is also kept for abuse review (`core.image_audit`, the bytes in the Spaces bucket
//! under `image-audit/`), whether or not the person saves it; staff read it, the person does not. Nothing is logged.
use std::time::Duration;

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::sync::Arc;
use tara_auth::Auth;
use tara_db::{Error, Result, bad};
use tara_gateway::Gateway;
use tara_spaces::Spaces;
use uuid::Uuid;

/// The model a picture is made with; its price is in `config/routes.json`.
pub const MODEL: &str = "gemini-flash-lite-image";
pub const ASPECTS: [&str; 7] = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"];
const MAX_PICTURE: usize = 8 * 1024 * 1024;

#[derive(Clone)]
struct Images {
    auth: Auth,
    gateway: Arc<Gateway>,
    spaces: Spaces,
    db: PgPool,
    /// Design changes announced in Postgres, `(account, name, revision)`, one listener per core copy.
    changes: tokio::sync::broadcast::Sender<(Uuid, String, u64)>,
}

/// Listens for design changes and fans them out in memory; reconnects if the connection drops.
async fn listen(db: PgPool, out: tokio::sync::broadcast::Sender<(Uuid, String, u64)>) {
    loop {
        match sqlx::postgres::PgListener::connect_with(&db).await {
            Ok(mut listener) => {
                if listener.listen(tara_design::CHANNEL).await.is_ok() {
                    while let Ok(note) = listener.recv().await {
                        let mut said = note.payload().split('|');
                        if let (Some(account), Some(name)) = (said.next(), said.next())
                            && let Ok(account) = account.parse::<Uuid>()
                        {
                            let revision = said.next().and_then(|revision| revision.parse().ok()).unwrap_or(0);
                            let _ = out.send((account, name.to_owned(), revision));
                        }
                    }
                }
            }
            Err(error) => tracing::warn!(%error, "cannot listen for design changes"),
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

/// `GET /v1/designs/{name}/events`: a server-sent event `changed` each time the signed-in person's design is
/// written (by Tara or by the editor). It carries only the
/// revision (0 when unknown), so a screen that already has it need not read the design again.
async fn design_events(State(images): State<Images>, headers: HeaderMap, Path(name): Path<String>) -> Result<impl IntoResponse> {
    let user = images.auth.session(&headers).await?;
    tara_design::name_ok(&name)?;
    let rx = images.changes.subscribe();
    let account = user.id;
    let stream = futures_util::stream::unfold((rx, name), move |(mut rx, name)| async move {
        loop {
            match rx.recv().await {
                Ok((who, changed, revision)) if who == account && changed == name => {
                    let event = Event::default().event("changed").data(revision.to_string());
                    return Some((Ok::<_, std::convert::Infallible>(event), (rx, name)));
                }
                Ok(_) => {}
                // Missed some: say it changed, the screen reads the latest.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    let event = Event::default().event("changed").data("0");
                    return Some((Ok(event), (rx, name)));
                }
                Err(_) => return None,
            }
        }
    });
    Ok((
        [(axum::http::header::CACHE_CONTROL, "no-cache, no-transform")],
        Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))),
    ))
}

pub fn router(auth: Auth, gateway: Arc<Gateway>, spaces: Spaces, db: PgPool) -> Router {
    let (changes, _) = tokio::sync::broadcast::channel(256);
    tokio::spawn(listen(db.clone(), changes.clone()));
    Router::new()
        .route("/v1/images/make", post(make))
        .route("/v1/images/edit", post(edit))
        .route("/v1/images/pen", post(pen))
        .route("/v1/images/keep", post(keep))
        .route("/v1/images/file", get(file))
        .route("/v1/designs/{name}/events", get(design_events))
        .layer(DefaultBodyLimit::max(MAX_PICTURE * 2))
        .with_state(Images {
            auth,
            gateway,
            spaces,
            db,
            changes,
        })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Make {
    prompt: String,
    aspect_ratio: Option<String>,
}

/// Charged on the person's credit through the Gateway (refunded when no picture is made). Returns the picture to
/// look at; a copy is kept for abuse review.
async fn make(State(images): State<Images>, headers: HeaderMap, Json(input): Json<Make>) -> Result<Json<Value>> {
    let user = images.auth.session(&headers).await?;
    let account = user.id;
    let prompt = input.prompt.trim();
    if prompt.chars().count() < 3 || prompt.chars().count() > 2000 {
        return Err(bad("Describe the picture in 3 to 2000 characters"));
    }
    let aspect = input.aspect_ratio.unwrap_or_else(|| "1:1".into());
    if !ASPECTS.contains(&aspect.as_str()) {
        return Err(bad("aspectRatio is not one of the offered shapes"));
    }
    let (format, data) = run(&images.gateway, user, json!({"model": MODEL, "prompt": prompt, "aspect_ratio": aspect})).await?;
    let record = Record {
        account,
        prompt,
        model: MODEL,
        aspect: &aspect,
        tool: None,
        source: None,
    };
    audit(&images.spaces, &images.db, &record, &format, &data).await;
    Ok(Json(json!({"model": MODEL, "format": format, "picture": data})))
}

/// One Gateway call as the member; the picture comes back as base64 with its format.
pub(crate) async fn run(gateway: &Arc<Gateway>, user: tara_auth::User, body: Value) -> Result<(String, String)> {
    let response = tara_gateway::generate_image(gateway.clone(), user, body).await?;
    let bytes = to_bytes(response.into_body(), 32 * 1024 * 1024)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The picture could not be read".into()))?;
    let reply: Value = serde_json::from_slice(&bytes).map_err(|_| Error(StatusCode::BAD_GATEWAY, "The picture could not be read".into()))?;
    let data = reply
        .pointer("/data/0/b64_json")
        .and_then(Value::as_str)
        .ok_or_else(|| Error(StatusCode::BAD_GATEWAY, "No picture came back".into()))?;
    Ok((reply["output_format"].as_str().unwrap_or("png").to_owned(), data.to_owned()))
}

/// What an edit starts from and which tool changes it. The picture and the mask are base64, as the screen draws them.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Edit {
    /// `prompt`, `inpaint`, `erase`, `replace`, `recolor`, `background`, `upscale`, `outpaint` or `sketch`.
    pub(crate) tool: String,
    pub(crate) image: String,
    /// A PNG the size of the picture: white where the tool may change it. `inpaint` and `erase` need one.
    pub(crate) mask: Option<String>,
    pub(crate) prompt: Option<String>,
    /// What to find (`replace`, `recolor`).
    pub(crate) find: Option<String>,
    pub(crate) left: Option<u32>,
    pub(crate) right: Option<u32>,
    pub(crate) up: Option<u32>,
    pub(crate) down: Option<u32>,
}

const MAX_SOURCE: usize = 5 * 1024 * 1024;

fn decoded(text: &str, what: &str) -> Result<Vec<u8>> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .map_err(|_| bad(&format!("{what} is not base64")))?;
    if bytes.len() > MAX_SOURCE {
        return Err(bad(&format!("{what} is at most 5 MB")));
    }
    Ok(bytes)
}

fn is_png(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G'])
}

fn text(value: &Option<String>, what: &str, least: usize, most: usize) -> Result<String> {
    let value = value.as_deref().unwrap_or("").trim().to_owned();
    if value.chars().count() < least || value.chars().count() > most {
        return Err(bad(&format!("{what} is {least} to {most} characters")));
    }
    Ok(value)
}

/// Which model and request a tool means; the rules of each tool live here and nowhere else.
pub(crate) fn plan(edit: &Edit) -> Result<(&'static str, Value, String)> {
    let image = edit.image.trim();
    let mask = || -> Result<String> {
        let mask = edit.mask.as_deref().ok_or_else(|| bad("Paint the area first: this tool needs a mask"))?;
        if !is_png(&decoded(mask, "The mask")?) {
            return Err(bad("The mask must be a PNG"));
        }
        Ok(mask.trim().to_owned())
    };
    let side = |value: Option<u32>| value.unwrap_or(0).min(2000);
    Ok(match edit.tool.as_str() {
        "prompt" => {
            let prompt = text(&edit.prompt, "The change", 3, 2000)?;
            ("gemini-flash-lite-image", json!({"prompt": prompt, "image": image}), prompt)
        }
        "inpaint" => {
            let prompt = text(&edit.prompt, "The change", 3, 2000)?;
            (
                "stable-image-inpaint",
                json!({"image": image, "mask": mask()?, "prompt": prompt, "output_format": "png"}),
                prompt,
            )
        }
        "erase" => (
            "stable-image-erase-object",
            json!({"image": image, "mask": mask()?, "output_format": "png"}),
            "erase the painted area".into(),
        ),
        "replace" => {
            let find = text(&edit.find, "What to replace", 1, 200)?;
            let prompt = text(&edit.prompt, "What to put there", 3, 2000)?;
            (
                "stable-image-search-replace",
                json!({"image": image, "prompt": prompt, "search_prompt": find, "output_format": "png"}),
                format!("replace {find}: {prompt}"),
            )
        }
        "recolor" => {
            let find = text(&edit.find, "What to recolor", 1, 200)?;
            let prompt = text(&edit.prompt, "The new colour", 3, 2000)?;
            (
                "stable-image-search-recolor",
                json!({"image": image, "prompt": prompt, "select_prompt": find, "output_format": "png"}),
                format!("recolor {find}: {prompt}"),
            )
        }
        "background" => (
            "stable-image-remove-background",
            json!({"image": image, "output_format": "png"}),
            "remove the background".into(),
        ),
        "upscale" => ("stable-image-fast-upscale", json!({"image": image, "output_format": "png"}), "upscale".into()),
        "outpaint" => {
            let (left, right, up, down) = (side(edit.left), side(edit.right), side(edit.up), side(edit.down));
            if left + right + up + down == 0 {
                return Err(bad("Say how far to extend the picture"));
            }
            let mut body = json!({"image": image, "left": left, "right": right, "up": up, "down": down, "output_format": "png"});
            let prompt = edit.prompt.as_deref().unwrap_or("").trim().to_owned();
            if !prompt.is_empty() {
                body["prompt"] = json!(prompt.chars().take(2000).collect::<String>());
            }
            (
                "stable-image-outpaint",
                body,
                format!("extend left {left} right {right} up {up} down {down} {prompt}"),
            )
        }
        "sketch" => {
            let prompt = text(&edit.prompt, "The description", 3, 2000)?;
            (
                "stable-image-control-sketch",
                json!({"image": image, "prompt": prompt, "output_format": "png"}),
                prompt,
            )
        }
        _ => return Err(bad("tool is not one of the editing tools")),
    })
}

/// Changes a picture the person brings, with the tool they chose, on their credit. The result goes back to the screen
/// like a new picture; the source and the result are both kept for abuse review.
async fn edit(State(images): State<Images>, headers: HeaderMap, Json(input): Json<Edit>) -> Result<Json<Value>> {
    let user = images.auth.session(&headers).await?;
    let account = user.id;
    let source = decoded(&input.image, "The picture")?;
    if !(source.starts_with(&[0xFF, 0xD8, 0xFF]) || is_png(&source) || (source.len() > 12 && &source[..4] == b"RIFF" && &source[8..12] == b"WEBP")) {
        return Err(bad("That is not a JPEG, PNG or WebP picture"));
    }
    let (model, mut body, described) = plan(&input)?;
    body["model"] = json!(model);
    let (format, data) = run(&images.gateway, user, body).await?;
    let record = Record {
        account,
        prompt: &described,
        model,
        aspect: "-",
        tool: Some(&input.tool),
        source: Some(&source),
    };
    audit(&images.spaces, &images.db, &record, &format, &data).await;
    Ok(Json(json!({"model": model, "tool": input.tool, "format": format, "picture": data})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pen {
    image: String,
    steps: Vec<tara_design::Step>,
}

/// Fixed edits (crop, rotate, colour, blur, sharpen, text) done in the core (`tara_design`). No model, no credit; the same steps on the same picture give the same bytes. Signed-in session only.
/// The result is kept for abuse review like every other picture.
async fn pen(State(images): State<Images>, headers: HeaderMap, Json(input): Json<Pen>) -> Result<Json<Value>> {
    let user = images.auth.session(&headers).await?;
    let source = decoded(&input.image, "The picture")?;
    let done = tara_design::edit_photo(source.clone(), input.steps).await?;
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.encode(&done);
    let record = Record {
        account: user.id,
        prompt: "pen",
        model: "pentool",
        aspect: "-",
        tool: Some("pen"),
        source: Some(&source),
    };
    audit(&images.spaces, &images.db, &record, "png", &data).await;
    Ok(Json(json!({"model": "pentool", "tool": "pen", "format": "png", "picture": data})))
}

/// What the audit keeps beside the picture: who, what was asked, and the picture an edit started from.
pub(crate) struct Record<'a> {
    pub(crate) account: Uuid,
    pub(crate) prompt: &'a str,
    pub(crate) model: &'a str,
    pub(crate) aspect: &'a str,
    pub(crate) tool: Option<&'a str>,
    pub(crate) source: Option<&'a [u8]>,
}

fn sha_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Keeps the picture, its prompt and any source for abuse review. The person already has their picture, so a failure
/// here is logged for staff and does not take it away.
pub(crate) async fn audit(spaces: &Spaces, db: &PgPool, record: &Record<'_>, format: &str, data: &str) {
    use base64::Engine;
    let Ok(picture) = base64::engine::general_purpose::STANDARD.decode(data) else {
        return;
    };
    let id = Uuid::new_v4();
    let account = record.account;
    let ext = if format.chars().all(|c| c.is_ascii_alphanumeric()) && !format.is_empty() {
        format
    } else {
        "png"
    };
    let key = format!("image-audit/{account}/{id}.{ext}");
    let mut stored = spaces.keep_record(&key, picture.clone().into()).await.is_ok();
    let (mut source_key, mut source_sha) = (None, None);
    if let Some(source) = record.source {
        let name = format!("image-audit/{account}/{id}-source");
        stored &= spaces.keep_record(&name, source.to_vec().into()).await.is_ok();
        source_key = Some(name);
        source_sha = Some(sha_hex(source));
    }
    let saved = sqlx::query(
        "INSERT INTO core.image_audit (id, account_id, prompt, model, aspect, format, bytes, sha256, key, tool, source_sha256, source_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    )
    .bind(id)
    .bind(account)
    .bind(record.prompt)
    .bind(record.model)
    .bind(record.aspect)
    .bind(ext)
    .bind(picture.len() as i32)
    .bind(sha_hex(&picture))
    .bind(stored.then_some(key))
    .bind(record.tool)
    .bind(source_sha)
    .bind(source_key)
    .execute(db)
    .await;
    if saved.is_err() || !stored {
        tracing::error!(%id, row = saved.is_ok(), file = stored, "image audit record incomplete");
    }
}

#[derive(Deserialize)]
struct Shown {
    /// As a design names it: `space/file name`, or just the name for the "Sandbox files" Space.
    picture: String,
}

/// The bytes of a picture a design shows, so the editor can work on that picture alone. Signed-in session only, and only
/// from the person's own Spaces: any other Space's address is a 404.
async fn file(State(images): State<Images>, Query(query): Query<Shown>, headers: HeaderMap) -> Result<impl IntoResponse> {
    let account = images.auth.session(&headers).await?.id;
    let (space, name) = query
        .picture
        .split_once('/')
        .map_or((None, query.picture.as_str()), |(space, name)| (Some(space), name));
    let bytes = images.spaces.read_own_file(account, space, name, MAX_PICTURE).await?;
    let kind = match bytes.as_slice() {
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => return Err(bad("That is not a JPEG, PNG or WebP picture")),
    };
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, kind),
            (axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    ))
}

#[derive(Deserialize)]
struct Keep {
    /// A file name without extension.
    name: Option<String>,
    /// A Space's address; the private "Sandbox files" Space when left out.
    space: Option<String>,
    /// Names this save, so sending it twice keeps one file.
    once: String,
}

/// The picture's own bytes, checked by what they start with, go to one of the person's Spaces.
async fn keep(State(images): State<Images>, Query(query): Query<Keep>, headers: HeaderMap, body: Body) -> Result<(StatusCode, Json<Value>)> {
    let account = images.auth.session(&headers).await?.id;
    if query.once.is_empty() || query.once.len() > 150 {
        return Err(bad("once is 1 to 150 characters"));
    }
    let body = tokio::time::timeout(Duration::from_secs(60), to_bytes(body, MAX_PICTURE))
        .await
        .map_err(|_| bad("The upload was too slow"))?
        .map_err(|_| bad("A picture is at most 8 MB"))?;
    let ext = match body.as_ref() {
        [0xFF, 0xD8, 0xFF, ..] => "jpg",
        [0x89, b'P', b'N', b'G', ..] => "png",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        _ => return Err(bad("That is not a JPEG, PNG or WebP picture")),
    };
    let stem: String = query
        .name
        .unwrap_or_else(|| "picture".into())
        .chars()
        .take(60)
        .map(|c| if c.is_alphanumeric() || matches!(c, '-' | '_' | ' ') { c } else { '-' })
        .collect();
    let stem = if stem.trim().is_empty() { "picture".into() } else { stem.trim().to_owned() };
    let name = format!("{stem}.{ext}");
    let once = format!("image:{}", query.once);
    let saved = images.spaces.save_file(account, query.space.as_deref(), &name, &body, &once).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}
