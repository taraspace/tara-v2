//! With a stand-in program: designs stay the owner's, undo goes back once, a picture is charged only when drawn.
use std::sync::Arc;

use serde_json::json;
use tara_db::StatusCode;
use tara_design::{Design, Done, Failure, Job, PICTURE_CHARGE, Runner};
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

fn runner(fail: bool) -> Runner {
    Arc::new(move |job: Job| {
        Box::pin(async move {
            if fail {
                return Err(Failure::Ours("gone".into()));
            }
            let doc = match (job.doc, job.operations) {
                (None, _) => format!("new {}x{}", job.size.0, job.size.1),
                (Some(doc), Some(_)) => format!("{doc}+edit"),
                (Some(doc), None) => doc,
            };
            Ok(Done {
                doc,
                png: job.picture.map(|_| vec![137, 80, 78, 71]),
            })
        })
    })
}

#[tokio::test]
async fn designs_belong_to_their_owner_and_edits_can_be_undone() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let design = Design::new(db.clone(), Some(runner(false)));
    let (me, other) = (account(&db).await, account(&db).await);
    let ops = json!([{"type": "put-shape", "id": "a", "layer": "layer-1"}]);

    design.create(me, "poster", (100, 50), None).await.unwrap();
    assert_eq!(design.create(me, "poster", (100, 50), None).await.unwrap_err().0, StatusCode::CONFLICT);
    design.edit(me, "poster", &ops).await.unwrap();
    assert_eq!(design.read(me, "poster", false).await.unwrap()["design"], "new 100x50+edit");
    design.undo(me, "poster").await.unwrap();
    assert_eq!(design.read(me, "poster", false).await.unwrap()["design"], "new 100x50");
    assert_eq!(design.undo(me, "poster").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(design.list(me).await.unwrap().len(), 1);

    assert_eq!(design.read(other, "poster", false).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.edit(other, "poster", &ops).await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(design.remove(other, "poster").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert!(design.list(other).await.unwrap().is_empty());
    design.remove(me, "poster").await.unwrap();
    assert!(design.list(me).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_picture_is_charged_only_when_drawn() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let me = account(&db).await;
    let good = Design::new(db.clone(), Some(runner(false)));
    good.create(me, "a", (10, 10), None).await.unwrap();
    let got = good.picture(me, "a", None, "once-1").await.unwrap();
    assert_eq!(got["charged"], PICTURE_CHARGE);
    assert_eq!(tara_wallet::balance(&db, me).await.unwrap().paid, 1_000 - PICTURE_CHARGE);

    let broken = Design::new(db.clone(), Some(runner(true)));
    assert!(broken.picture(me, "a", None, "once-2").await.is_err());
    assert_eq!(tara_wallet::balance(&db, me).await.unwrap().paid, 1_000 - PICTURE_CHARGE);
    assert_eq!(
        Design::new(db, None).picture(me, "a", None, "once-3").await.unwrap_err().0,
        StatusCode::SERVICE_UNAVAILABLE
    );
}
