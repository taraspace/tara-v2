//! When a fellow runs. Pure rules: no database and no clock of its own, so every case is a plain test.
//!
//! Beyond cron: second-level steps, cron with optional seconds in the person's own time zone (daylight
//! saving handled by the calendar, not by us), a one-time "in 5 minutes", an active window ("weekdays
//! 09:00 to 17:00"), a start and an end, a cap on runs, and what to do about runs missed while the core
//! was down. A schedule is saved as this JSON, so Tara can write it from what a person says.

use chrono::{DateTime, Datelike, Duration, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use croner::parser::CronParser;
use serde::{Deserialize, Serialize};
use tara_db::{Result, bad};

/// The shortest gap between two runs. Each run is a model call on the person's credit, so this is a
/// placeholder to be tuned with real costs.
pub const MIN_GAP_SECS: i64 = 10;
const TOO_FAST: &str = "A run can come at most every 10 seconds";
/// A run this late or less is still on time; later, the catch-up rule decides.
pub const GRACE_SECS: i64 = 30;
/// How many window openings are tried before a schedule is taken as never firing.
const SEARCH: usize = 400;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Rule {
    /// Every N seconds, on a fixed grid from the start, so a slow run never makes it drift.
    Every { seconds: u32 },
    /// Five fields, or six with seconds first; `L`, `#` and `W` work.
    Cron { pattern: String },
    /// Once.
    At { at: DateTime<Utc> },
}

/// Only these days and hours, in the schedule's time zone.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Window {
    /// 1 is Monday, 7 is Sunday.
    pub days: Vec<u8>,
    /// "HH:MM"; the window is open from here...
    pub from: String,
    /// ..."HH:MM" up to but not including this ("24:00" is the end of the day).
    pub to: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CatchUp {
    /// Missed runs are dropped; the next one is on time.
    Skip,
    /// One run for everything missed.
    One,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Schedule {
    pub rule: Rule,
    /// IANA name such as `Asia/Bangkok`; UTC when left out.
    #[serde(default = "utc")]
    pub tz: String,
    pub window: Option<Window>,
    pub starts: Option<DateTime<Utc>>,
    pub ends: Option<DateTime<Utc>>,
    /// Stops after this many runs.
    pub max_runs: Option<u32>,
    /// Defaults to `skip`, and to `one` for a one-time run (an alert is not dropped because the core restarted).
    pub catch_up: Option<CatchUp>,
}

fn utc() -> String {
    "UTC".into()
}

/// What to do with a run that has come due.
#[derive(Debug, PartialEq)]
pub struct Due {
    pub fire: bool,
    /// The run after it; none when the schedule is finished.
    pub next: Option<DateTime<Utc>>,
}

fn minutes(text: &str) -> Option<u32> {
    let (h, m) = text.split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (m < 60 && (h < 24 || (h == 24 && m == 0))).then_some(h * 60 + m)
}

impl Window {
    fn range(&self) -> Option<(u32, u32)> {
        Some((minutes(&self.from)?, minutes(&self.to)?))
    }

    fn open_at(&self, at: DateTime<Utc>, tz: Tz) -> bool {
        let local = at.with_timezone(&tz);
        let (from, to) = self.range().unwrap_or((0, 0));
        let now = local.hour() * 60 + local.minute();
        self.days.contains(&(local.weekday().number_from_monday() as u8)) && (from..to).contains(&now)
    }

    /// The first opening after `at`.
    fn next_open(&self, at: DateTime<Utc>, tz: Tz) -> Option<DateTime<Utc>> {
        let (from, _) = self.range()?;
        let first = at.with_timezone(&tz).date_naive();
        (0..=8).find_map(|day| {
            let date = first + Duration::days(day);
            if !self.days.contains(&(date.weekday().number_from_monday() as u8)) {
                return None;
            }
            let open = date.and_hms_opt(from / 60 % 24, from % 60, 0)?;
            let open = tz.from_local_datetime(&open).earliest()?.with_timezone(&Utc);
            (open > at).then_some(open)
        })
    }
}

impl Schedule {
    /// Whether this can be saved. Everything `next` relies on is checked here.
    pub fn check(&self, now: DateTime<Utc>) -> Result<()> {
        self.zone()?;
        match &self.rule {
            Rule::Every { seconds } if i64::from(*seconds) < MIN_GAP_SECS => {
                return Err(bad(TOO_FAST));
            }
            Rule::Every { seconds } if *seconds > 366 * 86_400 => return Err(bad("Every is at most a year")),
            Rule::Cron { pattern } => {
                if pattern.len() > 100 || CronParser::new().parse(pattern).is_err() {
                    return Err(bad("That cron pattern is not valid: use 5 fields, or 6 with seconds first"));
                }
            }
            Rule::At { .. } if self.window.is_some() => return Err(bad("A one-time run cannot have an active window")),
            _ => {}
        }
        if let Some(w) = &self.window {
            let sane = matches!(w.range(), Some((from, to)) if from < to);
            if !sane || w.days.is_empty() || w.days.iter().any(|d| !(1..=7).contains(d)) {
                return Err(bad("A window needs days 1 to 7 and a start before its end, as HH:MM"));
            }
        }
        if self.starts.zip(self.ends).is_some_and(|(s, e)| e <= s) || self.max_runs == Some(0) {
            return Err(bad("A schedule must end after it starts and run at least once"));
        }
        match self.next(now, now) {
            None => Err(bad("This schedule would never run")),
            Some(_) if self.min_gap(now) < MIN_GAP_SECS => Err(bad(TOO_FAST)),
            Some(_) => Ok(()),
        }
    }

    fn zone(&self) -> Result<Tz> {
        self.tz.parse().map_err(|_| bad("That is not a time zone name such as Asia/Bangkok"))
    }

    fn catch_up(&self) -> CatchUp {
        self.catch_up.unwrap_or(match self.rule {
            Rule::At { .. } => CatchUp::One,
            _ => CatchUp::Skip,
        })
    }

    /// The first run strictly after `after`, by the rule alone. `anchor` is where an `Every` grid starts.
    fn raw_next(&self, after: DateTime<Utc>, tz: Tz, anchor: DateTime<Utc>) -> Option<DateTime<Utc>> {
        match &self.rule {
            Rule::Every { seconds } => {
                let step = i64::from(*seconds);
                let k = (after.timestamp() - anchor.timestamp()).div_euclid(step) + 1;
                DateTime::from_timestamp(anchor.timestamp() + k * step, 0)
            }
            Rule::Cron { pattern } => {
                let cron = CronParser::new().parse(pattern).ok()?;
                let next = cron.find_next_occurrence(&after.with_timezone(&tz), false).ok()?;
                Some(next.with_timezone(&Utc))
            }
            Rule::At { at } => (*at > after).then_some(*at),
        }
    }

    /// The first run strictly after `after`, inside the start, end and window; none when finished.
    pub fn next(&self, after: DateTime<Utc>, anchor: DateTime<Utc>) -> Option<DateTime<Utc>> {
        let tz = self.zone().ok()?;
        let mut from = after;
        if let Some(starts) = self.starts.filter(|s| *s > after) {
            from = starts - Duration::nanoseconds(1);
        }
        for _ in 0..SEARCH {
            let candidate = self.raw_next(from, tz, anchor)?;
            if self.ends.is_some_and(|ends| candidate > ends) {
                return None;
            }
            match &self.window {
                Some(window) if !window.open_at(candidate, tz) => from = window.next_open(candidate, tz)? - Duration::nanoseconds(1),
                _ => return Some(candidate),
            }
        }
        None
    }

    /// The shortest gap among the next few runs.
    pub fn min_gap(&self, now: DateTime<Utc>) -> i64 {
        let mut at = now;
        let mut least = i64::MAX;
        for _ in 0..4 {
            let Some(next) = self.next(at, now) else { break };
            if at != now {
                least = least.min((next - at).num_seconds());
            }
            at = next;
        }
        least
    }

    /// A run came due at `due` and it is `now`: whether to start it, and when the next one is.
    pub fn resolve(&self, due: DateTime<Utc>, now: DateTime<Utc>, anchor: DateTime<Utc>) -> Due {
        let late = (now - due).num_seconds();
        Due {
            fire: late <= GRACE_SECS || self.catch_up() == CatchUp::One,
            next: self.next(now.max(due), anchor),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> DateTime<Utc> {
        text.parse().unwrap()
    }

    fn make(rule: Rule, tz: &str) -> Schedule {
        Schedule {
            rule,
            tz: tz.into(),
            window: None,
            starts: None,
            ends: None,
            max_runs: None,
            catch_up: None,
        }
    }

    fn cron(pattern: &str, tz: &str) -> Schedule {
        make(Rule::Cron { pattern: pattern.into() }, tz)
    }

    #[test]
    fn every_stays_on_its_grid() {
        let s = make(Rule::Every { seconds: 300 }, "UTC");
        let anchor = at("2026-12-21T10:00:00Z");
        assert_eq!(s.next(at("2026-12-21T10:07:12Z"), anchor), Some(at("2026-12-21T10:10:00Z")));
        assert_eq!(s.next(at("2026-12-21T10:10:00Z"), anchor), Some(at("2026-12-21T10:15:00Z")));
        assert_eq!(s.next(at("2026-12-21T09:00:00Z"), anchor), Some(at("2026-12-21T09:05:00Z")));
    }

    #[test]
    fn seconds_work_in_every_and_in_cron() {
        let anchor = at("2026-12-21T10:00:00Z");
        let s = make(Rule::Every { seconds: 10 }, "UTC");
        assert_eq!(s.next(at("2026-12-21T10:00:03Z"), anchor), Some(at("2026-12-21T10:00:10Z")));
        let c = cron("*/15 * * * * *", "UTC");
        assert_eq!(c.next(at("2026-12-21T10:00:16Z"), anchor), Some(at("2026-12-21T10:00:30Z")));
    }

    #[test]
    fn cron_follows_the_persons_clock_through_daylight_saving() {
        let s = cron("0 9 * * *", "America/New_York");
        let first = s.next(at("2027-03-13T00:00:00Z"), at("2027-03-13T00:00:00Z")).unwrap();
        assert_eq!(first, at("2027-03-13T14:00:00Z"));
        assert_eq!(s.next(first, first), Some(at("2027-03-14T13:00:00Z")));
    }

    #[test]
    fn a_window_moves_a_run_to_the_next_opening() {
        let mut s = make(Rule::Every { seconds: 600 }, "Asia/Bangkok");
        s.window = Some(Window {
            days: vec![1, 2, 3, 4, 5],
            from: "09:00".into(),
            to: "17:00".into(),
        });
        let anchor = at("2026-12-01T00:00:00Z");
        // Friday 17:05 in Bangkok is 10:05 UTC; the next opening is Monday 09:00, which is 02:00 UTC.
        assert_eq!(s.next(at("2026-12-18T10:05:00Z"), anchor), Some(at("2026-12-21T02:00:00Z")));
        // Inside the window it is an ordinary step.
        assert_eq!(s.next(at("2026-12-21T02:03:00Z"), anchor), Some(at("2026-12-21T02:10:00Z")));
    }

    #[test]
    fn start_end_and_one_time_runs() {
        let anchor = at("2026-12-21T00:00:00Z");
        let mut s = make(Rule::Every { seconds: 60 }, "UTC");
        s.starts = Some(at("2026-12-21T12:00:00Z"));
        s.ends = Some(at("2026-12-21T12:02:00Z"));
        assert_eq!(s.next(at("2026-12-21T01:00:00Z"), anchor), Some(at("2026-12-21T12:00:00Z")));
        assert_eq!(s.next(at("2026-12-21T12:01:00Z"), anchor), Some(at("2026-12-21T12:02:00Z")));
        assert_eq!(s.next(at("2026-12-21T12:02:00Z"), anchor), None);
        let once = make(
            Rule::At {
                at: at("2026-12-21T09:05:00Z"),
            },
            "UTC",
        );
        assert_eq!(once.next(at("2026-12-21T09:00:00Z"), anchor), Some(at("2026-12-21T09:05:00Z")));
        assert_eq!(once.next(at("2026-12-21T09:05:00Z"), anchor), None);
    }

    #[test]
    fn missed_runs_follow_the_catch_up_rule() {
        let anchor = at("2026-12-21T00:00:00Z");
        let due = at("2026-12-21T10:00:00Z");
        let late = at("2026-12-21T10:30:00Z");
        let s = make(Rule::Every { seconds: 300 }, "UTC");
        assert!(s.resolve(due, due + Duration::seconds(5), anchor).fire);
        let missed = s.resolve(due, late, anchor);
        assert!(!missed.fire);
        assert_eq!(missed.next, Some(at("2026-12-21T10:35:00Z")));
        let mut one = s.clone();
        one.catch_up = Some(CatchUp::One);
        assert!(one.resolve(due, late, anchor).fire);
        // A one-time alert still goes out after a restart, then the schedule is finished.
        let alert = make(Rule::At { at: due }, "UTC");
        assert_eq!(alert.resolve(due, late, anchor), Due { fire: true, next: None });
    }

    #[test]
    fn bad_schedules_are_refused() {
        let now = at("2026-12-21T10:00:00Z");
        assert!(make(Rule::Every { seconds: 5 }, "UTC").check(now).is_err());
        assert!(make(Rule::Every { seconds: 60 }, "Mars/Base").check(now).is_err());
        assert!(cron("not cron", "UTC").check(now).is_err());
        assert!(cron("* * * * * *", "UTC").check(now).is_err(), "every second is below the floor");
        assert!(
            make(
                Rule::At {
                    at: at("2026-12-20T00:00:00Z")
                },
                "UTC"
            )
            .check(now)
            .is_err(),
            "in the past"
        );
        let mut s = make(Rule::Every { seconds: 60 }, "UTC");
        s.window = Some(Window {
            days: vec![8],
            from: "09:00".into(),
            to: "17:00".into(),
        });
        assert!(s.check(now).is_err());
        s.window = Some(Window {
            days: vec![1],
            from: "17:00".into(),
            to: "09:00".into(),
        });
        assert!(s.check(now).is_err());
        assert!(cron("0 9 * * 1-5", "Asia/Bangkok").check(now).is_ok());
        assert!(make(Rule::Every { seconds: 10 }, "UTC").check(now).is_ok());
    }

    #[test]
    fn it_round_trips_as_json() {
        let json = r#"{"rule":{"kind":"every","seconds":300},"tz":"Asia/Bangkok","window":{"days":[1,2,3],"from":"09:00","to":"17:00"},"maxRuns":3}"#;
        let s: Schedule = serde_json::from_str(json).unwrap();
        assert_eq!(s.max_runs, Some(3));
        assert!(serde_json::from_str::<Schedule>(r#"{"rule":{"kind":"every","seconds":60},"surprise":1}"#).is_err());
    }
}
