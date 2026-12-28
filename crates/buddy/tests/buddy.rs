//! Who may see and put off what waits for a person, and that it is what truly waits. Needs `TEST_DATABASE_URL`.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, add_scoped_key, encode};
use tara_buddy::{Buddy, Open, router};
use tara_messages::Messages;
use tara_realtime::Realtime;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

struct World {
    db: PgPool,
    auth: Auth,
    messages: Messages,
    app: Router,
}

async fn world(open: Open) -> Option<World> {
    let db = tara_db::testing::pool().await?;
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let messages = Messages::new(db.clone());
    let app = router(Buddy {
        db: db.clone(),
        auth: auth.clone(),
        messages: messages.clone(),
        live: Realtime::off(),
        open,
    });
    Some(World { db, auth, messages, app })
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

struct Who {
    id: Uuid,
    token: String,
    handle: String,
}

impl World {
    async fn member(&self) -> Who {
        let (id, token) = sign_in(&self.db).await;
        sqlx::query("UPDATE public.\"user\" SET email_verified = true WHERE id = $1")
            .bind(id)
            .execute(&self.db)
            .await
            .unwrap();
        let handle = format!("u{}", &id.simple().to_string()[..20]);
        tara_people::People::new(self.db.clone())
            .run(id, "save_profile", json!({"handle": handle, "listed": true}))
            .await
            .unwrap();
        Who { id, token, handle }
    }

    async fn act(&self, who: &Who, tool: &str, arguments: Value) -> Value {
        self.messages.run(who.id, tool, arguments, &Uuid::new_v4().to_string()).await.unwrap()
    }

    async fn send(&self, from: &Who, to: &Who, body: &str) -> Value {
        self.act(from, "send_message", json!({"to": [to.handle], "body": body})).await["threadId"].clone()
    }

    async fn now(&self, who: &Who) -> Value {
        let (status, body) = request(&self.app, Some(&who.token), "GET", "/v1/buddy", None).await;
        assert_eq!(status, StatusCode::OK);
        body["now"].clone()
    }

    async fn post(&self, who: &Who, what: &str, need: &Value) -> StatusCode {
        let body = json!({"source": need["source"], "item": need["item"]});
        request(&self.app, Some(&who.token), "POST", &format!("/v1/buddy/{what}"), Some(body)).await.0
    }

    /// A chat where Tara waits for an answer. Returns the chat and the turn.
    async fn asked(&self, who: Uuid, kind: &str, body: Value, minutes: i32) -> (Uuid, Uuid) {
        let (chat, turn) = (Uuid::new_v4(), Uuid::new_v4());
        sqlx::query("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 'Shop')")
            .bind(chat)
            .bind(who)
            .execute(&self.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.turn (id, chat_id, account_id, model, status) VALUES ($1, $2, $3, 'm', 'waiting')")
            .bind(turn)
            .bind(chat)
            .bind(who)
            .execute(&self.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO core.ask (turn_id, call_id, kind, body, expires_at) VALUES ($1, 'c1', $2, $3, now() + make_interval(mins => $4))")
            .bind(turn)
            .bind(kind)
            .bind(body)
            .bind(minutes)
            .execute(&self.db)
            .await
            .unwrap();
        (chat, turn)
    }
}

#[tokio::test]
async fn only_the_person_signed_in_and_let_in_may_use_it() {
    let Some(world) = world(Open::Everyone).await else { return };
    let who = world.member().await;
    let key = add_scoped_key(&world.auth, who.id, "open", "gateway", &[], None, None).await.unwrap().key;
    let which = json!({"source": "messages", "item": "x"});
    let look = json!({"choice": "whale", "throws": "own"});
    let routes = [
        ("GET", "/v1/buddy", None),
        ("GET", "/v1/buddy/sky", None),
        ("PUT", "/v1/buddy/look", Some(look)),
        ("POST", "/v1/buddy/later", Some(which.clone())),
        ("POST", "/v1/buddy/done", Some(which)),
    ];
    for (method, uri, body) in routes.clone() {
        assert_eq!(request(&world.app, None, method, uri, body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(request(&world.app, Some(&key), method, uri, body).await.0, StatusCode::FORBIDDEN);
    }

    // Staff only: someone else is told it is not open, and the rest is not there.
    let Some(closed) = self::world(Open::Staff).await else { return };
    assert_eq!(request(&closed.app, Some(&who.token), "GET", "/v1/buddy", None).await.1, json!({"open": false}));
    for (method, uri, body) in routes.into_iter().skip(1) {
        assert_eq!(request(&closed.app, Some(&who.token), method, uri, body).await.0, StatusCode::NOT_FOUND);
    }
}

#[tokio::test]
async fn a_message_waits_until_it_is_answered_and_gives_one_star() {
    let Some(world) = world(Open::Everyone).await else { return };
    let (me, friend, other) = (world.member().await, world.member().await, world.member().await);
    assert_eq!(world.now(&me).await["next"], Value::Null);

    // A stranger first: a choice, never words.
    let thread = world.send(&friend, &me, "Hello, may I?").await;
    let need = world.now(&me).await["next"].clone();
    assert_eq!((need["kind"].as_str(), &need["words"]), (Some("request"), &Value::Null));
    assert_eq!(need["choices"][0]["run"]["arguments"], json!({"threadId": thread, "action": "accept"}));
    // Not dealt with yet, so no star; and someone else cannot touch it at all.
    assert_eq!(world.post(&me, "done", &need).await, StatusCode::CONFLICT);
    for what in ["later", "done"] {
        assert_eq!(world.post(&other, what, &need).await, StatusCode::NOT_FOUND);
    }
    assert_eq!(world.now(&other).await["next"], Value::Null);

    world.act(&me, "update_conversation", json!({"threadId": thread, "action": "accept"})).await;
    // Saying yes leaves the words themselves to be answered, or not, as in any conversation.
    let need = world.now(&me).await["next"].clone();
    assert_eq!((need["kind"].as_str(), need["words"]["field"].as_str()), (Some("message"), Some("body")));

    // Later hides it; a newer message is a new thing.
    assert_eq!(world.post(&me, "later", &need).await, StatusCode::NO_CONTENT);
    let now = world.now(&me).await;
    assert_eq!((&now["next"], now["later"]["item"] == need["item"]), (&Value::Null, true));
    assert!(now["againIn"].as_i64().unwrap() > 0);
    world.act(&friend, "reply_message", json!({"threadId": thread, "body": "Still there?"})).await;
    let need = world.now(&me).await["next"].clone();
    assert_eq!(need["text"], json!(["Hello, may I?", "Still there?"]));
    // While they answer, a newer message joins what they hold; someone else holds nothing.
    let holding = format!("/v1/buddy?source=messages&item={}:1", thread.as_str().unwrap());
    let held = |token: String| {
        let holding = holding.clone();
        let app = world.app.clone();
        async move { request(&app, Some(&token), "GET", &holding, None).await.1["now"]["held"].clone() }
    };
    assert_eq!(held(me.token.clone()).await["item"], need["item"]);
    assert_eq!(held(other.token.clone()).await, Value::Null);

    world.act(&me, "reply_message", json!({"threadId": thread, "body": "Yes!"})).await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
    assert_eq!(world.post(&me, "done", &need).await, StatusCode::NO_CONTENT);
    assert_eq!(world.post(&me, "done", &need).await, StatusCode::NO_CONTENT);
    assert_eq!(world.now(&me).await["stars"], json!(["messages"]));
    let (_, sky) = request(&world.app, Some(&me.token), "GET", "/v1/buddy/sky", None).await;
    assert_eq!(sky["stars"].as_array().unwrap().len(), 1);
    // Still nobody else's.
    assert_eq!(world.post(&other, "done", &need).await, StatusCode::NOT_FOUND);

    // A muted conversation is not brought.
    world.act(&friend, "reply_message", json!({"threadId": thread, "body": "One more"})).await;
    world.act(&me, "update_conversation", json!({"threadId": thread, "action": "mute"})).await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
}

#[tokio::test]
async fn taras_questions_are_brought_from_other_chats_only_to_their_person() {
    let Some(world) = world(Open::Everyone).await else { return };
    let (me, friend, other) = (world.member().await, world.member().await, world.member().await);
    let thread = world.send(&friend, &me, "Hi").await;
    world.act(&me, "update_conversation", json!({"threadId": thread, "action": "accept"})).await;
    let question = json!({"question": "Which colour?", "options": ["Red", "Blue"]});
    let (chat, turn) = world.asked(me.id, "question", question, 600).await;

    // People before Tara, unless the answer stops mattering soon.
    assert_eq!(world.now(&me).await["next"]["kind"], "message");
    sqlx::query("UPDATE core.ask SET expires_at = now() + interval '20 minutes' WHERE turn_id = $1")
        .bind(turn)
        .execute(&world.db)
        .await
        .unwrap();
    let need = world.now(&me).await["next"].clone();
    assert_eq!((need["kind"].as_str(), need["text"][0].as_str()), (Some("question"), Some("Which colour?")));
    assert_eq!(
        need["choices"][1],
        json!({"label": "Blue", "run": {"kind": "ask", "chat": chat, "turn": turn, "call": "c1"}})
    );
    assert_eq!(world.now(&other).await["next"], Value::Null);
    assert_eq!(world.post(&other, "later", &need).await, StatusCode::NOT_FOUND);

    // Open in front of them, it is already seen.
    let (_, here) = request(&world.app, Some(&me.token), "GET", &format!("/v1/buddy?chat={chat}"), None).await;
    assert_eq!(here["now"]["next"]["kind"], "message");

    // An answer given anywhere ends it.
    sqlx::query("UPDATE core.ask SET answered_at = now(), answer = '{}' WHERE turn_id = $1")
        .bind(turn)
        .execute(&world.db)
        .await
        .unwrap();
    assert_eq!(world.post(&other, "done", &need).await, StatusCode::NOT_FOUND);
    assert_eq!(world.post(&me, "done", &need).await, StatusCode::NO_CONTENT);

    // A yes to an action is given in the chat, where the whole of it is read: no buttons and no words here.
    world.asked(me.id, "approval", json!({"tool": "delete_note", "arguments": {}}), 20).await;
    let need = world.now(&me).await["next"].clone();
    assert_eq!(
        (need["kind"].as_str(), &need["choices"], &need["words"]),
        (Some("approval"), &json!([]), &Value::Null)
    );
}

#[tokio::test]
async fn the_choice_is_the_accounts_and_an_app_can_be_quieted() {
    let Some(world) = world(Open::Everyone).await else { return };
    let (me, friend) = (world.member().await, world.member().await);
    world.send(&friend, &me, "Hi").await;
    let put = |look: Value| request(&world.app, Some(&me.token), "PUT", "/v1/buddy/look", Some(look));
    assert_eq!(world.now(&me).await["look"], Value::Null);
    let look = json!({"choice": "whale", "name": "Momo", "throws": "own", "quiet": ["messages"]});
    assert_eq!(put(look.clone()).await.0, StatusCode::NO_CONTENT);
    let now = world.now(&me).await;
    assert_eq!((&now["look"], &now["next"]), (&look, &Value::Null));
    for wrong in [
        json!({"choice": "Wh ale", "throws": "own"}),
        json!({"choice": "whale", "throws": "own", "name": "n".repeat(21)}),
        json!({"choice": "whale", "throws": "own", "quiet": ["servers"]}),
    ] {
        assert_eq!(put(wrong).await.0, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn a_full_drawing_starts_a_new_one() {
    let Some(world) = world(Open::Everyone).await else { return };
    let me = world.member().await;
    for n in 0..9 {
        sqlx::query("INSERT INTO core.buddy_item (account_id, source, item, done_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4))")
            .bind(me.id)
            .bind(if n == 8 { "chat" } else { "messages" })
            .bind(n.to_string())
            .bind(f64::from(n))
            .execute(&world.db)
            .await
            .unwrap();
    }
    let now = world.now(&me).await;
    assert_eq!((now["drawings"].as_i64(), &now["stars"]), (Some(1), &json!(["messages", "chat"])));
}

/// A Fellow with one task, its channel, and what its runs left behind.
struct Bao {
    fellow: Uuid,
    task: Uuid,
}

impl World {
    async fn sql(&self, sql: &str, ids: &[Uuid]) {
        let mut query = sqlx::query(sql);
        for id in ids {
            query = query.bind(id);
        }
        query.execute(&self.db).await.unwrap();
    }

    async fn fellow(&self, account: Uuid) -> Bao {
        let (fellow, task) = (Uuid::new_v4(), Uuid::new_v4());
        self.sql("INSERT INTO core.fellow (id, account_id, name, brief, model, schedule, runs, updates_seen_at, trouble_seen_at) VALUES ($1, $2, 'Bao', 'b', 'm', 'null', 3, now() - interval '1 day', now() - interval '1 day')", &[fellow, account]).await;
        self.sql(
            "INSERT INTO core.chat (id, account_id, title, kind) VALUES ($1, $2, 'Bao', 'fellow')",
            &[fellow, account],
        )
        .await;
        self.sql(
            "INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule) VALUES ($1, $2, $3, 'Check the news', '{\"rule\": {\"kind\": \"every\", \"seconds\": 300}}')",
            &[task, fellow, account],
        )
        .await;
        Bao { fellow, task }
    }

    /// One run that ended `minutes` ago. A good one posts its update in the channel, as the worker does.
    async fn ran(&self, account: Uuid, bao: &Bao, status: &str, minutes: i32) -> Uuid {
        let (chat, run) = (Uuid::new_v4(), Uuid::new_v4());
        self.sql(
            "INSERT INTO core.chat (id, account_id, title, kind, fellow_task_id) VALUES ($1, $2, 't', 'fellow_task', $3)",
            &[chat, account, bao.task],
        )
        .await;
        self.sql(&format!("INSERT INTO core.turn (id, chat_id, account_id, model, status, finished_at, fellow_task_id) VALUES ($1, $2, $3, 'm', '{status}', now() - interval '{minutes} minutes', $4)"), &[run, chat, account, bao.task]).await;
        self.sql("UPDATE core.fellow SET last_turn = $2 WHERE id = $1", &[bao.fellow, run]).await;
        if status == "done" {
            let update = Uuid::new_v4();
            self.sql(&format!("INSERT INTO core.turn (id, chat_id, account_id, model, status, finished_at, fellow_update_for) VALUES ($1, $2, $3, 'm', 'done', now() - interval '{minutes} minutes', $4)"), &[update, bao.fellow, account, run]).await;
            self.sql("INSERT INTO core.message (turn_id, body) VALUES ($1, '{\"role\": \"assistant\", \"content\": \"Three stories.\", \"tara_fellow_update\": {\"task\": \"Check the news\"}}')", &[update]).await;
        }
        run
    }

    /// Presses one of the answers, as the web does.
    async fn press(&self, who: &Who, need: &Value, label: &str) {
        let choice = need["choices"].as_array().unwrap().iter().find(|choice| choice["label"] == label).unwrap();
        let run = &choice["run"];
        assert_eq!((run["kind"].as_str(), run["app"].as_str()), (Some("action"), Some("fellows")));
        let fellows = tara_fellows::Fellows::new(self.db.clone(), "m");
        let tool = fellows.specs().into_iter().find(|spec| spec.action == run["action"]).unwrap();
        assert!(!tool.ask_first);
        fellows.run(who.id, tool.name, run["arguments"].clone()).await.unwrap();
    }
}

#[tokio::test]
async fn a_fellows_result_is_brought_once_to_its_person_only() {
    let Some(world) = world(Open::Everyone).await else { return };
    let (me, other) = (world.member().await, world.member().await);
    let bao = world.fellow(me.id).await;
    assert_eq!(world.now(&me).await["next"], Value::Null);

    world.ran(me.id, &bao, "done", 30).await;
    let need = world.now(&me).await["next"].clone();
    assert_eq!(
        (need["source"].as_str(), need["kind"].as_str(), need["from"].as_str()),
        (Some("fellows"), Some("update"), Some("Bao"))
    );
    assert_eq!(
        (&need["text"], &need["about"], &need["more"]),
        (&json!(["Three stories."]), &json!("Check the news"), &json!(false))
    );
    assert_eq!((&need["words"], &need["place"]), (&Value::Null, &json!(bao.fellow)));
    // Nobody else sees it, puts it off, gets its star or marks it.
    assert_eq!(world.now(&other).await["next"], Value::Null);
    for what in ["later", "done"] {
        assert_eq!(world.post(&other, what, &need).await, StatusCode::NOT_FOUND);
    }
    let fellows = tara_fellows::Fellows::new(world.db.clone(), "m");
    let marked = fellows.run(other.id, "mark_fellow_seen", json!({"fellowId": bao.fellow})).await;
    assert_eq!(marked.unwrap_err().0, StatusCode::NOT_FOUND);
    // Its channel is in front of them.
    let (_, here) = request(&world.app, Some(&me.token), "GET", &format!("/v1/buddy?chat={}", bao.fellow), None).await;
    assert_eq!(here["now"]["next"], Value::Null);

    // Later is for the Fellow, not for this one result: the next run does not bring it right back.
    assert_eq!(world.post(&me, "later", &need).await, StatusCode::NO_CONTENT);
    world.ran(me.id, &bao, "done", 20).await;
    let now = world.now(&me).await;
    assert_eq!((&now["next"], &now["later"]["more"]), (&Value::Null, &json!(true)));
    world.sql("DELETE FROM core.buddy_item WHERE account_id = $1", &[me.id]).await;

    // The first is held while a newer one arrives: they see the newest.
    let newest = world.now(&me).await["next"].clone();
    let holding = format!("/v1/buddy?source=fellows&item={}", need["item"].as_str().unwrap());
    let held = request(&world.app, Some(&me.token), "GET", &holding, None).await.1["now"]["held"].clone();
    assert_eq!(held["item"], newest["item"]);

    // Saying "Got it" to the older one leaves the newer one.
    assert_eq!(world.post(&me, "done", &newest).await, StatusCode::CONFLICT);
    world.press(&me, &need, "Got it").await;
    assert_eq!(world.now(&me).await["next"]["item"], newest["item"]);
    world.press(&me, &newest, "Got it").await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
    assert_eq!(world.post(&me, "done", &newest).await, StatusCode::NO_CONTENT);
    assert_eq!(world.now(&me).await["stars"], json!(["fellows"]));

    // Quieted, nothing of theirs is brought.
    world.ran(me.id, &bao, "done", 1).await;
    let look = json!({"choice": "whale", "name": "", "throws": "own", "quiet": ["fellows"]});
    assert_eq!(
        request(&world.app, Some(&me.token), "PUT", "/v1/buddy/look", Some(look)).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(world.now(&me).await["next"], Value::Null);
}

#[tokio::test]
async fn a_fellow_that_fails_or_stops_is_brought_before_good_news() {
    let Some(world) = world(Open::Everyone).await else { return };
    let me = world.member().await;
    let bao = world.fellow(me.id).await;
    world.ran(me.id, &bao, "done", 30).await;
    let failed = world.ran(me.id, &bao, "failed", 20).await;

    let need = world.now(&me).await["next"].clone();
    assert_eq!(
        (need["kind"].as_str(), &need["item"]),
        (Some("trouble"), &json!(format!("{}:failed-{failed}", bao.fellow)))
    );
    world.press(&me, &need, "Got it").await;
    assert_eq!(world.post(&me, "done", &need).await, StatusCode::NO_CONTENT);
    // The result from before it was not read, so it still waits.
    let result = world.now(&me).await["next"].clone();
    assert_eq!(result["kind"], "update");
    world.press(&me, &result, "Got it").await;

    // Stopped by its failures, as the clock does it; one the person paused says nothing.
    let stop = async |why: &str| {
        sqlx::query("UPDATE core.fellow SET enabled = false, last_turn = NULL, paused_reason = $2, updated_at = now() WHERE id = $1")
            .bind(bao.fellow)
            .bind(why)
            .execute(&world.db)
            .await
            .unwrap();
    };
    stop("Paused by you").await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
    stop(tara_fellows::STOPPED_BY_FAILURES).await;
    let need = world.now(&me).await["next"].clone();
    assert_eq!(need["item"], json!(format!("{}:stopped-3", bao.fellow)));
    world.press(&me, &need, "Leave it off").await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
    stop(tara_fellows::STOPPED_BY_FAILURES).await;
    world.press(&me, &need, "Turn it back on").await;
    let on: bool = sqlx::query_scalar("SELECT enabled FROM core.fellow WHERE id = $1")
        .bind(bao.fellow)
        .fetch_one(&world.db)
        .await
        .unwrap();
    assert!(on);
    assert_eq!(world.now(&me).await["next"], Value::Null);
}

/// A team's Fellows speak in the team, not to one person's buddy.
#[tokio::test]
async fn a_teams_fellow_is_not_brought() {
    let Some(world) = world(Open::Everyone).await else { return };
    let me = world.member().await;
    let bao = world.fellow(me.id).await;
    world.ran(me.id, &bao, "done", 5).await;
    world.sql("UPDATE core.fellow SET member_id = $2 WHERE id = $1", &[bao.fellow, me.id]).await;
    assert_eq!(world.now(&me).await["next"], Value::Null);
}

#[tokio::test]
async fn what_ended_in_the_background_is_brought_to_its_person_until_they_read_it() {
    let Some(world) = world(Open::Everyone).await else { return };
    let (who, other) = (world.member().await, world.member().await);
    let (chat, first, reply) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    world
        .sql("INSERT INTO core.chat (id, account_id, title) VALUES ($1, $2, 'Training')", &[chat, who.id])
        .await;
    for turn in [first, reply] {
        world
            .sql(
                "INSERT INTO core.turn (id, chat_id, account_id, model, status, finished_at) VALUES ($1, $2, $3, 'm', 'done', now())",
                &[turn, chat, who.id],
            )
            .await;
    }
    world
        .sql(
            "INSERT INTO core.message (turn_id, body) VALUES ($1, '{\"role\": \"assistant\", \"content\": \"It is trained.\"}')",
            &[reply],
        )
        .await;
    world.sql("INSERT INTO core.background_job (account_id, chat_id, turn_id, call_id, tool, status, ended_at, woken, wake_turn) VALUES ($1, $2, $3, 'c', 'run_command', 'done', now(), true, $4)", &[who.id, chat, first, reply]).await;
    let next = |who: &Who, query: String| {
        let (app, token) = (world.app.clone(), who.token.clone());
        async move { request(&app, Some(&token), "GET", &format!("/v1/buddy{query}"), None).await.1["now"]["next"].clone() }
    };
    let need = next(&who, String::new()).await;
    assert_eq!(
        (need["kind"].as_str(), need["from"].as_str(), need["text"][0].as_str()),
        (Some("update"), Some("Tara"), Some("It is trained.")),
        "{need}"
    );
    assert_eq!(need["choices"][0]["run"]["kind"], "job");
    assert!(next(&other, String::new()).await.is_null(), "it is not theirs");
    assert!(next(&who, format!("?chat={chat}")).await.is_null(), "it is in front of them");
    assert_eq!(world.post(&who, "done", &need).await, StatusCode::CONFLICT);
    world.sql("UPDATE core.background_job SET seen_at = now() WHERE chat_id = $1", &[chat]).await;
    assert!(next(&who, String::new()).await.is_null());
    assert_eq!(world.post(&other, "done", &need).await, StatusCode::NOT_FOUND);
    assert_eq!(world.post(&who, "done", &need).await, StatusCode::NO_CONTENT);
}
