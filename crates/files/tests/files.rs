//! Against a real database: limits, edits, and that accounts never see each other's files.
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_files::{Files, MAX_FILES};
use uuid::Uuid;

async fn project(db: &PgPool) -> (Uuid, Uuid) {
    let account = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'F', $2, true)")
        .bind(account)
        .bind(format!("{account}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
        .bind(account)
        .execute(db)
        .await
        .unwrap();
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.code_project (id, account_id, name, size, home) VALUES ($1, $2, 'p', 'small', 'snapshot')")
        .bind(id)
        .bind(account)
        .execute(db)
        .await
        .unwrap();
    (account, id)
}

#[tokio::test]
async fn write_edit_read_remove_and_keep_to_the_owner() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let files = Files::new(db.clone());
    let ((owner, one), (other, two)) = (project(&db).await, project(&db).await);

    files.write(owner, one, "src/main.rs", "fn main() {}\n").await.unwrap();
    files.edit(owner, one, "src/main.rs", "main()", "start()").await.unwrap();
    assert_eq!(
        files.read(owner, one, "src/main.rs").await.unwrap().content,
        "fn main() {}\n".replace("main()", "start()")
    );
    let twice = files.write(owner, one, "a.txt", "x x").await.unwrap();
    assert_eq!(twice.bytes, 3);
    assert_eq!(files.edit(owner, one, "a.txt", "x", "y").await.unwrap_err().0, StatusCode::BAD_REQUEST);
    assert_eq!(files.edit(owner, one, "a.txt", "zz", "y").await.unwrap_err().0, StatusCode::BAD_REQUEST);

    // A file and a folder cannot share a name.
    assert_eq!(files.write(owner, one, "src/main.rs/x", "no").await.unwrap_err().0, StatusCode::CONFLICT);
    assert_eq!(files.write(owner, one, "src", "no").await.unwrap_err().0, StatusCode::CONFLICT);
    assert_eq!(files.write(owner, one, "../x", "no").await.unwrap_err().0, StatusCode::BAD_REQUEST);

    // Another account's reads and writes find nothing of it.
    assert_eq!(files.read(other, one, "src/main.rs").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert_eq!(files.remove(other, one, "src/main.rs").await.unwrap_err().0, StatusCode::NOT_FOUND);
    assert!(files.list(other, one).await.unwrap().is_empty());
    assert!(files.list(other, two).await.unwrap().is_empty());

    // A machine's copy replaces what changed and drops what is gone.
    files
        .sync(owner, one, &[("b.txt".into(), "b".into())], &["b.txt".into(), "a.txt".into()])
        .await
        .unwrap();
    let paths: Vec<String> = files.list(owner, one).await.unwrap().into_iter().map(|entry| entry.path).collect();
    assert_eq!(paths, ["a.txt", "b.txt"]);
    files.remove(owner, one, "a.txt").await.unwrap();
    assert_eq!(files.usage(owner).await.unwrap().files, 1);
}

#[tokio::test]
async fn a_project_keeps_a_limited_number_of_files() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let files = Files::new(db.clone());
    let (account, id) = project(&db).await;
    let many: Vec<(String, String)> = (0..MAX_FILES).map(|n| (format!("f{n}.txt"), "x".into())).collect();
    let seen: Vec<String> = many.iter().map(|(path, _)| path.clone()).collect();
    files.sync(account, id, &many, &seen).await.unwrap();
    assert_eq!(
        files.write(account, id, "one-more.txt", "x").await.unwrap_err().0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    // Replacing one that is there is still fine.
    files.write(account, id, "f0.txt", "changed").await.unwrap();
}

#[tokio::test]
async fn a_swap_never_overwrites_what_somebody_else_wrote() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let files = Files::new(db.clone());
    let ((owner, one), (other, _)) = (project(&db).await, project(&db).await);
    assert!(files.swap(owner, one, "a.txt", None, "1", None).await.unwrap().is_some());
    assert!(files.swap(owner, one, "a.txt", None, "2", None).await.unwrap().is_none(), "it already exists");
    assert!(files.swap(owner, one, "a.txt", Some("old"), "2", None).await.unwrap().is_none());
    assert!(files.swap(owner, one, "a.txt", Some("1"), "2", Some("b.txt")).await.unwrap().is_some());
    assert_eq!(files.read(owner, one, "a.txt").await.unwrap().content, "2");
    assert_eq!(files.read(owner, one, "b.txt").await.unwrap().content, "1");
    assert!(
        files.swap(other, one, "a.txt", Some("2"), "3", None).await.unwrap().is_none(),
        "another account"
    );
}
