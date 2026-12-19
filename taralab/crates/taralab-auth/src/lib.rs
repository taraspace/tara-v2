//! Sign in with Tara. Taralab works fully offline; this is only for the online extras (AI, credit).
//!
//! Uses the core's device-code flow (the same one `tara login` uses): the app shows a short code, the person
//! approves it on Tara Space in a browser, and the app receives a session token. The token is kept in the
//! operating system's credential store, never in a file next to a universe. Nothing here is needed to
//! simulate, so a failure only ever disables the online features.

use serde::Deserialize;
use std::time::Duration;

/// The id Tara's sign-in accepts for this app (`DEVICE_CLIENTS` in services/api).
pub const CLIENT_ID: &str = "taralab";

/// The client id sent to Tara. `TARALAB_CLIENT_ID` overrides it (for a server that has not listed "taralab" yet).
pub fn client_id() -> String {
    std::env::var("TARALAB_CLIENT_ID").unwrap_or_else(|_| CLIENT_ID.into())
}
const SERVICE: &str = "taralab";
const ACCOUNT: &str = "tara-session";

#[derive(Debug)]
pub enum Error {
    /// No network, or the server did not answer.
    Offline(String),
    /// The server refused (expired sign-in, denied code, no credit).
    Refused(u16, String),
    /// The credential store failed.
    Store(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Offline(e) => write!(f, "Cannot reach Tara: {e}"),
            Error::Refused(401, _) => write!(f, "Your sign-in ended. Sign in again."),
            Error::Refused(400, m) if m.contains("Invalid client") => write!(
                f,
                "This Tara server does not know Taralab yet ({m}). Use a server that does, via TARALAB_API_URL."
            ),
            Error::Refused(code, m) => write!(f, "Tara said no ({code}): {m}"),
            Error::Store(e) => write!(f, "Could not use the system credential store: {e}"),
        }
    }
}
impl std::error::Error for Error {}
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Deserialize)]
pub struct DeviceLogin {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
    #[serde(default)]
    pub interval: u64,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Me {
    pub name: String,
    pub email: String,
}

/// Credit, in the wallet's units: 1000 = $1.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Balance {
    pub paid: i64,
    pub free: i64,
}

impl Balance {
    pub fn total(&self) -> i64 {
        self.paid + self.free
    }
    /// For a chip: "$1.25".
    pub fn dollars(&self) -> String {
        format!("${:.2}", self.total() as f64 / 1000.0)
    }
}

#[derive(Debug, PartialEq)]
pub enum Poll {
    Pending,
    SlowDown,
    Token(String),
}

pub struct Client {
    base: String,
    /// Where `/v1/...` routes are answered: the core. Same as `base` unless it is the local dev pair.
    core: String,
    agent: ureq::Agent,
}

/// The server address: `TARALAB_API_URL` (for a local or test server), else Tara Space.
/// Deliberately not `TARA_API_URL`: that one belongs to the CLI and is often set to something else.
pub fn default_base() -> String {
    std::env::var("TARALAB_API_URL").unwrap_or_else(|_| "https://taraspace.space".into())
}

/// The core's address: `TARALAB_CORE_URL`, else derived like the CLI does (the local API on 4871 pairs with the core on 4870).
pub fn core_for(api: &str) -> String {
    if let Ok(c) = std::env::var("TARALAB_CORE_URL") {
        return c.trim_end_matches('/').to_string();
    }
    let api = api.trim_end_matches('/');
    match api.strip_suffix(":4871") {
        Some(host) => format!("{host}:4870"),
        None => api.to_string(),
    }
}

impl Client {
    pub fn new(base: &str) -> Client {
        // No redirects: a redirected POST silently turns into a GET and fails confusingly.
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(15)).redirects(0).build();
        let base = base.trim_end_matches('/').to_string();
        Client {
            core: core_for(&base),
            base,
            agent,
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    /// A 3xx is a wrong address, not an answer.
    fn ok(r: ureq::Response) -> Result<ureq::Response> {
        if (300..400).contains(&r.status()) {
            let to = r.header("location").unwrap_or("somewhere else").to_string();
            return Err(Error::Refused(
                r.status(),
                format!("the server moved to {to}. Set TARALAB_API_URL to that address."),
            ));
        }
        Ok(r)
    }

    fn fail(e: ureq::Error) -> Error {
        match e {
            ureq::Error::Status(code, r) => {
                let body: serde_json::Value = r.into_json().unwrap_or_default();
                let m = ["error_description", "message", "error"]
                    .iter()
                    .find_map(|k| body.get(*k).and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .to_string();
                Error::Refused(code, m)
            }
            ureq::Error::Transport(t) => Error::Offline(t.to_string()),
        }
    }

    /// Step 1: ask for a code to show the person.
    pub fn start(&self) -> Result<DeviceLogin> {
        let r = self
            .agent
            .post(&format!("{}/api/auth/device/code", self.base))
            .send_json(serde_json::json!({ "client_id": client_id() }))
            .map_err(Self::fail)?;
        let r = Self::ok(r)?;
        r.into_json().map_err(|e| Error::Offline(e.to_string()))
    }

    /// Step 2: ask once whether the person has approved.
    pub fn poll(&self, login: &DeviceLogin) -> Result<Poll> {
        let body = serde_json::json!({
            "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
            "device_code": login.device_code,
            "client_id": client_id(),
        });
        match self.agent.post(&format!("{}/api/auth/device/token", self.base)).send_json(body) {
            Ok(r) => {
                let r = Self::ok(r)?;
                let v: serde_json::Value = r.into_json().map_err(|e| Error::Offline(e.to_string()))?;
                match v.get("access_token").and_then(|t| t.as_str()) {
                    Some(t) => Ok(Poll::Token(t.to_string())),
                    None => Err(Error::Refused(200, "no token in the answer".into())),
                }
            }
            Err(ureq::Error::Status(400, r)) => {
                let v: serde_json::Value = r.into_json().unwrap_or_default();
                match v.get("error").and_then(|e| e.as_str()) {
                    Some("authorization_pending") => Ok(Poll::Pending),
                    Some("slow_down") => Ok(Poll::SlowDown),
                    other => Err(Error::Refused(
                        400,
                        v.get("error_description")
                            .and_then(|d| d.as_str())
                            .or(other)
                            .unwrap_or("sign-in failed")
                            .to_string(),
                    )),
                }
            }
            Err(e) => Err(Self::fail(e)),
        }
    }

    fn get<T: for<'de> Deserialize<'de>>(&self, path: &str, token: &str) -> Result<T> {
        let r = self
            .agent
            .get(&format!("{}{}", self.core, path))
            .set("authorization", &format!("Bearer {token}"))
            .call()
            .map_err(Self::fail)?;
        let r = Self::ok(r)?;
        r.into_json().map_err(|e| Error::Offline(e.to_string()))
    }

    /// Swaps the saved sign-in (a session token) for the short-lived token the core accepts, as the Tara SDK does
    /// (`GET /api/auth/token`). Fetch one per use; do not store it.
    pub fn core_token(&self, session: &str) -> Result<String> {
        #[derive(Deserialize)]
        struct T {
            token: String,
        }
        let r = self
            .agent
            .get(&format!("{}/api/auth/token", self.base))
            .set("authorization", &format!("Bearer {session}"))
            .call()
            .map_err(Self::fail)?;
        Ok(Self::ok(r)?.into_json::<T>().map_err(|e| Error::Offline(e.to_string()))?.token)
    }

    pub fn me(&self, token: &str) -> Result<Me> {
        #[derive(Deserialize)]
        struct W {
            user: Me,
        }
        Ok(self.get::<W>("/v1/me", token)?.user)
    }

    pub fn balance(&self, token: &str) -> Result<Balance> {
        self.get("/v1/wallet", token)
    }
}

/// Opens the approval page in the browser. Returns false if it could not (the person can type the code instead).
pub fn open_browser(login: &DeviceLogin) -> bool {
    open::that(&login.verification_uri_complete).is_ok()
}

fn entry() -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| Error::Store(e.to_string()))
}

pub fn save_token(token: &str) -> Result<()> {
    entry()?.set_password(token).map_err(|e| Error::Store(e.to_string()))
}

pub fn load_token() -> Option<String> {
    entry().ok()?.get_password().ok()
}

pub fn forget_token() {
    if let Ok(e) = entry() {
        let _ = e.delete_credential();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A one-shot HTTP server: answers each request in order with (status, json) and records request heads.
    fn serve(answers: Vec<(u16, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let mut seen = vec![];
            for (code, body) in answers {
                let (mut s, _) = l.accept().unwrap();
                let mut got = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = s.read(&mut buf).unwrap();
                    got.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&got).to_string();
                    if let Some(at) = text.find("\r\n\r\n") {
                        let want = text[..at]
                            .to_lowercase()
                            .split("content-length:")
                            .nth(1)
                            .and_then(|r| r.split_whitespace().next().and_then(|v| v.parse::<usize>().ok()))
                            .unwrap_or(0);
                        if got.len() >= at + 4 + want {
                            break;
                        }
                    }
                    if n == 0 {
                        break;
                    }
                }
                seen.push(String::from_utf8_lossy(&got).to_string());
                let reason = if code == 200 { "OK" } else { "Error" };
                write!(
                    s,
                    "HTTP/1.1 {code} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            seen
        });
        (url, h)
    }

    const LOGIN: &str = r#"{"device_code":"d","user_code":"ABCD-1234","verification_uri":"http://x/device","verification_uri_complete":"http://x/device?user_code=ABCD-1234","expires_in":600,"interval":5}"#;

    #[test]
    fn full_flow_pending_then_token_then_me_and_balance() {
        let (url, h) = serve(vec![
            (200, LOGIN),
            (400, r#"{"error":"authorization_pending"}"#),
            (400, r#"{"error":"slow_down"}"#),
            (200, r#"{"access_token":"tok123"}"#),
            (200, r#"{"user":{"id":"u","name":"Ada","email":"ada@example.com","image":null}}"#),
            (200, r#"{"paid":1250,"free":0,"free_limit":0,"free_resets_in":null}"#),
        ]);
        let c = Client::new(&url);
        let login = c.start().unwrap();
        assert_eq!(login.user_code, "ABCD-1234");
        assert_eq!(c.poll(&login).unwrap(), Poll::Pending);
        assert_eq!(c.poll(&login).unwrap(), Poll::SlowDown);
        let Poll::Token(t) = c.poll(&login).unwrap() else { panic!("no token") };
        assert_eq!(t, "tok123");
        assert_eq!(
            c.me(&t).unwrap(),
            Me {
                name: "Ada".into(),
                email: "ada@example.com".into()
            }
        );
        let b = c.balance(&t).unwrap();
        assert_eq!(b.dollars(), "$1.25");
        let seen = h.join().unwrap();
        assert!(seen[0].contains("POST /api/auth/device/code") && seen[0].contains("\"client_id\":\"taralab\""));
        assert!(seen[3].contains("device_code"));
        assert!(seen[4].to_lowercase().contains("authorization: bearer tok123"));
    }

    #[test]
    fn denied_and_expired_are_errors_not_pending() {
        let (url, _h) = serve(vec![
            (400, r#"{"error":"access_denied","error_description":"Denied"}"#),
            (401, r#"{"error":"unauthorized"}"#),
        ]);
        let c = Client::new(&url);
        let login: DeviceLogin = serde_json::from_str(LOGIN).unwrap();
        assert!(matches!(c.poll(&login), Err(Error::Refused(400, m)) if m == "Denied"));
        let e = c.me("old").unwrap_err();
        assert!(matches!(e, Error::Refused(401, _)));
        assert!(e.to_string().contains("Sign in again"));
    }

    #[test]
    fn core_address_follows_the_cli_rule() {
        assert_eq!(core_for("http://127.0.0.1:4871/"), "http://127.0.0.1:4870");
        assert_eq!(core_for("https://api.example.com"), "https://api.example.com");
    }

    #[test]
    fn a_redirect_is_reported_with_where_it_went() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut got = Vec::new();
            let mut b = [0u8; 2048];
            while !got.windows(4).any(|w| w == b"\r\n\r\n") || !String::from_utf8_lossy(&got).ends_with('}') {
                let n = s.read(&mut b).unwrap_or(0);
                if n == 0 {
                    break;
                }
                got.extend_from_slice(&b[..n]);
            }
            write!(
                s,
                "HTTP/1.1 301 Moved Permanently\r\nLocation: https://elsewhere.example/\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            )
            .unwrap();
        });
        let e = Client::new(&url).start().unwrap_err();
        assert!(matches!(&e, Error::Refused(301, m) if m.contains("elsewhere.example")), "{e}");
    }

    #[test]
    fn no_server_is_offline_not_a_crash() {
        let c = Client::new("http://127.0.0.1:1");
        assert!(matches!(c.start(), Err(Error::Offline(_))));
    }
}
