//! Running the `pentool` program: one process a step, in a folder of its own that holds only this design, with no
//! environment and no network handed to it. Nothing outlives the call; the design itself lives in `tara-files`.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use tokio::process::Command;

/// What one call needs. Everything in it has been checked already.
pub struct Job {
    /// The design as it is kept, or `None` to make a new one of `size`.
    pub doc: Option<String>,
    pub size: (u32, u32),
    /// A JSON array of operations, applied all or none.
    pub operations: Option<String>,
    /// The longest edge, in pixels, of a picture to draw.
    pub picture: Option<u32>,
    pub seconds: u64,
}

pub struct Done {
    pub doc: String,
    pub png: Option<Vec<u8>>,
}

#[derive(Debug)]
pub enum Failure {
    /// Ours: the program is missing or could not start.
    Ours(String),
    /// Theirs: the design or the operations could not be used. What it said is kept.
    Theirs(String),
    Late,
}

pub type Runner = Arc<dyn Fn(Job) -> BoxFuture<'static, Result<Done, Failure>> + Send + Sync>;

pub fn program(binary: PathBuf) -> Runner {
    Arc::new(move |job| {
        let binary = binary.clone();
        Box::pin(async move { go(&binary, job).await })
    })
}

pub(crate) async fn scratch<T>(seconds: u64, work: impl std::future::Future<Output = Result<T, Failure>>, folder: &Path) -> Result<T, Failure> {
    let result = tokio::time::timeout(Duration::from_secs(seconds), work).await;
    let _ = tokio::fs::remove_dir_all(folder).await;
    result.unwrap_or(Err(Failure::Late))
}

async fn go(binary: &Path, job: Job) -> Result<Done, Failure> {
    let folder = std::env::temp_dir().join(format!("pentool-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let result = tokio::time::timeout(Duration::from_secs(job.seconds), inside(binary, &folder, &job)).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result.unwrap_or(Err(Failure::Late))
}

async fn step(binary: &Path, folder: &Path, args: &[String]) -> Result<(), Failure> {
    step_out(binary, folder, args).await.map(|_| ())
}

/// One call of the program; what it printed comes back.
pub(crate) async fn step_out(binary: &Path, folder: &Path, args: &[String]) -> Result<String, Failure> {
    let mut command = if cfg!(unix) {
        let mut command = Command::new("nice");
        command.args(["-n", "10"]).arg(binary);
        command
    } else {
        Command::new(binary)
    };
    command
        .current_dir(folder)
        .env_clear()
        .env("PENTOOL_CACHE", "0")
        .env("PENTOOL_THREADS", "2")
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if let Some(root) = std::env::var_os("SystemRoot") {
        command.env("SystemRoot", root);
    }
    let output = command
        .spawn()
        .map_err(|error| Failure::Ours(format!("could not start pentool: {error}")))?
        .wait_with_output()
        .await
        .map_err(|error| Failure::Ours(error.to_string()))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let said = String::from_utf8_lossy(&output.stderr);
    let said: String = said
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("it could not use that")
        .chars()
        .take(300)
        .collect();
    Err(Failure::Theirs(said))
}

async fn inside(binary: &Path, folder: &Path, job: &Job) -> Result<Done, Failure> {
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    match &job.doc {
        Some(doc) => tokio::fs::write(folder.join("design.pen"), doc).await.map_err(ours)?,
        None => {
            let args = ["new", "design.pen", "--width", &job.size.0.to_string(), "--height", &job.size.1.to_string()].map(String::from);
            step(binary, folder, &args).await?;
        }
    }
    if let Some(operations) = &job.operations {
        tokio::fs::write(folder.join("operations.json"), operations).await.map_err(ours)?;
        step(binary, folder, &["batch", "design.pen", "operations.json"].map(String::from)).await?;
    }
    let png = match job.picture {
        Some(edge) => {
            step(
                binary,
                folder,
                &[
                    "export".into(),
                    "design.pen".into(),
                    "picture.png".into(),
                    "--max-size".into(),
                    edge.to_string(),
                ],
            )
            .await?;
            Some(tokio::fs::read(folder.join("picture.png")).await.map_err(ours)?)
        }
        None => None,
    };
    let doc = tokio::fs::read_to_string(folder.join("design.pen")).await.map_err(ours)?;
    Ok(Done { doc, png })
}
