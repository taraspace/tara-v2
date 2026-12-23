//! Designs stay the owner's, undo goes back once, a picture is charged only when drawn.
use serde_json::json;
use tara_db::StatusCode;
use tara_design::{Design, PICTURE_CHARGE};
use uuid::Uuid;

async fn account(db: &sqlx::PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'D', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    tara_wallet::grant(db, id, 1_000, &format!("t:{id}"), "test").await.unwrap();
    id
}

fn rect(id: &str) -> serde_json::Value {
    json!([{"type": "put-shape", "shape": "rect", "id": id, "x": 1, "y": 1, "width": 5, "height": 5, "fill": "#ff0000"}])
}

#[tokio::test]
async fn designs_belong_to_their_owner_and_edits_can_be_undone() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let design = Design::new(db.clone(), None);
    let (me, other) = (account(&db).await, account(&db).await);

    design.create(me, Some("poster"), (100, 50), None).await.unwrap();
    assert_eq!(design.create(me, Some("poster"), (100, 50), None).await.unwrap_err().0, StatusCode::CONFLICT);
    let edited = design.edit(me, "poster", &rect("a")).await.unwrap();
    assert_eq!(edited["changed"][0]["id"], "a");
    let full = design.read_full(me, "poster", Default::default()).await.unwrap();
    assert!(full["design"].as_str().unwrap().contains("\"a\"") && full["revision"] == edited["revision"]);
    let undone = design.undo(me, "poster").await.unwrap();
    assert!(undone["revision"].as_u64() > edited["revision"].as_u64());
    assert!(!design.read(me, "poster").await.unwrap()["design"].as_str().unwrap().contains("\"a\""));
    assert_eq!(design.undo(me, "poster").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(design.list(me).await.unwrap().len(), 1);

    assert_eq!(design.read(other, "poster").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.edit(other, "poster", &rect("a")).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.undo(other, "poster").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.picture(other, "poster", None, "other").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.remove(other, "poster").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert!(design.list(other).await.unwrap().is_empty());
    design.remove(me, "poster").await.unwrap();
    assert!(design.list(me).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_design_without_a_name_gets_a_free_one() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let design = Design::new(db.clone(), None);
    let me = account(&db).await;
    assert_eq!(design.create(me, None, (100, 50), Some(&rect("a"))).await.unwrap()["name"], "design-1");
    assert_eq!(design.create(me, None, (100, 50), None).await.unwrap()["name"], "design-2");
}

#[tokio::test]
async fn a_person_and_tara_editing_at_once_both_keep_their_change() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let design = Design::new(db.clone(), None);
    let me = account(&db).await;
    design.create(me, Some("both"), (100, 100), None).await.unwrap();
    let edits = (0..4).map(|n| {
        let design = design.clone();
        tokio::spawn(async move { design.edit(me, "both", &rect(&format!("shape-{n}"))).await })
    });
    for edit in edits.collect::<Vec<_>>() {
        edit.await.unwrap().unwrap();
    }
    let kept = design.read_full(me, "both", Default::default()).await.unwrap();
    assert_eq!(kept["revision"], 4);
    for n in 0..4 {
        assert!(kept["design"].as_str().unwrap().contains(&format!("shape-{n}")), "shape-{n} was lost");
    }
}

#[tokio::test]
async fn a_picture_is_charged_only_when_drawn() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let design = Design::new(db.clone(), None);
    let me = account(&db).await;
    design.create(me, Some("a"), (10, 10), None).await.unwrap();
    assert_eq!(design.picture(me, "a", None, "once-1").await.unwrap()["charged"], PICTURE_CHARGE);
    assert_eq!(tara_wallet::balance(&db, me).await.unwrap().paid, 1_000 - PICTURE_CHARGE);

    let pdf = json!({"name": "a", "format": "pdf", "screen": true});
    assert_eq!(design.run(me, "export_design", pdf, "once-2").await.unwrap()["mime"], "application/pdf");
    let lost = json!({"name": "a", "format": "png", "page": "no-such-page", "screen": true});
    assert!(design.run(me, "export_design", lost, "once-3").await.is_err());
    // Nowhere to save it: refused before it is drawn.
    assert!(design.run(me, "export_design", json!({"name": "a", "format": "png"}), "once-4").await.is_err());
    assert_eq!(tara_wallet::balance(&db, me).await.unwrap().paid, 1_000 - 2 * PICTURE_CHARGE);
}
