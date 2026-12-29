//! The Myanmar calendar and what Burmese astrology reads from a day.
//!
//! The arithmetic is ported from mmcal (https://github.com/yan9a/mmcal), whose notice must stay with it:
//!
//! MIT License. Copyright (c) 2018 Yan Naing Aye
//!
//! Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//! documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//! rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//! persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and
//! this permission notice shall be included in all copies or substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//! WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//! COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//! OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

const SOLAR_YEAR: f64 = 1577917828.0 / 4320000.0;
const LUNAR_MONTH: f64 = 1577917828.0 / 53433336.0;
/// The beginning of year 0 of the Myanmar era, as a Julian day.
const ERA: f64 = 1954168.050623;

/// Saturday first, as Burmese astrology counts: 0 is Saturday, 6 is Friday.
pub const WEEKDAYS: [(&str, &str); 7] = [
    ("Saturday", "စနေ"),
    ("Sunday", "တနင်္ဂနွေ"),
    ("Monday", "တနင်္လာ"),
    ("Tuesday", "အင်္ဂါ"),
    ("Wednesday", "ဗုဒ္ဓဟူး"),
    ("Thursday", "ကြာသပတေး"),
    ("Friday", "သောကြာ"),
];
/// Animal, planet and direction of each weekday, in the same order.
pub const SIGNS: [(&str, &str, &str); 7] = [
    ("Naga (dragon)", "Saturn", "south-west"),
    ("Garuda", "Sun", "north-east"),
    ("Tiger", "Moon", "east"),
    ("Lion", "Mars", "south-east"),
    ("Tusked elephant", "Mercury", "south"),
    ("Rat", "Jupiter", "west"),
    ("Guinea pig", "Venus", "north"),
];
/// Wednesday from noon belongs to Rahu.
pub const RAHU: (&str, &str, &str) = ("Tuskless elephant", "Rahu", "north-west");
pub const HOUSES: [(&str, &str); 7] = [
    ("Binga", "ဘင်္ဂ"),
    ("Atun", "အထွန်း"),
    ("Yaza", "ရာဇ"),
    ("Adipati", "အဓိပတိ"),
    ("Marana", "မရဏ"),
    ("Thike", "သိုက်"),
    ("Puti", "ပုတိ"),
];
const MONTHS: [(&str, &str); 15] = [
    ("First Waso", "ပထမဝါဆို"),
    ("Tagu", "တန်ခူး"),
    ("Kason", "ကဆုန်"),
    ("Nayon", "နယုန်"),
    ("Waso", "ဝါဆို"),
    ("Wagaung", "ဝါခေါင်"),
    ("Tawthalin", "တော်သလင်း"),
    ("Thadingyut", "သီတင်းကျွတ်"),
    ("Tazaungmon", "တန်ဆောင်မုန်း"),
    ("Nadaw", "နတ်တော်"),
    ("Pyatho", "ပြာသို"),
    ("Tabodwe", "တပို့တွဲ"),
    ("Tabaung", "တပေါင်း"),
    ("Late Tagu", "နှောင်းတန်ခူး"),
    ("Late Kason", "နှောင်းကဆုန်"),
];
const PHASES: [(&str, &str); 4] = [("waxing", "လဆန်း"), ("full moon", "လပြည့်"), ("waning", "လဆုတ်"), ("new moon", "လကွယ်")];

/// One day of the Myanmar calendar.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Day {
    /// 0 common, 1 little watat, 2 big watat (a year with an extra month).
    pub kind: i64,
    pub year: i64,
    pub month: i64,
    pub day: i64,
    /// 0 is Saturday.
    pub weekday: i64,
}

/// Its number, full moon offset, months counted, the years whose full moon was moved (and by how much), and the years turned round.
type Era = (f64, f64, f64, &'static [(i64, i64)], &'static [i64]);

/// How each era's calendar was kept: the era, the offset of the full moon, the months counted, and whether the rule for the
/// extra month is turned round that year.
fn era(year: i64) -> (f64, f64, f64, bool) {
    let (id, mut offset, months, moons, watats): Era = match year {
        1312.. => (3.0, -0.5, 8.0, &[(1377, 1)], &[1344, 1345]),
        1217..=1311 => (2.0, -1.0, 4.0, &[(1234, 1), (1261, -1)], &[1263, 1264]),
        // The years before 1100 have their own exceptions in mmcal; `lib.rs` takes no date that old.
        _ => (1.3, -0.85, -1.0, &[(1120, 1), (1126, -1), (1150, 1), (1172, -1), (1207, 1)], &[1201, 1202]),
    };
    if let Some((_, by)) = moons.iter().find(|(at, _)| *at == year) {
        offset += *by as f64;
    }
    (id, offset, months, watats.contains(&year))
}

/// Whether the year has an extra month, and the full moon of (second) Waso.
fn watat(year: i64) -> (bool, i64) {
    let (id, offset, months, turned) = era(year);
    let threshold = (SOLAR_YEAR / 12.0 - LUNAR_MONTH) * (12.0 - months);
    let mut excess = (SOLAR_YEAR * (year + 3739) as f64) % LUNAR_MONTH;
    if excess < threshold {
        excess += LUNAR_MONTH;
    }
    let full = (SOLAR_YEAR * year as f64 + ERA - excess + 4.5 * LUNAR_MONTH + offset).round() as i64;
    let extra = if id >= 2.0 {
        excess >= LUNAR_MONTH - (SOLAR_YEAR / 12.0 - LUNAR_MONTH) * months
    } else {
        (year * 7 + 2).rem_euclid(19) / 12 == 1
    };
    (extra ^ turned, full)
}

/// The kind of year, and its first day of Tagu.
fn year_of(year: i64) -> (i64, i64) {
    let (extra, full) = watat(year);
    let mut back = 0;
    let before = loop {
        back += 1;
        let (extra, full) = watat(year - back);
        if extra || back >= 3 {
            break full;
        }
    };
    let kind = if extra { (full - before) % 354 / 31 + 1 } else { 0 };
    (kind, before + 354 * back - 102)
}

/// The Myanmar date of a Julian day number.
pub fn day(jdn: i64) -> Day {
    let year = ((jdn as f64 - 0.5 - ERA) / SOLAR_YEAR).floor() as i64;
    let (kind, first) = year_of(year);
    let mut count = jdn - first + 1;
    let big = kind / 2;
    let common = 1 / (kind + 1);
    let length = 354 + (1 - common) * 30 + big;
    let late = (count - 1).div_euclid(length);
    count -= late * length;
    let half = (count + 423) / 512;
    let mut month = ((count - big * half + common * half * 30) as f64 + 29.26).div_euclid(29.544) as i64;
    let (e, f) = ((month + 12) / 16, (month + 11) / 16);
    let day = count - (29.544 * month as f64 - 29.26).floor() as i64 - big * e + common * f * 30;
    month += f * 3 - e * 4 + 12 * late;
    Day {
        kind,
        year,
        month,
        day,
        weekday: (jdn + 2).rem_euclid(7),
    }
}

impl Day {
    fn month_length(&self) -> i64 {
        30 - self.month % 2 + if self.month == 3 { self.kind / 2 } else { 0 }
    }

    pub fn month_name(&self) -> (&'static str, &'static str) {
        // In a year with an extra month the second Waso is said to be the second.
        if self.month == 4 && self.kind > 0 {
            return ("Second Waso", "ဒုတိယဝါဆို");
        }
        MONTHS[self.month as usize]
    }

    /// 0 waxing, 1 full moon, 2 waning, 3 new moon.
    pub fn phase(&self) -> i64 {
        (self.day + 1) / 16 + self.day / 16 + self.day / self.month_length()
    }

    pub fn phase_name(&self) -> (&'static str, &'static str) {
        PHASES[self.phase() as usize]
    }

    /// The day of the waxing or waning half, 1 to 15.
    pub fn half_day(&self) -> i64 {
        self.day - 15 * (self.day / 16)
    }

    /// The Mahabote house of who was born on this day.
    pub fn house(&self) -> usize {
        (self.year - self.weekday).rem_euclid(7) as usize
    }

    /// Where the Naga's head points in this month.
    pub fn naga_head(&self) -> &'static str {
        let month = if self.month <= 0 { 4 } else { self.month };
        ["west", "north", "east", "south"][(month % 12 / 3) as usize]
    }

    /// The names of the marked days that fall on this one, as mmcal spells them.
    pub fn marks(&self) -> Vec<&'static str> {
        let (month, day, weekday, half) = (self.month, self.day, self.weekday, self.half_day());
        let at = weekday as usize;
        let quarter = month % 4;
        // First Waso counts as Waso, and a late month as the month it repeats.
        let whole = match month % 13 + month / 13 {
            0 => 4,
            month => month,
        };
        let mut marks = Vec::new();
        let mut mark = |on: bool, name| {
            if on {
                marks.push(name);
            }
        };
        let length = self.month_length();
        mark([8, 15, 23, length].contains(&day), "sabbath");
        mark([7, 14, 22, length - 1].contains(&day), "sabbath eve");
        let second = ((1 - quarter / 2) + quarter % 2) * (1 + 2 * (quarter % 2));
        mark(weekday == quarter / 2 + 4 || weekday == second, "yatyaza");
        let pyathada = quarter == [1, 3, 3, 0, 2, 1, 2][at];
        mark(pyathada, "pyathada");
        mark(!pyathada && quarter == 0 && weekday == 4, "afternoon pyathada");
        let place = whole - 1 - whole / 9;
        mark((weekday + 7 - (place * 2 - place / 8) % 7) % 7 <= 1, "thamanyo");
        mark(half == [5, 8, 3, 7, 2, 4, 1][at], "amyeittasote");
        mark(half == [7, 1, 4, 8, 9, 6, 3][at], "warameittugyi");
        mark(12 - half == (weekday + 6) % 7, "warameittunge");
        mark(half == [8, 1, 4, 6, 9, 8, 7][at], "yatpote");
        mark(
            half == [1, 2, 6, 6, 5, 6, 7][at] || half == [0, 1, 0, 0, 0, 3, 3][at] || (half == 4 && weekday == 5),
            "thamaphyu",
        );
        mark(
            day == [26, 21, 2, 10, 18, 2, 21][at]
                || day == [17, 19, 1, 0, 9, 0, 0][at]
                || (day == 2 && weekday == 1)
                || ([4, 12, 18].contains(&day) && weekday == 2),
            "nagapor",
        );
        let odd = if whole % 2 == 1 { whole } else { (whole + 9) % 12 };
        mark(half == (odd + 4) % 12 + 1, "yatyotema");
        let plain = if month <= 0 { 4 } else { month };
        mark(half == (plain % 12 / 2 + 4) % 6 + 1, "mahayatkyan");
        mark(half == [8, 8, 2, 2, 9, 3, 3, 5, 1, 4, 7, 4][whole as usize - 1], "shanyat");
        marks
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt::Write;

    const HASH: u64 = 0x48db5ca8149c8479;

    fn row(jdn: i64) -> String {
        let at = day(jdn);
        let head = ["west", "north", "east", "south"].iter().position(|name| *name == at.naga_head()).unwrap();
        let mut row = format!("{jdn} {} {} {} {} {} {} {head}", at.kind, at.year, at.month, at.day, at.phase(), at.house());
        for mark in at.marks() {
            write!(row, ",{mark}").unwrap();
        }
        row
    }

    /// Every day from 1753 to 2100 is what mmcal itself answers: its JavaScript was run once, and this is the FNV-1a hash
    /// of the 127,103 lines it printed. (Its C++ reads era tables after they are gone, and can be wrong when optimised.)
    #[test]
    fn every_day_agrees_with_mmcal() {
        let mut hash: u64 = 0xcbf29ce484222325;
        for jdn in 2361331..=2488433 {
            for byte in row(jdn).bytes().chain(*b"\n") {
                hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3);
            }
        }
        if let Ok(path) = std::env::var("MMCAL_ROWS") {
            for (line, jdn) in std::fs::read_to_string(path).unwrap().lines().zip(2361331..) {
                assert_eq!(line, row(jdn));
            }
        }
        assert_eq!(hash, HASH);
    }
}
