//! The Example app's contract tests: no database, no network. Run with `cargo test -p tara-example-app`.
use serde_json::json;
use tara_app_kit::{OrbitApp, discover, validate_app};
use tara_example_app::{ExampleApp, manifest, specs};
use uuid::Uuid;

#[test]
fn manifest_and_actions_validate() {
    assert_eq!(validate_app(&manifest(), &specs()), Vec::<String>::new());
}

#[test]
fn actions_are_findable_by_what_a_person_would_say() {
    let actions = specs();
    let found = discover(&manifest(), &actions, "save a title");
    assert_eq!(found.first().map(|action| action.name), Some("example_save"));
    let found = discover(&manifest(), &actions, "show my items");
    assert!(!found.is_empty());
}

#[tokio::test]
async fn list_is_read_only_and_save_asks_first() {
    let app = ExampleApp::new();
    let account = Uuid::new_v4();
    let list = app.run(account, "example_list", json!({"query": "hello"}), "once-1").await.unwrap();
    assert_eq!(list, json!({"items": [], "query": "hello"}));

    let saved = app.run(account, "example_save", json!({"title": "  Hello   world "}), "once-2").await.unwrap();
    assert_eq!(saved, json!({"id": "once-2", "title": "Hello world"}));

    assert!(app.run(account, "example_save", json!({"title": ""}), "once-3").await.is_err());
    assert!(app.run(account, "missing", json!({}), "once-4").await.is_err());

    let save = specs().into_iter().find(|spec| spec.name == "example_save").unwrap();
    assert!(save.ask_first, "a change asks the person first");
    let list = specs().into_iter().find(|spec| spec.name == "example_list").unwrap();
    assert!(!list.ask_first, "a read needs no yes");
}
