//! Against a real database: money in, serving, clicking, earning, payout review. Skipped without `TEST_DATABASE_URL`.
use sqlx::PgPool;
use tara_ads::{Ads, Campaign, staff};
use uuid::Uuid;

async fn member(db: &PgPool, credit: i64) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'T', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    if credit > 0 {
        tara_wallet::grant(db, id, credit, &format!("t:{id}"), "test").await.unwrap();
    }
    id
}

fn cpc(budget: i64) -> Campaign<'static> {
    Campaign {
        name: "n",
        title: "Try Tara",
        body: "A short line",
        url: "https://example.com/x",
        model: "cpc",
        bid: 20,
        budget,
    }
}

#[tokio::test]
async fn a_click_pays_the_creator_and_ending_gives_back_the_rest() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let ads = Ads::new(db.clone());
    let (biz, creator, viewer) = (member(&db, 50_000).await, member(&db, 0).await, member(&db, 0).await);

    // Earning starts once the creator has saved a profile (that makes their row).
    ads.set_profile(creator, "Bank", "A Person", "123456789").await.unwrap();
    let made = ads.create_campaign(biz, cpc(10_000), "k1").await.unwrap();
    let again = ads.create_campaign(biz, cpc(10_000), "k1").await.unwrap();
    assert_eq!(made["id"], again["id"], "a retry keeps one campaign");
    assert_eq!(tara_wallet::balance(&db, biz).await.unwrap().paid, 40_000, "budget taken once");
    // A person with only free credit cannot fund one.
    assert!(ads.create_campaign(viewer, cpc(10_000), "k2").await.is_err());

    // The advertiser never sees their own ad.
    assert!(ads.serve(biz, None).await.unwrap()["ad"].is_null());
    let shown = ads.serve(viewer, Some(creator)).await.unwrap();
    let id: Uuid = shown["ad"]["id"].as_str().unwrap().parse().unwrap();
    // Once an hour per campaign.
    assert!(ads.serve(viewer, Some(creator)).await.unwrap()["ad"].is_null());

    assert_eq!(ads.click(id).await.unwrap(), "https://example.com/x");
    ads.click(id).await.unwrap();
    let cid: Uuid = made["id"].as_str().unwrap().parse().unwrap();
    let c = ads.campaign(biz, cid).await.unwrap();
    assert_eq!(
        (c["clicks"].as_i64(), c["spent"].as_i64()),
        (Some(1), Some(20)),
        "one click, counted once, costs the bid"
    );
    let earned = ads.creator(creator).await.unwrap();
    assert_eq!(earned["earned"].as_i64(), Some(14), "70% of 20");

    // Someone else's campaign does not exist.
    assert_eq!(ads.campaign(viewer, cid).await.unwrap_err().0, tara_db::StatusCode::NOT_FOUND);

    let ended = ads.end_campaign(biz, cid).await.unwrap();
    assert_eq!(ended["refunded"].as_i64(), Some(9_980));
    ads.end_campaign(biz, cid).await.ok();
    assert_eq!(tara_wallet::balance(&db, biz).await.unwrap().paid, 40_000 + 9_980, "refunded once");
}

#[tokio::test]
async fn a_payout_needs_an_approved_profile_and_staff_pay_it_once() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let ads = Ads::new(db.clone());
    let (biz, creator, staff_id) = (member(&db, 50_000).await, member(&db, 0).await, member(&db, 0).await);
    ads.set_profile(creator, "Bank", "A Person", "123456789").await.unwrap();
    // Give the creator earnings the real way: shown and clicked ads, many viewers.
    let made = ads
        .create_campaign(
            biz,
            Campaign {
                bid: 1000,
                budget: 50_000,
                ..cpc(0)
            },
            "k",
        )
        .await
        .unwrap();
    for _ in 0..16 {
        let v = member(&db, 0).await;
        let id: Uuid = ads.serve(v, Some(creator)).await.unwrap()["ad"]["id"].as_str().unwrap().parse().unwrap();
        ads.click(id).await.unwrap();
    }
    let have = ads.creator(creator).await.unwrap()["available"].as_i64().unwrap();
    assert_eq!(have, 11_200);

    assert!(ads.request_payout(creator, 10_000, "p1").await.is_err(), "profile not approved yet");

    let listed = staff::overview(&db).await.unwrap();
    assert!(
        listed["profiles"].as_array().unwrap().iter().any(|p| p["account"] == creator.to_string()),
        "staff see it: {listed}"
    );
    let mut tx = db.begin().await.unwrap();
    staff::review_profile(&mut tx, creator, true, "", staff_id).await.unwrap();
    tx.commit().await.unwrap();

    ads.request_payout(creator, 10_000, "p2").await.unwrap();
    ads.request_payout(creator, 10_000, "p2").await.unwrap();
    let c = ads.creator(creator).await.unwrap();
    assert_eq!(
        (c["held"].as_i64(), c["available"].as_i64()),
        (Some(10_000), Some(1_200)),
        "one hold for a retry"
    );
    let payout: Uuid = c["payouts"][0]["id"].as_str().unwrap().parse().unwrap();

    let mut tx = db.begin().await.unwrap();
    staff::review_payout(&mut tx, payout, true, "REF-1", "", staff_id).await.unwrap();
    tx.commit().await.unwrap();
    let c = ads.creator(creator).await.unwrap();
    assert_eq!((c["held"].as_i64(), c["paid"].as_i64()), (Some(0), Some(10_000)));

    let mut tx = db.begin().await.unwrap();
    assert!(
        staff::review_payout(&mut tx, payout, true, "REF-2", "", staff_id).await.is_err(),
        "already decided"
    );
    let _ = made;
}
