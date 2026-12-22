//! Against a real database, through the same actions Tara and programs use. No outside pages are opened.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_projects::Projects;
use uuid::Uuid;

async fn member(db: &PgPool, name: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
        .bind(id)
        .bind(name)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

async fn run(projects: &Projects, who: Uuid, name: &str, arguments: Value) -> Result<Value, StatusCode> {
    let once = Uuid::new_v4().to_string();
    projects.run(who, name, arguments, &once).await.map_err(|error| error.0)
}

fn draft(site: &str) -> Value {
    json!({"url": format!("https://{site}.example.com/?utm_source=x"), "title": "Ghost Link",
        "summary": "Two browsers talk to each other with sound alone, using a speaker and a microphone.", "tags": ["Audio", "wasm"]})
}

async fn titles(projects: &Projects, who: Uuid, input: Value) -> Vec<String> {
    run(projects, who, "list_projects", input).await.unwrap()["projects"]
        .as_array()
        .unwrap()
        .iter()
        .map(|project| project["title"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn a_project_is_live_at_once_read_by_all_and_changed_by_its_owner_only() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let projects = Projects::without_looking(db.clone());
    let (mya, kyaw) = (member(&db, "Mya Win").await, member(&db, "Kyaw").await);
    let site = format!("a{}", Uuid::new_v4().simple());

    let made = run(&projects, mya, "submit_project", draft(&site)).await.unwrap();
    assert_eq!(made["status"], "live");
    let id = made["projectId"].as_str().unwrap().to_owned();

    // Another member reads it, by a first name, with the link as it is stored.
    let seen = run(&projects, kyaw, "read_project", json!({"projectId": id})).await.unwrap();
    assert_eq!(seen["by"], "Mya");
    assert_eq!(seen["url"], format!("https://{site}.example.com"));
    assert_eq!(seen["tags"], json!(["audio", "wasm"]));
    assert_eq!(seen["mine"], false);
    assert!(
        titles(&projects, kyaw, json!({"query": "microphone SOUND"}))
            .await
            .contains(&"Ghost Link".to_owned())
    );
    assert!(titles(&projects, kyaw, json!({"tag": "wasm"})).await.contains(&"Ghost Link".to_owned()));
    assert!(!titles(&projects, kyaw, json!({"mine": true})).await.contains(&"Ghost Link".to_owned()));

    // Only the owner changes it; anyone else finds nothing there.
    let change = json!({"projectId": id, "title": "Ghost Link 2"});
    assert_eq!(run(&projects, kyaw, "update_project", change.clone()).await.unwrap_err(), StatusCode::NOT_FOUND);
    assert_eq!(run(&projects, mya, "update_project", change).await.unwrap()["status"], "live");
    // More than five tags can be saved and read back.
    let many = json!(["audio", "wasm", "rust", "game", "open-source", "sound"]);
    run(&projects, mya, "update_project", json!({"projectId": id, "tags": many})).await.unwrap();
    assert_eq!(run(&projects, kyaw, "read_project", json!({"projectId": id})).await.unwrap()["tags"], many);
    // A change must still fit the rules.
    assert_eq!(
        run(&projects, mya, "update_project", json!({"projectId": id, "summary": "short"}))
            .await
            .unwrap_err(),
        StatusCode::BAD_REQUEST
    );

    // Archiving takes it off the list for others, and the owner still sees it.
    assert_eq!(
        run(&projects, mya, "update_project", json!({"projectId": id, "archived": true})).await.unwrap()["status"],
        "archived"
    );
    assert_eq!(
        run(&projects, kyaw, "read_project", json!({"projectId": id})).await.unwrap_err(),
        StatusCode::NOT_FOUND
    );
    assert!(titles(&projects, mya, json!({"mine": true})).await.contains(&"Ghost Link 2".to_owned()));
}

#[tokio::test]
async fn a_link_is_listed_once_a_request_makes_one_project_and_a_day_has_a_limit() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let projects = Projects::without_looking(db.clone());
    let (mya, kyaw) = (member(&db, "Mya").await, member(&db, "Kyaw").await);
    let site = format!("b{}", Uuid::new_v4().simple());

    let once = Uuid::new_v4().to_string();
    let first = projects.run(mya, "submit_project", draft(&site), &once).await.unwrap();
    // The same request again is the same project; another person listing the same address is refused.
    assert_eq!(projects.run(mya, "submit_project", draft(&site), &once).await.unwrap(), first);
    assert_eq!(run(&projects, kyaw, "submit_project", draft(&site)).await.unwrap_err(), StatusCode::CONFLICT);
    let checked = run(&projects, kyaw, "check_project_link", json!({"url": format!("https://{site}.example.com")}))
        .await
        .unwrap();
    assert_eq!(checked["alreadyListed"], true);

    // The rules refuse what does not fit, with a way to fix it.
    let mut spam = draft("never");
    spam["title"] = json!("BUY NOW");
    assert_eq!(run(&projects, kyaw, "submit_project", spam).await.unwrap_err(), StatusCode::BAD_REQUEST);
    let mut private = draft("never");
    private["url"] = json!("https://127.0.0.1/");
    assert_eq!(run(&projects, kyaw, "submit_project", private).await.unwrap_err(), StatusCode::BAD_REQUEST);
    assert_eq!(
        run(&projects, kyaw, "check_project_link", json!({"url": "http://example.com"}))
            .await
            .unwrap_err(),
        StatusCode::BAD_REQUEST
    );

    for number in 1..tara_projects::PER_DAY {
        run(&projects, mya, "submit_project", draft(&format!("c{number}{}", Uuid::new_v4().simple())))
            .await
            .unwrap();
    }
    assert_eq!(
        run(&projects, mya, "submit_project", draft(&format!("d{}", Uuid::new_v4().simple())))
            .await
            .unwrap_err(),
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn three_different_reports_hide_a_project_and_only_staff_feature_one() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let projects = Projects::without_looking(db.clone());
    let owner = member(&db, "Owner").await;
    let id = run(&projects, owner, "submit_project", draft(&format!("e{}", Uuid::new_v4().simple())))
        .await
        .unwrap()["projectId"]
        .clone();
    let report = json!({"projectId": id, "reason": "spam"});

    assert_eq!(
        run(&projects, owner, "report_project", report.clone()).await.unwrap_err(),
        StatusCode::BAD_REQUEST
    );
    // One member reporting three times is still one report.
    let first = member(&db, "One").await;
    for _ in 0..3 {
        run(&projects, first, "report_project", report.clone()).await.unwrap();
    }
    assert_eq!(run(&projects, first, "read_project", json!({"projectId": id})).await.unwrap()["status"], "live");
    for name in ["Two", "Three"] {
        let other = member(&db, name).await;
        run(&projects, other, "report_project", report.clone()).await.unwrap();
    }

    let reader = member(&db, "Reader").await;
    assert_eq!(
        run(&projects, reader, "read_project", json!({"projectId": id})).await.unwrap_err(),
        StatusCode::NOT_FOUND
    );
    // The owner sees it hidden and cannot bring it back by editing.
    assert_eq!(
        run(&projects, owner, "read_project", json!({"projectId": id})).await.unwrap()["status"],
        "hidden"
    );
    assert_eq!(
        run(&projects, owner, "update_project", json!({"projectId": id, "archived": false}))
            .await
            .unwrap_err(),
        StatusCode::BAD_REQUEST
    );

    // Featuring is for staff.
    let live = run(&projects, owner, "submit_project", draft(&format!("f{}", Uuid::new_v4().simple())))
        .await
        .unwrap()["projectId"]
        .clone();
    assert_eq!(
        run(&projects, owner, "feature_project", json!({"projectId": live, "featured": true}))
            .await
            .unwrap_err(),
        StatusCode::FORBIDDEN
    );
    sqlx::query("INSERT INTO core.staff (email, user_id) SELECT lower(email), id FROM public.\"user\" WHERE id = $1")
        .bind(owner)
        .execute(&db)
        .await
        .unwrap();
    run(&projects, owner, "feature_project", json!({"projectId": live, "featured": true}))
        .await
        .unwrap();
    let list = run(&projects, reader, "list_projects", json!({})).await.unwrap();
    assert_eq!(list["projects"][0]["featured"], true);
    assert_eq!(list["projects"][0]["id"], live);
}
