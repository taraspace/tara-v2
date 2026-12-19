//! Cron schedules on wall-clock time, with no time zone of their own: five fields (minute, hour, day of month,
//! month, day of week) or one of the `@` shorthands. The scheduler works out the next wall-clock time here and asks
//! Postgres to turn it into a moment in the agent's zone, so daylight saving needs no table in this crate.
//!
//! The rules are Vixie cron's: `*`, lists, ranges, steps (`*/15`, `1-30/5`, `5/10`), month and day names, and day 7
//! as Sunday. When both day of month and day of week are limited, a day that fits either fits.
use std::fmt;

/// A wall-clock minute, with no zone.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Civil {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
}

impl Civil {
    /// `YYYY-MM-DD HH:MM`, as Postgres' `to_char(…, 'YYYY-MM-DD HH24:MI')` writes it.
    pub fn parse(text: &str) -> Option<Self> {
        let (date, time) = text.trim().split_once([' ', 'T'])?;
        let mut date = date.splitn(3, '-');
        let mut time = time.splitn(3, ':');
        let civil = Self {
            year: date.next()?.parse().ok()?,
            month: date.next()?.parse().ok()?,
            day: date.next()?.parse().ok()?,
            hour: time.next()?.parse().ok()?,
            minute: time.next()?.get(..2)?.parse().ok()?,
        };
        let valid =
            (1..=12).contains(&civil.month) && (1..=days_in_month(civil.year, civil.month)).contains(&civil.day) && civil.hour < 24 && civil.minute < 60;
        valid.then_some(civil)
    }

    /// 0 is Sunday.
    pub fn weekday(self) -> u32 {
        // Days since 1970-01-01 (a Thursday), by Howard Hinnant's days_from_civil.
        let (y, m) = if self.month <= 2 {
            (self.year - 1, self.month + 9)
        } else {
            (self.year, self.month - 3)
        };
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let doy = (153 * m + 2) / 5 + self.day - 1;
        let doe = yoe as u32 * 365 + yoe as u32 / 4 - yoe as u32 / 100 + doy;
        let days = era as i64 * 146_097 + doe as i64 - 719_468;
        (days + 4).rem_euclid(7) as u32
    }

    fn next_minute(self) -> Self {
        if self.minute < 59 {
            return Self {
                minute: self.minute + 1,
                ..self
            };
        }
        self.next_hour()
    }

    fn next_hour(self) -> Self {
        if self.hour < 23 {
            return Self {
                hour: self.hour + 1,
                minute: 0,
                ..self
            };
        }
        self.next_day()
    }

    fn next_day(self) -> Self {
        if self.day < days_in_month(self.year, self.month) {
            return Self {
                day: self.day + 1,
                hour: 0,
                minute: 0,
                ..self
            };
        }
        self.next_month()
    }

    fn next_month(self) -> Self {
        let (year, month) = if self.month == 12 { (self.year + 1, 1) } else { (self.year, self.month + 1) };
        Self {
            year,
            month,
            day: 1,
            hour: 0,
            minute: 0,
        }
    }
}

impl fmt::Display for Civil {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}-{:02} {:02}:{:02}", self.year, self.month, self.day, self.hour, self.minute)
    }
}

pub fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        4 | 6 | 9 | 11 => 30,
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        _ => 31,
    }
}

/// A parsed schedule. Each field is a bit set of the values it allows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cron {
    minutes: u64,
    hours: u32,
    days: u32,
    months: u16,
    weekdays: u8,
    /// Day of month was written as `*` (or `?`): only day of week limits the day.
    any_day: bool,
    /// Day of week was written as `*` (or `?`).
    any_weekday: bool,
}

/// Why a schedule was refused, in words a member can act on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CronError(pub String);

impl fmt::Display for CronError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/// How far ahead a schedule is searched: past this it never fires (such as 30 February).
const SEARCH_YEARS: i32 = 8;

impl Cron {
    pub fn parse(text: &str) -> Result<Self, CronError> {
        let text = text.trim();
        let expanded = match text.to_ascii_lowercase().as_str() {
            "@yearly" | "@annually" => "0 0 1 1 *".to_string(),
            "@monthly" => "0 0 1 * *".to_string(),
            "@weekly" => "0 0 * * 0".to_string(),
            "@daily" | "@midnight" => "0 0 * * *".to_string(),
            "@hourly" => "0 * * * *".to_string(),
            other if other.starts_with('@') => return Err(CronError(format!("Unknown schedule {text}"))),
            other => other.to_string(),
        };
        let fields: Vec<&str> = expanded.split_whitespace().collect();
        let [minute, hour, day, month, weekday] = fields[..] else {
            return Err(CronError("A schedule has 5 fields: minute hour day-of-month month day-of-week".into()));
        };
        // As in Vixie cron, a field starting with `*` (`*/2` too) does not limit the day.
        let wild = |field: &str| field.starts_with('*') || field == "?";
        let weekdays = field(weekday, 0, 7, &WEEKDAYS, "day of week")?;
        // 7 is Sunday too.
        let weekdays = (weekdays | (weekdays >> 7)) & 0x7f;
        let cron = Self {
            minutes: field(minute, 0, 59, &[], "minute")?,
            hours: field(hour, 0, 23, &[], "hour")? as u32,
            days: field(day, 1, 31, &[], "day of month")? as u32,
            months: field(month, 1, 12, &MONTHS, "month")? as u16,
            weekdays: weekdays as u8,
            any_day: wild(day),
            any_weekday: wild(weekday),
        };
        Ok(cron)
    }

    /// The shortest wait between two runs within an hour, in minutes; 60 when it runs at most once an hour.
    pub fn min_gap_minutes(&self) -> u32 {
        let set: Vec<u32> = (0..60).filter(|minute| self.minutes & (1 << minute) != 0).collect();
        let (Some(&first), Some(&last)) = (set.first(), set.last()) else { return 60 };
        let wrap = 60 - last + first;
        set.windows(2).map(|pair| pair[1] - pair[0]).fold(wrap, u32::min)
    }

    fn day_fits(&self, at: Civil) -> bool {
        let day = self.days & (1 << at.day) != 0;
        let weekday = self.weekdays & (1 << at.weekday()) != 0;
        match (self.any_day, self.any_weekday) {
            (true, true) => true,
            (true, false) => weekday,
            (false, true) => day,
            (false, false) => day || weekday,
        }
    }

    /// The first minute strictly after `after` that the schedule fits, or `None` when it never fits.
    pub fn next_after(&self, after: Civil) -> Option<Civil> {
        let mut at = after.next_minute();
        let last_year = after.year + SEARCH_YEARS;
        while at.year <= last_year {
            if self.months & (1 << at.month) == 0 {
                at = at.next_month();
            } else if !self.day_fits(at) {
                at = at.next_day();
            } else if self.hours & (1 << at.hour) == 0 {
                at = at.next_hour();
            } else if self.minutes & (1 << at.minute) == 0 {
                at = at.next_minute();
            } else {
                return Some(at);
            }
        }
        None
    }
}

/// One field as a bit set: bit `n` is value `n`.
fn field(text: &str, min: u32, max: u32, names: &[&str], what: &str) -> Result<u64, CronError> {
    let refuse = || CronError(format!("The {what} field {text:?} is not valid ({min} to {max})"));
    if text.is_empty() {
        return Err(refuse());
    }
    let value = |part: &str| -> Result<u32, CronError> {
        if let Some(index) = names.iter().position(|name| name.eq_ignore_ascii_case(part)) {
            // Months are named from 1, days of the week from 0.
            return Ok(index as u32 + min);
        }
        let number: u32 = part.parse().map_err(|_| refuse())?;
        if (min..=max).contains(&number) { Ok(number) } else { Err(refuse()) }
    };
    let mut bits = 0u64;
    for part in text.split(',') {
        let (range, step) = match part.split_once('/') {
            Some((range, step)) => {
                let step: u32 = step.parse().map_err(|_| refuse())?;
                if step == 0 || step > max {
                    return Err(refuse());
                }
                (range, step)
            }
            None => (part, 1),
        };
        let (from, to) = if range == "*" || range == "?" {
            (min, max)
        } else if let Some((from, to)) = range.split_once('-') {
            (value(from)?, value(to)?)
        } else {
            let from = value(range)?;
            // `5/10` runs from 5 to the end; a bare `5` is just 5.
            (from, if step > 1 || part.contains('/') { max } else { from })
        };
        if from > to {
            return Err(refuse());
        }
        let mut n = from;
        while n <= to {
            bits |= 1 << n;
            n += step;
        }
    }
    Ok(bits)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Civil {
        Civil::parse(text).unwrap()
    }

    fn next(cron: &str, after: &str) -> String {
        Cron::parse(cron).unwrap().next_after(at(after)).map(|c| c.to_string()).unwrap_or_default()
    }

    #[test]
    fn weekdays_are_right() {
        assert_eq!(at("1970-01-01 00:00").weekday(), 4);
        assert_eq!(at("2026-12-19 12:00").weekday(), 6);
        assert_eq!(at("2000-02-29 00:00").weekday(), 2);
        assert_eq!(at("2024-03-03 00:00").weekday(), 0);
    }

    #[test]
    fn civil_parses_postgres_output_and_refuses_nonsense() {
        assert_eq!(at("2026-12-19 08:05").to_string(), "2026-12-19 08:05");
        assert_eq!(at("2026-12-19T08:05:59").minute, 5);
        for bad in ["", "2026-02-30 00:00", "2026-13-01 00:00", "2026-01-01 24:00", "2026-01-01", "x-y-z a:b"] {
            assert!(Civil::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn next_times() {
        assert_eq!(next("0 8 * * *", "2026-12-19 07:59"), "2026-12-19 08:00");
        assert_eq!(next("0 8 * * *", "2026-12-19 08:00"), "2026-12-20 08:00");
        assert_eq!(next("*/15 * * * *", "2026-12-19 08:14"), "2026-12-19 08:15");
        assert_eq!(next("*/15 * * * *", "2026-12-19 23:59"), "2026-12-20 00:00");
        // Weekdays only: Saturday the 19th goes to Monday the 21st.
        assert_eq!(next("30 9 * * mon-fri", "2026-12-19 10:00"), "2026-12-21 09:30");
        assert_eq!(next("0 0 1 1 *", "2026-06-01 00:00"), "2027-01-01 00:00");
        assert_eq!(next("@hourly", "2026-12-31 23:00"), "2027-01-01 00:00");
        assert_eq!(next("0 12 29 2 *", "2026-03-01 00:00"), "2028-02-29 12:00");
        assert_eq!(next("0 0 31 * *", "2026-04-01 00:00"), "2026-05-31 00:00");
        // Sunday as 7, and as a name.
        assert_eq!(next("0 0 * * 7", "2026-12-19 00:00"), "2026-12-20 00:00");
        assert_eq!(next("0 0 * * SUN", "2026-12-19 00:00"), "2026-12-20 00:00");
        assert_eq!(next("0 6 * dec,jan *", "2026-02-01 00:00"), "2026-12-01 06:00");
        assert_eq!(next("5/20 * * * *", "2026-12-19 08:06"), "2026-12-19 08:25");
        assert_eq!(next("0 9-17/4 * * *", "2026-12-19 09:01"), "2026-12-19 13:00");
    }

    #[test]
    fn both_days_limited_means_either() {
        // The 1st of the month, or any Monday.
        assert_eq!(next("0 0 1 * 1", "2026-12-19 00:00"), "2026-12-21 00:00");
        assert_eq!(next("0 0 1 * 1", "2026-12-28 00:00"), "2027-01-01 00:00");
    }

    #[test]
    fn a_time_that_never_comes_is_none() {
        assert_eq!(next("0 0 30 2 *", "2026-01-01 00:00"), "");
        assert_eq!(next("0 0 31 4 *", "2026-01-01 00:00"), "");
    }

    #[test]
    fn refuses_bad_schedules() {
        for bad in [
            "",
            "* * * *",
            "* * * * * *",
            "60 * * * *",
            "* 24 * * *",
            "* * 0 * *",
            "* * * 13 *",
            "* * * * 8",
            "*/0 * * * *",
            "5-1 * * * *",
            "a * * * *",
            "@sometimes",
            "1,,2 * * * *",
        ] {
            assert!(Cron::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn gap_between_runs() {
        assert_eq!(Cron::parse("*/15 * * * *").unwrap().min_gap_minutes(), 15);
        assert_eq!(Cron::parse("* * * * *").unwrap().min_gap_minutes(), 1);
        assert_eq!(Cron::parse("0 * * * *").unwrap().min_gap_minutes(), 60);
        assert_eq!(Cron::parse("0,50 * * * *").unwrap().min_gap_minutes(), 10);
        assert_eq!(Cron::parse("10,40 8 * * *").unwrap().min_gap_minutes(), 30);
    }
}
