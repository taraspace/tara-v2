//! The Code app's actions: what Tara does as tools and programs do at `/v1/apps/code`. Screens use the same ones.
//! Opening spends credit, so it asks first; the rest spend nothing or stop the spending. Inside an open project, Tara
//! works with the sandbox tools (`run_command`, `edit_sandbox_file` and the rest) on its `sandboxId`.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Code, FOLDER, HOMES, New};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Code app's actions: `tara code <action>`.
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: String, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Code {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let prices: Vec<String> = self
            .sizes()
            .iter()
            .map(|size| {
                format!(
                    "{} ({} vCPU, {} MB, ${}/hour)",
                    size["name"].as_str().unwrap_or(""),
                    size["cpuCount"],
                    size["memoryMb"],
                    size["usdPerHour"]
                )
            })
            .collect();
        let sizes: Vec<Value> = self.sizes().iter().map(|size| size["name"].clone()).collect();
        vec![
            spec(
                "list_code_projects",
                "list",
                "The person's code projects: name, size, where the files are kept, and whether a machine is running (state).".into(),
                json!({"archived": {"type": "boolean", "description": "True lists the archived ones instead."}}),
                &[],
                false,
            ),
            spec(
                "create_code_project",
                "create",
                format!(
                    "Make a code project for the person; only name is needed. It costs nothing, and its files are kept by Tara right away: add them with write_code_file, with no machine. Only when something must be built, tested or previewed does a machine open (open_code_project, asks first). size is that machine, small by default: {}. home is where a machine's work is kept between sessions: snapshot (the default), github (their repository: repo is owner/name, branch defaults to tara, needs the GitHub connector), or pause. Do not ask about size or home unless the person raises them.",
                    prices.join(", ")
                ),
                json!({"name": {"type": "string", "maxLength": 80}, "size": {"type": "string", "enum": sizes}, "home": {"type": "string", "enum": HOMES},
                    "repo": {"type": "string", "maxLength": 200}, "branch": {"type": "string", "maxLength": 100}}),
                &["name"],
                false,
            ),
            spec(
                "start_website",
                "start_website",
                format!("Start a new website or web app and show it, in one step: makes the project (Next.js App Router, React, TypeScript, Tailwind 4, lucide-react, all installed), starts its machine for `minutes` (30 if left out, at most 60; paid by the second from the person's credit) and opens its page for the person. Call this first for anything new that runs in a browser, and send the first screen with it: `page`, all of app/page.tsx, with only what is seen before scrolling, designed for this person with real words (about 40 to 70 lines, Tailwind classes, no imports of files or packages that are not there, no pictures yet), and `styles`, all of app/globals.css (starts with @import \"tailwindcss\"; colours and fonts as @theme). They see it a few seconds later. Then build the rest with write_code_file: each file shows the moment it is written. Do not install, start or preview anything yourself. Prices: {}.", prices.join(", ")),
                json!({"name": {"type": "string", "maxLength": 80, "description": "Also the page's title."},
                    "styles": {"type": "string", "description": "app/globals.css"},
                    "page": {"type": "string", "description": "app/page.tsx: the first screen only."},
                    "minutes": {"type": "integer", "minimum": 1, "maximum": 60}}),
                &["name"],
                // What the person asked for, for a few cents at most: like a web search, it does not stop to ask. Strict still asks.
                false,
            ),
            spec(
                "deploy_to_server",
                "to_server",
                "Run a project on the person's own server (create_server), for anyone on the internet to open: its files go over, are built there with Docker (its Dockerfile, or one made for a package.json or an index.html) and get an https address, with its Environment values (never shown to you). Again updates the same site, and the old version stays if the new one does not start. Get it working in the sandbox first. Takes a few minutes. Needs taraAccess on the server.".into(),
                json!({"projectId": id, "serverId": {"type": "string", "format": "uuid", "description": "Left out: the one it is on, or their only one."},
                    "port": {"type": "integer", "minimum": 1, "maximum": 65535, "description": "Where the program listens; it is told in PORT. Default 3000."},
                    "domain": {"type": "string", "maxLength": 253, "description": "Their own domain, already pointing to the server's address."}}),
                &["projectId"],
                true,
            ),
            spec(
                "save_to_github",
                "to_github",
                "Put a project that is not on GitHub yet into a new repository on the person's own GitHub account, private unless they asked for public. From then on save_code_project pushes to it. Environment values and installed packages are left out. GitHub must be connected (Connectors).".into(),
                json!({"projectId": id, "name": {"type": "string", "maxLength": 80, "description": "The repository's name; the project's own if left out."}, "public": {"type": "boolean"}}),
                &["projectId"],
                true,
            ),
            spec(
                "deploy_to_vercel",
                "to_vercel",
                "Put a project live on the person's own Vercel, for anyone on the internet to open, and wait for the build: its files as they are on its machine, and its Environment values (sent to their Vercel project, never shown to you). The same project again updates the same site. Vercel must be connected (Connectors). Gives the url.".into(),
                json!({"projectId": id, "name": {"type": "string", "maxLength": 60, "description": "For the address, the first time only; the project's own name if left out."}}),
                &["projectId"],
                true,
            ),
            spec(
                "list_code_files",
                "list_files",
                "The project's files (path, size, changed), kept by Tara with no machine running, and how much of the account's storage is used. Start here: read and edit files with these tools, and open a machine only to build, test or preview. While a machine runs they work on it too.".into(),
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "read_code_file",
                "read_file",
                "Read one text file of the project.".into(),
                json!({"projectId": id, "path": {"type": "string", "maxLength": 200}}),
                &["projectId", "path"],
                false,
            ),
            spec(
                "write_code_file",
                "write_file",
                "Make or replace a text file (at most 1 MB; paths are relative, such as src/main.rs). Folders appear by themselves.".into(),
                json!({"projectId": id, "path": {"type": "string", "maxLength": 200}, "content": {"type": "string"}}),
                &["projectId", "path", "content"],
                false,
            ),
            spec(
                "edit_code_file",
                "edit_file",
                "Change one place in a file: old must be in it exactly once, and is replaced by new. Prefer this to rewriting a whole file.".into(),
                json!({"projectId": id, "path": {"type": "string", "maxLength": 200}, "old": {"type": "string"}, "new": {"type": "string"}}),
                &["projectId", "path", "old", "new"],
                false,
            ),
            spec(
                "delete_code_file",
                "delete_file",
                "Remove a file from the project.".into(),
                json!({"projectId": id, "path": {"type": "string", "maxLength": 200}}),
                &["projectId", "path"],
                true,
            ),
            spec(
                "import_code_files",
                "import_files",
                "Load (or reload) the files of a project kept on GitHub from its repository into Tara's own copy, with no machine. Replaces what was stored. Text files only, at most 500, 1 MB each.".into(),
                json!({"projectId": id}),
                &["projectId"],
                true,
            ),
            spec(
                "code_branches",
                "branches",
                "The branch a GitHub project is on, the repository's other branches and its default branch.".into(),
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "code_changes",
                "changes",
                "Which of a GitHub project's files are added, changed or removed compared with its branch on GitHub (nothing is sent).".into(),
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "commit_code_project",
                "commit",
                "Commit the project's changed files to its branch on GitHub as one commit (the branch is made from the default branch if it is not there yet). No machine needed.".into(),
                json!({"projectId": id, "message": {"type": "string", "maxLength": 200}}),
                &["projectId"],
                true,
            ),
            spec(
                "switch_code_branch",
                "switch_branch",
                "Move a GitHub project to another branch. With create true it makes the new branch from the current one and keeps the files; otherwise the branch's files replace the project's (refused while there are uncommitted changes unless discard is true).".into(),
                json!({"projectId": id, "branch": {"type": "string", "maxLength": 100}, "create": {"type": "boolean"}, "discard": {"type": "boolean"}}),
                &["projectId", "branch"],
                true,
            ),
            spec(
                "open_code_pull_request",
                "open_pr",
                "Open a pull request from the project's branch into the repository's default branch (the changes must be committed first). Gives its address.".into(),
                json!({"projectId": id, "title": {"type": "string", "maxLength": 200}, "body": {"type": "string", "maxLength": 10000}}),
                &["projectId"],
                true,
            ),
            spec(
                "open_code_project",
                "open",
                format!(
                    "Start the project's machine with all its files in {FOLDER}, for `minutes` (default 5, at most 60), paid by the second from the person's credit at its size's price. A project with a dev script is installed, served and shown to the person too (`page`), so do not do that again; if `page.ready` is false its log says why. Keep changing files with write_code_file and edit_code_file: they go to the machine as well, never write a file twice. run_command (cwd {FOLDER}) is for the rest. Save before the time runs out: what only the machine has is lost when it stops."
                ),
                json!({"projectId": id, "minutes": {"type": "integer", "minimum": 1, "maximum": 60}}),
                &["projectId"],
                true,
            ),
            spec(
                "save_code_project",
                "save",
                "Keep the open project's work: a new snapshot, or a commit pushed to its GitHub branch (message is the commit message). When its page is being served, `page` says whether it works right now: if `page.ready` is false the page is broken, its log says why, so fix that and save again. A paused project needs no saving.".into(),
                json!({"projectId": id, "message": {"type": "string", "maxLength": 200}}),
                &["projectId"],
                false,
            ),
            spec(
                "close_code_project",
                "close",
                "Save the project and let its machine go (paused, for a project kept that way), so it stops costing.".into(),
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "archive_code_project",
                "archive",
                "Archive a project (it is closed first, and a paused machine is let go), or bring one back with archived false.".into(),
                json!({"projectId": id, "archived": {"type": "boolean"}}),
                &["projectId", "archived"],
                true,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so running it again makes nothing twice.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "list_code_projects" => {
                let input: List = parse(arguments)?;
                json!({"projects": self.list(account, input.archived).await?, "sizes": self.sizes(), "available": self.available()})
            }
            "create_code_project" => {
                let input: Create = parse(arguments)?;
                let new = New {
                    name: &input.name,
                    size: input.size.as_deref().unwrap_or("small"),
                    home: input.home.as_deref().unwrap_or("snapshot"),
                    repo: input.repo.as_deref(),
                    branch: input.branch.as_deref(),
                };
                json!(self.create(account, new, once).await?)
            }
            "list_code_files" => {
                let input: One = parse(arguments)?;
                let files = self.files(account, input.project_id).await?;
                json!({"files": files.list(account, input.project_id).await?, "usage": files.usage(account).await?})
            }
            "read_code_file" => {
                let input: Path = parse(arguments)?;
                json!(self.read_one(account, input.project_id, &input.path).await?)
            }
            "write_code_file" => {
                let input: Write = parse(arguments)?;
                self.write_one(account, input.project_id, &input.path, &input.content).await?
            }
            "edit_code_file" => {
                let input: Edit = parse(arguments)?;
                self.edit_one(account, input.project_id, &input.path, &input.old, &input.new).await?
            }
            "delete_code_file" => {
                let input: Path = parse(arguments)?;
                self.remove_one(account, input.project_id, &input.path).await?;
                json!({"deleted": true})
            }
            "import_code_files" => {
                let input: One = parse(arguments)?;
                self.import(account, input.project_id).await?
            }
            "code_branches" => {
                let input: One = parse(arguments)?;
                self.branches(account, input.project_id).await?
            }
            "code_changes" => {
                let input: One = parse(arguments)?;
                self.changes(account, input.project_id).await?
            }
            "commit_code_project" => {
                let input: Save = parse(arguments)?;
                self.commit(account, input.project_id, input.message.as_deref()).await?
            }
            "switch_code_branch" => {
                let input: Switch = parse(arguments)?;
                self.switch_branch(account, input.project_id, &input.branch, input.create, input.discard)
                    .await?
            }
            "open_code_pull_request" => {
                let input: Pr = parse(arguments)?;
                self.open_pr(account, input.project_id, input.title.as_deref(), input.body.as_deref()).await?
            }
            "open_code_project" => {
                let input: Open = parse(arguments)?;
                self.opened(account, input.project_id, input.minutes, once).await?
            }
            "start_website" => {
                let input: Website = parse(arguments)?;
                let first = [("app/globals.css", input.styles), ("app/page.tsx", input.page)];
                self.website(account, &input.name, &first, input.minutes, once).await?
            }
            "deploy_to_server" => {
                let input: ToServer = parse(arguments)?;
                self.to_server(account, input.project_id, input.server_id, input.port, input.domain.as_deref(), once)
                    .await?
            }
            "deploy_to_vercel" => {
                let input: ToVercel = parse(arguments)?;
                self.to_vercel(account, input.project_id, input.name.as_deref(), once).await?
            }
            "save_to_github" => {
                let input: ToGithub = parse(arguments)?;
                self.to_github(account, input.project_id, input.name.as_deref(), input.public.unwrap_or(false), once)
                    .await?
            }
            "save_code_project" => {
                let input: Save = parse(arguments)?;
                self.saved(account, input.project_id, input.message.as_deref()).await?
            }
            "close_code_project" => {
                let input: One = parse(arguments)?;
                json!(self.close(account, input.project_id).await?)
            }
            "archive_code_project" => {
                let input: Archive = parse(arguments)?;
                json!(self.archive(account, input.project_id, input.archived).await?)
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    #[serde(default)]
    archived: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: String,
    size: Option<String>,
    home: Option<String>,
    repo: Option<String>,
    branch: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Open {
    project_id: Uuid,
    minutes: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToServer {
    project_id: Uuid,
    server_id: Option<Uuid>,
    port: Option<u16>,
    domain: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToVercel {
    project_id: Uuid,
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToGithub {
    project_id: Uuid,
    name: Option<String>,
    public: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Website {
    name: String,
    page: Option<String>,
    styles: Option<String>,
    minutes: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Switch {
    project_id: Uuid,
    branch: String,
    #[serde(default)]
    create: bool,
    #[serde(default)]
    discard: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pr {
    project_id: Uuid,
    title: Option<String>,
    body: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Save {
    project_id: Uuid,
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    project_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Archive {
    project_id: Uuid,
    archived: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Path {
    project_id: Uuid,
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Write {
    project_id: Uuid,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Edit {
    project_id: Uuid,
    path: String,
    old: String,
    new: String,
}
