//! The person's own device. When the app that sends a message says which folder Tara may work in (the CLI does),
//! the reply is offered these tools. The core never runs them: each call waits like a question until that app runs it
//! in that folder, under the person's own rules for what needs their yes, and sends back what came of it.
//!
//! A browser is the other kind of device (`{"kind": "browser"}`, sent by the web when the person turns it on): its
//! tools run in that browser tab, on its GPU or in a sandboxed frame, and the tab answers them the same way.
use serde_json::{Value, json};

/// Every tool here starts with this.
const PREFIX: &str = "local_";
const MAX_NAME: usize = 80;
/// What one call may send back.
pub const MAX_RESULT_CHARS: usize = 200_000;

pub fn is_device(name: &str) -> bool {
    (name.starts_with(PREFIX) && (NAMES.contains(&name) || BROWSER.contains(&name))) || LAB.contains(&name)
}

/// Whether the device a reply was sent from has this tool: a browser never gets a computer's, nor the reverse.
pub fn offers(device: &Value, name: &str) -> bool {
    if is_desktop(device) {
        LAB.contains(&name) || (device["folder"].is_string() && NAMES.contains(&name))
    } else if is_browser(device) {
        BROWSER.contains(&name)
    } else {
        NAMES.contains(&name)
    }
}

fn is_desktop(device: &Value) -> bool {
    device["kind"] == "desktop"
}

/// The Tara desktop app's Taralab, which runs inside the app on the person's own machine.
const LAB: [&str; 2] = ["lab_describe", "lab_run"];

fn is_browser(device: &Value) -> bool {
    device["kind"] == "browser"
}

const BROWSER: [&str; 3] = ["local_gpu", "local_ai", "local_js"];

const NAMES: [&str; 6] = [
    "local_list_files",
    "local_read_file",
    "local_write_file",
    "local_edit_file",
    "local_search",
    "local_run",
];

/// What the sending app says about the computer, checked and kept to what is needed.
pub fn checked(device: &Value) -> Result<Value, &'static str> {
    let desktop = match device["kind"].as_str() {
        Some("browser") => return Ok(json!({"kind": "browser"})),
        Some("desktop") => {
            // A desktop app without a project folder gets only the Lab; with one, it gets Lab and local file/shell tools.
            if device.get("folder").is_none() && device.get("os").is_none() && device.get("shell").is_none() {
                return Ok(json!({"kind": "desktop"}));
            }
            true
        }
        None | Some("computer") => false,
        Some(_) => return Err("device.kind is computer, browser or desktop"),
    };
    let name = device["folder"].as_str().map(str::trim).unwrap_or("");
    if name.is_empty() || name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err("device.folder is the folder's name, 1 to 80 characters");
    }
    let os = device["os"].as_str().unwrap_or("");
    if !["windows", "macos", "linux"].contains(&os) {
        return Err("device.os is windows, macos or linux");
    }
    let shell = device["shell"].as_str().unwrap_or("");
    if !["bash", "zsh", "sh", "powershell", "cmd"].contains(&shell) {
        return Err("device.shell is bash, zsh, sh, powershell or cmd");
    }
    if desktop {
        Ok(json!({"kind": "desktop", "folder": name, "os": os, "shell": shell}))
    } else {
        Ok(json!({"folder": name, "os": os, "shell": shell}))
    }
}

fn tool(name: &str, description: String, properties: Value, required: &[&str]) -> Value {
    json!({"type": "function", "function": {"name": name, "description": description,
        "parameters": {"type": "object", "properties": properties, "required": required, "additionalProperties": false}}})
}

/// The tools for one computer.
pub fn tools(device: &Value) -> Vec<Value> {
    if is_desktop(device) {
        let mut tools = lab_tools();
        if device["folder"].is_string() {
            tools.extend(computer_tools(device));
        }
        return tools;
    }
    if is_browser(device) {
        return browser_tools();
    }
    computer_tools(device)
}

fn computer_tools(device: &Value) -> Vec<Value> {
    let folder = device["folder"].as_str().unwrap_or("the folder");
    let os = device["os"].as_str().unwrap_or("");
    let shell = device["shell"].as_str().unwrap_or("");
    let path = json!({"type": "string", "description": "Relative to the project folder. Paths outside it are refused."});
    let on = format!("on the person's own computer ({os}), in their project folder \"{folder}\"");
    vec![
        tool(
            "local_list_files",
            format!("List the files {on}, without .git, node_modules and other build folders. Start here to learn the project."),
            json!({"folder": path}),
            &[],
        ),
        tool("local_read_file", format!("Read a text file {on}."), json!({"path": path}), &["path"]),
        tool(
            "local_write_file",
            format!("Write a whole text file {on}, making or replacing it. Prefer local_edit_file for changes."),
            json!({"path": path, "content": {"type": "string"}}),
            &["path", "content"],
        ),
        tool(
            "local_edit_file",
            format!(
                "Change part of a text file {on}: oldText is replaced by newText. oldText must be found exactly once, so include enough lines around it; read the file first."
            ),
            json!({"path": path, "oldText": {"type": "string", "minLength": 1}, "newText": {"type": "string"}}),
            &["path", "oldText", "newText"],
        ),
        tool(
            "local_search",
            format!("Find lines matching a regular expression in the files {on}, with file and line number."),
            json!({"pattern": {"type": "string", "minLength": 1}, "folder": path, "glob": {"type": "string", "description": "Only files whose names match, such as *.ts"}}),
            &["pattern"],
        ),
        tool(
            "local_run",
            format!(
                "Run a command {on}, in {shell}, and get its output. It waits up to `seconds` (at most 600). Use it to build, test and run the project. Do not start servers that never end: they are stopped when the time is up."
            ),
            json!({"command": {"type": "string", "minLength": 1}, "seconds": {"type": "integer", "minimum": 1, "maximum": 600}}),
            &["command"],
        ),
    ]
}

/// The tools of the Taralab inside the desktop app the person is chatting from.
fn lab_tools() -> Vec<Value> {
    let on = "in Taralab, the simulation runtime inside the Tara desktop app on the person's own computer";
    vec![
        tool(
            "lab_describe",
            format!(
                "Describe everything a Taralab script can use {on}: the script language, commands, metric operations, rule formulas and how to test. Read it before writing a script."
            ),
            json!({}),
            &[],
        ),
        tool(
            "lab_run",
            format!(
                "Build a universe from a Luau script, run it for `ticks` steps and get a JSON report {on}: ok, error, final metrics, each metric's series over time (up to 60 points), rule errors, warnings and whether the same seed repeats. `expect` is a list of checks such as \"people.sick < 5\". Change the script or the seed and run again to compare experiments; nothing is kept. At most 50000 ticks and 60 seconds."
            ),
            json!({
                "script": {"type": "string", "minLength": 1, "description": "Luau source with setup() and optionally on_tick(t)."},
                "ticks": {"type": "integer", "minimum": 1, "maximum": 50000},
                "seed": {"type": "integer", "minimum": 0},
                "expect": {"type": "array", "items": {"type": "string"}, "description": "Checks like \"metric >= 10\"."}
            }),
            &["script"],
        ),
    ]
}

/// The tools of the browser tab the person is chatting in.
fn browser_tools() -> Vec<Value> {
    let on = "in the browser tab the person is chatting from, on their own device";
    vec![
        tool(
            "local_gpu",
            format!("Describe the graphics card and WebGPU support {on}: adapter, limits, features, CPU threads, memory."),
            json!({}),
            &[],
        ),
        tool(
            "local_ai",
            format!(
                "Ask the small language model that runs {on} (Qwen2.5 0.5B on its GPU through WebGPU, taraference). It is private and free but weak: use it to show on-device AI, for short simple text, or when the person asks for it. It works only once the person has downloaded the model in the On-device AI app."
            ),
            json!({"prompt": {"type": "string", "minLength": 1}, "system": {"type": "string", "description": "Optional system message."}, "max_tokens": {"type": "integer", "minimum": 1, "maximum": 512}}),
            &["prompt"],
        ),
        tool(
            "local_js",
            format!(
                "Run JavaScript {on}, in a sandboxed frame with no network, no storage and no access to the page, and get what it logged and returned. `code` is the body of an async function: use console.log and return a value (JSON is sent back). It stops after `seconds` (at most 30). Use it for calculations, data work and quick checks."
            ),
            json!({"code": {"type": "string", "minLength": 1}, "seconds": {"type": "integer", "minimum": 1, "maximum": 30}}),
            &["code"],
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_these_names_are_device_tools() {
        assert!(is_device("local_run"));
        assert!(!is_device("local_anything"));
        assert!(!is_device("run_command"));
        for tool in tools(&json!({"folder": "app", "os": "linux", "shell": "bash"})) {
            assert!(is_device(tool["function"]["name"].as_str().unwrap()));
        }
    }

    #[test]
    fn a_browser_has_only_its_own_tools() {
        let browser = checked(&json!({"kind": "browser", "folder": "x"})).unwrap();
        assert_eq!(browser, json!({"kind": "browser"}));
        let names: Vec<String> = tools(&browser).iter().map(|t| t["function"]["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names, ["local_gpu", "local_ai", "local_js"]);
        for name in &names {
            assert!(is_device(name));
            assert!(offers(&browser, name));
        }
        let computer = json!({"folder": "app", "os": "linux", "shell": "bash"});
        assert!(!offers(&browser, "local_run"));
        assert!(!offers(&computer, "local_js"));
        assert!(offers(&computer, "local_run"));
        assert!(checked(&json!({"kind": "phone"})).is_err());
    }

    #[test]
    fn a_desktop_gets_the_lab_and_local_tools_when_a_folder_is_chosen() {
        let lab_only = checked(&json!({"kind": "desktop"})).unwrap();
        assert_eq!(lab_only, json!({"kind": "desktop"}));
        let names: Vec<String> = tools(&lab_only).iter().map(|t| t["function"]["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names, ["lab_describe", "lab_run"]);
        assert!(offers(&lab_only, "lab_run"));
        assert!(!offers(&lab_only, "local_run"));

        let desktop = checked(&json!({"kind": "desktop", "folder": "app", "os": "windows", "shell": "powershell"})).unwrap();
        assert_eq!(desktop, json!({"kind": "desktop", "folder": "app", "os": "windows", "shell": "powershell"}));
        let names: Vec<String> = tools(&desktop).iter().map(|t| t["function"]["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(
            names,
            [
                "lab_describe",
                "lab_run",
                "local_list_files",
                "local_read_file",
                "local_write_file",
                "local_edit_file",
                "local_search",
                "local_run"
            ]
        );
        for name in &names {
            assert!(is_device(name));
            assert!(offers(&desktop, name));
        }
        assert!(!offers(&desktop, "local_js"));
        assert!(!offers(&json!({"kind": "browser"}), "lab_run"));
        assert!(!offers(&json!({"folder": "app", "os": "linux", "shell": "bash"}), "lab_run"));
    }

    #[test]
    fn a_device_is_checked() {
        assert!(checked(&json!({"folder": "app", "os": "linux", "shell": "bash"})).is_ok());
        assert!(checked(&json!({"folder": "", "os": "linux", "shell": "bash"})).is_err());
        assert!(checked(&json!({"folder": "a\nb", "os": "linux", "shell": "bash"})).is_err());
        assert!(checked(&json!({"folder": "app", "os": "beos", "shell": "bash"})).is_err());
        assert_eq!(
            checked(&json!({"folder": " app ", "os": "macos", "shell": "zsh", "extra": 1})).unwrap(),
            json!({"folder": "app", "os": "macos", "shell": "zsh"})
        );
    }
}
