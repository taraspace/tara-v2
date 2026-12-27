// No console window behind the app in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Tara for the desktop: the shell. What it does that a browser tab cannot:
//! keeps the sign-in in the system's store, lives in the tray, opens on a key from anywhere,
//! stays one copy, and remembers its window. The screens are in `src/` and share their look with the website (`@tara/ui`).

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod local;
mod single;

const SERVICE: &str = "space.taraspace.desktop";
const ACCOUNT: &str = "session";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|problem| problem.to_string())
}

/// The sign-in token, or nothing when the person has not signed in here.
#[tauri::command]
fn token_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(problem) => Err(problem.to_string()),
    }
}

#[tauri::command]
fn token_set(value: String) -> Result<(), String> {
    entry()?.set_password(&value).map_err(|problem| problem.to_string())
}

#[tauri::command]
fn token_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(problem) => Err(problem.to_string()),
    }
}

/// The address as the browser gets it: web pages only, so nothing in a reply can start a program or open a file.
fn web_address(url: &str) -> Result<String, String> {
    let url = tauri::Url::parse(url).map_err(|problem| problem.to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only web addresses can be opened.".into());
    }
    Ok(url.into())
}

/// Opens a web page in the person's own browser.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    open::that_detached(web_address(&url)?).map_err(|problem| problem.to_string())
}

/// A notice from the system. On its own thread: the system may take its time, and no notice is not an error.
#[tauri::command]
fn notify(title: String, body: String) {
    std::thread::spawn(move || {
        let mut notice = notify_rust::Notification::new();
        notice.summary(&title).body(&body).auto_icon();
        // Windows and macOS show a notice only for an app they know, which a build run from `target/` is not.
        #[cfg(windows)]
        if !std::env::current_exe().is_ok_and(|exe| exe.components().any(|part| part.as_os_str() == "target")) {
            notice.app_id(SERVICE);
        }
        #[cfg(target_os = "macos")]
        let _ = notify_rust::set_application(if tauri::is_dev() { "com.apple.Terminal" } else { SERVICE });
        let _ = notice.show();
    });
}

/// The most one `lab_run` may take: ticks, script size, time, and what is sent back.
const LAB_MAX_TICKS: u64 = 50_000;
const LAB_MAX_SCRIPT: usize = 100_000;
const LAB_SECONDS: u64 = 60;
const LAB_MAX_REPLY: usize = 150_000;
/// One run at a time: a run cannot be stopped from outside, so a timed-out one must finish before the next starts.
static LAB_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Everything a Taralab script can use, for Tara to read before writing one.
#[tauri::command]
fn lab_describe() -> String {
    taralab_store::describe_json().to_string()
}

/// Builds a universe from a script and runs it, nothing kept: the report is the answer. Tara's `lab_run`.
#[tauri::command]
async fn lab_run(script: String, ticks: Option<u64>, seed: Option<u64>, expect: Option<Vec<String>>) -> Result<String, String> {
    if script.trim().is_empty() || script.len() > LAB_MAX_SCRIPT {
        return Err(format!("The script must be 1 to {LAB_MAX_SCRIPT} characters."));
    }
    let ticks = ticks.unwrap_or(200).clamp(1, LAB_MAX_TICKS);
    let seed = seed.unwrap_or(1);
    let expect: Vec<String> = expect.unwrap_or_default().into_iter().take(20).collect();
    if LAB_BUSY.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return Err("Another lab run is still going. Try again in a moment.".into());
    }
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let report = taralab_store::run_script_report(&script, seed, ticks, &expect);
        LAB_BUSY.store(false, std::sync::atomic::Ordering::SeqCst);
        let _ = send.send(report);
    });
    let waited = tauri::async_runtime::spawn_blocking(move || receive.recv_timeout(std::time::Duration::from_secs(LAB_SECONDS)))
        .await
        .map_err(|problem| problem.to_string())?;
    match waited {
        Ok(report) => {
            let text = report.to_string();
            if text.chars().count() <= LAB_MAX_REPLY {
                Ok(text)
            } else {
                // The series are the long part; keep the verdict and the final numbers.
                let mut short = report;
                short["series"] = serde_json::Value::Null;
                short["note"] = "The series were left out because the report was too long; run fewer ticks to see them.".into();
                Ok(short.to_string())
            }
        }
        Err(_) => Err(format!(
            "Stopped waiting after {LAB_SECONDS} seconds; the run is still finishing in the background. Use fewer ticks."
        )),
    }
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The key and the tray icon: a second press hides Tara when it is already in front.
fn toggle(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        let _ = window.hide();
    } else {
        show(app);
    }
}

fn main() {
    // A second launch brings the first to the front instead of opening another.
    let Some(only) = single::claim(SERVICE) else { return };
    let summon = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, pressed, event| {
                    if *pressed == summon && event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        // The page artifacts run in is served by the app itself, so it opens at once, offline, and without the
        // app's own page rules (which forbid the inline scripts artifacts need). The frame is sandboxed with
        // allow-scripts only, so its code never reaches the app or the sign-in.
        .register_uri_scheme_protocol("tararunner", |_app, _request| {
            tauri::http::Response::builder()
                .header("content-type", "text/html; charset=utf-8")
                .header("cache-control", "max-age=86400")
                .header("content-security-policy", "base-uri 'none'; object-src 'none'")
                .body(include_bytes!("../runner-host.html").to_vec())
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            token_get,
            token_set,
            token_clear,
            open_link,
            notify,
            lab_describe,
            lab_run,
            local::local_perform
        ])
        .setup(move |app| {
            let open = MenuItem::with_id(app, "open", "Open Tara", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Tara", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Tara")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            let handle = app.handle().clone();
            only.listen(move || {
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || show(&app));
            });
            // Another program may hold the key; Tara still works from the tray.
            let _ = app.global_shortcut().register(summon);
            Ok(())
        })
        // Closing the window keeps Tara in the tray, so a reply being made carries on and the key still opens it.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Tara");
}

#[cfg(test)]
mod tests {
    use super::web_address;

    #[test]
    fn only_web_pages_open() {
        assert_eq!(
            web_address("https://taraspace.space/device?code=A-1").unwrap(),
            "https://taraspace.space/device?code=A-1"
        );
        for bad in [
            "file:///C:/Windows/System32/calc.exe",
            "C:\\Windows\\System32\\calc.exe",
            "javascript:alert(1)",
            "ms-settings:",
            "calc.exe",
            "",
        ] {
            assert!(web_address(bad).is_err(), "{bad}");
        }
    }
}
