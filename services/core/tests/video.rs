//! The video app's refusals: only the person's own files, and only an edit that makes sense. No ffmpeg is needed.
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, Jwt};
use tara_core::video_app;
use tara_spaces::{Spaces, Storage};
use uuid::Uuid;

async fn person(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'Mya Test', $2, true)")
        .bind(id)
        .bind(format!("{id}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(id)
        .execute(db)
        .await
        .unwrap();
    id
}

#[tokio::test]
async fn only_ones_own_files_and_only_a_whole_request() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let key = DecodingKey::from_secret(b"test-only-secret-test-only-secret");
    let auth = Auth::new(db.clone(), reqwest::Client::new(), Jwt::fixed("test", Algorithm::HS256, key));
    let folder = std::env::temp_dir().join(format!("tara-video-app-{}", Uuid::new_v4()));
    let spaces = Spaces::new(db.clone(), auth, Storage::Folder(folder.clone()), b"file addresses");
    let (owner, other) = (person(&db).await, person(&db).await);
    let mut song = b"ID3\x04\0\0\0\0\0\0".to_vec();
    song.extend([0xff, 0xfb, 0x90, 0x00].iter().cycle().take(4000));
    let saved = spaces.save_file(owner, None, "song.mp3", &song, "one").await.unwrap();
    let id = saved["fileId"].as_str().unwrap().to_owned();

    let said = async |account: Uuid, arguments: Value| video_app::edit(&spaces, account, arguments, "two").await.unwrap_err();
    // By id, by name, as a clip, a sound, a layer or the music: someone else's file does not exist.
    for arguments in [
        json!({"file": id, "steps": []}),
        json!({"file": "song.mp3", "steps": []}),
        json!({"clips": [{"file": id}], "steps": []}),
        json!({"sounds": [{"file": id, "at": 0, "end": 1}], "output": "mp3", "steps": []}),
    ] {
        let answer = said(other, arguments.clone()).await;
        assert!(answer.contains("No such file"), "{arguments}: {answer}");
        // Its owner gets past that, to the tool itself.
        let answer = said(owner, arguments.clone()).await;
        assert!(!answer.contains("No such file"), "{arguments}: {answer}");
    }
    for (arguments, expected) in [
        (json!({"steps": []}), "Give `file`"),
        (json!({"file": id, "clips": [{"file": id}], "steps": []}), "Give `file`"),
        (json!({"clips": [], "steps": []}), "at least one clip"),
        (json!({"clips": vec![json!({"file": id}); 21], "steps": []}), "At most 20 clips"),
        (json!({"clips": [{"file": id, "path": "/etc/passwd"}], "steps": []}), "Invalid arguments"),
        (json!({"clips": [{"file": id, "look": "movie=x"}], "steps": []}), "Invalid arguments"),
        (
            json!({"file": id, "layers": [{"image": "not base64!", "x": 0, "y": 0, "width": 1}], "steps": []}),
            "not base64",
        ),
        (
            json!({"file": id, "layers": [{"x": 0, "y": 0, "width": 1}], "steps": []}),
            "`file` or an `image`",
        ),
    ] {
        let answer = said(owner, arguments.clone()).await;
        assert!(answer.contains(expected), "{arguments}: {answer}");
    }
    std::fs::remove_dir_all(folder).ok();
}
