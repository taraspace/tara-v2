//! Keeps a project's own files (`core.file`) and its running machine the same, and serves its page. What Tara or the
//! person writes goes to both; what a command on the machine made comes back when a file is read or the project saved.
use serde_json::{Value, json};
use tara_db::Result;
use tara_files::{MAX_FILE, MAX_FILES, SKIP, check_path};
use tara_sandboxes::quote;
use uuid::Uuid;

use crate::{Code, FOLDER, Project, failed};

/// Where files travel as one JSON object, path to text.
const BUNDLE: &str = "/tmp/tara-files.json";
pub const PORT: u16 = 3000;
/// Waiting for a page: within one command's limit, with room for a slow install before it.
const SERVE_SECONDS: u64 = 160;

/// The files a new website starts with. The versions are pinned here, and `scripts/e2b-templates.ts` installs these same
/// files on the `web` machine, so nothing is left to install.
pub const WEBSITE: [(&str, &str); 9] = [
    ("package.json", include_str!("../starter/nextjs/package.json")),
    ("bun.lock", include_str!("../starter/nextjs/bun.lock")),
    ("tsconfig.json", include_str!("../starter/nextjs/tsconfig.json")),
    ("next.config.ts", include_str!("../starter/nextjs/next.config.ts")),
    ("postcss.config.mjs", include_str!("../starter/nextjs/postcss.config.mjs")),
    (".gitignore", include_str!("../starter/nextjs/.gitignore")),
    ("app/globals.css", include_str!("../starter/nextjs/app/globals.css")),
    ("app/layout.tsx", include_str!("../starter/nextjs/app/layout.tsx")),
    ("app/page.tsx", include_str!("../starter/nextjs/app/page.tsx")),
];

fn machine_of(project: &Project) -> Option<Uuid> {
    project.sandbox_id.filter(|_| project.state == "running")
}

/// Every text file of the project on its machine, written to `BUNDLE`. `full` says there were more than are kept.
fn collect() -> String {
    let skip = json!(SKIP);
    let program = format!(
        r#"import json, os
root, skip, out, full = {root}, set({skip}), {{}}, False
for here, folders, names in os.walk(root):
    folders[:] = [f for f in folders if f not in skip]
    for name in sorted(names):
        path = os.path.join(here, name)
        if os.path.islink(path) or name in skip or os.path.getsize(path) > {MAX_FILE}:
            continue
        try:
            with open(path, encoding="utf-8", newline="") as f:
                text = f.read()
        except (UnicodeDecodeError, OSError):
            continue
        if "\0" in text:
            continue
        if len(out) >= {MAX_FILES}:
            full = True
            break
        out[os.path.relpath(path, root)] = text
with open({BUNDLE:?}, "w", encoding="utf-8") as f:
    json.dump({{"files": out, "full": full}}, f)"#,
        root = json!(FOLDER),
    );
    format!("python3 -c {}", quote(&program))
}

/// Writes the files of `BUNDLE` into the project and deletes `removed`.
fn spread(removed: &[String]) -> String {
    let program = format!(
        r#"import json, os
root = {root}
with open({BUNDLE:?}, encoding="utf-8") as f:
    files = json.load(f)
for path in {removed}:
    if path not in files and os.path.isfile(os.path.join(root, path)):
        os.remove(os.path.join(root, path))
for path, text in files.items():
    path = os.path.join(root, path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)
os.remove({BUNDLE:?})"#,
        root = json!(FOLDER),
        removed = json!(removed),
    );
    format!("python3 -c {}", quote(&program))
}

/// Installs what `package.json` asks for when that changed, starts the dev server when nothing answers, and waits for it.
/// The last line says `ready`, `failed`, or `none` for a project with nothing to serve.
fn serve(port: u16) -> String {
    format!(
        r#"cd {FOLDER} || exit 1
grep -q '"dev"' package.json 2>/dev/null || {{ echo none; exit 0; }}
log=/tmp/tara-dev.log
want=$(sha256sum package.json | cut -d' ' -f1)
if [ "$(cat node_modules/.tara 2>/dev/null)" != "$want" ]; then
  if command -v bun >/dev/null; then bun install >$log 2>&1; else npm install --no-audit --no-fund >$log 2>&1; fi || {{ tail -c 3000 $log; echo; echo failed; exit 0; }}
  mkdir -p node_modules && echo "$want" > node_modules/.tara
fi
up() {{ code=$(curl -s -o /dev/null -m 30 -w '%{{http_code}}' http://localhost:{port}/); [ "$code" != 000 ]; }}
if ! up; then
  if command -v bun >/dev/null; then run="bun run dev"; else run="npm run dev"; fi
  PORT={port} HOST=0.0.0.0 setsid nohup $run >$log 2>&1 </dev/null &
  for _ in $(seq 1 120); do up && break; sleep 0.5; done
fi
# An error page answers too, and is not a page to show.
if up && [ "$code" -lt 500 ]; then echo ready; else tail -c 3000 $log; echo; echo failed; fi"#
    )
}

/// Asks the page the machine already serves, without installing or starting anything: `ready`, `failed` after the end of
/// its log, or `none` when nothing answers.
fn check(port: u16) -> String {
    format!(
        r#"code=$(curl -s -o /dev/null -m 30 -w '%{{http_code}}' http://localhost:{port}/)
if [ "$code" = 000 ]; then echo none; elif [ "$code" -lt 500 ]; then echo ready; else tail -c 3000 /tmp/tara-dev.log; echo; echo failed; fi"#
    )
}

/// The starter's layout with the site's name as its title.
fn titled(name: &str) -> String {
    let (_, layout) = WEBSITE.iter().find(|(path, _)| *path == "app/layout.tsx").unwrap_or(&("", ""));
    layout.replace("\"New site\"", &json!(name.trim()).to_string())
}

impl Code {
    /// Brings onto the machine what changed in the project's own files while it was away.
    pub(crate) async fn push_changed(&self, account: Uuid, project: &Project, sandbox: Uuid) -> Result<()> {
        let (since, removed): (Option<String>, Vec<String>) = sqlx::query_as(
            "SELECT coalesce(files_at, CASE WHEN home <> 'github' THEN saved_at END)::text, removed FROM core.code_project WHERE id = $1 AND account_id = $2",
        )
        .bind(project.id)
        .bind(account)
        .fetch_one(&self.db)
        .await?;
        // A repository moves on without us: files loaded before `files_at` existed may be older than its own.
        if project.home == "github" && since.is_none() {
            return Ok(());
        }
        let files = self.files.changed_since(account, project.id, since.as_deref()).await?;
        if files.is_empty() && removed.is_empty() {
            return Ok(());
        }
        let bundle: serde_json::Map<String, Value> = files.into_iter().map(|file| (file.path, Value::String(file.content))).collect();
        let body = serde_json::to_vec(&bundle).unwrap_or_default();
        self.sandboxes.write_archive(account, sandbox, BUNDLE, body.into()).await?;
        let output = self.sandboxes.run(account, sandbox, &spread(&removed), None, Some(60)).await?;
        if output.exit_code != Some(0) {
            return Err(failed("Copying the project's files to its machine", &output));
        }
        Ok(())
    }

    /// Takes the machine's text files as the project's own, so they show and edit once it has stopped.
    pub(crate) async fn pull(&self, account: Uuid, project: Uuid, sandbox: Uuid) -> Result<()> {
        let output = self.sandboxes.run(account, sandbox, &collect(), None, Some(60)).await?;
        if output.exit_code != Some(0) {
            return Err(failed("Reading the project's files", &output));
        }
        let body = self.sandboxes.read_archive(account, sandbox, BUNDLE).await?;
        let found: Value = serde_json::from_slice(&body).map_err(|_| tara_db::bad("The machine's files could not be read"))?;
        // Too many to keep: what is there stays, rather than losing the ones that did not fit.
        if found["full"] == true {
            return Err(tara_db::bad("The project has more files than are kept"));
        }
        let files: Vec<(String, String)> = found["files"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(path, text)| Some((check_path(path).ok()?, text.as_str()?.to_owned())))
            .collect();
        let seen: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
        self.files.sync(account, project, &files, &seen).await?;
        self.same_now(account, project).await
    }

    /// The project's own files and its home are equal from now on.
    pub(crate) async fn same_now(&self, account: Uuid, project: Uuid) -> Result<()> {
        sqlx::query("UPDATE core.code_project SET files_at = now(), removed = '{}' WHERE id = $1 AND account_id = $2")
            .bind(project)
            .bind(account)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// The machine may have a newer copy of a file (a command changed it): that one is taken first.
    async fn freshen(&self, account: Uuid, project: &Project, path: &str) -> Result<()> {
        let (Some(sandbox), Ok(path)) = (machine_of(project), check_path(path)) else {
            return Ok(());
        };
        let Ok(body) = self.sandboxes.read_file_up_to(account, sandbox, &format!("{FOLDER}/{path}"), MAX_FILE).await else {
            return Ok(());
        };
        let Ok(text) = String::from_utf8(body.to_vec()) else { return Ok(()) };
        let kept = self.files.read(account, project.id, &path).await.ok();
        if kept.is_none_or(|kept| kept.content != text) {
            self.files.write(account, project.id, &path, &text).await?;
        }
        Ok(())
    }

    /// Puts one file on the running machine, as it is kept. `None` with no machine.
    async fn mirror(&self, account: Uuid, project: &Project, path: &str) -> Option<bool> {
        let sandbox = machine_of(project)?;
        let file = self.files.read(account, project.id, path).await.ok()?;
        let wrote = self
            .sandboxes
            .write_file(account, sandbox, &format!("{FOLDER}/{}", file.path), file.content.into())
            .await;
        Some(wrote.is_ok())
    }

    pub async fn read_one(&self, account: Uuid, id: Uuid, path: &str) -> Result<tara_files::File> {
        let project = self.get(account, id).await?;
        self.freshen(account, &project, path).await?;
        self.files.read(account, id, path).await
    }

    pub async fn write_one(&self, account: Uuid, id: Uuid, path: &str, content: &str) -> Result<Value> {
        let project = self.get(account, id).await?;
        let entry = self.files.write(account, id, path, content).await?;
        Ok(self.wrote(account, &project, entry).await)
    }

    pub async fn edit_one(&self, account: Uuid, id: Uuid, path: &str, old: &str, new: &str) -> Result<Value> {
        let project = self.get(account, id).await?;
        self.freshen(account, &project, path).await?;
        let entry = self.files.edit(account, id, path, old, new).await?;
        Ok(self.wrote(account, &project, entry).await)
    }

    async fn wrote(&self, account: Uuid, project: &Project, entry: tara_files::Entry) -> Value {
        let on_machine = self.mirror(account, project, &entry.path).await;
        let mut out = json!(entry);
        if let Some(on_machine) = on_machine {
            out["onMachine"] = json!(on_machine);
        }
        out
    }

    pub async fn remove_one(&self, account: Uuid, id: Uuid, path: &str) -> Result<()> {
        let project = self.get(account, id).await?;
        let path = check_path(path)?;
        self.freshen(account, &project, &path).await?;
        self.files.remove(account, id, &path).await?;
        match machine_of(&project) {
            Some(sandbox) => {
                let command = format!("rm -f -- {}", quote(&format!("{FOLDER}/{path}")));
                self.sandboxes.run(account, sandbox, &command, None, Some(20)).await?;
            }
            None => {
                sqlx::query("UPDATE core.code_project SET removed = array_append(array_remove(removed, $3), $3) WHERE id = $1 AND account_id = $2")
                    .bind(id)
                    .bind(account)
                    .bind(&path)
                    .execute(&self.db)
                    .await?;
            }
        }
        Ok(())
    }

    /// The project's page on its running machine: installed, started and answering, or the end of the log that says why not.
    /// `None` when there is nothing to serve.
    pub async fn serve(&self, account: Uuid, sandbox: Uuid) -> Result<Option<Value>> {
        self.page(account, sandbox, &serve(PORT), SERVE_SECONDS).await
    }

    /// What `command` (`serve` or `check`) says of the page.
    async fn page(&self, account: Uuid, sandbox: Uuid, command: &str, seconds: u64) -> Result<Option<Value>> {
        let output = self.sandboxes.run(account, sandbox, command, None, Some(seconds)).await?;
        let said = output.stdout.trim_end();
        let (log, last) = said.rsplit_once('\n').unwrap_or(("", said));
        Ok(match last {
            "none" => None,
            "ready" => Some(json!({"port": PORT, "url": self.sandboxes.preview(account, sandbox, PORT).await?, "ready": true})),
            _ => Some(json!({"port": PORT, "ready": false, "log": log.trim(), "logFile": "/tmp/tara-dev.log"})),
        })
    }

    /// Saves, and says whether the page works as it is now, so a fix is never called done unseen.
    pub async fn saved(&self, account: Uuid, id: Uuid, message: Option<&str>) -> Result<Value> {
        let project = self.save(account, id, message).await?;
        let page = match machine_of(&project) {
            // The work is saved either way.
            Some(sandbox) => self.page(account, sandbox, &check(PORT), 40).await.unwrap_or(None),
            None => None,
        };
        let mut out = json!(project);
        if let Some(page) = page {
            out["sandboxId"] = json!(project.sandbox_id);
            out["page"] = page;
        }
        Ok(out)
    }

    /// A new website: a Next.js project with its files in place, on a machine that already serves it. `first` is what the
    /// first screen needs, in place of the starter's own.
    pub async fn website(&self, account: Uuid, name: &str, first: &[(&str, Option<String>)], minutes: Option<i64>, once: &str) -> Result<Value> {
        let size = if self.sizes().iter().any(|size| size["name"] == "web") {
            "web"
        } else {
            "small"
        };
        let new = crate::New {
            name,
            size,
            home: "snapshot",
            repo: None,
            branch: None,
        };
        let project = self.create(account, new, once).await?;
        if self.files.list(account, project.id).await?.is_empty() {
            let files: Vec<(String, String)> = WEBSITE.iter().map(|(path, text)| ((*path).to_owned(), (*text).to_owned())).collect();
            let seen: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
            self.files.sync(account, project.id, &files, &seen).await?;
            if size == "web" {
                // That machine is made with these files on it, so only what is written after this is copied.
                self.same_now(account, project.id).await?;
            }
            self.files.write(account, project.id, "app/layout.tsx", &titled(name)).await?;
            for (path, text) in first {
                if let Some(text) = text {
                    self.files.write(account, project.id, path, text).await?;
                }
            }
        }
        self.opened(account, project.id, Some(minutes.unwrap_or(30)), &format!("{once}:open")).await
    }

    /// Opens the project and serves its page. A page that does not come up does not undo the opening: the answer says so.
    pub async fn opened(&self, account: Uuid, id: Uuid, minutes: Option<i64>, once: &str) -> Result<Value> {
        let project = self.open(account, id, minutes, once).await?;
        let page = match machine_of(&project) {
            Some(sandbox) => self
                .serve(account, sandbox)
                .await
                .unwrap_or_else(|error| Some(json!({"port": PORT, "ready": false, "log": error.1}))),
            None => None,
        };
        let mut out = json!({"project": project, "sandboxId": project.sandbox_id, "folder": FOLDER});
        if let Some(page) = page {
            out["page"] = page;
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_website_keeps_within_the_rules_for_files() {
        for (path, text) in WEBSITE {
            assert_eq!(check_path(path).unwrap(), path);
            tara_files::check_text(text).unwrap();
        }
        let package: Value = serde_json::from_str(WEBSITE[0].1).unwrap();
        assert!(package["scripts"]["dev"].is_string());
        assert!(titled("Nara \"clay\"").contains(r#"title: "Nara \"clay\"""#));
    }

    #[test]
    fn a_path_cannot_leave_its_quotes() {
        let command = spread(&["a'; rm -rf ~; '.ts".into()]);
        assert!(command.starts_with("python3 -c '"));
        // Every quote inside is closed, escaped and opened again, as the shell wants it.
        assert!(command.contains("a'\\''; rm") || command.contains("a'\"'\"'; rm"), "{command}");
    }
}
