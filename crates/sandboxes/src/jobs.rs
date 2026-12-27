//! Commands that outlive the request that started them. Each is a folder in the sandbox (`~/.tara/jobs/<name>`) with its
//! command, its output and, once it has ended, its exit code; the machine keeps it and Tara keeps nothing.
use tara_db::{Result, bad};

use crate::{Output, tools::quote};

/// The first line these scripts print: `running`, `none`, or the exit code.
const MARK: &str = "TARA_JOB ";
/// Of each output, from its end.
const KEEP: usize = 400_000;

pub struct Job {
    pub running: bool,
    pub output: Output,
}

/// `job` is letters, digits and dashes only (`job_of`).
pub(crate) fn start(job: &str, command: &str, seconds: u64) -> String {
    // Its own session with its output in files, so neither the end of this request nor a server it leaves behind matters.
    format!(
        "d=\"$HOME/.tara/jobs/{job}\"; if mkdir -p \"$HOME/.tara/jobs\" && mkdir \"$d\" 2>/dev/null; then printf %s {} > \"$d/cmd\"; \
         setsid bash -c 'echo $$ > \"$0/pid\"; bash -lc \"$(cat \"$0/cmd\")\" > \"$0/out\" 2> \"$0/err\" < /dev/null; echo $? > \"$0/code.new\"; mv \"$0/code.new\" \"$0/code\"' \"$d\" > /dev/null 2>&1 < /dev/null & fi\n{}",
        quote(command),
        wait(seconds)
    )
}

pub(crate) fn again(job: &str, stop: bool, seconds: u64) -> String {
    let end = if stop {
        "[ -f \"$d/code\" ] || { kill -TERM -- -\"$(cat \"$d/pid\")\" 2>/dev/null; sleep 1; kill -KILL -- -\"$(cat \"$d/pid\")\" 2>/dev/null; [ -f \"$d/code\" ] || echo 143 > \"$d/code\"; }\n"
    } else {
        ""
    };
    format!(
        "d=\"$HOME/.tara/jobs/{job}\"; [ -d \"$d\" ] || {{ echo '{MARK}none'; exit 0; }}\n{end}{}",
        wait(seconds)
    )
}

/// Looks often at first, since most commands are short.
fn wait(seconds: u64) -> String {
    format!(
        "end=$(($(date +%s) + {seconds})); n=0; while [ ! -f \"$d/code\" ] && [ \"$(date +%s)\" -lt \"$end\" ]; do n=$((n+1)); if [ $n -lt 20 ]; then sleep 0.05; else sleep 0.4; fi; done\n\
         if [ -f \"$d/code\" ]; then echo \"{MARK}$(cat \"$d/code\")\"; else echo '{MARK}running'; fi\n\
         tail -c {KEEP} \"$d/out\" 2>/dev/null; tail -c {KEEP} \"$d/err\" >&2 2>/dev/null; exit 0"
    )
}

pub(crate) fn read(mut output: Output) -> Result<Job> {
    let Some((mark, rest)) = output.stdout.strip_prefix(MARK).map(|said| said.split_once('\n').unwrap_or((said, ""))) else {
        // The script itself did not get to speak: what the machine said is all there is.
        return Ok(Job { running: false, output });
    };
    if mark == "none" {
        return Err(bad("There is no such job in this sandbox"));
    }
    let (running, code) = (mark == "running", mark.trim().parse().ok());
    output.stdout = rest.to_owned();
    output.exit_code = code;
    Ok(Job { running, output })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bash(home: &std::path::Path, script: &str) -> Option<Job> {
        let done = std::process::Command::new("bash").env("HOME", home).args(["-c", script]).output().ok()?;
        let text = |bytes: Vec<u8>| String::from_utf8_lossy(&bytes).into_owned();
        let mut output = Output::default();
        (output.stdout, output.stderr, output.exit_code) = (text(done.stdout), text(done.stderr), Some(0));
        read(output).ok()
    }

    /// On a real shell, where there is one with `setsid` (CI and every sandbox).
    #[test]
    fn a_long_command_goes_on_and_is_waited_for() {
        if cfg!(windows) {
            return;
        }
        let home = std::env::temp_dir().join(format!("tara-jobs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        let quick = bash(&home, &start("a", "echo it\\'s; echo no >&2; exit 3", 10)).unwrap();
        assert_eq!((quick.running, quick.output.exit_code), (false, Some(3)));
        assert_eq!((quick.output.stdout.as_str(), quick.output.stderr.as_str()), ("it's\n", "no\n"));

        let command = "echo one; echo x >> $HOME/times; sleep 3; echo two";
        let long = bash(&home, &start("b", command, 1)).unwrap();
        assert_eq!((long.running, long.output.stdout.as_str()), (true, "one\n"));
        // The same step again joins it: the command ran once.
        let done = bash(&home, &start("b", command, 10)).unwrap();
        assert_eq!((done.running, done.output.stdout.as_str()), (false, "one\ntwo\n"));
        assert_eq!(std::fs::read_to_string(home.join("times")).unwrap(), "x\n");

        // Something left in the background does not hold the answer back.
        let began = std::time::Instant::now();
        assert!(!bash(&home, &start("c", "sleep 30 & echo up", 20)).unwrap().running);
        assert!(began.elapsed().as_secs() < 5);

        assert!(bash(&home, &start("d", "sleep 60", 1)).unwrap().running);
        let stopped = bash(&home, &again("d", true, 5)).unwrap();
        assert_eq!((stopped.running, stopped.output.exit_code), (false, Some(143)));
        assert!(bash(&home, &again("nobody", false, 1)).is_none());
        std::fs::remove_dir_all(home).ok();
    }
}
