//! Who may not, and the rules: requests from strangers, blocks, limits and reports. Through the app's actions.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_messages::{Messages, NEW_THREADS_PER_DAY};
use tara_people::People;
use uuid::Uuid;

struct World {
    db: PgPool,
    people: People,
    messages: Messages,
}

struct Who {
    id: Uuid,
    handle: String,
}

async fn world() -> Option<World> {
    let db = tara_db::testing::pool().await?;
    Some(World {
        people: People::new(db.clone()),
        messages: Messages::new(db.clone()),
        db,
    })
}

impl World {
    /// A member with no profile yet.
    async fn account(&self, name: &str) -> Uuid {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, $2, $3, true)")
            .bind(id)
            .bind(name)
            .bind(format!("{id}@test.local"))
            .execute(&self.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(id)
            .execute(&self.db)
            .await
            .unwrap();
        id
    }

    /// A member others can find and write to.
    async fn member(&self, name: &str) -> Who {
        let id = self.account(name).await;
        let handle = format!("u{}", &id.simple().to_string()[..20]);
        self.people.run(id, "save_profile", json!({"handle": handle, "listed": true})).await.unwrap();
        Who { id, handle }
    }

    async fn run(&self, who: &Who, tool: &str, arguments: Value) -> Result<Value, StatusCode> {
        let once = Uuid::new_v4().to_string();
        self.messages.run(who.id, tool, arguments, &once).await.map_err(|error| error.0)
    }

    async fn send(&self, from: &Who, to: &Who, body: &str) -> Result<Value, StatusCode> {
        self.run(from, "send_message", json!({"to": [to.handle], "body": body})).await
    }

    async fn folder(&self, who: &Who, folder: &str) -> Vec<Value> {
        let listed = self.run(who, "list_messages", json!({"folder": folder})).await.unwrap();
        listed["threads"].as_array().unwrap().clone()
    }

    async fn unread(&self, who: &Who) -> Value {
        self.run(who, "list_messages", json!({})).await.unwrap()["unread"].clone()
    }
}

#[tokio::test]
async fn a_stranger_waits_in_requests_and_a_reply_accepts() {
    let Some(world) = world().await else { return };
    let (ada, bo) = (world.member("Ada").await, world.member("Bo").await);

    let once = Uuid::new_v4().to_string();
    let arguments = json!({"to": [format!("@{}", bo.handle)], "body": "  hello  "});
    let first = world.messages.run(ada.id, "send_message", arguments.clone(), &once).await.unwrap();
    let again = world.messages.run(ada.id, "send_message", arguments, &once).await.unwrap();
    assert_eq!(first, again, "the same request sends nothing twice");
    let thread = first["threadId"].clone();

    assert!(world.folder(&bo, "inbox").await.is_empty());
    let requests = world.folder(&bo, "requests").await;
    assert_eq!(requests[0]["title"], "Ada");
    assert_eq!(requests[0]["last"]["body"], "hello");
    assert_eq!(world.unread(&bo).await, json!({"inbox": 0, "requests": 1}));

    // Reading marks nothing, and a request stays unread until accepted.
    let read = world.run(&bo, "read_messages", json!({"threadId": thread})).await.unwrap();
    assert_eq!(read["messages"].as_array().unwrap().len(), 1);
    assert_eq!(read["canSend"], true);
    world.run(&bo, "mark_messages_read", json!({"threadId": thread})).await.unwrap();
    assert_eq!(world.folder(&bo, "requests").await[0]["unread"], true);

    world.run(&bo, "reply_message", json!({"threadId": thread, "body": "hi"})).await.unwrap();
    assert_eq!(world.folder(&bo, "inbox").await.len(), 1);
    assert!(world.folder(&bo, "requests").await.is_empty());
    assert_eq!(world.unread(&ada).await["inbox"], 1);
    world.run(&ada, "mark_messages_read", json!({"threadId": thread})).await.unwrap();
    assert_eq!(world.unread(&ada).await["inbox"], 0);

    // The two have one conversation, whoever starts.
    assert_eq!(world.send(&bo, &ada, "again").await.unwrap()["threadId"], thread);

    // Having accepted once, a group from the same person lands in the inbox; to a stranger it is a request.
    let cy = world.member("Cy").await;
    world
        .run(&ada, "send_message", json!({"to": [bo.handle, cy.handle], "body": "all", "subject": "Trip"}))
        .await
        .unwrap();
    assert_eq!(world.folder(&bo, "inbox").await[0]["title"], "Trip");
    assert_eq!(world.folder(&cy, "requests").await.len(), 1);
}

#[tokio::test]
async fn a_conversation_does_not_exist_for_anyone_else() {
    let Some(world) = world().await else { return };
    let (ada, bo, eve) = (world.member("Ada").await, world.member("Bo").await, world.member("Eve").await);
    let thread = world.send(&ada, &bo, "private").await.unwrap()["threadId"].clone();
    for (tool, arguments) in [
        ("read_messages", json!({"threadId": thread})),
        ("reply_message", json!({"threadId": thread, "body": "me too"})),
        ("mark_messages_read", json!({"threadId": thread})),
        ("update_conversation", json!({"threadId": thread, "action": "accept"})),
        ("report_conversation", json!({"threadId": thread})),
    ] {
        assert_eq!(world.run(&eve, tool, arguments).await.unwrap_err(), StatusCode::NOT_FOUND, "{tool}");
    }
    assert!(world.folder(&eve, "inbox").await.is_empty() && world.folder(&eve, "requests").await.is_empty());

    // Only listed members can be written to, and no unknown field is taken.
    let quiet = Who {
        id: world.account("Quiet").await,
        handle: "nobody-has-this".into(),
    };
    assert_eq!(world.send(&ada, &quiet, "hi").await.unwrap_err(), StatusCode::NOT_FOUND);
    let odd = json!({"to": [bo.handle], "body": "x", "from": eve.id});
    assert_eq!(world.run(&ada, "send_message", odd).await.unwrap_err(), StatusCode::BAD_REQUEST);
    assert_eq!(world.send(&ada, &ada, "me").await.unwrap_err(), StatusCode::BAD_REQUEST);
    assert_eq!(world.send(&ada, &bo, "   ").await.unwrap_err(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn declining_and_blocking_keep_someone_out() {
    let Some(world) = world().await else { return };
    let (ada, bo) = (world.member("Ada").await, world.member("Bo").await);
    let thread = world.send(&ada, &bo, "hello").await.unwrap()["threadId"].clone();

    world
        .run(&bo, "update_conversation", json!({"threadId": thread, "action": "decline"}))
        .await
        .unwrap();
    world.send(&ada, &bo, "hello?").await.unwrap();
    assert!(world.folder(&bo, "inbox").await.is_empty() && world.folder(&bo, "requests").await.is_empty());
    let hidden = world.run(&bo, "read_messages", json!({"threadId": thread})).await;
    assert_eq!(hidden.unwrap_err(), StatusCode::NOT_FOUND);
    // Writing to them is a change of mind.
    assert_eq!(world.send(&bo, &ada, "ok then").await.unwrap()["threadId"], thread);
    assert_eq!(world.folder(&bo, "inbox").await.len(), 1);

    world
        .people
        .run(bo.id, "block_person", json!({"person": ada.handle, "blocked": true}))
        .await
        .unwrap();
    assert!(world.folder(&bo, "inbox").await.is_empty());
    let reply = world.run(&ada, "reply_message", json!({"threadId": thread, "body": "still there?"})).await;
    assert_eq!(reply.unwrap_err(), StatusCode::CONFLICT);
    assert_eq!(world.send(&ada, &bo, "new").await.unwrap_err(), StatusCode::NOT_FOUND);
    let found = world.people.run(ada.id, "find_people", json!({"query": bo.handle})).await.unwrap();
    assert_eq!(found["people"], json!([]));
    assert_eq!(world.run(&ada, "read_messages", json!({"threadId": thread})).await.unwrap()["canSend"], false);

    world
        .people
        .run(bo.id, "block_person", json!({"person": ada.id, "blocked": false}))
        .await
        .unwrap();
    assert_eq!(world.folder(&bo, "inbox").await.len(), 1);
    world.send(&ada, &bo, "back").await.unwrap();
}

#[tokio::test]
async fn new_conversations_are_limited_and_reports_pause_sending() {
    let Some(world) = world().await else { return };
    let (spam, bo) = (world.member("Spam").await, world.member("Bo").await);
    let start = |subject: String| json!({"to": [bo.handle], "body": "buy", "subject": subject});
    let mut threads = Vec::new();
    for n in 0..NEW_THREADS_PER_DAY {
        threads.push(world.run(&spam, "send_message", start(format!("offer {n}"))).await.unwrap()["threadId"].clone());
    }
    let over = world.run(&spam, "send_message", start("one more".into())).await;
    assert_eq!(over.unwrap_err(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        world.folder(&bo, "requests").await.len(),
        NEW_THREADS_PER_DAY as usize,
        "a refused one leaves nothing behind"
    );

    // Three different people reporting pauses the account; one person reporting three times does not.
    for thread in threads.iter().take(3) {
        world
            .run(&bo, "report_conversation", json!({"threadId": thread, "reason": "spam"}))
            .await
            .unwrap();
    }
    world.run(&spam, "reply_message", json!({"threadId": threads[5], "body": "?"})).await.unwrap();
    for name in ["Cy", "Di"] {
        let other = world.member(name).await;
        let thread: Uuid = serde_json::from_value(threads[10].clone()).unwrap();
        sqlx::query("INSERT INTO core.thread_member (thread_id, account_id, status) VALUES ($1, $2, 'active')")
            .bind(thread)
            .bind(other.id)
            .execute(&world.db)
            .await
            .unwrap();
        world.run(&other, "report_conversation", json!({"threadId": threads[10]})).await.unwrap();
    }
    let paused = world.run(&spam, "reply_message", json!({"threadId": threads[5], "body": "??"})).await;
    assert_eq!(paused.unwrap_err(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn a_profile_is_found_only_when_listed() {
    let Some(world) = world().await else { return };
    let (ada, id) = (world.member("Ada").await, world.account("Zed Unlisted").await);
    let save = async |arguments: Value| world.people.run(id, "save_profile", arguments).await.map_err(|error| error.0);
    assert_eq!(save(json!({"listed": true})).await.unwrap_err(), StatusCode::BAD_REQUEST);
    assert_eq!(save(json!({"handle": ada.handle})).await.unwrap_err(), StatusCode::CONFLICT);
    assert_eq!(save(json!({"handle": "No Spaces"})).await.unwrap_err(), StatusCode::BAD_REQUEST);

    let handle = format!("z{}", &id.simple().to_string()[..20]);
    let saved = save(json!({"handle": handle, "about": " hi "})).await.unwrap();
    assert_eq!((&saved["profile"]["listed"], &saved["profile"]["about"]), (&json!(false), &json!("hi")));
    let found = async || {
        let found = world.people.run(ada.id, "find_people", json!({"query": handle})).await.unwrap();
        found["people"].as_array().unwrap().len()
    };
    assert_eq!(found().await, 0);
    save(json!({"listed": true})).await.unwrap();
    assert_eq!(found().await, 1);
    // What is not sent is kept.
    let kept = world.people.run(id, "get_profile", json!({})).await.unwrap();
    assert_eq!((&kept["profile"]["handle"], &kept["profile"]["about"]), (&json!(handle), &json!("hi")));
}

#[tokio::test]
async fn a_tag_has_one_owner_and_kept_names_are_refused() {
    let Some(world) = world().await else { return };
    let (ada, bob) = (world.account("Ada").await, world.account("Bob").await);
    let claim = async |who: Uuid, tag: &str| world.people.run(who, "save_profile", json!({"handle": tag})).await.map_err(|error| error.0);
    let tag = format!("t{}", &ada.simple().to_string()[..20]);

    // Claimed as typed with a mark and capitals, and then nobody else's however they write it.
    assert_eq!(claim(ada, &format!("@{}", tag.to_uppercase())).await.unwrap()["profile"]["handle"], tag);
    assert_eq!(claim(bob, &tag).await.unwrap_err(), StatusCode::CONFLICT);
    assert_eq!(claim(bob, &format!("@{}", tag.to_uppercase())).await.unwrap_err(), StatusCode::CONFLICT);
    assert!(claim(ada, &tag).await.is_ok());
    // Claiming shows nobody anything: being found is a choice of its own.
    assert_eq!(world.people.by_handle(bob, &tag).await.unwrap_err().0, StatusCode::NOT_FOUND);

    for kept in ["tara", "@Admin", "tara_support"] {
        assert_eq!(claim(bob, kept).await.unwrap_err(), StatusCode::CONFLICT);
    }
    for wrong in ["ab", "a b c", "_bob"] {
        assert_eq!(claim(bob, wrong).await.unwrap_err(), StatusCode::BAD_REQUEST);
    }
    // Two people reaching for the same free tag at once: one gets it.
    let free = format!("r{}", &bob.simple().to_string()[..20]);
    let (one, two) = tokio::join!(claim(ada, &free), claim(bob, &free));
    assert!(one.is_ok() != two.is_ok());
}
