//! Assets are their owner's alone, are kept apart from the file they came from, and are told to Tara when she designs.
use std::path::PathBuf;

use base64::Engine as _;
use jsonwebtoken::{Algorithm, DecodingKey};
use serde_json::{Value, json};
use tara_auth::{Auth, Jwt};
use tara_db::StatusCode;
use tara_design::Design;
use tara_spaces::{Spaces, Storage};
use uuid::Uuid;

/// A red dot, 1 by 1.
const DOT: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

async fn account(db: &sqlx::PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'D', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

fn on(db: &sqlx::PgPool, folder: PathBuf) -> (Design, Spaces) {
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"unused")),
    );
    let spaces = Spaces::new(db.clone(), auth, Storage::Folder(folder), b"file addresses");
    (Design::new(db.clone(), Some(spaces.clone())), spaces)
}

#[tokio::test]
async fn an_asset_is_its_owners_and_goes_into_a_design() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let folder = std::env::temp_dir().join(format!("tara-assets-{}", Uuid::new_v4()));
    let (design, spaces) = on(&db, folder.clone());
    let (me, other) = (account(&db).await, account(&db).await);
    let dot = base64::engine::general_purpose::STANDARD.decode(DOT).unwrap();
    spaces.save_file(me, None, "dot.png", &dot, "t1").await.unwrap();

    let first = design
        .run(me, "create_design", json!({"name": "a", "width": 50, "height": 50}), "c0")
        .await
        .unwrap();
    assert!(first.get("assets").is_none(), "nothing to tell yet");
    let adding = json!({"picture": "dot.png", "kit": "Acme", "name": "Acme logo", "kind": "logo", "about": "On light only"});
    let made = design.run(me, "add_asset", adding.clone(), &format!("a:{me}")).await.unwrap();
    // A retry of the same call keeps one.
    let again = design.run(me, "add_asset", adding, &format!("a:{me}")).await.unwrap();
    assert_eq!(made["id"], again["id"]);
    design
        .run(me, "set_kit", json!({"kit": "acme", "colors": ["#c8102e"], "notes": "Leave room"}), "k")
        .await
        .unwrap();

    let kits = design.run(me, "list_assets", json!({}), "l").await.unwrap();
    assert_eq!(kits["kits"].as_array().unwrap().len(), 1, "a kit's name is the same in any case");
    let (kit, asset) = (&kits["kits"][0], &kits["kits"][0]["assets"][0]);
    assert_eq!(
        (&kit["kit"], &kit["colors"][0], &asset["kind"], &asset["width"]),
        (&json!("Acme"), &json!("#c8102e"), &json!("logo"), &json!(1))
    );

    // The first kit is the one used every time; another takes its place, and there is never more than one.
    assert_eq!(kit["everyTime"], true);
    let told = design.brand_brief(me).await.unwrap().unwrap();
    assert!(
        told.contains("Acme") && told.contains("#c8102e") && told.contains(asset["picture"].as_str().unwrap()),
        "{told}"
    );
    assert_eq!(design.brand_brief(other).await.unwrap(), None);
    design.run(me, "set_kit", json!({"kit": "Client", "everyTime": true}), "k").await.unwrap();
    let kits = design.run(me, "list_assets", json!({}), "l").await.unwrap();
    assert_eq!((&kits["kits"][0]["everyTime"], &kits["kits"][1]["everyTime"]), (&json!(false), &json!(true)));
    design.run(me, "set_kit", json!({"kit": "Client", "everyTime": false}), "k").await.unwrap();
    let told = design.brand_brief(me).await.unwrap().unwrap();
    assert!(told.starts_with("They keep brand kits for: Acme, Client."), "{told}");

    // It is told when a design is made, and its picture can be laid in one.
    let second = design
        .run(me, "create_design", json!({"name": "b", "width": 50, "height": 50}), "c1")
        .await
        .unwrap();
    assert!(second["assets"].as_str().unwrap().contains("Acme"));
    let put = json!([{"type": "put-image", "id": "logo", "picture": asset["picture"], "x": 0, "y": 0, "width": 20, "height": 20, "fit": "contain"}]);
    design.edit(me, "b", &put).await.unwrap();
    let (id, bytes) = design.photo(me, "b", None).await.unwrap();
    assert_eq!((id.as_str(), bytes.is_empty()), ("logo", false));
    let seen = design.run(me, "see_asset", json!({"id": asset["id"]}), "s").await.unwrap();
    assert!(seen["tara_image"]["url"].as_str().unwrap().starts_with("data:image/"));

    // The name an asset is given by (`space/file`) reads the file as it is, for its owner only.
    let named = asset["picture"].as_str().unwrap();
    assert!(!spaces.read_own_file(me, None, named, 1 << 20).await.unwrap().is_empty());
    assert!(spaces.read_own_file(other, None, named, 1 << 20).await.is_err());

    // Nobody else sees, opens, uses or deletes it.
    let theirs: Value = design.run(other, "list_assets", json!({}), "l").await.unwrap();
    assert_eq!(theirs["kits"], json!([]));
    for tool in ["see_asset", "delete_asset"] {
        assert_eq!(
            design.run(other, tool, json!({"id": asset["id"]}), "x").await.unwrap_err().0,
            StatusCode::NOT_FOUND,
            "{tool}"
        );
    }
    design
        .run(other, "create_design", json!({"name": "b", "width": 50, "height": 50}), "c2")
        .await
        .unwrap();
    assert!(design.edit(other, "b", &put).await.is_err());

    for wrong in [
        json!({"picture": "dot.png", "kit": "Acme", "name": "x", "kind": "virus"}),
        json!({"picture": "none.png", "kit": "Acme", "name": "x", "kind": "logo"}),
        json!({"picture": "dot.png", "kit": " ", "name": "x", "kind": "logo"}),
    ] {
        assert!(design.run(me, "add_asset", wrong.clone(), "w").await.is_err(), "{wrong}");
    }
    assert!(design.run(me, "set_kit", json!({"kit": "Acme", "colors": ["red"]}), "k").await.is_err());

    design.run(me, "delete_asset", json!({"id": asset["id"]}), "d").await.unwrap();
    assert!(design.photo(me, "b", None).await.is_ok(), "a design that shows it keeps it");
    let _ = std::fs::remove_dir_all(folder);
}

/// Tara saves several pictures at once; the first save makes the Space, and there is one.
#[tokio::test]
async fn files_saved_together_share_one_space() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let folder = std::env::temp_dir().join(format!("tara-together-{}", Uuid::new_v4()));
    let (_, spaces) = on(&db, folder.clone());
    let me = account(&db).await;
    let save = |name: &'static str| spaces.save_file(me, None, name, b"a file", name);
    let (a, b, c) = tokio::join!(save("a.txt"), save("b.txt"), save("c.txt"));
    let slugs = [a, b, c].map(|saved| saved.unwrap()["spaceSlug"].clone());
    assert!(slugs.iter().all(|slug| *slug == slugs[0]), "{slugs:?}");
    let _ = std::fs::remove_dir_all(folder);
}
