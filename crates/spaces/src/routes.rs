//! `/v1/spaces`. Looking is open to whoever the door lets in, signed in or not. Everything that changes
//! something needs a session, a Taraspace key, or a Gateway key holding `orbits.spaces` (or no scopes).
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    Spaces,
    data::{self, File, Space, Viewer},
    media, preview,
    rules::{self, MAX_DELETE, MAX_FILE, Standing},
    storage,
};

/// How long a file address in a list keeps working, at least; at most twice that. Addresses made in the same ten minutes
/// are the same, so a browser that has a picture does not fetch it again.
const ADDRESS_SECONDS: u64 = 600;

pub fn router(spaces: Spaces) -> Router {
    Router::new()
        .route("/v1/spaces", get(list).post(create))
        .route("/v1/spaces/explore", get(explore))
        .route("/v1/spaces/{slug}", get(read).patch(change).delete(archive))
        .route("/v1/spaces/{slug}/restore", post(restore))
        .route("/v1/spaces/{slug}/members", get(members).post(invite))
        .route("/v1/spaces/{slug}/members/{member}", delete(uninvite))
        .route("/v1/spaces/{slug}/files", get(files).post(upload))
        .route("/v1/spaces/{slug}/files/delete", post(remove_many))
        .route("/v1/spaces/{slug}/files/{file}", get(content).patch(set_state).delete(remove))
        .route("/v1/spaces/{slug}/files/{file}/about", get(about))
        .route("/v1/spaces/{slug}/files/{file}/report", post(report))
        // Uploads read their own body, with their own limit, only after the uploader is allowed.
        .layer(DefaultBodyLimit::max(16 * 1024))
        .with_state(spaces)
}

struct Person {
    id: Option<Uuid>,
    email: Option<String>,
}

impl Person {
    fn viewer(&self, link: Option<Uuid>) -> Viewer<'_> {
        Viewer {
            id: self.id,
            email: self.email.as_deref(),
            link,
        }
    }
}

impl Spaces {
    async fn person(&self, id: Uuid) -> Result<Person> {
        let row = sqlx::query("SELECT lower(email) AS email, email_verified FROM public.\"user\" WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.db)
            .await?;
        let email = row.filter(|row| row.get::<bool, _>("email_verified")).map(|row| row.get("email"));
        Ok(Person { id: Some(id), email })
    }

    async fn signed_in(&self, headers: &HeaderMap) -> Result<(Uuid, Person)> {
        let user = self.auth.gateway_scoped(headers, Some(tara_auth::SCOPE_ORBITS_SPACES)).await?;
        Ok((user.id, self.person(user.id).await?))
    }

    /// Nobody in particular when no credential is sent; a bad one is still refused.
    async fn anyone(&self, headers: &HeaderMap) -> Result<Person> {
        if headers.contains_key(header::AUTHORIZATION) || headers.contains_key("x-api-key") {
            Ok(self.signed_in(headers).await?.1)
        } else {
            Ok(Person { id: None, email: None })
        }
    }

    async fn owned(&self, headers: &HeaderMap, slug: &str) -> Result<(Uuid, Space)> {
        let user = self.auth.gateway_scoped(headers, Some(tara_auth::SCOPE_ORBITS_SPACES)).await?;
        Ok((user.id, data::owned(&self.db, slug, user.id).await?))
    }

    /// A file's address for one viewer. It carries who they are, not a right: the door and the file are checked
    /// again when it is used.
    fn address(&self, space: &Space, file: &File, viewer: Option<Uuid>, link: bool) -> String {
        let expires = (now() / ADDRESS_SECONDS + 2) * ADDRESS_SECONDS;
        let viewer = viewer.unwrap_or(Uuid::nil()).simple();
        let key = if link { space.link_key.to_string() } else { String::new() };
        let signature = storage::hex(&storage::sign(&self.secret, &format!("{}|{expires}|{viewer}|{key}", file.id)));
        format!(
            "/v1/spaces/{}/files/{}?t={expires}.{viewer}.{}.{signature}",
            space.slug,
            file.id,
            u8::from(link)
        )
    }

    /// The viewer an address was made for, if it is genuine and still fresh.
    fn addressed(&self, space: &Space, file: Uuid, token: &str) -> Option<(Option<Uuid>, bool)> {
        let mut parts = token.split('.');
        let (expires, viewer, link, signature) = (parts.next()?, parts.next()?, parts.next()? == "1", parts.next()?);
        let viewer = Uuid::parse_str(viewer).ok()?;
        if expires.parse::<u64>().ok()? < now() {
            return None;
        }
        // A new share link ends the addresses made with the old one.
        let key = if link { space.link_key.to_string() } else { String::new() };
        let data = format!("{file}|{expires}|{}|{key}", viewer.simple());
        storage::signed(&self.secret, &data, signature).then(|| ((!viewer.is_nil()).then_some(viewer), link))
    }

    fn shown(&self, space: &Space, who: Standing, viewer: Option<Uuid>, file: &File) -> Value {
        let own = viewer == Some(file.uploader);
        let mut shown = json!({
            "id": file.id,
            "name": file.name,
            "type": file.content_type,
            "size": file.size,
            "by": file.by,
            "mine": own,
            "created_at": file.created_at,
            "url": self.address(space, file, viewer, who.link),
        });
        // Straight from the bucket, for what is slow to pass through here. Only someone just let in to see the file gets
        // one; it then opens that file, for anyone who has it, until it ends (ten minutes at most).
        if ["image/", "video/", "audio/"].iter().any(|kind| file.content_type.starts_with(kind))
            && let Some(direct) = self.storage.direct(&file.key(space.id), served(&file.content_type))
        {
            shown["direct"] = json!(direct);
        }
        if who.owner || own {
            shown["state"] = json!(file.state);
            shown["seenBy"] = json!(file.audience);
        }
        if who.owner {
            shown["reports"] = json!(file.reports);
        }
        shown
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO).as_secs()
}

#[derive(Deserialize)]
struct ListQuery {
    archived: Option<u8>,
}

async fn list(State(app): State<Spaces>, headers: HeaderMap, Query(query): Query<ListQuery>) -> Result<Json<Value>> {
    let (id, person) = app.signed_in(&headers).await?;
    let spaces = data::mine(&app.db, id, query.archived == Some(1)).await?;
    let joined = data::joined(&app.db, person.viewer(None)).await?;
    Ok(Json(json!({ "spaces": spaces, "joined": joined, "storing": app.storing() })))
}

async fn explore(State(app): State<Spaces>) -> Result<Json<Value>> {
    Ok(Json(json!({ "spaces": data::explore(&app.db).await? })))
}

async fn create(State(app): State<Spaces>, headers: HeaderMap, Json(new): Json<data::New>) -> Result<(StatusCode, Json<Value>)> {
    let (id, _) = app.signed_in(&headers).await?;
    let space = data::create(&app.db, id, new, None).await?;
    tracing::info!(space = %space.id, account = %id, "space created");
    let who = Standing {
        signed_in: true,
        owner: true,
        ..Default::default()
    };
    Ok((StatusCode::CREATED, Json(data::view(&app.db, &space, who).await?)))
}

#[derive(Deserialize)]
struct LinkQuery {
    key: Option<Uuid>,
}

async fn read(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>, Query(query): Query<LinkQuery>) -> Result<Json<Value>> {
    let person = app.anyone(&headers).await?;
    let (space, who) = data::open(&app.db, &slug, person.viewer(query.key)).await?;
    Ok(Json(data::view(&app.db, &space, who).await?))
}

async fn change(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>, Json(input): Json<data::Change>) -> Result<Json<Value>> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_SPACES)).await?;
    let door = input.door.map(rules::Door::as_str);
    let space = data::update(&app.db, user.id, &slug, input).await?;
    tracing::info!(space = %space.id, account = %user.id, door, "space changed");
    let who = Standing {
        signed_in: true,
        owner: true,
        ..Default::default()
    };
    Ok(Json(data::view(&app.db, &space, who).await?))
}

async fn set_archived(app: Spaces, headers: HeaderMap, slug: String, archived: bool) -> Result<StatusCode> {
    let user = app.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_SPACES)).await?;
    let space = data::set_archived(&app.db, user.id, &slug, archived).await?;
    tracing::info!(space = %space.id, account = %user.id, archived, "space archived or restored");
    Ok(StatusCode::NO_CONTENT)
}

async fn archive(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>) -> Result<StatusCode> {
    set_archived(app, headers, slug, true).await
}

async fn restore(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>) -> Result<StatusCode> {
    set_archived(app, headers, slug, false).await
}

async fn members(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>) -> Result<Json<Value>> {
    let (_, space) = app.owned(&headers, &slug).await?;
    Ok(Json(json!({ "members": data::members(&app.db, &space).await? })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Invite {
    email: String,
    #[serde(default)]
    can_upload: bool,
}

async fn invite(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>, Json(input): Json<Invite>) -> Result<StatusCode> {
    let (id, space) = app.owned(&headers, &slug).await?;
    data::invite(&app.db, &space, &input.email, input.can_upload).await?;
    tracing::info!(space = %space.id, account = %id, can_upload = input.can_upload, "space member invited");
    Ok(StatusCode::NO_CONTENT)
}

async fn uninvite(State(app): State<Spaces>, headers: HeaderMap, Path((slug, member)): Path<(String, Uuid)>) -> Result<StatusCode> {
    let (id, space) = app.owned(&headers, &slug).await?;
    data::uninvite(&app.db, &space, member).await?;
    tracing::info!(space = %space.id, account = %id, "space member removed");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct FilesQuery {
    key: Option<Uuid>,
    before: Option<Uuid>,
}

async fn files(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>, Query(query): Query<FilesQuery>) -> Result<Json<Value>> {
    let person = app.anyone(&headers).await?;
    let (space, who) = data::open(&app.db, &slug, person.viewer(query.key)).await?;
    let (files, more) = data::files(&app.db, &space, who, person.id, query.before).await?;
    let files: Vec<Value> = files.iter().map(|file| app.shown(&space, who, person.id, file)).collect();
    Ok(Json(json!({ "files": files, "more": more })))
}

/// One file as a list shows it, with a fresh address. For whoever may see the file, signed in or not.
async fn about(State(app): State<Spaces>, headers: HeaderMap, Path((slug, id)): Path<(String, Uuid)>, Query(query): Query<LinkQuery>) -> Result<Json<Value>> {
    let person = app.anyone(&headers).await?;
    let (space, who) = data::open(&app.db, &slug, person.viewer(query.key)).await?;
    let file = data::file(&app.db, &space, id).await?;
    if !file.visible_to(who, person.id) {
        return Err(data::no_file());
    }
    Ok(Json(app.shown(&space, who, person.id, &file)))
}

#[derive(Deserialize)]
struct UploadQuery {
    name: String,
    key: Option<Uuid>,
}

async fn upload(
    State(app): State<Spaces>,
    Path(slug): Path<String>,
    Query(query): Query<UploadQuery>,
    headers: HeaderMap,
    body: Body,
) -> Result<(StatusCode, Json<Value>)> {
    let (id, person) = app.signed_in(&headers).await?;
    let (space, who) = data::open(&app.db, &slug, person.viewer(query.key)).await?;
    if space.archived || !rules::may_upload(space.door, &space.uploads_from, who) {
        return Err(Error(StatusCode::FORBIDDEN, "You cannot upload to this Space".into()));
    }
    let _slot = app.uploads.acquire().await.map_err(|_| bad("Try again"))?;
    let body = tokio::time::timeout(Duration::from_secs(120), to_bytes(body, MAX_FILE))
        .await
        .map_err(|_| bad("The upload was too slow"))?
        .map_err(|_| bad("A file is at most 20 MB"))?;
    let file = app.add_file(&space, who, id, &query.name, &body, None).await?;
    tracing::info!(space = %space.id, file = %file.id, account = %id, size = file.size, state = file.state, "space file added");
    Ok((StatusCode::CREATED, Json(app.shown(&space, who, Some(id), &file))))
}

#[derive(Deserialize)]
struct ContentQuery {
    key: Option<Uuid>,
    t: Option<String>,
    /// `1`: a small picture of a photo, for a list. Anything without one is sent as it is.
    small: Option<u8>,
}

/// In this person's own browser only, and no longer than an address is good for.
const KEPT: &str = "private, max-age=600";

/// What a `Range` header asks of a file: its first and last byte.
#[derive(Debug, PartialEq)]
enum Part {
    /// No range, or one we do not read (several at once, other units): the whole file is a right answer to those.
    Whole,
    Bytes(u64, u64),
    /// Past the end.
    Outside,
}

/// The most a player is given in one answer, however much it asks for; it asks again for what follows. A video that is
/// paused, or watched on a slow line, then never leaves a half-read download open at the storage behind us.
const PART: u64 = 2 * 1024 * 1024;

fn part(range: Option<&str>, size: u64) -> Part {
    match asked(range, size) {
        Part::Bytes(first, last) => Part::Bytes(first, last.min(first + PART - 1)),
        other => other,
    }
}

fn asked(range: Option<&str>, size: u64) -> Part {
    let digits = |text: &str| text.bytes().all(|b| b.is_ascii_digit()).then(|| text.parse::<u64>().unwrap_or(u64::MAX));
    let Some((first, last)) = range.and_then(|range| range.strip_prefix("bytes=")).and_then(|range| range.split_once('-')) else {
        return Part::Whole;
    };
    match (first.is_empty(), last.is_empty(), digits(first), digits(last)) {
        // The last so many bytes.
        (true, false, _, Some(count)) if count > 0 && size > 0 => Part::Bytes(size.saturating_sub(count), size - 1),
        (true, false, _, Some(_)) => Part::Outside,
        (false, true, Some(first), _) if first < size => Part::Bytes(first, size - 1),
        (false, false, Some(first), Some(last)) if last < first => Part::Whole,
        (false, false, Some(first), Some(last)) if first < size => Part::Bytes(first, last.min(size - 1)),
        (false, _, Some(_), Some(_)) => Part::Outside,
        _ => Part::Whole,
    }
}

/// A file, or the part of it a player asks for, so sound and video start and jump without all of it.
async fn content(State(app): State<Spaces>, headers: HeaderMap, Path((slug, id)): Path<(String, Uuid)>, Query(query): Query<ContentQuery>) -> Result<Response> {
    let (person, link) = match &query.t {
        Some(token) => {
            // A missing Space and a bad token answer alike.
            let (space, _) = data::find(&app.db, &slug, Viewer::default()).await.map_err(|_| data::no_file())?;
            let (viewer, link) = app.addressed(&space, id, token).ok_or_else(data::no_file)?;
            let person = match viewer {
                Some(viewer) => app.person(viewer).await?,
                None => Person { id: None, email: None },
            };
            (person, link.then_some(space.link_key))
        }
        None => (app.anyone(&headers).await?, query.key),
    };
    let (space, who) = data::open(&app.db, &slug, person.viewer(link)).await?;
    let file = data::file(&app.db, &space, id).await?;
    if !file.visible_to(who, person.id) {
        return Err(data::no_file());
    }
    if query.small == Some(1)
        && let Some(small) = app.preview(space.id, &file).await
    {
        let headers = [
            (header::CONTENT_TYPE, preview::kind(&small)),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::CACHE_CONTROL, KEPT),
        ];
        return Ok((headers, small).into_response());
    }
    // The bytes behind an id never change, so the id says which version this is.
    let tag = format!("\"{}\"", file.id);
    let sent = |name| headers.get(name).and_then(|value| value.to_str().ok());
    let size = u64::try_from(file.size).unwrap_or(0);
    let wanted = match sent(header::IF_RANGE) {
        Some(other) if other != tag => Part::Whole,
        _ => part(sent(header::RANGE), size),
    };
    let (status, length, range, bytes) = match wanted {
        Part::Whole => (StatusCode::OK, size, None, None),
        Part::Bytes(first, last) => (
            StatusCode::PARTIAL_CONTENT,
            last - first + 1,
            Some(format!("bytes {first}-{last}/{size}")),
            Some((first, last)),
        ),
        Part::Outside => return Ok((StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{size}"))]).into_response()),
    };
    let body = app.storage.open(&file.key(space.id), bytes).await?;
    let mut response = (
        status,
        [
            // Text of any sort is shown as plain text, so nothing in it ever runs.
            (header::CONTENT_TYPE, served(&file.content_type).to_owned()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox".to_owned()),
            (header::REFERRER_POLICY, "no-referrer".to_owned()),
            (header::CONTENT_DISPOSITION, disposition(&file)),
            (header::ACCEPT_RANGES, "bytes".to_owned()),
            (header::ETAG, tag),
            (header::CONTENT_LENGTH, length.to_string()),
        ],
        body,
    )
        .into_response();
    // Pictures only: a player that has read half of an address can hold it in the browser's cache and make others wait.
    if file.content_type.starts_with("image/") {
        response.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static(KEPT));
    }
    if let Some(range) = range.and_then(|range| range.parse().ok()) {
        response.headers_mut().insert(header::CONTENT_RANGE, range);
    }
    Ok(response)
}

/// What a file is sent as.
fn served(kind: &str) -> &str {
    match kind {
        kind if kind.starts_with("text/") => "text/plain; charset=utf-8",
        // Browsers that can play a MOV do, but some refuse its own name.
        "video/quicktime" => "video/mp4",
        kind => kind,
    }
}

/// Pictures and text open in place; anything else is saved.
fn disposition(file: &File) -> String {
    let how = if matches!(file.content_type.as_str(), "application/pdf" | media::OTHER) {
        "attachment"
    } else {
        "inline"
    };
    let name: String = file
        .name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    format!("{how}; filename*=UTF-8''{name}")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewState {
    state: String,
}

async fn set_state(State(app): State<Spaces>, headers: HeaderMap, Path((slug, id)): Path<(String, Uuid)>, Json(input): Json<NewState>) -> Result<StatusCode> {
    let (account, space) = app.owned(&headers, &slug).await?;
    let who = Standing {
        signed_in: true,
        owner: true,
        ..Default::default()
    };
    data::set_state(&app.db, &space, who, id, &input.state).await?;
    tracing::info!(space = %space.id, file = %id, %account, state = input.state, "space file changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(State(app): State<Spaces>, headers: HeaderMap, Path((slug, id)): Path<(String, Uuid)>) -> Result<StatusCode> {
    let (account, person) = app.signed_in(&headers).await?;
    let (space, _) = data::find(&app.db, &slug, person.viewer(None)).await.map_err(|_| data::no_file())?;
    if !app.erase(&space, &[id], account).await?.is_empty() {
        return Err(Error(StatusCode::BAD_GATEWAY, "The file could not be deleted. Try again shortly.".into()));
    }
    tracing::info!(space = %space.id, file = %id, %account, "space file deleted");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Many {
    ids: Vec<Uuid>,
}

/// The same people as `remove`: the owner any file, an uploader their own. One that is not theirs refuses them all.
async fn remove_many(State(app): State<Spaces>, headers: HeaderMap, Path(slug): Path<String>, Json(input): Json<Many>) -> Result<Json<Value>> {
    let (account, person) = app.signed_in(&headers).await?;
    let (space, _) = data::find(&app.db, &slug, person.viewer(None)).await.map_err(|_| data::no_file())?;
    if input.ids.is_empty() || input.ids.len() > MAX_DELETE {
        return Err(bad("Delete between 1 and 100 files at a time"));
    }
    let failed = app.erase(&space, &input.ids, account).await?;
    tracing::info!(space = %space.id, files = input.ids.len(), failed = failed.len(), %account, "space files deleted");
    Ok(Json(json!({ "failed": failed })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    reason: String,
}

async fn report(
    State(app): State<Spaces>,
    Path((slug, id)): Path<(String, Uuid)>,
    Query(query): Query<LinkQuery>,
    headers: HeaderMap,
    Json(input): Json<Report>,
) -> Result<StatusCode> {
    let (account, person) = app.signed_in(&headers).await?;
    let (space, who) = data::open(&app.db, &slug, person.viewer(query.key)).await?;
    if !data::file(&app.db, &space, id).await?.visible_to(who, Some(account)) {
        return Err(data::no_file());
    }
    data::report(&app.db, id, account, &input.reason).await?;
    tracing::warn!(space = %space.id, file = %id, %account, "space file reported");
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::{PART, Part::*, part};

    #[test]
    fn a_range_is_read_or_the_whole_file_is_sent() {
        for (range, expected) in [
            (None, Whole),
            (Some("bytes=0-1"), Bytes(0, 1)),
            (Some("bytes=0-"), Bytes(0, 99)),
            (Some("bytes=90-"), Bytes(90, 99)),
            (Some("bytes=90-500"), Bytes(90, 99)),
            (Some("bytes=-10"), Bytes(90, 99)),
            (Some("bytes=-500"), Bytes(0, 99)),
            (Some("bytes=99-99"), Bytes(99, 99)),
            (Some("bytes=100-"), Outside),
            (Some("bytes=100-200"), Outside),
            (Some("bytes=-0"), Outside),
            (Some("bytes=99999999999999999999999-"), Outside),
            // Not ranges we read.
            (Some("bytes=5-2"), Whole),
            (Some("bytes=0-1,5-6"), Whole),
            (Some("bytes=-"), Whole),
            (Some("bytes=+1-2"), Whole),
            (Some("items=0-1"), Whole),
            (Some("nonsense"), Whole),
        ] {
            assert_eq!(part(range, 100), expected, "{range:?}");
        }
        // Never more than one part at a time, wherever it starts; the last is what is left.
        assert_eq!(part(Some("bytes=0-"), 5 * PART), Bytes(0, PART - 1));
        assert_eq!(part(Some("bytes=100-99999999"), 5 * PART), Bytes(100, PART + 99));
        assert_eq!(part(Some("bytes=10485700-"), 5 * PART), Bytes(10_485_700, 5 * PART - 1));
        assert_eq!(part(None, 5 * PART), Whole);
        assert_eq!(part(Some("bytes=0-"), 0), Outside);
        assert_eq!(part(Some("bytes=-5"), 0), Outside);
    }
}
