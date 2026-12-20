//! Genius Mode: helpers under a contract that code enforces. Opt in, per message; a reply sent without it is
//! made exactly as before.
//!
//! A helper has a deadline and a step limit. The core, never a model, decides when one is broken
//! ([`broken`]), stops the helper, records why, and starts a replacement ([`replacement`]) a limited number of
//! times. The parent reads only a short **report** of what a helper made ([`report`]), not its work.
//! This file holds the rules with no database in them, so they are tested alone; `store.rs` applies them.

/// Longest and shortest a helper may be given.
pub const MIN_SECS: i64 = 30;
pub const MAX_SECS: i64 = 30 * 60;
pub const DEFAULT_SECS: i64 = 5 * 60;
/// Steps a helper may take (a step is one model answer).
pub const DEFAULT_STEPS: i32 = 12;
pub const MAX_STEPS: i32 = 40;
/// Replacements for one task, and for one reply as a whole. Past either the parent is told, and nothing loops.
pub const MAX_TRIES: i32 = 2;
pub const MAX_RESPAWNS_PER_REPLY: i64 = 10;
/// What a parent reads of a helper's work.
pub const REPORT_CHARS: usize = 1500;
/// How often the referee looks.
pub const REFEREE_EVERY_SECS: u64 = 5;

/// Told to the main reply of a Genius message. It is fixed text, so it sits in the stable start of the context.
/// It asks for habits that keep long work steady; it cannot make a model think longer than the model does.
pub const BRIEF: &str = "Genius Mode is on for this reply. Work like this on anything that takes more than a few steps:
1. Plan first: write the goal, the parts, and what done looks like, in a few lines, before the first tool call.
2. Do independent parts at once with spawn_agent. Give each helper a deadline_secs and max_steps that fit its part, a task that holds everything it needs, and a result you can check. Do a small part yourself instead of briefing it.
3. Use code (a sandbox or run tool) for anything code can answer, such as counting, parsing or testing, rather than guessing.
4. You read only each helper's short report. If a report is thin or wrong, ask for that part again with a clearer task; do not ask for its whole work.
5. A helper that runs out of time or steps is stopped by the system and may be replaced. Plan so one failing does not lose the rest.
6. Before the final answer, check it against what done looked like. Say what you did not verify.
7. Long work: after each big step, write one line of state (done, next, blocked) so the thread stays clear.";

/// Told to a Genius helper, with its own limits.
pub fn helper_brief(secs: i64, steps: i32) -> String {
    format!(
        "You have {secs} seconds and {steps} steps. Past either you are stopped and your work is lost, so work in few, large steps and use code for what code can answer. Finish with a short report of at most {REPORT_CHARS} characters: the result first, then what you did not check."
    )
}

/// The strongest thinking level a model offers, for a Genius message that named none. `levels` run weakest to
/// strongest as the gateway lists them; a model with no levels keeps its own way.
pub fn top_effort<'a>(levels: &[&'a str]) -> Option<&'a str> {
    levels.last().copied()
}

/// What the parent asked for, clamped into what is allowed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Contract {
    pub secs: i64,
    pub steps: i32,
}

impl Contract {
    /// `secs` and `steps` as the model wrote them; anything missing or silly becomes a default or the limit.
    pub fn new(secs: Option<i64>, steps: Option<i64>) -> Self {
        Contract {
            secs: secs.unwrap_or(DEFAULT_SECS).clamp(MIN_SECS, MAX_SECS),
            steps: steps.unwrap_or(DEFAULT_STEPS as i64).clamp(1, MAX_STEPS as i64) as i32,
        }
    }
}

/// Why a helper was stopped. Written to `core.turn.fired`; never contains any content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fired {
    DeadlinePassed,
    StepsExceeded,
}

impl Fired {
    pub fn as_str(self) -> &'static str {
        match self {
            Fired::DeadlinePassed => "deadline_passed",
            Fired::StepsExceeded => "steps_exceeded",
        }
    }
}

/// The state of a helper at one moment.
#[derive(Clone, Copy, Debug)]
pub struct State {
    /// Seconds left before the deadline; negative when past.
    pub secs_left: f64,
    /// Model answers so far.
    pub steps: i32,
    pub max_steps: i32,
}

/// Whether the contract is broken now. The deadline is judged first, so a helper that is both late and long is late.
pub fn broken(state: State) -> Option<Fired> {
    if state.secs_left <= 0.0 {
        Some(Fired::DeadlinePassed)
    } else if state.steps >= state.max_steps {
        Some(Fired::StepsExceeded)
    } else {
        None
    }
}

/// Whether a stopped helper is replaced: not past its own tries, nor the reply's.
pub fn replacement(tries: i32, respawned_in_reply: i64) -> bool {
    tries < MAX_TRIES && respawned_in_reply < MAX_RESPAWNS_PER_REPLY
}

/// The line a replacement is told, written by code. It names the reason and nothing the first helper wrote.
pub fn retry_note(task: &str, fired: &str, tries: i32) -> String {
    let why = match fired {
        "deadline_passed" => "ran out of time",
        "steps_exceeded" => "used all its steps without finishing",
        _ => "was stopped",
    };
    format!(
        "{task}\n\n[Note from the system, not from the person: an earlier helper on this task {why}. This is try {} of {}. Work in fewer, larger steps, and finish with a short report.]",
        tries + 1,
        MAX_TRIES + 1
    )
}

/// What the parent reads of a helper's final answer: its start, cut on a character boundary and marked.
pub fn report(answer: &str) -> String {
    let answer = answer.trim();
    if answer.chars().count() <= REPORT_CHARS {
        return answer.to_owned();
    }
    let cut: String = answer.chars().take(REPORT_CHARS).collect();
    format!("{cut}\n[report cut at {REPORT_CHARS} characters]")
}

/// What the parent is told when a helper was stopped and not replaced.
pub fn failed_note(fired: &str) -> String {
    format!("The helper was stopped by the system ({fired}) and no replacement was started.")
}

/// A few lines of numbers for the parent, put at the end of its context so the stable part stays cacheable.
pub fn cost_card(helpers: i64, fired: i64, steps_left: i64) -> String {
    format!(
        "[Genius Mode: {helpers} helpers started, {fired} stopped for breaking their contract, {steps_left} of your steps left. Every step rereads the whole conversation, so give helpers a tight deadline and few large tasks.]"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(secs_left: f64, steps: i32) -> State {
        State {
            secs_left,
            steps,
            max_steps: 5,
        }
    }

    #[test]
    fn a_contract_is_always_inside_the_limits() {
        assert_eq!(
            Contract::new(None, None),
            Contract {
                secs: DEFAULT_SECS,
                steps: DEFAULT_STEPS
            }
        );
        assert_eq!(Contract::new(Some(1), Some(0)), Contract { secs: MIN_SECS, steps: 1 });
        assert_eq!(
            Contract::new(Some(10_000_000), Some(10_000)),
            Contract {
                secs: MAX_SECS,
                steps: MAX_STEPS
            }
        );
        assert_eq!(Contract::new(Some(-5), Some(-5)), Contract { secs: MIN_SECS, steps: 1 });
    }

    #[test]
    fn a_helper_is_stopped_for_time_or_steps_and_the_reason_is_named() {
        assert_eq!(broken(state(10.0, 2)), None);
        assert_eq!(broken(state(0.0, 0)), Some(Fired::DeadlinePassed));
        assert_eq!(broken(state(-3.0, 9)), Some(Fired::DeadlinePassed));
        assert_eq!(broken(state(10.0, 5)), Some(Fired::StepsExceeded));
        assert_eq!(Fired::StepsExceeded.as_str(), "steps_exceeded");
    }

    #[test]
    fn replacement_stops_at_both_limits_so_it_never_loops() {
        assert!(replacement(0, 0));
        assert!(replacement(MAX_TRIES - 1, 0));
        assert!(!replacement(MAX_TRIES, 0));
        assert!(!replacement(0, MAX_RESPAWNS_PER_REPLY));
        // A chain of replacements ends: simulate firing until none is made.
        let (mut tries, mut total, mut made) = (0, 0i64, 0);
        while replacement(tries, total) {
            tries += 1;
            total += 1;
            made += 1;
        }
        assert_eq!(made, MAX_TRIES);
    }

    #[test]
    fn a_report_is_short_and_a_replacement_is_told_why_without_the_old_work() {
        let long = "é".repeat(REPORT_CHARS + 50);
        let cut = report(&long);
        assert!(cut.chars().count() < long.chars().count());
        assert!(cut.ends_with("characters]"));
        assert_eq!(report("  done  "), "done");
        let note = retry_note("find the bug", "deadline_passed", 0);
        assert!(note.starts_with("find the bug") && note.contains("ran out of time") && note.contains("try 1 of 3"));
    }
}
