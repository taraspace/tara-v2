//! Reading PDFs with PDFium: page text, search, and one page drawn as a picture (for scanned pages).
//!
//! A PDF is someone else's file and PDFium is C++, so the core never opens one in its own process: it starts itself
//! again as `tara-core pdf-worker` (`run`), which reads one request and one file, answers and exits. Off without
//! `PDFIUM_LIB` (the path of the PDFium library). Nothing is logged or kept.
use std::{
    io::{Read, Write},
    path::PathBuf,
    process::Stdio,
    sync::OnceLock,
    time::Duration,
};

use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::{io::AsyncWriteExt, process::Command, sync::Semaphore};

/// The argument that makes the core act as the reader.
pub const WORKER: &str = "pdf-worker";
/// The largest file read (the size limit of a file in Spaces).
pub const MAX_BYTES: usize = 20 * 1024 * 1024;
/// The most pages given back in one call, and the most characters of their text.
pub const MAX_PAGES: usize = 12;
pub const MAX_CHARS: usize = 40_000;
const MAX_HITS: usize = 20;
const MAX_SEARCHED: usize = 2_000;
const TIMEOUT: Duration = Duration::from_secs(30);
static SLOTS: Semaphore = Semaphore::const_new(2);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Request {
    /// The text of up to `count` pages from page `from` (the first page is 1).
    Text { from: usize, count: usize },
    /// Where the words appear, ignoring case.
    Find { words: String },
    /// One page as a JPEG.
    Picture { page: usize },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PageText {
    pub page: usize,
    pub text: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Answer {
    /// Pages in the whole file.
    pub pages: usize,
    pub text: Vec<PageText>,
    /// The page to ask for next, when the file goes on.
    pub next: Option<usize>,
    /// Pages in this answer with no text at all (a scan or a drawing).
    pub without_text: Vec<usize>,
    pub picture: Vec<u8>,
}

/// The configured PDFium library, if it is there.
pub fn library() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var("PDFIUM_LIB").ok()?.trim());
    path.is_file().then_some(path)
}

fn plain(text: String) -> String {
    text.replace("\r\n", "\n").replace('\u{0}', "").trim().to_owned()
}

/// PDFium, loaded once: it cannot be bound twice in one process.
fn engine(library: &std::path::Path) -> Result<&'static Pdfium, String> {
    static ENGINE: OnceLock<Option<Pdfium>> = OnceLock::new();
    ENGINE
        .get_or_init(|| Pdfium::bind_to_library(library).ok().map(Pdfium::new))
        .as_ref()
        .ok_or_else(|| "The PDF reader could not start".to_owned())
}

/// The answer to one request, in this process. Call it only from the worker (or a test).
pub fn open(library: &std::path::Path, bytes: Vec<u8>, request: &Request) -> Result<Answer, String> {
    let pdfium = engine(library)?;
    let document = pdfium
        .load_pdf_from_byte_vec(bytes, None)
        .map_err(|_| "That PDF could not be opened: it may be damaged or need a password".to_owned())?;
    let all = document.pages();
    let pages = usize::try_from(all.len()).unwrap_or(0);
    let mut answer = Answer { pages, ..Answer::default() };
    let read = |number: usize| -> Result<String, String> {
        let index = i32::try_from(number - 1).map_err(|_| "No such page".to_owned())?;
        let page = all.get(index).map_err(|_| format!("Page {number} could not be read"))?;
        let text = page.text().map_err(|_| format!("Page {number} could not be read"))?.all();
        Ok(plain(text))
    };
    let exists = |number: usize| {
        if number == 0 || number > pages {
            Err(format!("That PDF has {pages} pages"))
        } else {
            Ok(())
        }
    };
    match request {
        Request::Text { from, count } => {
            exists(*from)?;
            let last = pages.min(from.saturating_add((*count).clamp(1, MAX_PAGES) - 1));
            let mut room = MAX_CHARS;
            for number in *from..=last {
                let text = read(number)?;
                let length = text.chars().count();
                // A page that does not fit waits for the next call, unless it is the only one.
                if length > room && !answer.text.is_empty() {
                    break;
                }
                if length == 0 {
                    answer.without_text.push(number);
                }
                let text: String = text.chars().take(room).collect();
                room = room.saturating_sub(length);
                answer.text.push(PageText { page: number, text });
            }
            let done = answer.text.last().map_or(*from, |page| page.page);
            answer.next = (done < pages).then_some(done + 1);
        }
        Request::Find { words } => {
            let wanted: Vec<char> = words.trim().chars().flat_map(char::to_lowercase).collect();
            if wanted.is_empty() {
                return Err("Give the words to look for".into());
            }
            for number in 1..=pages.min(MAX_SEARCHED) {
                let text: Vec<char> = read(number)?.chars().collect();
                let lower: Vec<char> = text.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
                if let Some(at) = lower.windows(wanted.len()).position(|window| window == wanted) {
                    let start = at.saturating_sub(80);
                    let end = text.len().min(at + wanted.len() + 80);
                    answer.text.push(PageText {
                        page: number,
                        text: text[start..end].iter().collect(),
                    });
                    if answer.text.len() == MAX_HITS {
                        break;
                    }
                }
            }
        }
        Request::Picture { page } => {
            exists(*page)?;
            let index = i32::try_from(*page - 1).map_err(|_| "No such page".to_owned())?;
            let page = all.get(index).map_err(|_| "That page could not be read".to_owned())?;
            // Large enough to read small print, small enough that many pages fit in one request.
            let shape = PdfRenderConfig::new().set_target_width(1200).set_maximum_height(1700);
            let drawn = page
                .render_with_config(&shape)
                .and_then(|bitmap| bitmap.as_image())
                .map_err(|_| "That page could not be drawn".to_owned())?;
            drawn
                .to_rgb8()
                .write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut answer.picture, 82))
                .map_err(|_| "That page could not be drawn".to_owned())?;
        }
    }
    Ok(answer)
}

/// The worker: the request as one line of JSON, then the file, on stdin; `{"Ok":…}` or `{"Err":…}` on stdout.
pub fn worker() -> std::io::Result<()> {
    let mut input = Vec::new();
    std::io::stdin().lock().take(MAX_BYTES as u64 + 4096).read_to_end(&mut input)?;
    let answer = (|| {
        let end = input.iter().position(|byte| *byte == b'\n').ok_or("No request")?;
        let request: Request = serde_json::from_slice(&input[..end]).map_err(|_| "No request")?;
        let library = library().ok_or("Reading PDFs is not set up on this server")?;
        open(&library, input.split_off(end + 1), &request)
    })();
    let out: Result<Answer, String> = answer;
    let mut stdout = std::io::stdout().lock();
    serde_json::to_writer(&mut stdout, &out)?;
    stdout.flush()
}

/// Answers `request` about `bytes` in a process of its own.
pub async fn run(bytes: Vec<u8>, request: &Request) -> Result<Answer, String> {
    let failed = || "That PDF could not be read".to_owned();
    if bytes.len() > MAX_BYTES {
        return Err("That PDF is too big (20 MB at most)".into());
    }
    let library = library().ok_or("Reading PDFs is not set up on this server")?;
    let _slot = SLOTS.acquire().await.map_err(|_| failed())?;
    let mut command = Command::new(std::env::current_exe().map_err(|_| failed())?);
    command
        .arg(WORKER)
        .env_clear()
        .env("PDFIUM_LIB", library)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    // Windows cannot load a library without knowing where Windows is.
    if let Ok(root) = std::env::var("SystemRoot") {
        command.env("SystemRoot", root);
    }
    let mut child = command.spawn().map_err(|_| failed())?;
    let mut input = serde_json::to_vec(request).map_err(|_| failed())?;
    input.push(b'\n');
    input.extend_from_slice(&bytes);
    let mut stdin = child.stdin.take().ok_or_else(failed)?;
    let output = tokio::time::timeout(TIMEOUT, async {
        stdin.write_all(&input).await?;
        drop(stdin);
        child.wait_with_output().await
    })
    .await
    .map_err(|_| "That PDF took too long to read".to_owned())?
    .map_err(|_| failed())?;
    if !output.status.success() {
        return Err(failed());
    }
    serde_json::from_slice::<Result<Answer, String>>(&output.stdout).map_err(|_| failed())?
}
