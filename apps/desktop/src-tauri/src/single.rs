//! One copy of Tara: a second launch tells the first to come to the front, then ends.
//! Windows uses a named event, macOS and Linux a socket file of the person's own. Nothing is sent but the knock.
//! Ours instead of Tauri's plugin, which on Linux needs a D-Bus library with an open security notice.

pub use system::claim;

#[cfg(windows)]
mod system {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};

    /// Held by the first copy until it ends; Windows frees the event with the process.
    pub struct Claim(isize);

    /// `None` when another copy runs: it has been told.
    pub fn claim(name: &str) -> Option<Claim> {
        let wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
        // SAFETY: `wide` ends with a zero and outlives the call. The event resets itself after each wait, and stays
        // set until then, so a knock before the first copy listens is not lost.
        unsafe {
            let event = CreateEventW(std::ptr::null(), 0, 0, wide.as_ptr());
            if !event.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
                // Windows lets only the program the person just started bring a window forward: pass that on.
                AllowSetForegroundWindow(ASFW_ANY);
                SetEvent(event);
                return None;
            }
            Some(Claim(event as isize))
        }
    }

    impl Claim {
        pub fn listen(self, knocked: impl Fn() + Send + 'static) {
            if self.0 == 0 {
                return;
            }
            std::thread::spawn(move || {
                // SAFETY: the event is never closed while the process runs.
                while unsafe { WaitForSingleObject(self.0 as HANDLE, INFINITE) } == WAIT_OBJECT_0 {
                    knocked();
                }
            });
        }
    }
}

#[cfg(unix)]
mod system {
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;

    pub struct Claim(Option<UnixListener>);

    /// `None` when another copy runs: connecting to it is the knock.
    pub fn claim(name: &str) -> Option<Claim> {
        // Folders of this person only, never the shared /tmp, where someone else could hold the name.
        let Some(folder) = ["XDG_RUNTIME_DIR", "TMPDIR", "HOME"].iter().find_map(std::env::var_os) else {
            return Some(Claim(None));
        };
        let path = PathBuf::from(folder).join(format!(".{name}.sock"));
        if UnixStream::connect(&path).is_ok() {
            return None;
        }
        // Nobody answers: the file, if any, was left by a copy that ended.
        let _ = std::fs::remove_file(&path);
        Some(Claim(UnixListener::bind(&path).ok()))
    }

    impl Claim {
        pub fn listen(self, knocked: impl Fn() + Send + 'static) {
            let Some(listener) = self.0 else { return };
            std::thread::spawn(move || {
                while listener.accept().is_ok() {
                    knocked();
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::claim;
    use std::time::Duration;

    #[test]
    fn a_second_copy_knocks_and_the_first_hears_it() {
        let name = format!("space.taraspace.test-{}", std::process::id());
        let first = claim(&name).expect("the first copy runs");
        // Before the first listens, as when both are started at once.
        assert!(claim(&name).is_none());
        let (send, heard) = std::sync::mpsc::channel();
        first.listen(move || send.send(()).unwrap());
        heard.recv_timeout(Duration::from_secs(5)).expect("the early knock is kept");
        assert!(claim(&name).is_none());
        heard.recv_timeout(Duration::from_secs(5)).expect("a later knock is heard");
        assert!(claim(&format!("{name}-other")).is_some());
    }
}
