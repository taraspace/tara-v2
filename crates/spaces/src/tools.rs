//! What Tara can do with the person's own Spaces. A chat has no system prompt, so the descriptions carry the
//! guidance. Opening a door and inviting people change who can see things, so the person says yes first.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, StatusCode};
use uuid::Uuid;

use crate::{
    Spaces,
    data::{self, Space},
    rules::{self, Action, Door, Standing},
    table,
};

const MAX_PAGE_CHARS: usize = 60_000;
/// The private Space that `save_file` uses when none is named.
const SANDBOX_SPACE: &str = "Sandbox files";

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Spaces app's actions: `tara spaces <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

fn spec(name: &'static str, action: &'static str, description: &'static str, input_schema: Value) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema,
        ask_first: false,
    }
}

/// One of the person's own files, found by name or id.
pub(crate) struct Own {
    space: Uuid,
    pub(crate) slug: String,
    pub(crate) id: Uuid,
    pub(crate) name: String,
    size: i64,
}

const OWNER: Standing = Standing {
    signed_in: true,
    owner: true,
    member: false,
    member_uploads: false,
    link: false,
};

impl Spaces {
    pub fn specs(&self) -> Vec<Spec> {
        let space = json!({"type": "string", "description": "The Space's address (slug), from list_spaces."});
        let name = json!({"type": "string", "maxLength": 80});
        let summary = json!({"type": "string", "maxLength": 300});
        let welcome = json!({"type": "string", "maxLength": 2000, "description": "What visitors read first."});
        let mut specs = vec![
            spec("list_spaces", "list", "List the person's Spaces.", object(json!({}), &[])),
            spec(
                "create_space",
                "create",
                "Make a new Space: a place that holds files and pages that the person can share, such as a photo wall, a shop's page or a club's documents. It starts private. The person finds it in the Spaces app in Orbit, beside the chat; it has no web address of its own yet, so do not give a link.",
                object(
                    json!({"name": name, "slug": {"type": "string"}, "summary": summary, "welcome": welcome}),
                    &["name"],
                ),
            ),
            spec(
                "read_space",
                "read",
                "Read one of the person's Spaces: its text, settings, buttons, invited people and newest files.",
                object(json!({"space": space}), &["space"]),
            ),
            spec(
                "update_space",
                "update",
                "Change a Space's name, summary, welcome text or quick-action buttons. A button opens one of its files; send the whole list of buttons.",
                object(
                    json!({"space": space, "name": name, "summary": summary, "welcome": welcome, "actions": {"type": "array", "maxItems": 6, "items": object(
                        json!({"kind": {"const": "file"}, "label": {"type": "string", "maxLength": 40}, "fileId": {"type": "string", "format": "uuid"}}),
                        &["kind", "label", "fileId"],
                    )}}),
                    &["space"],
                ),
            ),
            Spec {
                ask_first: true,
                ..spec(
                    "set_space_access",
                    "access",
                    "Change who can get into a Space, and who may upload. door: private (the owner only), link (anyone with the share link), members (invited emails only) or public (anyone, listed in Explore). Only invited people can ever be allowed to upload. Say plainly what will become visible, and to whom, before calling.",
                    object(
                        json!({
                            "space": space,
                            "door": {"enum": ["private", "link", "members", "public"]},
                            "uploadsFrom": {"enum": ["nobody", "invited"]},
                            "uploadsSeenBy": {"enum": ["owner", "everyone"]},
                            "uploadsApproval": {"type": "boolean"},
                            "invite": {"type": "array", "maxItems": 20, "items": object(
                                json!({"email": {"type": "string"}, "canUpload": {"type": "boolean"}}),
                                &["email"],
                            )},
                        }),
                        &["space"],
                    ),
                )
            },
        ];
        if self.storing() {
            specs.push(spec(
                "write_space_page",
                "write-page",
                "Write a text page (Markdown) in a Space: a menu, a price list, opening hours, rules. A page with the same title is replaced.",
                object(
                    json!({"space": space, "title": {"type": "string", "maxLength": 100}, "markdown": {"type": "string", "maxLength": MAX_PAGE_CHARS}}),
                    &["space", "title", "markdown"],
                ),
            ));
            specs.push(spec(
                "copy_space_file",
                "copy-file",
                "Copy, move or rename a file in the person's own Spaces. `to` is the Space it goes to (leave it out to stay in the same one), `move` true takes it out of the first Space, `name` gives it a new name (renaming in place is `move` true with only a `name`). For several files call this once for each, all in one step. If the Space it goes to is not private, others may see the file there: ask the person first unless they asked for exactly that, then give `shared` true.",
                object(
                    json!({
                        "file": {"type": "string", "description": "The file's name or id."},
                        "space": {"type": "string", "description": "The Space it is in (slug); the private 'Sandbox files' Space if left out."},
                        "to": {"type": "string", "description": "The Space it goes to (slug)."},
                        "name": {"type": "string", "maxLength": 120, "description": "A new name, with the same ending (.mp4, .png)."},
                        "move": {"type": "boolean"},
                        "shared": {"type": "boolean"},
                    }),
                    &["file"],
                ),
            ));
            specs.push(spec(
                "show_table",
                "show-table",
                "Open a CSV, Excel or JSON table from the person's Spaces on their screen: searched, filtered and sorted, or 2 to 6 of them compared, with the rows added, removed and changed and every cell that differs. Use it when they ask to see, open or compare tables, or offer it after making one. It shows and reads nothing: to work out numbers yourself, use a sandbox.",
                object(
                    table::properties(&json!({"type": "string", "description": "The Space the files are in (slug); the private 'Sandbox files' Space if left out."})),
                    &["files"],
                ),
            ));
        }
        specs
    }

    /// Runs one of `specs` for the person whose chat it is. The error is a sentence for the model.
    pub async fn call(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value, String> {
        self.run(account, name, arguments, once).await.map_err(|error: Error| error.1)
    }

    /// The same, keeping the status, for callers that answer over HTTP.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> tara_db::Result<Value> {
        match name {
            "list_spaces" => Ok(json!({"spaces": data::mine(&self.db, account, false).await?})),
            "create_space" => {
                let new: data::New = parse(arguments)?;
                let space = data::create(&self.db, account, new, Some(once)).await?;
                Ok(json!({"space": space.summary()}))
            }
            "read_space" => {
                let input: One = parse(arguments)?;
                let space = data::owned(&self.db, &input.space, account).await?;
                self.read_for_owner(&space).await
            }
            "update_space" => {
                let input: Update = parse(arguments)?;
                let change = data::Change {
                    name: input.name,
                    summary: input.summary,
                    welcome: input.welcome,
                    actions: input.actions,
                    ..Default::default()
                };
                let space = data::update(&self.db, account, &input.space, change).await?;
                self.read_for_owner(&space).await
            }
            "set_space_access" => {
                let input: Access = parse(arguments)?;
                let space = data::owned(&self.db, &input.space, account).await?;
                // People first: the door opens only once everything else went through.
                for person in &input.invite {
                    data::invite(&self.db, &space, &person.email, person.can_upload).await?;
                }
                let change = data::Change {
                    door: input.door,
                    uploads_from: input.uploads_from,
                    uploads_seen_by: input.uploads_seen_by,
                    uploads_approval: input.uploads_approval,
                    ..Default::default()
                };
                let space = data::update(&self.db, account, &input.space, change).await?;
                self.read_for_owner(&space).await
            }
            "write_space_page" => {
                let input: Page = parse(arguments)?;
                self.write_page(account, input, once).await
            }
            "copy_space_file" => {
                let input: CopyFile = parse(arguments)?;
                self.copy_file(account, input, once).await
            }
            "show_table" => self.show_table(account, parse(arguments)?).await,
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such tool.".into())),
        }
    }

    async fn read_for_owner(&self, space: &Space) -> tara_db::Result<Value> {
        let mut view = data::view(&self.db, space, OWNER).await?;
        let (files, more) = data::files(&self.db, space, OWNER, Some(space.owner), None).await?;
        view["files"] = files
            .iter()
            .map(|file| json!({"fileId": file.id, "name": file.name, "type": file.content_type, "state": file.state, "by": file.by}))
            .collect();
        view["moreFiles"] = json!(more);
        view["members"] = serde_json::to_value(data::members(&self.db, space).await?).unwrap_or_default();
        // The key opens the door; the model has no use for it.
        if let Some(settings) = view["settings"].as_object_mut() {
            settings.remove("linkKey");
        }
        Ok(view)
    }

    /// Keeps a file made elsewhere (a sandbox) in one of the person's own Spaces. With no `space`, it goes to their
    /// private "Sandbox files" Space, made on first use. Nothing opens a door: a new Space is private.
    pub async fn save_file(&self, account: Uuid, space: Option<&str>, name: &str, body: &[u8], once: &str) -> tara_db::Result<Value> {
        if !self.storing() {
            return Err(tara_db::bad("Saving files is not set up on this server"));
        }
        match space {
            Some(slug) => {
                let space = data::owned(&self.db, slug, account).await?;
                self.keep_in(&space, account, name, body, once).await
            }
            None => {
                self.save_named(account, SANDBOX_SPACE, "Files Tara saved from your sandboxes.", name, body, once)
                    .await
            }
        }
    }

    /// Before something is paid for and then saved with `save_file`: refuses a Space that is not the person's own, and
    /// gives the file if this very call has saved it already, so a second try is not paid for again.
    pub async fn already_saved(&self, account: Uuid, space: Option<&str>, once: &str) -> tara_db::Result<Option<Value>> {
        if !self.storing() {
            return Err(tara_db::bad("Saving files is not set up on this server"));
        }
        let space = match space {
            Some(slug) => data::owned(&self.db, slug, account).await?,
            None => match self.named(account, SANDBOX_SPACE).await? {
                Some(found) => found,
                None => return Ok(None),
            },
        };
        let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.space_file WHERE once = $1 AND space_id = $2 AND state IN ('shown', 'hidden')")
            .bind(once)
            .bind(space.id)
            .fetch_optional(&self.db)
            .await?;
        let Some(id) = id else { return Ok(None) };
        let file = data::file(&self.db, &space, id).await?;
        Ok(Some(
            json!({"saved": file.name, "fileId": file.id, "size": file.size, "space": space.name, "spaceSlug": space.slug}),
        ))
    }

    /// Keeps a file in the person's own Space of that name, a private one made on first use.
    pub async fn save_named(&self, account: Uuid, space: &str, summary: &str, name: &str, body: &[u8], once: &str) -> tara_db::Result<Value> {
        if !self.storing() {
            return Err(tara_db::bad("Saving files is not set up on this server"));
        }
        let space = match self.named(account, space).await? {
            Some(found) => found,
            None => {
                // Several files are often saved at once: the first makes the Space, and the others wait for it and use it.
                let mut turn = self.db.begin().await?;
                sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
                    .bind(format!("space:{account}:{space}"))
                    .execute(&mut *turn)
                    .await?;
                let made = match self.named(account, space).await? {
                    Some(found) => found,
                    None => {
                        let new = data::New {
                            name: space.into(),
                            summary: summary.into(),
                            ..Default::default()
                        };
                        data::create(&self.db, account, new, None).await?
                    }
                };
                turn.commit().await?;
                made
            }
        };
        self.keep_in(&space, account, name, body, once).await
    }

    /// The person's own Space of that name, the first made when there are several.
    async fn named(&self, account: Uuid, name: &str) -> tara_db::Result<Option<Space>> {
        let slug: Option<String> =
            sqlx::query_scalar("SELECT slug FROM core.space WHERE owner_id = $1 AND name = $2 AND archived_at IS NULL ORDER BY created_at LIMIT 1")
                .bind(account)
                .bind(name)
                .fetch_optional(&self.db)
                .await?;
        Ok(match slug {
            Some(slug) => Some(data::owned(&self.db, &slug, account).await?),
            None => None,
        })
    }

    async fn keep_in(&self, space: &Space, account: Uuid, name: &str, body: &[u8], once: &str) -> tara_db::Result<Value> {
        let file = self.add_file(space, OWNER, account, name, body, Some(once)).await?;
        Ok(json!({"saved": file.name, "fileId": file.id, "size": file.size, "space": space.name, "spaceSlug": space.slug}))
    }

    /// A file, by its id or its name (the newest of that name), in one of the person's own Spaces (default: their "Sandbox files" Space), read from
    /// the bucket. Only the owner's own Space; anything else is a 404.
    pub async fn read_own_file(&self, account: Uuid, space: Option<&str>, name: &str, most: usize) -> tara_db::Result<Vec<u8>> {
        let found = self.own_file(account, space, name).await?;
        if usize::try_from(found.size).unwrap_or(usize::MAX) > most {
            return Err(tara_db::bad("That file is too big"));
        }
        self.own_bytes(&found).await
    }

    pub(crate) async fn own_bytes(&self, file: &Own) -> tara_db::Result<Vec<u8>> {
        Ok(self.storage.get(&format!("spaces/{}/{}", file.space, file.id)).await?.to_vec())
    }

    /// Finds what `read_own_file` reads.
    pub(crate) async fn own_file(&self, account: Uuid, space: Option<&str>, name: &str) -> tara_db::Result<Own> {
        if !self.storing() {
            return Err(tara_db::bad("Files are not set up on this server"));
        }
        // `space/file` is how a picture is named everywhere else (a design, an asset), so it works here too.
        let (space, name) = match (space, name.split_once('/')) {
            (None, Some((slug, file))) => (Some(slug), file),
            (Some(space), Some((slug, file))) if space == slug => (Some(slug), file),
            _ => (space, name),
        };
        let space = match space {
            Some(slug) => data::owned(&self.db, slug, account).await?,
            None => self.named(account, SANDBOX_SPACE).await?.ok_or_else(|| tara_db::bad("No such file"))?,
        };
        let found: Option<(Uuid, String, i64)> = sqlx::query_as(
            "SELECT id, name, size FROM core.space_file WHERE space_id = $1 AND (name = $2 OR id::text = $2) AND state IN ('shown', 'hidden') ORDER BY id::text = $2 DESC, created_at DESC LIMIT 1",
        )
        .bind(space.id)
        .bind(name)
        .fetch_optional(&self.db)
        .await?;
        let (id, name, size) = found.ok_or_else(|| tara_db::bad("No such file"))?;
        Ok(Own {
            space: space.id,
            slug: space.slug,
            id,
            name,
            size,
        })
    }

    /// Both Spaces must be the person's own; anything else is not found.
    async fn copy_file(&self, account: Uuid, input: CopyFile, once: &str) -> tara_db::Result<Value> {
        if !self.storing() {
            return Err(tara_db::bad("Files are not set up on this server"));
        }
        let from = match &input.space {
            Some(slug) => data::owned(&self.db, slug, account).await?,
            None => self.named(account, SANDBOX_SPACE).await?.ok_or_else(|| tara_db::bad("No such file"))?,
        };
        let to = match &input.to {
            Some(slug) => data::owned(&self.db, slug, account).await?,
            None => data::owned(&self.db, &from.slug, account).await?,
        };
        if to.id != from.id && to.door != Door::Private && !input.shared {
            return Err(tara_db::bad(
                "That Space is not private, so other people may see the file there. Ask the person first, then call again with `shared` true.",
            ));
        }
        let found: Option<(Uuid, String)> = sqlx::query_as(
            "SELECT id, name FROM core.space_file WHERE space_id = $1 AND (name = $2 OR id::text = $2) AND state IN ('shown', 'hidden')
             ORDER BY id::text = $2 DESC, created_at DESC LIMIT 1",
        )
        .bind(from.id)
        .bind(&input.file)
        .fetch_optional(&self.db)
        .await?;
        let done = self.already_saved(account, Some(&to.slug), once).await?;
        let Some((id, old)) = found else {
            // A second try of a move that went through.
            return done.ok_or_else(|| tara_db::bad("No such file"));
        };
        let name = match &input.name {
            Some(name) => rules::file_name(name)?,
            None => old.clone(),
        };
        let ending = |name: &str| name.rsplit_once('.').map(|(_, ending)| ending.to_lowercase());
        if ending(&name) != ending(&old) {
            return Err(tara_db::bad("Keep the file's ending (such as .mp4 or .png) in its new name"));
        }
        if to.id == from.id {
            if name == old {
                return Err(tara_db::bad("Say where it goes with `to`, or its new `name`"));
            }
            if input.r#move {
                sqlx::query("UPDATE core.space_file SET name = $2 WHERE id = $1")
                    .bind(id)
                    .bind(&name)
                    .execute(&self.db)
                    .await?;
                return Ok(json!({"renamed": old, "saved": name, "fileId": id, "space": from.name, "spaceSlug": from.slug}));
            }
        }
        let mut result = match done {
            Some(done) => done,
            None => {
                let body = self.storage.get(&format!("spaces/{}/{id}", from.id)).await?;
                self.keep_in(&to, account, &name, &body, once).await?
            }
        };
        // The copy is safe before the first one goes.
        if input.r#move {
            let left = self.erase(&from, &[id], account).await?;
            result["movedFrom"] = json!(from.name);
            if !left.is_empty() {
                result["note"] = json!("The copy is saved, but the first file could not be deleted yet.");
            }
        }
        Ok(result)
    }

    async fn write_page(&self, account: Uuid, input: Page, once: &str) -> tara_db::Result<Value> {
        let space = data::owned(&self.db, &input.space, account).await?;
        if input.markdown.chars().count() > MAX_PAGE_CHARS {
            return Err(tara_db::bad("That page is too long"));
        }
        let title = input.title.replace(['/', '\\'], " ");
        let name = format!("{}.md", title.trim());
        let file = self.add_file(&space, OWNER, account, &name, input.markdown.as_bytes(), Some(once)).await?;
        // The older page with this title gives way, and buttons follow the new one.
        let older: Vec<Uuid> = sqlx::query_scalar(
            "UPDATE core.space_file SET state = 'removed', removed_by = $3
             WHERE space_id = $1 AND uploader_id = $3 AND name = $2 AND id <> $4 AND state IN ('shown', 'hidden') RETURNING id",
        )
        .bind(space.id)
        .bind(&file.name)
        .bind(account)
        .bind(file.id)
        .fetch_all(&self.db)
        .await?;
        if space.actions.iter().any(|Action::File { file_id, .. }| older.contains(file_id)) {
            let actions = space
                .actions
                .iter()
                .cloned()
                .map(|Action::File { label, file_id }| Action::File {
                    label,
                    file_id: if older.contains(&file_id) { file.id } else { file_id },
                })
                .collect();
            data::update(
                &self.db,
                account,
                &space.slug,
                data::Change {
                    actions: Some(actions),
                    ..Default::default()
                },
            )
            .await?;
        }
        Ok(json!({"fileId": file.id, "name": file.name, "replaced": !older.is_empty()}))
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> tara_db::Result<T> {
    serde_json::from_value(arguments).map_err(|error| tara_db::bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct One {
    space: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CopyFile {
    file: String,
    space: Option<String>,
    to: Option<String>,
    name: Option<String>,
    #[serde(default)]
    r#move: bool,
    #[serde(default)]
    shared: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    space: String,
    name: Option<String>,
    summary: Option<String>,
    welcome: Option<String>,
    actions: Option<Vec<Action>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Access {
    space: String,
    door: Option<Door>,
    uploads_from: Option<String>,
    uploads_seen_by: Option<String>,
    uploads_approval: Option<bool>,
    #[serde(default)]
    invite: Vec<Invitee>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Invitee {
    email: String,
    #[serde(default)]
    can_upload: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    space: String,
    title: String,
    markdown: String,
}
