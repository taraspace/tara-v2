//! What Tara can do with sandboxes, for the person whose chat it is. A chat has no system prompt, so the
//! descriptions carry the guidance.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::Error;
use uuid::Uuid;

use crate::{MAX_AI_CAP, MAX_COMMAND_SECONDS, MAX_SECONDS, MIN_AI_CAP, MIN_SECONDS, Sandbox, Sandboxes};

/// How much of a command's output, from its end, a model is given.
const OUTPUT_CHARS: usize = 12_000;
const FILE_CHARS: usize = 60_000;

pub struct Spec {
    pub name: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// Safe to run again after a crash.
    pub repeatable: bool,
    /// The person says yes first.
    pub ask_first: bool,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

fn spec(name: &'static str, description: impl Into<String>, input_schema: Value, repeatable: bool) -> Spec {
    Spec {
        name,
        description: description.into(),
        input_schema,
        repeatable,
        ask_first: false,
    }
}

impl Sandboxes {
    /// Empty while sandboxes are off.
    pub fn specs(&self) -> Vec<Spec> {
        if !self.available() {
            return Vec::new();
        }
        let id = json!({"type": "string", "format": "uuid", "description": "From start_sandbox or list_sandboxes."});
        let path = json!({"type": "string", "description": "An absolute path, or one relative to the home folder."});
        let sizes: Vec<String> = self
            .sizes()
            .iter()
            .map(|size| {
                format!(
                    "{} ({} vCPU, {} MB, ${:.2} an hour)",
                    size["name"].as_str().unwrap_or(""),
                    size["cpuCount"],
                    size["memoryMb"],
                    size["usdPerHour"].as_f64().unwrap_or(0.0)
                )
            })
            .collect();
        let names: Vec<Value> = self.sizes().iter().map(|size| size["name"].clone()).collect();
        let start = spec(
            "start_sandbox",
            format!(
                "Start a private Linux machine to write and run code in any language: scripts, programs, tests, servers. Use it when the work needs more than a React artifact; for work the person will come back to, use a code project instead (create_project). Sizes: {}. It costs the person's credit by the second, so ask for only the time you need: {MIN_SECONDS} to {MAX_SECONDS} seconds. Give `command` when you know the first thing to run: it runs as soon as the machine is up and saves a step. When that command is the whole job, give `stopAfter` true too: the machine is stopped when it ends well, and nothing more is needed (after a failure it stays up for you to fix). It and its files are gone when the time is up or you stop it. Check what is installed before relying on it.",
                sizes.join("; ")
            ),
            object(
                json!({"seconds": {"type": "integer", "minimum": MIN_SECONDS, "maximum": MAX_SECONDS}, "size": {"type": "string", "enum": names},
                    "command": {"type": "string", "description": "A bash command to run at once, such as installing what the work needs. It must be safe to run twice."},
                    "stopAfter": {"type": "boolean", "description": "Stop the machine when `command` ends well. Its files are gone then, so not when the person wants a file it makes."}}),
                &[],
            ),
            true,
        );
        let mut specs = vec![
            // It spends money, so the person says yes first.
            Spec { ask_first: true, ..start },
            spec(
                "run_command",
                format!(
                    "Run a bash command in a sandbox and get its output. It waits `seconds` (60 if left out, at most {MAX_COMMAND_SECONDS}) for the command to end. One that takes longer is not lost: it goes on by itself, you get what it printed so far with a `job`, and check_command waits for the rest. So installs, builds, tests and long scripts need no tricks. Start a server in the background (nohup ... > server.log 2>&1 &), listening on 0.0.0.0 and not only localhost (for Vite `--host 0.0.0.0`, for Next `-H 0.0.0.0`; allow any host if it checks), then read its log and call preview_sandbox. The person sees the page in the Code app."
                ),
                object(
                    json!({"sandboxId": id, "command": {"type": "string"}, "cwd": {"type": "string"}, "seconds": {"type": "integer", "minimum": 1, "maximum": MAX_COMMAND_SECONDS}}),
                    &["sandboxId", "command"],
                ),
                false,
            ),
            spec(
                "check_command",
                "Wait for a command that was still running (`job` from run_command or start_sandbox) and get its newest output, or its end. Do other work first if there is any. `stop` true ends it.",
                object(
                    json!({"sandboxId": id, "job": {"type": "string"}, "seconds": {"type": "integer", "minimum": 1, "maximum": MAX_COMMAND_SECONDS, "description": "How long to wait for its end, 120 if left out."}, "stop": {"type": "boolean"}}),
                    &["sandboxId", "job"],
                ),
                true,
            ),
            spec(
                "write_sandbox_file",
                "Write a whole text file in a sandbox, making or replacing it.",
                object(
                    json!({"sandboxId": id, "path": path, "content": {"type": "string"}}),
                    &["sandboxId", "path", "content"],
                ),
                true,
            ),
            spec(
                "read_sandbox_file",
                "Read a text file from a sandbox.",
                object(json!({"sandboxId": id, "path": path}), &["sandboxId", "path"]),
                true,
            ),
            spec(
                "edit_sandbox_file",
                "Change part of a text file in a sandbox: oldText is replaced by newText. oldText must be found exactly once, so include enough of the lines around it; read the file first. Prefer this to rewriting a whole file.",
                object(
                    json!({"sandboxId": id, "path": path, "oldText": {"type": "string", "minLength": 1}, "newText": {"type": "string"}}),
                    &["sandboxId", "path", "oldText", "newText"],
                ),
                false,
            ),
            spec(
                "search_sandbox",
                "Find lines matching a regular expression in a folder's files, with file and line number. Skips .git, node_modules and other build folders.",
                object(
                    json!({"sandboxId": id, "pattern": {"type": "string", "minLength": 1}, "folder": path, "glob": {"type": "string", "description": "Only files whose names match, such as *.ts"}}),
                    &["sandboxId", "pattern"],
                ),
                true,
            ),
            spec(
                "list_sandbox_files",
                "The files under a folder in a sandbox, as a list of paths, without .git, node_modules and other build folders.",
                object(json!({"sandboxId": id, "folder": path}), &["sandboxId"]),
                true,
            ),
            spec(
                "preview_sandbox",
                "Get the web address of a server listening on a port in a sandbox, to give to the person. The server must listen on 0.0.0.0. Anyone with the address can open it while the sandbox runs, so say so.",
                object(
                    json!({"sandboxId": id, "port": {"type": "integer", "minimum": 1, "maximum": 65535}}),
                    &["sandboxId", "port"],
                ),
                true,
            ),
            // The key can spend the person's credit from inside the machine, so the person says yes to its exact cap.
            Spec {
                ask_first: true,
                ..spec(
                    "enable_sandbox_ai",
                    format!(
                        "Give a running sandbox its own short-lived Tara key so code inside it can call Tara's models itself, in parallel, and you read only its final report instead of many tool results. The key is billed to the person, is for models only, ends when the sandbox does, and may spend at most `spendCap` units ({MIN_AI_CAP} to {MAX_AI_CAP}; 1,000 = $1). It is written to /home/user/.tara/env as TARA_API_KEY and TARA_URL (OpenAI-compatible: POST $TARA_URL/chat/completions with Authorization: Bearer $TARA_API_KEY and a model name from GET $TARA_URL/models). Load it in a command with `. ~/.tara/env`; never print it. Code you run in the sandbox can read the key, so run only code you wrote. Where the sandbox image has it, `tara-ask 'prompt'` asks one model. Asked first, naming the cap."
                    ),
                    object(
                        json!({"sandboxId": id, "spendCap": {"type": "integer", "minimum": MIN_AI_CAP, "maximum": MAX_AI_CAP, "description": "The most the key may spend in all, in units (1,000 = $1)."}}),
                        &["sandboxId", "spendCap"],
                    ),
                    false,
                )
            },
            spec(
                "list_sandboxes",
                "List the person's sandboxes that are up, and `from`: whose work each belongs to. Use the ones from this chat.",
                object(json!({}), &[]),
                true,
            ),
            spec(
                "stop_sandbox",
                "Stop a sandbox when the work is done, which stops its cost.",
                object(json!({"sandboxId": id}), &["sandboxId"]),
                true,
            ),
        ];
        if self.config.tara_url.is_none() {
            specs.retain(|spec| spec.name != "enable_sandbox_ai");
        }
        specs
    }

    /// Stops a machine whose one command is done, and says so in what is told of it. One that would not stop ends with its time.
    pub async fn stop_after(&self, account: Uuid, id: Uuid, result: &mut Value) {
        if let Ok(stopped) = self.stop(account, id).await {
            result["status"] = json!(stopped.status);
            result["costUsd"] = shown(&stopped)["costUsd"].take();
        }
    }

    /// Runs one of `specs`. The error is a sentence for the model.
    pub async fn call(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value, String> {
        let why = |error: Error| error.1;
        match name {
            "start_sandbox" => {
                let input: Start = parse(arguments)?;
                let started = self.start_for_chat(account, once, input.seconds, input.size.as_deref()).await?;
                let mut result = shown(&started);
                if let Some(command) = input.command.as_deref().map(str::trim).filter(|command| !command.is_empty()) {
                    // The machine is up and paid for whatever its first command does, so that never hides the machine.
                    result["command"] = match self.run_job(account, started.id, &job_of(once), command, None, FIRST_SECONDS).await {
                        Ok(job) => ran(&job, &job_of(once)),
                        Err(error) => json!({"failed": error.1}),
                    };
                    // One that failed stays up, so it can be put right there.
                    if input.stop_after && worked(&result) {
                        self.stop_after(account, started.id, &mut result).await;
                    }
                }
                Ok(result)
            }
            "run_command" => {
                let input: Run = parse(arguments)?;
                let (job, seconds) = (job_of(once), input.seconds.unwrap_or(60).clamp(1, MAX_COMMAND_SECONDS));
                let done = self
                    .run_job(account, input.sandbox_id, &job, &input.command, input.cwd.as_deref(), seconds)
                    .await
                    .map_err(why)?;
                Ok(ran(&done, &job))
            }
            "check_command" => {
                let input: Check = parse(arguments)?;
                let seconds = input.seconds.unwrap_or(120).clamp(1, MAX_COMMAND_SECONDS);
                if input.job.is_empty() || input.job != job_of(&input.job) {
                    return Err("There is no such job.".into());
                }
                let done = self.wait_job(account, input.sandbox_id, &input.job, input.stop, seconds).await.map_err(why)?;
                Ok(ran(&done, &input.job))
            }
            "write_sandbox_file" => {
                let input: Write = parse(arguments)?;
                let path = self
                    .write_file(account, input.sandbox_id, &input.path, input.content.into())
                    .await
                    .map_err(why)?;
                Ok(json!({"written": path}))
            }
            "read_sandbox_file" => {
                let input: Read = parse(arguments)?;
                let body = self.read_file(account, input.sandbox_id, &input.path).await.map_err(why)?;
                let text = String::from_utf8_lossy(&body);
                let content: String = text.chars().take(FILE_CHARS).collect();
                Ok(json!({"truncated": content.len() < text.len(), "content": content}))
            }
            "edit_sandbox_file" => {
                let input: Edit = parse(arguments)?;
                let body = self.read_file(account, input.sandbox_id, &input.path).await.map_err(why)?;
                let text = String::from_utf8(body.to_vec()).map_err(|_| "That file is not text.".to_owned())?;
                let changed = replace_once(&text, &input.old_text, &input.new_text)?;
                let path = self.write_file(account, input.sandbox_id, &input.path, changed.into()).await.map_err(why)?;
                Ok(json!({"edited": path}))
            }
            "search_sandbox" => {
                let input: Search = parse(arguments)?;
                let folder = input.folder.as_deref().unwrap_or(".");
                let glob = input.glob.as_deref().map(|glob| format!(" --include={}", quote(glob))).unwrap_or_default();
                let command = format!("grep -rnIE{glob} {SKIP} -e {} -- {} | head -n 300", quote(&input.pattern), quote(folder));
                let output = self.run(account, input.sandbox_id, &command, None, Some(60)).await.map_err(why)?;
                Ok(json!({"matches": tail(&output.stdout), "error": tail(&output.stderr)}))
            }
            "list_sandbox_files" => {
                let input: Tree = parse(arguments)?;
                let folder = input.folder.as_deref().unwrap_or(".");
                let command = format!(
                    "find {} \\( -name .git -o -name node_modules -o -name .next -o -name dist -o -name build -o -name target -o -name __pycache__ -o -name .venv \\) -prune -o -type f -print | sort | head -n 1000",
                    quote(folder)
                );
                let output = self.run(account, input.sandbox_id, &command, None, Some(60)).await.map_err(why)?;
                Ok(json!({"files": tail(&output.stdout), "error": tail(&output.stderr)}))
            }
            "preview_sandbox" => {
                let input: Preview = parse(arguments)?;
                Ok(json!({"url": self.preview(account, input.sandbox_id, input.port).await.map_err(why)?}))
            }
            "list_sandboxes" => {
                let (all, places) = (self.list(account).await.map_err(why)?, self.places(account, once).await.map_err(why)?);
                let up = places.iter().filter_map(|(id, _, from)| {
                    let mut seen = shown(all.iter().find(|sandbox| sandbox.id == *id)?);
                    seen["from"] = json!(from.words());
                    Some(seen)
                });
                Ok(json!({"sandboxes": up.collect::<Vec<_>>()}))
            }
            "enable_sandbox_ai" => {
                let input: Ai = parse(arguments)?;
                Ok(self.give_ai(account, input.sandbox_id, input.spend_cap).await.map_err(why)?)
            }
            "stop_sandbox" => {
                let input: One = parse(arguments)?;
                if let Some(why_not) = self.in_use(account, input.sandbox_id, once).await.map_err(why)? {
                    return Err(why_not.into());
                }
                Ok(shown(&self.stop(account, input.sandbox_id).await.map_err(why)?))
            }
            _ => Err("There is no such tool.".into()),
        }
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T, String> {
    serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))
}

fn shown(sandbox: &Sandbox) -> Value {
    json!({"sandboxId": sandbox.id, "status": sandbox.status, "expiresAt": sandbox.expires_at, "costUsd": sandbox.charged.map(|units| units as f64 / 1000.0)})
}

/// Did the first command of a new machine end well?
pub fn worked(started: &Value) -> bool {
    started["command"]["exitCode"] == 0
}

/// How long a new machine's first command is waited for.
const FIRST_SECONDS: u64 = 120;

/// A job's name, from the call that began it: letters, digits and dashes, so it is safe in a path.
pub fn job_of(once: &str) -> String {
    let plain: String = once.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    plain.chars().skip(plain.chars().count().saturating_sub(80)).collect()
}

fn ran(job: &crate::Job, name: &str) -> Value {
    let (stdout, stderr) = (tail(&job.output.stdout), tail(&job.output.stderr));
    if job.running {
        json!({"running": true, "job": name, "stdout": stdout, "stderr": stderr, "note": "Still running, and it goes on by itself. Call check_command with this job for the rest."})
    } else {
        json!({"exitCode": job.output.exit_code, "stdout": stdout, "stderr": stderr})
    }
}

/// Folders a search never looks in.
const SKIP: &str = "--exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=dist --exclude-dir=build --exclude-dir=target --exclude-dir=__pycache__ --exclude-dir=.venv";

/// One word for bash, whatever it holds.
pub fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// `old` must be there exactly once, so an edit never lands somewhere unmeant.
pub fn replace_once(text: &str, old: &str, new: &str) -> Result<String, String> {
    match text.matches(old).count() {
        0 => Err("oldText was not found. Read the file again and copy the lines exactly.".into()),
        1 => Ok(text.replacen(old, new, 1)),
        n => Err(format!("oldText is found {n} times. Include more of the lines around it so it is found once.")),
    }
}

fn tail(text: &str) -> String {
    let long = text.chars().count();
    if long <= OUTPUT_CHARS {
        return text.to_owned();
    }
    format!("[earlier output left out]\n{}", text.chars().skip(long - OUTPUT_CHARS).collect::<String>())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    seconds: Option<i64>,
    size: Option<String>,
    command: Option<String>,
    #[serde(default)]
    stop_after: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Edit {
    sandbox_id: Uuid,
    path: String,
    old_text: String,
    new_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Search {
    sandbox_id: Uuid,
    pattern: String,
    folder: Option<String>,
    glob: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Tree {
    sandbox_id: Uuid,
    folder: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Check {
    sandbox_id: Uuid,
    job: String,
    seconds: Option<u64>,
    #[serde(default)]
    stop: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Run {
    sandbox_id: Uuid,
    command: String,
    cwd: Option<String>,
    seconds: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Write {
    sandbox_id: Uuid,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Read {
    sandbox_id: Uuid,
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preview {
    sandbox_id: Uuid,
    port: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    sandbox_id: Uuid,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_edit_lands_once_or_not_at_all() {
        assert_eq!(replace_once("a b a", "b", "c").unwrap(), "a c a");
        assert!(replace_once("a b a", "a", "c").unwrap_err().contains("2 times"));
        assert!(replace_once("a b a", "z", "c").is_err());
    }

    #[test]
    fn quoting_keeps_one_word() {
        assert_eq!(quote("it's"), "'it'\\''s'");
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Ai {
    sandbox_id: Uuid,
    spend_cap: i64,
}
