//! Who may not: each door, uploads, files and their addresses, through the real routes. Files go to a folder.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_scoped_key, encode};
use tara_spaces::{Spaces, Storage, router};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

struct World {
    db: PgPool,
    auth: Auth,
    spaces: Spaces,
    app: Router,
    folder: std::path::PathBuf,
}

async fn world() -> Option<World> {
    let db = tara_db::testing::pool().await?;
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let folder = std::env::temp_dir().join(format!("tara-spaces-{}", Uuid::new_v4()));
    let spaces = Spaces::new(db.clone(), auth.clone(), Storage::Folder(folder.clone()), b"file addresses");
    let app = router(spaces.clone());
    Some(World { db, auth, spaces, app, folder })
}

struct Who {
    id: Uuid,
    token: String,
    email: String,
}

async fn sign_in(db: &PgPool, verified: bool) -> Who {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    let email = format!("{user}@test.local");
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'Mya Test', $2, $3)")
        .bind(user)
        .bind(&email)
        .bind(verified)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": 4_000_000_000_u64});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    Who {
        id: user,
        token: encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap(),
        email,
    }
}

impl World {
    async fn send(&self, who: Option<&Who>, method: &str, path: &str, kind: &str, body: Vec<u8>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let mut builder = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, kind);
        if let Some(who) = who {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {}", who.token));
        }
        let response = self.app.clone().oneshot(builder.body(Body::from(body)).unwrap()).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        (status, headers, to_bytes(response.into_body(), 1 << 22).await.unwrap().to_vec())
    }

    async fn call(&self, who: Option<&Who>, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let body = body.map(|body| body.to_string().into_bytes()).unwrap_or_default();
        let (status, _, bytes) = self.send(who, method, path, "application/json", body).await;
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn upload(&self, who: Option<&Who>, slug: &str, name: &str, content: &[u8]) -> (StatusCode, Value) {
        let (status, _, bytes) = self
            .send(
                who,
                "POST",
                &format!("/v1/spaces/{slug}/files?name={name}"),
                "application/octet-stream",
                content.to_vec(),
            )
            .await;
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn get(&self, who: Option<&Who>, path: &str) -> StatusCode {
        self.send(who, "GET", path, "application/json", Vec::new()).await.0
    }

    async fn space(&self, owner: &Who) -> String {
        let slug = format!("s-{}", Uuid::new_v4().simple());
        let (status, space) = self
            .call(Some(owner), "POST", "/v1/spaces", Some(json!({"name": "A wall", "slug": slug})))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{space}");
        assert_eq!(space["door"], "private");
        slug
    }

    async fn patch(&self, owner: &Who, slug: &str, change: Value) -> Value {
        let (status, space) = self.call(Some(owner), "PATCH", &format!("/v1/spaces/{slug}"), Some(change)).await;
        assert_eq!(status, StatusCode::OK, "{space}");
        space
    }

    async fn files(&self, who: Option<&Who>, slug: &str) -> Vec<Value> {
        let (status, body) = self.call(who, "GET", &format!("/v1/spaces/{slug}/files"), None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["files"].as_array().unwrap().clone()
    }
}

#[tokio::test]
async fn each_door_lets_in_only_its_own() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let invited = sign_in(&world.db, true).await;
    let unverified = sign_in(&world.db, false).await;
    let stranger = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let path = format!("/v1/spaces/{slug}");
    let members = format!("{path}/members");
    for email in [&invited.email, &unverified.email] {
        let (status, _) = world.call(Some(&owner), "POST", &members, Some(json!({"email": email}))).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let everyone = [None, Some(&invited), Some(&unverified), Some(&stranger)];
    for who in everyone {
        assert_eq!(world.get(who, &path).await, StatusCode::NOT_FOUND);
        assert_eq!(world.get(who, &format!("{path}/files")).await, StatusCode::NOT_FOUND);
    }

    world.patch(&owner, &slug, json!({"door": "members"})).await;
    assert_eq!(world.get(Some(&invited), &path).await, StatusCode::OK);
    // An address nobody proved they own does not make a member.
    for who in [None, Some(&unverified), Some(&stranger)] {
        assert_eq!(world.get(who, &path).await, StatusCode::NOT_FOUND);
    }

    let space = world.patch(&owner, &slug, json!({"door": "link"})).await;
    let key = space["settings"]["linkKey"].as_str().unwrap().to_owned();
    assert_eq!(world.get(None, &path).await, StatusCode::NOT_FOUND);
    assert_eq!(world.get(None, &format!("{path}?key={}", Uuid::new_v4())).await, StatusCode::NOT_FOUND);
    assert_eq!(world.get(None, &format!("{path}?key={key}")).await, StatusCode::OK);
    world.patch(&owner, &slug, json!({"newLink": true})).await;
    assert_eq!(world.get(None, &format!("{path}?key={key}")).await, StatusCode::NOT_FOUND);

    world.patch(&owner, &slug, json!({"door": "public"})).await;
    let (status, seen) = world.call(None, "GET", &path, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!((&seen["owner"], &seen["role"]), (&json!("Mya"), &json!("visitor")));
    assert!(seen.get("settings").is_none() && seen.get("storage").is_none());
    let (_, listed) = world.call(None, "GET", "/v1/spaces/explore", None).await;
    assert!(listed["spaces"].as_array().unwrap().iter().any(|space| space["slug"] == slug.as_str()));

    // Entering is not managing.
    for who in [Some(&invited), Some(&stranger)] {
        for (method, path, body) in [
            ("PATCH", path.clone(), Some(json!({"door": "private"}))),
            ("DELETE", path.clone(), None),
            ("POST", format!("{path}/restore"), None),
            ("GET", members.clone(), None),
            ("POST", members.clone(), Some(json!({"email": "x@y.zz", "canUpload": true}))),
        ] {
            assert_eq!(world.call(who, method, &path, body).await.0, StatusCode::NOT_FOUND, "{method} {path}");
        }
    }
    assert_eq!(
        world.call(None, "PATCH", &path, Some(json!({"door": "private"}))).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        world.call(None, "POST", "/v1/spaces", Some(json!({"name": "x"}))).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(world.get(None, "/v1/spaces").await, StatusCode::UNAUTHORIZED);

    // A Gateway key whose scopes leave Spaces out is refused.
    let key = add_scoped_key(&world.auth, owner.id, "k", "gateway", &["gateway.chat.create".into()], None, None)
        .await
        .unwrap()
        .key;
    let keyed = Who {
        id: owner.id,
        token: key,
        email: owner.email.clone(),
    };
    assert_eq!(world.get(Some(&keyed), "/v1/spaces").await, StatusCode::FORBIDDEN);

    // Archived: gone for everyone but the owner, and it comes back.
    assert_eq!(world.call(Some(&owner), "DELETE", &path, None).await.0, StatusCode::NO_CONTENT);
    assert_eq!(world.get(None, &path).await, StatusCode::NOT_FOUND);
    assert_eq!(world.get(Some(&owner), &path).await, StatusCode::OK);
    assert_eq!(
        world.call(Some(&owner), "POST", &format!("{path}/restore"), None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(world.get(None, &path).await, StatusCode::OK);
}

#[tokio::test]
async fn uploads_are_the_owners_choice() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let helper = sign_in(&world.db, true).await;
    let reader = sign_in(&world.db, true).await;
    let stranger = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let path = format!("/v1/spaces/{slug}");
    for (who, can_upload) in [(&helper, true), (&reader, false)] {
        let body = json!({"email": who.email, "canUpload": can_upload});
        assert_eq!(
            world.call(Some(&owner), "POST", &format!("{path}/members"), Some(body)).await.0,
            StatusCode::NO_CONTENT
        );
    }
    world.patch(&owner, &slug, json!({"door": "public"})).await;
    // Off until the owner turns it on.
    assert_eq!(world.upload(Some(&helper), &slug, "a.txt", b"hi").await.0, StatusCode::FORBIDDEN);
    world.patch(&owner, &slug, json!({"uploadsFrom": "invited"})).await;
    assert_eq!(world.upload(None, &slug, "a.txt", b"hi").await.0, StatusCode::UNAUTHORIZED);
    for who in [&reader, &stranger] {
        assert_eq!(world.upload(Some(who), &slug, "a.txt", b"hi").await.0, StatusCode::FORBIDDEN);
    }
    assert_eq!(world.upload(Some(&helper), &slug, "a.html", b"<script>").await.0, StatusCode::BAD_REQUEST);
    // The owner keeps a file of any kind there, and nobody else can see it, reach it or have it shown to them.
    let (status, any) = world.upload(Some(&owner), &slug, "work.zip", b"PK\x03\x04\0\0anything").await;
    assert_eq!((status, &any["state"]), (StatusCode::CREATED, &json!("hidden")), "{any}");
    let any = format!("{path}/files/{}", any["id"].as_str().unwrap());
    for who in [None, Some(&reader), Some(&helper), Some(&stranger)] {
        assert!(world.files(who, &slug).await.is_empty());
        assert_eq!(world.get(who, &any).await, StatusCode::NOT_FOUND);
    }
    let (status, headers, _) = world.send(Some(&owner), "GET", &any, "application/json", Vec::new()).await;
    assert_eq!(
        (status, headers["content-type"].to_str().unwrap()),
        (StatusCode::OK, "application/octet-stream")
    );
    assert!(headers["content-disposition"].to_str().unwrap().starts_with("attachment"));
    let shown = world.call(Some(&owner), "PATCH", &any, Some(json!({"state": "shown"}))).await;
    assert_eq!(shown.0, StatusCode::BAD_REQUEST);
    assert_eq!(world.call(Some(&owner), "DELETE", &any, None).await.0, StatusCode::NO_CONTENT);

    // By default only the owner sees a visitor's upload, and only after approving does it count as shown.
    let (status, file) = world.upload(Some(&helper), &slug, "a.txt", b"hello").await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    assert_eq!((&file["state"], &file["seenBy"]), (&json!("waiting"), &json!("owner")));
    let id = file["id"].as_str().unwrap().to_owned();
    let one = format!("{path}/files/{id}");
    assert_eq!(world.files(Some(&owner), &slug).await.len(), 1);
    assert_eq!(world.files(Some(&helper), &slug).await.len(), 1);
    for who in [None, Some(&reader), Some(&stranger)] {
        assert!(world.files(who, &slug).await.is_empty());
        assert_eq!(world.get(who, &one).await, StatusCode::NOT_FOUND);
    }
    assert_eq!(
        world.call(Some(&helper), "PATCH", &one, Some(json!({"state": "shown"}))).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        world.call(Some(&owner), "PATCH", &one, Some(json!({"state": "shown"}))).await.0,
        StatusCode::NO_CONTENT
    );
    // Approved is still the owner's eyes only, as the uploader was told.
    assert!(world.files(Some(&reader), &slug).await.is_empty());
    world.patch(&owner, &slug, json!({"uploadsSeenBy": "everyone"})).await;
    assert!(world.files(Some(&reader), &slug).await.is_empty(), "who sees a file is fixed when it is sent");

    let (_, open) = world.upload(Some(&helper), &slug, "b.txt", b"for all").await;
    let open_id = open["id"].as_str().unwrap().to_owned();
    let open_one = format!("{path}/files/{open_id}");
    assert!(world.files(None, &slug).await.is_empty());
    world.call(Some(&owner), "PATCH", &open_one, Some(json!({"state": "shown"}))).await;
    assert_eq!(world.files(None, &slug).await.len(), 1);

    // Anyone signed in may report; only the owner learns of it.
    let report = format!("{open_one}/report");
    assert_eq!(
        world.call(None, "POST", &report, Some(json!({"reason": "no"}))).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        world.call(Some(&stranger), "POST", &report, Some(json!({"reason": "no"}))).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        world
            .call(Some(&stranger), "POST", &format!("{one}/report"), Some(json!({"reason": "no"})))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(world.files(Some(&owner), &slug).await[0]["reports"], 1);
    assert!(world.files(None, &slug).await[0].get("reports").is_none());

    // Removing: the uploader or the owner, nobody else.
    for who in [&reader, &stranger] {
        assert_eq!(world.call(Some(who), "DELETE", &one, None).await.0, StatusCode::NOT_FOUND);
    }
    assert_eq!(world.call(Some(&helper), "DELETE", &one, None).await.0, StatusCode::NO_CONTENT);
    assert_eq!(
        world.get(Some(&owner), &one).await,
        StatusCode::NOT_FOUND,
        "what its uploader removed is theirs again"
    );
    assert_eq!(
        world.call(Some(&owner), "PATCH", &one, Some(json!({"state": "shown"}))).await.0,
        StatusCode::NOT_FOUND
    );
    // Still theirs to remove once the door has closed on them.
    world.patch(&owner, &slug, json!({"door": "private"})).await;
    assert_eq!(world.call(Some(&helper), "DELETE", &open_one, None).await.0, StatusCode::NO_CONTENT);

    // Limits.
    world.patch(&owner, &slug, json!({"door": "members", "uploadsLimitEach": 4})).await;
    assert_eq!(world.upload(Some(&helper), &slug, "c.txt", b"too long").await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn deleting_is_for_good_and_only_for_whoever_may() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let helper = sign_in(&world.db, true).await;
    let stranger = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let path = format!("/v1/spaces/{slug}");
    let many = format!("{path}/files/delete");
    let invited = json!({"email": helper.email, "canUpload": true});
    world.call(Some(&owner), "POST", &format!("{path}/members"), Some(invited)).await;
    world.patch(&owner, &slug, json!({"door": "members", "uploadsFrom": "invited"})).await;
    let mut ids = Vec::new();
    for (who, name) in [(&owner, "a.txt"), (&owner, "b.txt"), (&owner, "kept.txt"), (&helper, "c.txt")] {
        let (status, file) = world.upload(Some(who), &slug, name, b"hello").await;
        assert_eq!(status, StatusCode::CREATED, "{file}");
        ids.push(file["id"].as_str().unwrap().to_owned());
    }
    let button = |at: usize| json!({"kind": "file", "label": "Open", "fileId": ids[at]});
    world.patch(&owner, &slug, json!({"actions": [button(0), button(2)]})).await;
    let space: Uuid = sqlx::query_scalar("SELECT id FROM core.space WHERE slug = $1")
        .bind(&slug)
        .fetch_one(&world.db)
        .await
        .unwrap();
    let stored = |at: usize| world.folder.join(format!("spaces/{space}/{}", ids[at])).exists();
    assert!((0..4).all(stored));

    // One file that is not theirs refuses them all.
    let all = json!({"ids": [ids[0], ids[1], ids[3]]});
    assert_eq!(world.call(None, "POST", &many, Some(all.clone())).await.0, StatusCode::UNAUTHORIZED);
    for who in [&helper, &stranger] {
        assert_eq!(world.call(Some(who), "POST", &many, Some(all.clone())).await.0, StatusCode::NOT_FOUND);
    }
    for wrong in [json!({"ids": []}), json!({"ids": vec![Uuid::new_v4(); 101]})] {
        assert_eq!(world.call(Some(&owner), "POST", &many, Some(wrong)).await.0, StatusCode::BAD_REQUEST);
    }
    assert!((0..4).all(stored));
    assert_eq!(world.files(Some(&owner), &slug).await.len(), 4);

    // The owner deletes any, a visitor's too: the bytes, the button and the room they took are gone.
    let (status, body) = world.call(Some(&owner), "POST", &many, Some(all.clone())).await;
    assert_eq!((status, &body["failed"]), (StatusCode::OK, &json!([])));
    assert!(stored(2) && ![0, 1, 3].into_iter().any(stored));
    let left = world.files(Some(&owner), &slug).await;
    assert_eq!(left.iter().map(|file| file["id"].as_str().unwrap()).collect::<Vec<_>>(), [&ids[2]]);
    let (_, view) = world.call(Some(&owner), "GET", &path, None).await;
    assert_eq!((&view["storage"]["used"], &view["actions"]), (&json!(5), &json!([button(2)])));
    let kept: i64 = sqlx::query_scalar("SELECT sum(size)::bigint FROM core.space_file WHERE space_id = $1")
        .bind(space)
        .fetch_one(&world.db)
        .await
        .unwrap();
    assert_eq!(kept, 5);

    // It cannot be brought back, and asking again does no harm.
    let gone = format!("{path}/files/{}", ids[0]);
    assert_eq!(
        world.call(Some(&owner), "PATCH", &gone, Some(json!({"state": "shown"}))).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(world.get(Some(&owner), &gone).await, StatusCode::NOT_FOUND);
    assert_eq!(world.call(Some(&owner), "POST", &many, Some(all)).await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_file_address_is_only_good_for_its_viewer_and_while_they_may() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let friend = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let path = format!("/v1/spaces/{slug}");
    world
        .call(Some(&owner), "POST", &format!("{path}/members"), Some(json!({"email": friend.email})))
        .await;
    world.patch(&owner, &slug, json!({"door": "members"})).await;
    let (status, file) = world.upload(Some(&owner), &slug, "n.md", b"<b>hi</b>").await;
    assert_eq!(status, StatusCode::CREATED, "{file}");

    // The address works without a sign-in header, and what it serves cannot run.
    let url = world.files(Some(&friend), &slug).await[0]["url"].as_str().unwrap().to_owned();
    let (status, headers, body) = world.send(None, "GET", &url, "text/plain", Vec::new()).await;
    assert_eq!((status, body.as_slice()), (StatusCode::OK, &b"<b>hi</b>"[..]));
    assert_eq!(headers[header::CONTENT_TYPE], "text/plain; charset=utf-8");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert!(headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("sandbox"));

    let (bare, token) = url.split_once("?t=").unwrap();
    assert_eq!(world.get(None, bare).await, StatusCode::NOT_FOUND);
    let forged = token.replacen(&friend.id.simple().to_string(), &owner.id.simple().to_string(), 1);
    assert_eq!(world.get(None, &format!("{bare}?t={forged}")).await, StatusCode::NOT_FOUND);
    let later = format!("9{token}");
    assert_eq!(world.get(None, &format!("{bare}?t={later}")).await, StatusCode::NOT_FOUND);

    // Taking the invitation back ends the address too.
    let (_, members) = world.call(Some(&owner), "GET", &format!("{path}/members"), None).await;
    let member = members["members"][0]["id"].as_str().unwrap();
    world.call(Some(&owner), "DELETE", &format!("{path}/members/{member}"), None).await;
    assert_eq!(world.get(None, &url).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_player_gets_the_part_it_asks_for_and_a_fresh_address_if_it_may() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let stranger = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let (status, file) = world.upload(Some(&owner), &slug, "a.mp3", b"ID3\x04456789").await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    let url = file["url"].as_str().unwrap();
    let tag = format!("\"{}\"", file["id"].as_str().unwrap());

    let ask = async |path: &str, headers: &[(&str, &str)]| {
        let request = headers
            .iter()
            .fold(Request::builder().uri(path), |request, (name, value)| request.header(*name, *value));
        let response = world.app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        (status, headers, to_bytes(response.into_body(), 100).await.unwrap().to_vec())
    };
    let (status, headers, body) = ask(url, &[]).await;
    assert_eq!((status, body.as_slice()), (StatusCode::OK, &b"ID3\x04456789"[..]));
    assert_eq!(
        (&headers[header::ACCEPT_RANGES], &headers[header::ETAG]),
        (&"bytes".parse().unwrap(), &tag.parse().unwrap())
    );
    for (range, bytes, said) in [
        ("bytes=0-1", &b"ID"[..], "bytes 0-1/10"),
        ("bytes=7-", b"789", "bytes 7-9/10"),
        ("bytes=-2", b"89", "bytes 8-9/10"),
    ] {
        let (status, headers, body) = ask(url, &[("range", range)]).await;
        assert_eq!((status, body.as_slice()), (StatusCode::PARTIAL_CONTENT, bytes), "{range}");
        assert_eq!(headers[header::CONTENT_RANGE], said);
        assert_eq!(headers[header::CONTENT_LENGTH], bytes.len().to_string());
        assert_eq!(headers[header::CONTENT_TYPE], "audio/mpeg");
        assert!(headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("sandbox"));
    }
    let (status, headers, body) = ask(url, &[("range", "bytes=10-")]).await;
    assert_eq!((status, body.len()), (StatusCode::RANGE_NOT_SATISFIABLE, 0));
    assert_eq!(headers[header::CONTENT_RANGE], "bytes */10");
    // Part of another version would not fit what the player has.
    assert_eq!(ask(url, &[("range", "bytes=0-1"), ("if-range", "\"other\"")]).await.0, StatusCode::OK);
    assert_eq!(ask(url, &[("range", "bytes=0-1"), ("if-range", &tag)]).await.0, StatusCode::PARTIAL_CONTENT);

    // Asking for a part gets nobody past the door, and a fresh address is only for who may see the file.
    let bare = url.split_once('?').unwrap().0;
    assert_eq!(ask(bare, &[("range", "bytes=0-1")]).await.0, StatusCode::NOT_FOUND);
    let about = format!("{bare}/about");
    for who in [None, Some(&stranger)] {
        assert_eq!(world.get(who, &about).await, StatusCode::NOT_FOUND);
    }
    let (status, fresh) = world.call(Some(&owner), "GET", &about, None).await;
    assert_eq!((status, &fresh["id"], &fresh["type"]), (StatusCode::OK, &file["id"], &json!("audio/mpeg")));
    assert_eq!(
        ask(fresh["url"].as_str().unwrap(), &[("range", "bytes=0-1")]).await.0,
        StatusCode::PARTIAL_CONTENT
    );
    // A hidden file is the owner's alone, in a Space open to everyone too.
    world.patch(&owner, &slug, json!({"door": "public"})).await;
    assert_eq!(world.get(None, &about).await, StatusCode::OK);
    world.call(Some(&owner), "PATCH", bare, Some(json!({"state": "hidden"}))).await;
    assert_eq!(world.get(Some(&stranger), &about).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn taras_tools_work_on_the_persons_own_spaces_only() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let other = sign_in(&world.db, true).await;
    let spaces = &world.spaces;
    let once = Uuid::new_v4().to_string();
    let made = spaces.call(owner.id, "create_space", json!({"name": "Tea shop"}), &once).await.unwrap();
    let again = spaces.call(owner.id, "create_space", json!({"name": "Tea shop"}), &once).await.unwrap();
    assert_eq!(made, again, "a repeated call makes one Space");
    assert_eq!(made["space"]["door"], "private");
    let slug = made["space"]["slug"].as_str().unwrap().to_owned();

    for (tool, arguments) in [
        ("read_space", json!({"space": slug})),
        ("update_space", json!({"space": slug, "name": "Mine now"})),
        ("set_space_access", json!({"space": slug, "door": "public"})),
        ("write_space_page", json!({"space": slug, "title": "Menu", "markdown": "x"})),
        ("copy_space_file", json!({"space": slug, "file": "Menu.md", "name": "Mine.md"})),
    ] {
        assert!(spaces.call(other.id, tool, arguments, &Uuid::new_v4().to_string()).await.is_err(), "{tool}");
    }

    let page = |text: &str| json!({"space": slug, "title": "Menu", "markdown": text});
    let first = spaces
        .call(owner.id, "write_space_page", page("tea 1"), &Uuid::new_v4().to_string())
        .await
        .unwrap();
    let button = json!({"space": slug, "actions": [{"kind": "file", "label": "Menu", "fileId": first["fileId"]}]});
    spaces.call(owner.id, "update_space", button, "u").await.unwrap();
    let second = spaces
        .call(owner.id, "write_space_page", page("tea 2"), &Uuid::new_v4().to_string())
        .await
        .unwrap();
    assert_eq!(second["replaced"], true);
    let read = spaces.call(owner.id, "read_space", json!({"space": slug}), "r").await.unwrap();
    assert_eq!(read["files"].as_array().unwrap().iter().filter(|file| file["state"] == "shown").count(), 1);
    assert_eq!(read["actions"][0]["fileId"], second["fileId"], "the button follows the new page");
    assert!(read["settings"].get("linkKey").is_none());
    assert!(spaces.specs().iter().any(|tool| tool.name == "set_space_access" && tool.ask_first));
}

#[tokio::test]
async fn a_file_is_copied_moved_and_renamed_between_the_persons_own_spaces_only() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let other = sign_in(&world.db, true).await;
    let (from, to, theirs) = (world.space(&owner).await, world.space(&owner).await, world.space(&other).await);
    let spaces = &world.spaces;
    let page = json!({"space": from, "title": "Menu", "markdown": "tea"});
    spaces.call(owner.id, "write_space_page", page, "page").await.unwrap();
    let copy = |who: Uuid, arguments: Value, once: &'static str| async move { spaces.call(who, "copy_space_file", arguments, once).await };
    let names = async |slug: &str| -> Vec<String> {
        let files = world.files(Some(&owner), slug).await;
        let shown = files.iter().filter(|file| file["state"] == "shown");
        shown.map(|file| file["name"].as_str().unwrap().to_owned()).collect()
    };

    // Not out of someone's Space, and not into it.
    assert!(copy(other.id, json!({"space": from, "file": "Menu.md", "to": theirs}), "a").await.is_err());
    assert!(copy(owner.id, json!({"space": from, "file": "Menu.md", "to": theirs}), "b").await.is_err());
    assert!(world.files(Some(&other), &theirs).await.is_empty());

    let first = copy(owner.id, json!({"space": from, "file": "Menu.md", "to": to}), "c").await.unwrap();
    let again = copy(owner.id, json!({"space": from, "file": "Menu.md", "to": to}), "c").await.unwrap();
    assert_eq!(first["fileId"], again["fileId"], "a repeated call makes one copy");
    assert_eq!((names(&from).await, names(&to).await), (vec!["Menu.md".to_owned()], vec!["Menu.md".to_owned()]));

    let rename = json!({"space": to, "file": "Menu.md", "name": "Drinks.md", "move": true});
    copy(owner.id, rename, "d").await.unwrap();
    assert_eq!(names(&to).await, ["Drinks.md"]);
    let ending = copy(owner.id, json!({"space": to, "file": "Drinks.md", "name": "Drinks.exe", "move": true}), "e").await;
    assert!(ending.unwrap_err().contains("ending"));

    let moving = json!({"space": from, "file": "Menu.md", "to": to, "move": true});
    let moved = copy(owner.id, moving.clone(), "f").await.unwrap();
    assert_eq!(
        copy(owner.id, moving, "f").await.unwrap()["fileId"],
        moved["fileId"],
        "a second try of a finished move is the same move"
    );
    assert!(names(&from).await.is_empty());
    assert_eq!(names(&to).await.len(), 2);

    // Where others may look, only after the person said so.
    let open = world.space(&owner).await;
    world.patch(&owner, &open, json!({"door": "public"})).await;
    let public = json!({"space": to, "file": "Drinks.md", "to": open});
    assert!(copy(owner.id, public.clone(), "g").await.unwrap_err().contains("not private"));
    let mut said = public;
    said["shared"] = json!(true);
    copy(owner.id, said, "h").await.unwrap();
    assert_eq!(names(&open).await, ["Drinks.md"]);
}

#[tokio::test]
async fn a_table_is_shown_only_when_its_files_and_columns_are_real() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let other = sign_in(&world.db, true).await;
    let (slug, second) = (world.space(&owner).await, world.space(&owner).await);
    for (space, name, body) in [
        (&slug, "a.csv", "id,label\n1,Pop"),
        (&slug, "b.csv", "id,label\n1,Rock"),
        (&slug, "n.md", "hi"),
        (&second, "c.csv", "id\n1"),
    ] {
        assert_eq!(world.upload(Some(&owner), space, name, body.as_bytes()).await.0, StatusCode::CREATED);
    }
    let show = async |who: Uuid, arguments: Value| world.spaces.call(who, "show_table", arguments, "once").await;
    let both = json!({"space": slug, "files": ["a.csv", "b.csv"], "key": "id"});
    let made = show(owner.id, both.clone()).await.unwrap();
    assert_eq!(
        (&made["view"]["space"], &made["view"]["key"], &made["view"]["files"][1]["name"]),
        (&json!(slug), &json!("id"), &json!("b.csv"))
    );
    assert!(show(other.id, both).await.is_err());
    let one =
        json!({"space": slug, "files": ["a.csv"], "filters": [{"column": "label", "is": "same", "value": "Pop"}], "sort": {"column": "id", "down": true}});
    assert_eq!(show(owner.id, one).await.unwrap()["view"]["filters"][0]["value"], "Pop");
    for (arguments, says) in [
        (json!({"space": slug, "files": ["a.csv"], "sort": {"column": "Label"}}), "id, label"),
        (json!({"space": slug, "files": ["a.csv", "a.csv"]}), "twice"),
        (json!({"space": slug, "files": ["n.md"]}), "not a table"),
        (json!({"space": slug, "files": ["gone.csv"]}), "No such file"),
        (json!({"files": [format!("{slug}/a.csv"), format!("{second}/c.csv")]}), "different Spaces"),
        (json!({"space": slug, "files": ["a.csv", "b.csv"], "sort": {"column": "id"}}), "one file"),
    ] {
        let error = show(owner.id, arguments).await.unwrap_err();
        assert!(error.contains(says), "{error}");
    }
}

#[tokio::test]
async fn a_photos_preview_is_small_and_behind_the_same_door_and_goes_with_it() {
    let Some(world) = world().await else { return };
    let owner = sign_in(&world.db, true).await;
    let stranger = sign_in(&world.db, true).await;
    let slug = world.space(&owner).await;
    let picture = image::RgbImage::from_fn(900, 900, |x, y| image::Rgb([(x * 7 + y * 13) as u8, (x * y) as u8, (x ^ y) as u8]));
    let mut photo = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut photo, image::ImageFormat::Png).unwrap();
    let (status, file) = world.upload(Some(&owner), &slug, "a.png", photo.get_ref()).await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    let url = file["url"].as_str().unwrap();
    let small = format!("{url}&small=1");
    let bare = url.split_once('?').unwrap().0;

    // Nobody else gets one, before it is made or after.
    let refused = async || {
        for who in [None, Some(&stranger)] {
            assert_eq!(world.get(who, &format!("{bare}?small=1")).await, StatusCode::NOT_FOUND);
        }
    };
    refused().await;
    let (status, headers, made) = world.send(None, "GET", &small, "text/plain", Vec::new()).await;
    assert_eq!((status, &headers[header::CONTENT_TYPE]), (StatusCode::OK, &"image/jpeg".parse().unwrap()));
    assert_eq!(headers[header::CACHE_CONTROL], "private, max-age=600");
    assert!(headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("sandbox"));
    assert!(made.len() * 3 < photo.get_ref().len());
    refused().await;
    // The second time it is the one that was kept, and the photo itself is still whole.
    assert_eq!(world.send(None, "GET", &small, "text/plain", Vec::new()).await.2, made);
    let whole = world.send(None, "GET", url, "text/plain", Vec::new()).await.2;
    assert_eq!(image::load_from_memory(&whole).unwrap().width(), 900);
    // Something with no preview is sent as it is.
    let (_, text) = world.upload(Some(&owner), &slug, "n.md", b"hi").await;
    let path = format!("{}&small=1", text["url"].as_str().unwrap());
    assert_eq!(world.send(None, "GET", &path, "text/plain", Vec::new()).await.2, b"hi");

    let space: Uuid = sqlx::query_scalar("SELECT id FROM core.space WHERE slug = $1")
        .bind(&slug)
        .fetch_one(&world.db)
        .await
        .unwrap();
    let kept = world.folder.join(format!("spaces/{space}/{}.small", file["id"].as_str().unwrap()));
    assert!(kept.exists());
    let (status, _) = world.call(Some(&owner), "DELETE", bare, None).await;
    assert!(status.is_success() && !kept.exists());
    assert_eq!(world.get(None, &small).await, StatusCode::NOT_FOUND);
}
