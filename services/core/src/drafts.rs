//! Drafts of a picture Tara is working on. A draft is never a file: it is the source and the steps of the calls that
//! made it, which the chat already keeps, and the same steps give the same picture. So nothing reaches the person's
//! Spaces until `finish_picture`. The newest drafts stay in memory; one that is gone (a restart, another copy of the
//! core) is drawn again from its steps.

use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, PoisonError},
};

use serde_json::{Value, json};
use uuid::Uuid;

use crate::chat_tools::{ChatTools, picture_bytes, turn_of};

/// Passes one draft may build on, so one that is gone never takes long to draw again.
const MAX_PASSES: usize = 12;
/// What all drafts in memory may take together.
const MEMORY: usize = 64 * 1024 * 1024;

type Bytes = Arc<Vec<u8>>;

/// The newest drafts' pictures, by the call that made each. Oldest out first.
#[derive(Default)]
struct Memory {
    held: VecDeque<(String, Bytes)>,
    size: usize,
}

impl Memory {
    fn get(&self, call: &str) -> Option<Bytes> {
        self.held.iter().find(|(held, _)| held == call).map(|(_, picture)| picture.clone())
    }

    fn put(&mut self, call: &str, picture: &Bytes, most: usize) {
        if picture.len() > most || self.get(call).is_some() {
            return;
        }
        self.size += picture.len();
        self.held.push_back((call.to_owned(), picture.clone()));
        while self.size > most {
            let Some((_, old)) = self.held.pop_front() else { break };
            self.size -= old.len();
        }
    }
}

static DRAWN: Mutex<Memory> = Mutex::new(Memory {
    held: VecDeque::new(),
    size: 0,
});

/// What `edit_picture_file` is given. Unknown names are ignored, so an older call can still be drawn again.
#[derive(serde::Deserialize)]
struct Edit {
    attached: Option<usize>,
    file: Option<String>,
    draft: Option<String>,
    space: Option<String>,
    steps: Vec<tara_design::Step>,
}

/// Where a chain of drafts began: the photo or file nobody has changed.
struct Origin {
    name: String,
    /// The Space the file came from, if it is one.
    space: Option<String>,
    picture: Bytes,
}

/// The short name Tara gives a draft back by. Call ids are random (`call_` and 32 letters), so eight are enough in one chat.
fn draft_name(call: &str) -> String {
    format!("draft-{}", call.trim_start_matches("call_").chars().take(8).collect::<String>())
}

impl ChatTools {
    /// The calls a draft was made by, first pass first. Only calls of this person's own chat are looked at.
    async fn passes(&self, account: Uuid, turn: Uuid, draft: &str) -> Result<Vec<(Uuid, String, Edit)>, String> {
        let calls = tara_chat::tool_calls(&self.db, account, turn, "edit_picture_file")
            .await
            .map_err(|error| error.1)?;
        let mut chain = Vec::new();
        let mut wanted = Some(draft.to_owned());
        while let Some(name) = wanted {
            if chain.len() >= MAX_PASSES {
                return Err(format!(
                    "A draft builds on at most {MAX_PASSES} passes. Finish this one, then go on from the saved file."
                ));
            }
            let (turn, call, arguments) = calls
                .iter()
                .find(|(_, call, _)| draft_name(call) == name)
                .ok_or("There is no such draft in this chat. Give the `draft` an edit_picture_file call returned.")?;
            let edit: Edit = serde_json::from_str(arguments).map_err(|_| "That draft cannot be read again. Start from the photo.")?;
            wanted = edit.draft.clone();
            chain.push((*turn, call.clone(), edit));
        }
        chain.reverse();
        Ok(chain)
    }

    async fn origin(&self, account: Uuid, turn: Uuid, edit: &Edit) -> Result<Origin, String> {
        match (edit.attached, &edit.file) {
            (Some(number), None) => {
                let sent = tara_chat::sent_picture(&self.db, account, turn, number)
                    .await
                    .map_err(|error| error.1)?
                    .ok_or("There is no such picture in this chat. Ask the person to send it.")?;
                let (bytes, ending) = picture_bytes(&sent.url).ok_or("That picture is not a JPEG, PNG or WebP.")?;
                Ok(Origin {
                    // Named after its message, so two photos never share a name.
                    name: format!("photo-{}-{number}.{ending}", sent.message),
                    space: None,
                    picture: Arc::new(bytes),
                })
            }
            (None, Some(file)) => {
                let bytes = self
                    .spaces
                    .read_own_file(account, edit.space.as_deref(), file, tara_spaces::rules::MAX_FILE)
                    .await
                    .map_err(|error| error.1)?;
                Ok(Origin {
                    name: file.clone(),
                    space: edit.space.clone(),
                    picture: Arc::new(bytes),
                })
            }
            _ => Err("Give one of `attached` (a picture sent in this chat), `file` (a picture in Spaces) or `draft` (an earlier pass).".into()),
        }
    }

    /// A draft's picture, and what it began from. Drawn again from the last pass still in memory.
    async fn draft(&self, account: Uuid, turn: Uuid, name: &str) -> Result<(Origin, Bytes), String> {
        let passes = self.passes(account, turn, name).await?;
        let (first_turn, _, first) = passes.first().ok_or("There is no such draft in this chat.")?;
        let origin = self.origin(account, *first_turn, first).await?;
        let held = {
            let drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
            passes
                .iter()
                .enumerate()
                .rev()
                .find_map(|(at, (_, call, _))| drawn.get(call).map(|picture| (at + 1, picture)))
        };
        let (from, mut picture) = held.unwrap_or_else(|| (0, origin.picture.clone()));
        for (_, call, edit) in passes.into_iter().skip(from) {
            picture = draw(&call, &picture, edit.steps).await?;
        }
        Ok((origin, picture))
    }

    /// One pass over a photo, a file or an earlier draft. The result is a draft: not saved, and not shown to the person.
    pub(crate) async fn edit_picture_file(&self, account: Uuid, arguments: Value, once: &str) -> Result<Value, String> {
        if arguments.get("saveAs").is_some() {
            return Err("This makes a draft and saves nothing. Leave out saveAs, and call finish_picture with it when the picture is ready.".into());
        }
        let edit: Edit = serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))?;
        if edit.steps.is_empty() || edit.steps.len() > tara_design::MAX_STEPS {
            return Err(format!("Send 1 to {} steps.", tara_design::MAX_STEPS));
        }
        let turn = turn_of(once).ok_or("There is no chat to work in.")?;
        let call = once.split_once(':').map_or("", |(_, call)| call);
        let before = match &edit.draft {
            Some(_) if edit.attached.is_some() || edit.file.is_some() => {
                return Err("Give one of `attached`, `file` or `draft`.".into());
            }
            Some(draft) => {
                if self.passes(account, turn, draft).await?.len() >= MAX_PASSES {
                    return Err(format!("That draft has had {MAX_PASSES} passes. Finish it with finish_picture."));
                }
                self.draft(account, turn, draft).await?.1
            }
            None => self.origin(account, turn, &edit).await?.picture,
        };
        draw(call, &before, edit.steps).await?;
        Ok(json!({
            "draft": draft_name(call),
            "note": "A draft: not saved, and the person cannot see it. Look at it with compare_picture and this `draft`. Another pass: edit_picture_file with this `draft`. Ready: finish_picture with this `draft` saves it and shows it to them."
        }))
    }

    /// The end of the work: the draft becomes a file in the person's Space, and its card shows in the reply.
    pub(crate) async fn finish_picture(&self, account: Uuid, arguments: Value, once: &str) -> Result<Value, String> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct Input {
            draft: String,
            save_as: Option<String>,
            space: Option<String>,
        }
        let input: Input = serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))?;
        let turn = turn_of(once).ok_or("There is no chat to work in.")?;
        let (origin, picture) = self.draft(account, turn, &input.draft).await?;
        let name = saved_name(&origin.name, input.save_as)?;
        let space = input.space.or(origin.space);
        let mut answer = self
            .spaces
            .save_file(account, space.as_deref(), &name, &picture, once)
            .await
            .map_err(|error| error.1)?;
        answer["note"] = "Saved, and shown to the person in this reply: they can tap it to open it, or download it. They need not press anything.".into();
        Ok(answer)
    }

    /// What `compare_picture` looks at: a draft beside what it began from, or two files in a Space.
    pub(crate) async fn compared(&self, account: Uuid, turn: Option<Uuid>, draft: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
        let turn = turn.ok_or("There is no chat to work in.")?;
        let (origin, picture) = self.draft(account, turn, draft).await?;
        Ok((origin.picture.to_vec(), picture.to_vec()))
    }
}

/// Runs one pass and keeps its picture in memory for the next.
async fn draw(call: &str, before: &Bytes, steps: Vec<tara_design::Step>) -> Result<Bytes, String> {
    let done = Arc::new(tara_design::edit_photo(before.to_vec(), steps).await.map_err(|error| error.1)?);
    DRAWN.lock().unwrap_or_else(PoisonError::into_inner).put(call, &done, MEMORY);
    Ok(done)
}

/// The finished file's name: a PNG, and never the original's.
fn saved_name(original: &str, wanted: Option<String>) -> Result<String, String> {
    let stem = original.rsplit_once('.').map_or(original, |(stem, _)| stem);
    let mut name = wanted.unwrap_or_else(|| format!("{stem}-edited.png")).replace(['/', '\\'], "-");
    if !name.to_ascii_lowercase().ends_with(".png") {
        name.push_str(".png");
    }
    if name.eq_ignore_ascii_case(original) {
        return Err("Choose another name: that one is the original's.".into());
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_lets_the_oldest_go_first() {
        let mut memory = Memory::default();
        let picture = |size: usize| Arc::new(vec![0; size]);
        memory.put("a", &picture(4), 10);
        memory.put("b", &picture(4), 10);
        memory.put("b", &picture(4), 10);
        assert_eq!(memory.size, 8, "the same call is held once");
        memory.put("c", &picture(4), 10);
        assert!(memory.get("a").is_none());
        assert!(memory.get("b").is_some() && memory.get("c").is_some());
        memory.put("big", &picture(11), 10);
        assert!(memory.get("big").is_none() && memory.get("c").is_some());
    }

    #[test]
    fn a_finished_picture_never_takes_the_originals_name() {
        assert_eq!(saved_name("photo-7-1.jpg", None).unwrap(), "photo-7-1-edited.png");
        assert_eq!(saved_name("old.jpg", Some("a/b".into())).unwrap(), "a-b.png");
        assert!(saved_name("old.png", Some("OLD".into())).is_err());
    }

    #[test]
    fn a_draft_is_named_after_its_call() {
        assert_eq!(draft_name("call_0123456789abcdef"), "draft-01234567");
    }
}
