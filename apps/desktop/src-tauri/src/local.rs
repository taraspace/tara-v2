//! Local file and shell tools for Tara desktop. They run only inside the project folder the person chose, with the
//! same limits as `tara local` (CLI): relative paths, no symlink escape, text files up to 2 MB, bounded output.
use std::{
    collections::VecDeque,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use regex::Regex;
use serde::Serialize;
use serde_json::Value;

const MAX_RESULT: usize = 200_000;
const MAX_LISTED: usize = 1_000;
const MAX_MATCHES: usize = 300;
const MAX_FILE: u64 = 2 * 1024 * 1024;
const SKIP: [&str; 11] = [
    ".git",
    "node_modules",
    ".next",
    "dist",
    "build",
    "target",
    ".venv",
    "__pycache__",
    ".turbo",
    ".cache",
    ".idea",
];

#[derive(Debug, Serialize)]
pub struct LocalResult {
    pub ok: bool,
    pub result: String,
}

impl LocalResult {
    fn ok(result: impl Into<String>) -> Self {
        Self {
            ok: true,
            result: result.into(),
        }
    }

    fn fail(result: impl Into<String>) -> Self {
        Self {
            ok: false,
            result: result.into(),
        }
    }
}

fn arg<'a>(input: &'a Value, name: &str) -> Option<&'a str> {
    input.get(name).and_then(Value::as_str)
}

fn cut(text: String) -> String {
    let count = text.chars().count();
    if count <= MAX_RESULT {
        text
    } else {
        let start: String = text.chars().take(MAX_RESULT.saturating_sub(40)).collect();
        format!("{start}\n. (cut: {count} characters in all)")
    }
}

fn root_of(root: &str) -> std::result::Result<PathBuf, String> {
    let path = fs::canonicalize(root).map_err(|error| format!("Could not open the project folder: {error}"))?;
    if !path.is_dir() {
        return Err("The project folder is not a folder.".into());
    }
    Ok(path)
}

/// A relative path made absolute inside `root`; links and `..` that leave the folder are refused.
fn inside(root: &Path, path: Option<&str>) -> std::result::Result<PathBuf, String> {
    let rel = path.unwrap_or(".");
    if rel.contains('\0') {
        return Err("That path is not valid.".into());
    }
    let mut clean = PathBuf::new();
    for part in Path::new(rel).components() {
        match part {
            Component::CurDir => {}
            Component::Normal(name) => clean.push(name),
            Component::ParentDir => {
                if !clean.pop() {
                    return Err("That path is outside the project folder.".into());
                }
            }
            Component::RootDir | Component::Prefix(_) => return Err("That path is outside the project folder.".into()),
        }
    }
    let wanted = root.join(clean);
    let mut probe = wanted.clone();
    loop {
        if probe.exists() {
            let real = fs::canonicalize(&probe).map_err(|error| error.to_string())?;
            if !real.starts_with(root) {
                return Err("That path leads outside the project folder.".into());
            }
            return Ok(wanted);
        }
        if !probe.pop() {
            return Ok(wanted);
        }
    }
}

fn shown(root: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    let parts: Vec<String> = rel.components().map(|part| part.as_os_str().to_string_lossy().into_owned()).collect();
    if parts.is_empty() {
        ".".into()
    } else {
        parts.join("/")
    }
}

fn walk(root: &Path, from: &Path, mut each: impl FnMut(&Path) -> bool) {
    let mut queue = VecDeque::from([from.to_path_buf()]);
    while let Some(folder) = queue.pop_front() {
        let Ok(read) = fs::read_dir(&folder) else { continue };
        let mut entries: Vec<_> = read.filter_map(std::result::Result::ok).collect();
        entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
        for entry in entries {
            let name = entry.file_name();
            if SKIP.iter().any(|skip| name == *skip) {
                continue;
            }
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                queue.push_back(path);
            } else if kind.is_file() && !each(&path) {
                return;
            }
        }
    }
    let _ = root;
}

fn glob_regex(glob: &str) -> Regex {
    let mut pattern = String::from("(?i)^");
    for c in glob.chars() {
        match c {
            '*' => pattern.push_str(".*"),
            '?' => pattern.push('.'),
            other => pattern.push_str(&regex::escape(&other.to_string())),
        }
    }
    pattern.push('$');
    Regex::new(&pattern).expect("escaped glob is a valid regex")
}

fn read_text(path: &Path) -> std::result::Result<String, String> {
    let info = fs::metadata(path).map_err(|error| error.to_string())?;
    if info.len() > MAX_FILE {
        return Err(format!("The file is {} bytes; at most {MAX_FILE} are read.", info.len()));
    }
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    if bytes.contains(&0) {
        return Err("That is not a text file.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn read_tail(mut reader: impl Read) -> String {
    let mut kept = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        match reader.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                kept.extend_from_slice(&chunk[..n]);
                if kept.len() > MAX_RESULT * 2 {
                    let drop = kept.len() - MAX_RESULT;
                    kept.drain(..drop);
                }
            }
        }
    }
    String::from_utf8_lossy(&kept).into_owned()
}

fn run_command(root: &Path, shell: &str, command: &str, seconds: u64) -> LocalResult {
    let started = Instant::now();
    let mut process = if cfg!(target_os = "windows") {
        match shell {
            "cmd" => {
                let mut command_line = Command::new("cmd");
                command_line.args(["/d", "/s", "/c", command]);
                command_line
            }
            "bash" | "zsh" | "sh" => {
                let mut command_line = Command::new(shell);
                command_line.args(["-c", command]);
                command_line
            }
            _ => {
                let mut command_line = Command::new("powershell");
                command_line.args(["-NoProfile", "-NonInteractive", "-Command", command]);
                command_line
            }
        }
    } else {
        let chosen = if shell.is_empty() { "sh" } else { shell };
        let mut command_line = Command::new(chosen);
        command_line.args(["-c", command]);
        command_line
    };
    process.current_dir(root).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match process.spawn() {
        Ok(child) => child,
        Err(error) => return LocalResult::fail(format!("could not start {shell}: {error}")),
    };
    let out = child.stdout.take().map(|stream| thread::spawn(move || read_tail(stream)));
    let err = child.stderr.take().map(|stream| thread::spawn(move || read_tail(stream)));
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    break child.wait().ok();
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break child.wait().ok(),
        }
    };
    let stdout = out.and_then(|handle| handle.join().ok()).unwrap_or_default();
    let stderr = err.and_then(|handle| handle.join().ok()).unwrap_or_default();
    let code = if timed_out {
        format!("none: stopped after {seconds} s")
    } else {
        status.and_then(|status| status.code()).map_or_else(|| "none".into(), |code| code.to_string())
    };
    let half = MAX_RESULT / 2 - 200;
    let tail = |value: String| {
        let count = value.chars().count();
        if count > half {
            let skip = count - half;
            format!(". (start cut)\n{}", value.chars().skip(skip).collect::<String>())
        } else {
            value
        }
    };
    LocalResult {
        ok: status.is_some_and(|status| status.success()) && !timed_out,
        result: format!(
            "exit {code} in {} ms\n--- stdout\n{}\n--- stderr\n{}",
            started.elapsed().as_millis(),
            tail(stdout),
            tail(stderr)
        ),
    }
}

/// Runs one `local_` call inside the chosen project folder. Never panics; errors come back as `{ok: false}`.
#[tauri::command]
pub fn local_perform(root: String, os: String, shell: String, tool: String, input: Value) -> LocalResult {
    let _ = os;
    let root = match root_of(&root) {
        Ok(root) => root,
        Err(error) => return LocalResult::fail(error),
    };
    let result = (|| -> std::result::Result<LocalResult, String> {
        match tool.as_str() {
            "local_list_files" => {
                let from = inside(&root, arg(&input, "folder"))?;
                let mut files = Vec::new();
                walk(&root, &from, |path| {
                    files.push(shown(&root, path));
                    files.len() < MAX_LISTED
                });
                let mut result = if files.is_empty() { "(no files)".to_owned() } else { files.join("\n") };
                if files.len() >= MAX_LISTED {
                    result.push_str("\n. (more not listed)");
                }
                Ok(LocalResult::ok(result))
            }
            "local_read_file" => Ok(LocalResult::ok(cut(read_text(&inside(&root, arg(&input, "path"))?)?))),
            "local_write_file" => {
                let path = inside(&root, arg(&input, "path"))?;
                let content = arg(&input, "content").unwrap_or("");
                if let Some(parent) = path.parent() {
                    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
                }
                fs::write(&path, content).map_err(|error| error.to_string())?;
                Ok(LocalResult::ok(format!(
                    "Wrote {} ({} characters).",
                    shown(&root, &path),
                    content.chars().count()
                )))
            }
            "local_edit_file" => {
                let path = inside(&root, arg(&input, "path"))?;
                let old_text = arg(&input, "oldText").unwrap_or("");
                let new_text = arg(&input, "newText").unwrap_or("");
                if old_text.is_empty() {
                    return Ok(LocalResult::fail("oldText is empty."));
                }
                let content = read_text(&path)?;
                let found = content.matches(old_text).count();
                if found != 1 {
                    return Ok(LocalResult::fail(if found == 0 {
                        "oldText was not found. Read the file again.".to_owned()
                    } else {
                        format!("oldText was found {found} times; include more lines around it.")
                    }));
                }
                fs::write(&path, content.replacen(old_text, new_text, 1)).map_err(|error| error.to_string())?;
                Ok(LocalResult::ok(format!("Changed {}.", shown(&root, &path))))
            }
            "local_search" => {
                let pattern = arg(&input, "pattern").unwrap_or("");
                let regex = Regex::new(pattern).map_err(|error| format!("That is not a valid regular expression: {error}"))?;
                let from = inside(&root, arg(&input, "folder"))?;
                let only = arg(&input, "glob").map(glob_regex);
                let mut lines = Vec::new();
                walk(&root, &from, |path| {
                    if let Some(only) = &only {
                        let name = path.file_name().map(|name| name.to_string_lossy()).unwrap_or_default();
                        if !only.is_match(&name) {
                            return true;
                        }
                    }
                    let Ok(content) = read_text(path) else { return true };
                    for (at, line) in content.lines().enumerate() {
                        if lines.len() >= MAX_MATCHES {
                            return false;
                        }
                        if regex.is_match(line) {
                            let line: String = line.chars().take(300).collect();
                            lines.push(format!("{}:{}: {line}", shown(&root, path), at + 1));
                        }
                    }
                    lines.len() < MAX_MATCHES
                });
                Ok(LocalResult::ok(if lines.is_empty() { "No matches.".to_owned() } else { lines.join("\n") }))
            }
            "local_run" => {
                let command = arg(&input, "command").unwrap_or("");
                if command.trim().is_empty() {
                    return Ok(LocalResult::fail("command is empty."));
                }
                let seconds = input.get("seconds").and_then(Value::as_u64).unwrap_or(120).clamp(1, 600);
                Ok(run_command(&root, &shell, command, seconds))
            }
            _ => Ok(LocalResult::fail("There is no such tool here.")),
        }
    })();
    result.unwrap_or_else(LocalResult::fail)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn paths_stay_inside_the_folder() {
        let root = std::env::temp_dir().join(format!("tara-local-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        let root = fs::canonicalize(&root).unwrap();
        assert!(inside(&root, Some("src/app.ts")).is_ok());
        assert!(inside(&root, Some("../outside")).is_err());
        assert!(inside(&root, Some("/outside")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_edit_read_and_search() {
        let root = std::env::temp_dir().join(format!("tara-local-tools-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root = fs::canonicalize(&root).unwrap();
        let root_string = root.to_string_lossy().into_owned();
        let written = local_perform(
            root_string.clone(),
            "windows".into(),
            "powershell".into(),
            "local_write_file".into(),
            json!({"path": "src/a.txt", "content": "hello\nworld\n"}),
        );
        assert!(written.ok, "{}", written.result);
        let edited = local_perform(
            root_string.clone(),
            "windows".into(),
            "powershell".into(),
            "local_edit_file".into(),
            json!({"path": "src/a.txt", "oldText": "world", "newText": "Tara"}),
        );
        assert!(edited.ok, "{}", edited.result);
        let read = local_perform(
            root_string.clone(),
            "windows".into(),
            "powershell".into(),
            "local_read_file".into(),
            json!({"path": "src/a.txt"}),
        );
        assert_eq!(read.result, "hello\nTara\n");
        let search = local_perform(
            root_string,
            "windows".into(),
            "powershell".into(),
            "local_search".into(),
            json!({"pattern": "Tara", "glob": "*.txt"}),
        );
        assert!(search.ok && search.result.contains("src/a.txt:2: Tara"), "{}", search.result);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn runs_a_shell_command_in_the_folder() {
        let root = std::env::temp_dir().join(format!("tara-local-run-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root = fs::canonicalize(&root).unwrap();
        let (os, shell, command) = if cfg!(windows) {
            ("windows", "powershell", "Write-Output tara-local-ok")
        } else {
            ("linux", "sh", "echo tara-local-ok")
        };
        let result = local_perform(
            root.to_string_lossy().into_owned(),
            os.into(),
            shell.into(),
            "local_run".into(),
            json!({"command": command, "seconds": 10}),
        );
        assert!(result.ok, "{}", result.result);
        assert!(result.result.contains("tara-local-ok"), "{}", result.result);
        let _ = fs::remove_dir_all(&root);
    }
}
