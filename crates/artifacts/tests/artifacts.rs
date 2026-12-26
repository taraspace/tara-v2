//! Who may see and change an artifact, and that nothing is lost or saved twice. Needs `TEST_DATABASE_URL`.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_artifacts::{call, router};
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_scoped_key, encode};
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

async fn setup() -> Option<(PgPool, Auth, Router)> {
    let db = tara_db::testing::pool().await?;
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    Some((db.clone(), auth.clone(), router(db, auth)))
}

/// A signed-in person: their id and the token the app would send.
async fn sign_in(db: &PgPool) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
        .bind(user)
        .bind(format!("{user}@test.local"))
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
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    (user, encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap())
}

async fn request(app: &Router, token: Option<&str>, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path).header("content-type", "application/json");
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    let request = request.body(body.map_or_else(Body::empty, |body| Body::from(body.to_string()))).unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn page(text: &str) -> String {
    format!("export default function App() {{ return <p>{text}</p>; }}")
}

#[tokio::test]
async fn only_the_owner_signed_in_may_see_or_change_one() {
    let Some((db, auth, app)) = setup().await else { return };
    let (owner, token) = sign_in(&db).await;
    let (other, stranger) = sign_in(&db).await;
    let made = call(&db, owner, "create_artifact", json!({"title": "Mine", "code": page("one")}), "a:1")
        .await
        .unwrap();
    let id = made["artifactId"].as_str().unwrap().to_owned();
    let path = format!("/v1/artifacts/{id}");

    // A Gateway key whose scopes leave artifacts out is refused; one with none reaches them as the owner.
    let key = add_scoped_key(&auth, owner, "k", "gateway", &["gateway.chat.create".into()], None, None)
        .await
        .unwrap()
        .key;
    let open = add_scoped_key(&auth, owner, "open", "gateway", &[], None, None).await.unwrap().key;
    assert_eq!(request(&app, Some(&open), "GET", "/v1/artifacts", None).await.0, StatusCode::OK);
    for (method, uri, body) in [
        ("GET", "/v1/artifacts", None),
        ("GET", path.as_str(), None),
        ("PATCH", path.as_str(), Some(json!({"archived": true}))),
        ("POST", path.as_str(), Some(json!({"revertTo": 1}))),
    ] {
        assert_eq!(request(&app, None, method, uri, body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(request(&app, Some(&key), method, uri, body.clone()).await.0, StatusCode::FORBIDDEN);
        if uri != "/v1/artifacts" {
            assert_eq!(request(&app, Some(&stranger), method, uri, body).await.0, StatusCode::NOT_FOUND);
        }
    }
    assert_eq!(request(&app, Some(&stranger), "GET", "/v1/artifacts", None).await.1["artifacts"], json!([]));
    for (name, arguments) in [
        ("read_artifact", json!({"artifactId": id})),
        ("edit_artifact", json!({"artifactId": id, "note": "n", "rewrite": page("theirs")})),
        ("create_artifact_file", json!({"artifactId": id, "path": "a.js", "code": "1", "note": "n"})),
    ] {
        let refused = call(&db, other, name, arguments, &format!("b:{name}")).await;
        assert_eq!(refused.unwrap_err(), "No such artifact");
    }
    let (status, mine) = request(&app, Some(&token), "GET", &path, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(mine["files"]["App.jsx"], page("one"));
}

#[tokio::test]
async fn every_change_is_a_version_and_a_repeated_call_saves_nothing_twice() {
    let Some((db, _, app)) = setup().await else { return };
    let (owner, token) = sign_in(&db).await;
    let once = |n: u32| format!("{owner}:{n}");
    let input = json!({"title": "Counter", "code": page("one")});
    let made = call(&db, owner, "create_artifact", input.clone(), &once(1)).await.unwrap();
    assert_eq!(call(&db, owner, "create_artifact", input, &once(1)).await.unwrap(), made);
    let id = made["artifactId"].clone();
    let edit = json!({"artifactId": id, "note": "two", "edits": [{"oldText": "one", "newText": "two"}]});
    assert_eq!(call(&db, owner, "edit_artifact", edit.clone(), &once(2)).await.unwrap()["version"], 2);
    // The same call again: the old text is gone, and the answer is still the one it gave.
    assert_eq!(call(&db, owner, "edit_artifact", edit, &once(2)).await.unwrap()["version"], 2);
    assert!(
        call(&db, owner, "create_artifact", json!({"title": "x", "code": "import a from 'lodash'"}), &once(3))
            .await
            .is_err()
    );

    let path = format!("/v1/artifacts/{}", id.as_str().unwrap());
    let (status, reverted) = request(&app, Some(&token), "POST", &path, Some(json!({"revertTo": 1}))).await;
    assert_eq!((status, reverted["version"].clone()), (StatusCode::OK, json!(3)));
    let (_, read) = request(&app, Some(&token), "GET", &format!("{path}?v=2"), None).await;
    assert_eq!((read["shown"].clone(), read["files"]["App.jsx"].clone()), (json!(2), json!(page("two"))));
    assert_eq!(read["versions"].as_array().unwrap().len(), 3);

    assert_eq!(
        request(&app, Some(&token), "PATCH", &path, Some(json!({"archived": true}))).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(request(&app, Some(&token), "GET", "/v1/artifacts", None).await.1["artifacts"], json!([]));
    assert_eq!(
        request(&app, Some(&token), "GET", "/v1/artifacts?archived=1", None).await.1["artifacts"][0]["title"],
        "Counter"
    );
    assert_eq!(
        request(&app, Some(&token), "POST", &path, Some(json!({"revertTo": 1}))).await.0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn only_the_owner_signed_in_may_delete_one_and_all_of_it_goes() {
    let Some((db, auth, app)) = setup().await else { return };
    let (owner, token) = sign_in(&db).await;
    let (_, stranger) = sign_in(&db).await;
    let once = |n: u32| format!("{owner}:{n}");
    let made = call(&db, owner, "create_artifact", json!({"title": "Old", "code": page("one")}), &once(1))
        .await
        .unwrap();
    let kept = call(&db, owner, "create_artifact", json!({"title": "Kept", "code": page("kept")}), &once(2))
        .await
        .unwrap();
    let edit = json!({"artifactId": made["artifactId"], "note": "two", "rewrite": page("two")});
    call(&db, owner, "edit_artifact", edit.clone(), &once(3)).await.unwrap();
    let id = made["artifactId"].as_str().unwrap();
    let path = format!("/v1/artifacts/{id}");

    // No key may, not even one that reaches everything else about artifacts.
    for kind in ["gateway", "taraspace"] {
        let key = add_scoped_key(&auth, owner, kind, kind, &[], None, None).await.unwrap().key;
        assert_eq!(request(&app, Some(&key), "DELETE", &path, None).await.0, StatusCode::FORBIDDEN);
    }
    assert_eq!(request(&app, None, "DELETE", &path, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(request(&app, Some(&stranger), "DELETE", &path, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(request(&app, Some(&token), "GET", &path, None).await.0, StatusCode::OK);

    // An archived one can be deleted too, and what is left is only the other one.
    request(&app, Some(&token), "PATCH", &path, Some(json!({"archived": true}))).await;
    assert_eq!(request(&app, Some(&token), "DELETE", &path, None).await.0, StatusCode::NO_CONTENT);
    assert_eq!(request(&app, Some(&token), "DELETE", &path, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(request(&app, Some(&token), "GET", &path, None).await.0, StatusCode::NOT_FOUND);
    let versions: i64 = sqlx::query_scalar("SELECT count(*) FROM core.artifact_version WHERE artifact_id = $1")
        .bind(Uuid::parse_str(id).unwrap())
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(versions, 0);
    assert_eq!(call(&db, owner, "edit_artifact", edit, &once(4)).await.unwrap_err(), "No such artifact");
    let (_, left) = request(&app, Some(&token), "GET", "/v1/artifacts", None).await;
    assert_eq!(left["artifacts"].as_array().unwrap().len(), 1);
    assert_eq!(left["artifacts"][0]["id"], kept["artifactId"]);
}
