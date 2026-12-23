//! Orbit v2: personal cloud OS registry. Desks follow the account, tiles can be
//! native apps, saved connector instances or saved workflows. No secrets here.
#![forbid(unsafe_code)]

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Result, bad};
use uuid::Uuid;

#[derive(Clone)]
pub struct Orbit {
    pub db: PgPool,
    pub auth: tara_auth::Auth,
    pub storage: tara_spaces::Storage,
    pub calendar: tara_calendar::Calendar,
    pub reviews: tara_reviews::Reviews,
    pub gather: tara_gather::Gather,
    pub leaderboard: tara_leaderboard::Leaderboard,
    pub messages: tara_messages::Messages,
    pub code: tara_code::Code,
}

impl Orbit {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        db: PgPool,
        auth: tara_auth::Auth,
        storage: tara_spaces::Storage,
        calendar: tara_calendar::Calendar,
        reviews: tara_reviews::Reviews,
        gather: tara_gather::Gather,
        leaderboard: tara_leaderboard::Leaderboard,
        messages: tara_messages::Messages,
        code: tara_code::Code,
    ) -> Self {
        Self {
            db,
            auth,
            storage,
            calendar,
            reviews,
            gather,
            leaderboard,
            messages,
            code,
        }
    }
}

/// Static natives shipped with Tara. Connectors/workflows append at runtime in `manifest()`.
/// `api` tells a Gateway caller where to reach it: `orbits` (this registry) or `native` (its own routes,
/// which also accept Gateway keys since the auth migration).
const NATIVES: &[(&str, &str, &str, &str, &str)] = &[
    ("notes", "Notes", "Jot things down, and read reports from Tara", "everyday", "orbits"),
    ("calendar", "Calendar", "Events, invitations and tasks", "everyday", "orbits"),
    ("artifacts", "Artifacts", "Small apps Tara makes for you", "everyday", "orbits"),
    ("messages", "Messages", "Write to other members", "people", "orbits"),
    ("reviews", "Reviews", "What members think of places and things", "people", "orbits"),
    ("leaderboard", "Leaderboard", "Who does the most, and your own place", "people", "orbits"),
    ("gather", "Gather", "Meet someone now, or open rooms", "people", "orbits"),
    ("code", "Code", "Projects Tara builds on their own machines", "cloud", "orbits"),
    ("spaces", "Spaces", "Places to hold things and share them", "people", "native"),
    ("models", "Models", "Playground: try models, prices and usage", "tara", "native"),
];

pub fn router(orbit: Orbit) -> Router {
    Router::new()
        .route("/v1/orbits", get(manifest))
        .route("/gateway/v1/orbits", get(manifest))
        .route("/v1/orbits/desks", get(list_desks).post(save_desk))
        .route("/gateway/v1/orbits/desks", get(list_desks).post(save_desk))
        .route("/v1/orbits/items", get(list_items).post(save_item))
        .route("/gateway/v1/orbits/items", get(list_items).post(save_item))
        .route("/v1/orbits/workflows", get(list_workflows).post(save_workflow))
        .route("/gateway/v1/orbits/workflows", get(list_workflows).post(save_workflow))
        .route("/v1/orbits/workflows/{id}/run", post(run_workflow))
        .route("/gateway/v1/orbits/workflows/{id}/run", post(run_workflow))
        .merge(notes_routes())
        .merge(notes_images_routes())
        .merge(calendar_routes())
        .merge(reviews_routes())
        .merge(leaderboard_routes())
        .merge(messages_routes())
        .merge(artifacts_routes())
        .merge(gather_routes())
        .merge(code_routes())
        .with_state(orbit)
}

async fn manifest(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MANIFEST)).await?;
    let items = sqlx::query("SELECT id, kind, provider, config FROM core.orbit_item WHERE account_id = $1 AND revoked_at IS NULL")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let mut apps: Vec<Value> = NATIVES
        .iter()
        .map(|(id, name, note, group, api)| json!({"id": id, "name": name, "note": note, "group": group, "kind": "native", "api": api}))
        .collect();
    for row in items {
        let id: Uuid = row.get("id");
        let kind: String = row.get("kind");
        let provider: Option<String> = row.get("provider");
        let config: Value = row.get("config");
        let name = config.get("name").and_then(Value::as_str).unwrap_or("Saved");
        apps.push(
            json!({"id": id.to_string(), "name": name, "note": provider.clone().unwrap_or(kind.clone()), "group": "more", "kind": kind, "provider": provider}),
        );
    }
    Ok(Json(json!({"apps": apps})))
}

#[derive(Serialize)]
struct Desk {
    name: String,
    view: Value,
}

async fn list_desks(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_DESKS_READ)).await?;
    // Empty scopes = full, so second call covers compat. Scoped keys need orbits.desks.read.
    let _ = user;
    let rows = sqlx::query("SELECT name, view FROM core.orbit_desk WHERE account_id = $1 ORDER BY updated_at DESC")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let desks: Vec<Desk> = rows
        .iter()
        .map(|r| Desk {
            name: r.get("name"),
            view: r.get("view"),
        })
        .collect();
    Ok(Json(json!({"desks": desks})))
}

#[derive(Deserialize)]
struct SaveDesk {
    name: String,
    view: Value,
}

async fn save_desk(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<SaveDesk>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_DESKS_WRITE)).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Give the desk a name of 1 to 60 characters"));
    }
    sqlx::query(
        "INSERT INTO core.orbit_desk (id, account_id, name, view) VALUES ($1, $2, $3, $4)
         ON CONFLICT (account_id, name) DO UPDATE SET view = EXCLUDED.view, updated_at = now()",
    )
    .bind(Uuid::new_v4())
    .bind(user.id)
    .bind(name)
    .bind(&input.view)
    .execute(&o.db)
    .await?;
    Ok(Json(json!({"ok": true})))
}

async fn list_items(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ITEMS_READ)).await?;
    let rows =
        sqlx::query("SELECT id, kind, provider, config, scopes FROM core.orbit_item WHERE account_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC")
            .bind(user.id)
            .fetch_all(&o.db)
            .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get("id");
            json!({"id": id.to_string(), "kind": r.get::<String, _>("kind"), "provider": r.get::<Option<String>, _>("provider"), "config": r.get::<Value, _>("config"), "scopes": r.get::<Option<Vec<String>>, _>("scopes").unwrap_or_default()})
        })
        .collect();
    Ok(Json(json!({"items": items})))
}

#[derive(Deserialize)]
struct SaveItem {
    kind: String,
    provider: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    config: Value,
    #[serde(default)]
    scopes: Vec<String>,
}

async fn save_item(State(o): State<Orbit>, headers: HeaderMap, Json(mut input): Json<SaveItem>) -> Result<Json<Value>> {
    let user = o.auth.control_caller(&headers).await?;
    if input.kind != "connector" && input.kind != "workflow" && input.kind != "native" {
        return Err(bad("kind is connector, workflow or native"));
    }
    if input.kind == "connector" && input.provider.as_deref().unwrap_or("").is_empty() {
        return Err(bad("provider is required for connector tiles"));
    }
    if input.config.is_null() {
        input.config = json!({});
    }
    if let Some(name) = input.name {
        let name = name.trim();
        if !name.is_empty()
            && let Some(obj) = input.config.as_object_mut()
        {
            obj.insert("name".into(), json!(name));
        }
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.orbit_item (id, account_id, kind, provider, connection_ref, config, scopes) VALUES ($1,$2,$3,$4,$5,$6,$7)")
        .bind(id)
        .bind(user.id)
        .bind(&input.kind)
        .bind(&input.provider)
        .bind(Option::<String>::None)
        .bind(&input.config)
        .bind(&input.scopes)
        .execute(&o.db)
        .await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn list_workflows(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_WORKFLOWS_READ)).await?;
    let rows = sqlx::query("SELECT id, name, steps FROM core.orbit_workflow WHERE account_id = $1 ORDER BY updated_at DESC")
        .bind(user.id)
        .fetch_all(&o.db)
        .await?;
    let workflows: Vec<Value> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get("id");
            json!({"id": id.to_string(), "name": r.get::<String, _>("name"), "steps": r.get::<Value, _>("steps")})
        })
        .collect();
    Ok(Json(json!({"workflows": workflows})))
}

#[derive(Deserialize)]
struct SaveWorkflow {
    name: String,
    steps: Value,
}

async fn save_workflow(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<SaveWorkflow>) -> Result<Json<Value>> {
    let user = o.auth.control_caller(&headers).await?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Give the workflow a name of 1 to 60 characters"));
    }
    if !input.steps.is_array() || input.steps.as_array().map(|s| s.len() > 50).unwrap_or(true) {
        return Err(bad("steps is an array of at most 50 {tool, args}"));
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.orbit_workflow (id, account_id, name, steps) VALUES ($1,$2,$3,$4)
         ON CONFLICT (account_id, name) DO UPDATE SET steps = EXCLUDED.steps, updated_at = now()",
    )
    .bind(id)
    .bind(user.id)
    .bind(name)
    .bind(&input.steps)
    .execute(&o.db)
    .await?;
    Ok(Json(json!({"ok": true})))
}

/// v1 fast: validate + echo. Execution reuses the chat worker next (same 30-step, ask, billing).
async fn run_workflow(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_WORKFLOWS_RUN)).await?;
    let row = sqlx::query("SELECT name, steps FROM core.orbit_workflow WHERE id = $1 AND account_id = $2")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&o.db)
        .await?
        .ok_or_else(|| tara_db::Error(tara_db::StatusCode::NOT_FOUND, "No such workflow".into()))?;
    let name: String = row.get("name");
    let steps: Value = row.get("steps");
    Ok(Json(
        json!({"ok": true, "name": name, "queued": steps.as_array().map(|s| s.len()).unwrap_or(0), "note": "v1 validates; execution via chat worker lands next"}),
    ))
}

// ---------- notes: read and write your notes with a Gateway key ----------

fn notes_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/notes", get(list_notes).post(create_note))
        .route("/gateway/v1/orbits/notes", get(list_notes).post(create_note))
        .route("/v1/orbits/notes/{id}", get(read_note).patch(update_note))
        .route("/gateway/v1/orbits/notes/{id}", get(read_note).patch(update_note))
}

#[derive(Deserialize)]
struct NotesQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    archived: Option<u8>,
}

async fn list_notes(State(o): State<Orbit>, headers: HeaderMap, Query(query): Query<NotesQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_LIST)).await?;
    let notes = tara_notes::Notes::new(o.db.clone());
    let found = notes.list(user.id, &query.q, query.archived == Some(1)).await?;
    Ok(Json(json!({"notes": found})))
}

#[derive(Deserialize)]
struct NewNote {
    title: String,
    markdown: String,
    #[serde(default)]
    once: Option<String>,
}

async fn create_note(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<NewNote>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_CREATE)).await?;
    let notes = tara_notes::Notes::new(o.db.clone());
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let id = notes.write(user.id, &input.title, &input.markdown, &once).await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn read_note(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_READ)).await?;
    let notes = tara_notes::Notes::new(o.db.clone());
    let note = notes.read(user.id, id).await?;
    Ok(Json(json!({"note": note})))
}

#[derive(Deserialize)]
struct NotePatch {
    title: Option<String>,
    markdown: Option<String>,
    archived: Option<bool>,
}

async fn update_note(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<NotePatch>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_UPDATE)).await?;
    if input.title.is_none() && input.markdown.is_none() && input.archived.is_none() {
        return Err(bad("Give a title, markdown or archived to change"));
    }
    let notes = tara_notes::Notes::new(o.db.clone());
    let archived = notes
        .change(
            user.id,
            tara_notes::Change {
                note_id: id,
                title: input.title,
                markdown: input.markdown,
                archived: input.archived,
            },
        )
        .await?;
    Ok(Json(json!({"id": id.to_string(), "archived": archived})))
}

// ---------- note images: upload once, embed as `![alt](orbit:image:{key})` ----------

/// Pictures a note may hold. JPEG, PNG, WebP or GIF, up to 1 MB.
const MAX_IMAGE_BYTES: usize = 1024 * 1024;

fn notes_images_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/notes/images", post(upload_note_image).get(serve_note_image))
        .route("/gateway/v1/orbits/notes/images", post(upload_note_image).get(serve_note_image))
}

fn image_kind(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some(("jpg", "image/jpeg"))
    } else if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        Some(("png", "image/png"))
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some(("gif", "image/gif"))
    } else {
        None
    }
}

async fn upload_note_image(State(o): State<Orbit>, headers: HeaderMap, body: Body) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_CREATE)).await?;
    let bytes = to_bytes(body, MAX_IMAGE_BYTES + 1024)
        .await
        .map_err(|_| tara_db::Error(tara_db::StatusCode::PAYLOAD_TOO_LARGE, "That picture is too large (1 MB max)".into()))?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(bad("That picture is too large (1 MB max)"));
    }
    let (ext, _) = image_kind(&bytes).ok_or_else(|| bad("Send a JPEG, PNG, WebP or GIF picture"))?;
    let key = format!("notes/{}/{}.{}", user.id, Uuid::new_v4().simple(), ext);
    o.storage.put(&key, bytes).await?;
    Ok(Json(json!({"key": key, "markdown": format!("![image](orbit:image:{key})")})))
}

#[derive(Deserialize)]
struct ImageQuery {
    key: String,
}

async fn serve_note_image(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<ImageQuery>) -> Result<Response> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_NOTES_READ)).await?;
    // Only the owner's own note pictures, never anything else in the bucket.
    if !q.key.starts_with(&format!("notes/{}/", user.id)) || q.key.contains("..") {
        return Err(bad("No such picture"));
    }
    let bytes = o.storage.get(&q.key).await?;
    let mime = image_kind(&bytes).map(|(_, mime)| mime).unwrap_or("application/octet-stream");
    Ok((
        tara_db::StatusCode::OK,
        [(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "private, max-age=86400")],
        bytes,
    )
        .into_response())
}

// ---------- calendar: events and tasks ----------

fn calendar_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/calendar/events", get(calendar_feed).post(calendar_create).patch(calendar_change))
        .route(
            "/gateway/v1/orbits/calendar/events",
            get(calendar_feed).post(calendar_create).patch(calendar_change),
        )
        .route("/v1/orbits/calendar/events/{id}/answer", post(calendar_answer))
        .route("/gateway/v1/orbits/calendar/events/{id}/answer", post(calendar_answer))
        .route(
            "/v1/orbits/calendar/tasks",
            get(calendar_tasks).post(calendar_add_task).patch(calendar_update_task),
        )
        .route(
            "/gateway/v1/orbits/calendar/tasks",
            get(calendar_tasks).post(calendar_add_task).patch(calendar_update_task),
        )
}

#[derive(Deserialize)]
struct RangeQuery {
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    to: Option<String>,
}

async fn calendar_feed(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<RangeQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_EVENTS_LIST)).await?;
    let feed = o.calendar.feed(user.id, q.from.as_deref(), q.to.as_deref()).await?;
    Ok(Json(json!({"events": feed})))
}

#[derive(Deserialize)]
struct CalendarCreate {
    #[serde(flatten)]
    event: tara_calendar::NewEvent,
    #[serde(default)]
    once: Option<String>,
}

async fn calendar_create(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<CalendarCreate>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_EVENTS_CREATE)).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let id = o.calendar.create(user.id, input.event, &once).await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn calendar_change(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<tara_calendar::EventChange>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_EVENTS_UPDATE)).await?;
    o.calendar.change(user.id, input).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct CalendarAnswer {
    answer: tara_calendar::Answer,
}

async fn calendar_answer(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<CalendarAnswer>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_EVENTS_ANSWER)).await?;
    o.calendar.answer(user.id, id, input.answer).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct TasksQuery {
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    to: Option<String>,
    #[serde(default)]
    archived: Option<u8>,
}

async fn calendar_tasks(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<TasksQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_TASKS_LIST)).await?;
    let tasks = o.calendar.tasks(user.id, q.from.as_deref(), q.to.as_deref(), q.archived == Some(1)).await?;
    Ok(Json(json!({"tasks": tasks})))
}

#[derive(Deserialize)]
struct CalendarAddTask {
    #[serde(flatten)]
    task: tara_calendar::NewTask,
    #[serde(default)]
    once: Option<String>,
}

async fn calendar_add_task(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<CalendarAddTask>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_TASKS_CREATE)).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let id = o.calendar.add(user.id, input.task, &once).await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn calendar_update_task(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<tara_calendar::TaskChange>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_CALENDAR_TASKS_UPDATE)).await?;
    o.calendar.update(user.id, input).await?;
    Ok(Json(json!({"ok": true})))
}

// ---------- reviews: search, read, write, report ----------

fn reviews_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/reviews/search", get(reviews_search))
        .route("/gateway/v1/orbits/reviews/search", get(reviews_search))
        .route("/v1/orbits/reviews/mine", get(reviews_mine))
        .route("/gateway/v1/orbits/reviews/mine", get(reviews_mine))
        .route("/v1/orbits/reviews", get(reviews_item).post(reviews_post).patch(reviews_change))
        .route("/gateway/v1/orbits/reviews", get(reviews_item).post(reviews_post).patch(reviews_change))
        .route("/v1/orbits/reviews/{id}/report", post(reviews_report))
        .route("/gateway/v1/orbits/reviews/{id}/report", post(reviews_report))
}

#[derive(Deserialize)]
struct ReviewsSearch {
    #[serde(default)]
    q: String,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
}

async fn reviews_search(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<ReviewsSearch>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_SEARCH)).await?;
    let found = o.reviews.search(user.id, &q.q, q.kind.as_deref(), q.limit).await?;
    Ok(Json(json!({"reviews": found})))
}

#[derive(Deserialize)]
struct ReviewsItem {
    item: String,
}

async fn reviews_item(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<ReviewsItem>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_READ)).await?;
    let (item, reviews) = o.reviews.item(user.id, &q.item).await?;
    Ok(Json(json!({"item": item, "reviews": reviews})))
}

async fn reviews_mine(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_MINE)).await?;
    let mine = o.reviews.mine(user.id).await?;
    Ok(Json(json!({"reviews": mine})))
}

#[derive(Deserialize)]
struct ReviewsPost {
    #[serde(flatten)]
    review: tara_reviews::NewReview,
    #[serde(default)]
    once: Option<String>,
}

async fn reviews_post(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<ReviewsPost>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_CREATE)).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let (id, status) = o.reviews.post(user.id, input.review, &once).await?;
    Ok(Json(json!({"id": id.to_string(), "status": status})))
}

async fn reviews_change(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<tara_reviews::ReviewChange>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_UPDATE)).await?;
    let (a, b) = o.reviews.change(user.id, input).await?;
    Ok(Json(json!({"ok": true, "detail": [a, b]})))
}

#[derive(Deserialize)]
struct ReviewsReport {
    #[serde(default)]
    reason: String,
}

async fn reviews_report(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<ReviewsReport>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_REVIEWS_REPORT)).await?;
    o.reviews.report(user.id, id, &input.reason).await?;
    Ok(Json(json!({"ok": true})))
}

// ---------- leaderboard ----------

fn leaderboard_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/leaderboard", get(leaderboard_read).post(leaderboard_name))
        .route("/gateway/v1/orbits/leaderboard", get(leaderboard_read).post(leaderboard_name))
}

#[derive(Deserialize)]
struct LeaderboardQuery {
    #[serde(default)]
    board: Option<String>,
    #[serde(default)]
    period: Option<String>,
}

async fn leaderboard_read(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<LeaderboardQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_LEADERBOARD_READ)).await?;
    let board = o
        .leaderboard
        .read(user.id, q.board.as_deref().unwrap_or("messages"), q.period.as_deref().unwrap_or("week"))
        .await?;
    Ok(Json(json!({"board": board})))
}

#[derive(Deserialize)]
struct LeaderboardName {
    shown: bool,
}

async fn leaderboard_name(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<LeaderboardName>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_LEADERBOARD_UPDATE)).await?;
    o.leaderboard.show_name(user.id, input.shown).await?;
    Ok(Json(json!({"ok": true})))
}

// ---------- messages: threads, reading, sending ----------

fn messages_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/messages", get(messages_list).post(messages_start))
        .route("/gateway/v1/orbits/messages", get(messages_list).post(messages_start))
        .route("/v1/orbits/messages/unread", get(messages_unread))
        .route("/gateway/v1/orbits/messages/unread", get(messages_unread))
        .route("/v1/orbits/messages/{thread}", get(messages_read))
        .route("/gateway/v1/orbits/messages/{thread}", get(messages_read))
        .route("/v1/orbits/messages/{thread}/reply", post(messages_reply))
        .route("/gateway/v1/orbits/messages/{thread}/reply", post(messages_reply))
        .route("/v1/orbits/messages/{thread}/read", post(messages_mark_read))
        .route("/gateway/v1/orbits/messages/{thread}/read", post(messages_mark_read))
        .route("/v1/orbits/messages/{thread}/act", post(messages_act))
        .route("/gateway/v1/orbits/messages/{thread}/act", post(messages_act))
        .route("/v1/orbits/messages/{thread}/report", post(messages_report))
        .route("/gateway/v1/orbits/messages/{thread}/report", post(messages_report))
}

#[derive(Deserialize)]
struct MessagesQuery {
    #[serde(default)]
    folder: Option<String>,
}

async fn messages_list(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<MessagesQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_LIST)).await?;
    let folder = match q.folder.as_deref() {
        Some("requests") => tara_messages::Folder::Requests,
        Some("archived") => tara_messages::Folder::Archived,
        _ => tara_messages::Folder::Inbox,
    };
    let threads = o.messages.list(user.id, folder).await?;
    Ok(Json(json!({"threads": threads})))
}

async fn messages_unread(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_LIST)).await?;
    let unread = o.messages.unread(user.id).await?;
    Ok(Json(unread))
}

#[derive(Deserialize)]
struct MessagesRead {
    #[serde(default)]
    before: Option<i64>,
}

async fn messages_read(State(o): State<Orbit>, headers: HeaderMap, Path(thread): Path<Uuid>, Query(q): Query<MessagesRead>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_READ)).await?;
    let view = o.messages.read(user.id, thread, q.before).await?;
    Ok(Json(view))
}

#[derive(Deserialize)]
struct MessagesStart {
    to: Vec<String>,
    subject: String,
    body: String,
    #[serde(default)]
    once: Option<String>,
}

async fn messages_start(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<MessagesStart>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_SEND)).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let (thread, _) = o.messages.start(user.id, &input.to, &input.subject, &input.body, &once).await?;
    Ok(Json(json!({"id": thread.to_string()})))
}

#[derive(Deserialize)]
struct MessagesReply {
    body: String,
    #[serde(default)]
    once: Option<String>,
}

async fn messages_reply(State(o): State<Orbit>, headers: HeaderMap, Path(thread): Path<Uuid>, Json(input): Json<MessagesReply>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_SEND)).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let (id, _) = o.messages.reply(user.id, thread, &input.body, &once).await?;
    Ok(Json(json!({"id": id.to_string()})))
}

async fn messages_mark_read(State(o): State<Orbit>, headers: HeaderMap, Path(thread): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_UPDATE)).await?;
    o.messages.mark_read(user.id, thread).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct MessagesAct {
    act: tara_messages::Act,
}

async fn messages_act(State(o): State<Orbit>, headers: HeaderMap, Path(thread): Path<Uuid>, Json(input): Json<MessagesAct>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_UPDATE)).await?;
    o.messages.act(user.id, thread, input.act).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct MessagesReport {
    reason: String,
    #[serde(default)]
    block: bool,
}

async fn messages_report(State(o): State<Orbit>, headers: HeaderMap, Path(thread): Path<Uuid>, Json(input): Json<MessagesReport>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MESSAGES_REPORT)).await?;
    o.messages.report(user.id, thread, &input.reason, input.block).await?;
    Ok(Json(json!({"ok": true})))
}

// ---------- artifacts: list, read, revert ----------

fn artifacts_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/artifacts", get(artifacts_list))
        .route("/gateway/v1/orbits/artifacts", get(artifacts_list))
        .route("/v1/orbits/artifacts/{id}", get(artifacts_read))
        .route("/gateway/v1/orbits/artifacts/{id}", get(artifacts_read))
        .route("/v1/orbits/artifacts/{id}/revert", post(artifacts_revert))
        .route("/gateway/v1/orbits/artifacts/{id}/revert", post(artifacts_revert))
}

#[derive(Deserialize)]
struct ArtifactsQuery {
    #[serde(default)]
    archived: Option<u8>,
}

async fn artifacts_list(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<ArtifactsQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_LIST)).await?;
    let found = tara_artifacts::data::list(&o.db, user.id, q.archived == Some(1)).await?;
    Ok(Json(json!({"artifacts": found})))
}

#[derive(Deserialize)]
struct ArtifactsRead {
    #[serde(default)]
    v: Option<i32>,
}

async fn artifacts_read(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Query(q): Query<ArtifactsRead>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_READ)).await?;
    let artifact = tara_artifacts::data::read(&o.db, user.id, id, q.v).await?;
    Ok(Json(json!({"artifact": artifact})))
}

#[derive(Deserialize)]
struct ArtifactsRevert {
    revert_to: i32,
}

async fn artifacts_revert(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<ArtifactsRevert>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_ARTIFACTS_REVERT)).await?;
    let saved = tara_artifacts::data::revert(&o.db, user.id, id, input.revert_to).await?;
    Ok(Json(json!({"artifact": saved})))
}

// ---------- gather: queue, meetings, opens, join ----------

fn gather_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/gather/queue", get(gather_state).post(gather_meet))
        .route("/gateway/v1/orbits/gather/queue", get(gather_state).post(gather_meet))
        .route("/v1/orbits/gather/queue/leave", post(gather_leave))
        .route("/gateway/v1/orbits/gather/queue/leave", post(gather_leave))
        .route("/v1/orbits/gather/meetings", get(gather_meetings))
        .route("/gateway/v1/orbits/gather/meetings", get(gather_meetings))
        .route("/v1/orbits/gather/opens", get(gather_opens))
        .route("/gateway/v1/orbits/gather/opens", get(gather_opens))
        .route("/v1/orbits/gather/join", post(gather_join))
        .route("/gateway/v1/orbits/gather/join", post(gather_join))
}

async fn gather_state(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_QUEUE)).await?;
    let state = o.gather.state(user.id).await?;
    Ok(Json(json!({"queue": state})))
}

#[derive(Deserialize)]
struct GatherMeet {
    #[serde(default)]
    topic: String,
    #[serde(default)]
    languages: Vec<String>,
}

async fn gather_meet(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<GatherMeet>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_QUEUE)).await?;
    let state = o.gather.meet(user.id, &input.topic, &input.languages).await?;
    Ok(Json(json!({"queue": state})))
}

async fn gather_leave(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_QUEUE)).await?;
    let state = o.gather.leave(user.id).await?;
    Ok(Json(json!({"queue": state})))
}

async fn gather_meetings(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_MEETINGS)).await?;
    let meetings = o.gather.meetings(user.id).await?;
    Ok(Json(json!({"meetings": meetings})))
}

async fn gather_opens(State(o): State<Orbit>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_OPENS)).await?;
    let opens = o.gather.opens(user.id).await?;
    Ok(Json(json!({"opens": opens})))
}

#[derive(Deserialize)]
struct GatherJoin {
    code: String,
}

async fn gather_join(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<GatherJoin>) -> Result<Json<Value>> {
    let user = o.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_GATHER_JOIN)).await?;
    let pass = o.gather.join(user.id, &input.code).await?;
    Ok(Json(json!({"pass": pass})))
}

// ---------- code: projects on their own machines ----------

fn code_routes() -> Router<Orbit> {
    Router::new()
        .route("/v1/orbits/code", get(code_list).post(code_create))
        .route("/gateway/v1/orbits/code", get(code_list).post(code_create))
        .route("/v1/orbits/code/{id}", get(code_get))
        .route("/gateway/v1/orbits/code/{id}", get(code_get))
        .route("/v1/orbits/code/{id}/open", post(code_open))
        .route("/gateway/v1/orbits/code/{id}/open", post(code_open))
        .route("/v1/orbits/code/{id}/save", post(code_save))
        .route("/gateway/v1/orbits/code/{id}/save", post(code_save))
        .route("/v1/orbits/code/{id}/close", post(code_close))
        .route("/gateway/v1/orbits/code/{id}/close", post(code_close))
        .route("/v1/orbits/code/{id}/archive", post(code_archive))
        .route("/gateway/v1/orbits/code/{id}/archive", post(code_archive))
}

#[derive(Deserialize)]
struct CodeQuery {
    #[serde(default)]
    archived: Option<u8>,
}

async fn code_list(State(o): State<Orbit>, headers: HeaderMap, Query(q): Query<CodeQuery>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_LIST).await?;
    let projects = o.code.list(user.id, q.archived == Some(1)).await?;
    Ok(Json(json!({"projects": projects})))
}

async fn code_get(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_READ).await?;
    let project = o.code.get(user.id, id).await?;
    Ok(Json(json!({"project": project})))
}

#[derive(Deserialize)]
struct CodeCreate {
    name: String,
    size: String,
    home: String,
    #[serde(default)]
    repo: Option<String>,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    once: Option<String>,
}

async fn code_create(State(o): State<Orbit>, headers: HeaderMap, Json(input): Json<CodeCreate>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_CREATE).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let project = o
        .code
        .create(
            user.id,
            tara_code::New {
                name: &input.name,
                size: &input.size,
                home: &input.home,
                repo: input.repo.as_deref(),
                branch: input.branch.as_deref(),
            },
            &once,
        )
        .await?;
    Ok(Json(json!({"project": project})))
}

#[derive(Deserialize)]
struct CodeOpen {
    #[serde(default)]
    minutes: Option<i64>,
    #[serde(default)]
    once: Option<String>,
}

async fn code_open(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<CodeOpen>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_OPEN).await?;
    let once = input.once.unwrap_or_else(|| Uuid::new_v4().to_string());
    let project = o.code.open(user.id, id, input.minutes, &once).await?;
    Ok(Json(json!({"project": project})))
}

#[derive(Deserialize)]
struct CodeSave {
    #[serde(default)]
    message: Option<String>,
}

async fn code_save(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<CodeSave>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_WRITE).await?;
    let project = o.code.save(user.id, id, input.message.as_deref()).await?;
    Ok(Json(json!({"project": project})))
}

async fn code_close(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_CLOSE).await?;
    let project = o.code.close(user.id, id).await?;
    Ok(Json(json!({"project": project})))
}

#[derive(Deserialize)]
struct CodeArchive {
    archived: bool,
}

async fn code_archive(State(o): State<Orbit>, headers: HeaderMap, Path(id): Path<Uuid>, Json(input): Json<CodeArchive>) -> Result<Json<Value>> {
    let user = o.auth.gateway_paid(&headers, tara_auth::SCOPE_ORBITS_CODE_CLOSE).await?;
    let project = o.code.archive(user.id, id, input.archived).await?;
    Ok(Json(json!({"project": project})))
}
