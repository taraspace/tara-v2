//! Words said, shown on the picture: a text cut into short lines, each with the time it is spoken, and those lines as a
//! subtitle file. The speech models say nothing about when a word falls, so the times are worked out from the pauses
//! heard in the voice and from how long each line is. No word reaches a filter: they go in a file of our own making.
use std::fmt::Write as _;

/// Letters of a line, about: three to five words, read at a glance on a phone.
const LINE: f64 = 24.0;
/// The most one video may show, and the letters in one.
pub const MAX_CAPTIONS: usize = 200;
pub const MAX_CAPTION_CHARS: usize = 200;

/// The fonts the lines are drawn with, the ones of the design tools, and how much of a font's own height is its letters.
pub const FONTS: [(&str, &[u8]); 3] = [
    ("latin.ttf", include_bytes!("../../pentool/assets/fonts/AtkinsonHyperlegible-Bold.ttf")),
    ("burmese.ttf", include_bytes!("../../pentool/assets/fonts/NotoSansMyanmar-Bold.ttf")),
    ("thai.ttf", include_bytes!("../../pentool/assets/fonts/NotoSansThai-Bold.ttf")),
];
const LATIN: (&str, f64) = ("Atkinson Hyperlegible", 1.24);
const BURMESE: (&str, f64) = ("Noto Sans Myanmar", 2.184);
const THAI: (&str, f64) = ("Noto Sans Thai", 1.511);

/// One line on the picture. `x` and `y` are its middle and `size` the height of its letters, against the frame's width.
#[derive(Clone, Debug, PartialEq)]
pub struct Caption {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    /// `#RRGGBB`: the letters, or what is behind them when `boxed`.
    pub colour: String,
    pub boxed: bool,
}

/// A line and when it is said, in seconds of the voice.
#[derive(Clone, Debug, PartialEq)]
pub struct Said {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

const fn burmese(c: char) -> bool {
    matches!(c, '\u{1000}'..='\u{109f}' | '\u{aa60}'..='\u{aa7f}' | '\u{a9e0}'..='\u{a9ff}')
}
const fn thai(c: char) -> bool {
    matches!(c, '\u{e00}'..='\u{e7f}')
}
/// Written without spaces, and as wide as it is high.
const fn wide(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7a3}' | '\u{ff00}'..='\u{ffef}')
}
/// Drawn over, under or around the letter before it, so it takes no room.
const fn mark(c: char) -> bool {
    matches!(c, '\u{102b}'..='\u{103e}' | '\u{1056}'..='\u{1059}' | '\u{e31}' | '\u{e34}'..='\u{e3a}' | '\u{e47}'..='\u{e4e}'
        | '\u{300}'..='\u{36f}' | '\u{200b}'..='\u{200f}' | '\u{fe00}'..='\u{fe0f}')
}

/// How much room a piece of text takes, against a Latin letter.
fn room(text: &str) -> f64 {
    text.chars()
        .map(|c| match c {
            c if mark(c) => 0.0,
            c if burmese(c) => 1.5,
            c if wide(c) => 1.8,
            _ => 1.0,
        })
        .sum()
}

/// Ends a sentence, or a part of one: a pause is heard there.
fn stops(text: &str) -> bool {
    let end = text.trim_end_matches(['"', '\'', ')', ']', '”', '’', '»']);
    end.ends_with(['.', '!', '?', '…', ',', ';', ':', '。', '！', '？', '、', '，', '။', '၊', '।', '—'])
}

fn ends(text: &str) -> bool {
    stops(text) && !text.ends_with([',', ';', ':', '、', '，', '၊', '—'])
}

/// The smallest pieces a line may be broken between. Words where there are spaces; in Burmese its syllables, in Thai
/// before a vowel that is written first, and in Chinese and Japanese any letter.
fn pieces(text: &str) -> Vec<String> {
    let mut all = Vec::new();
    for word in text.split_whitespace() {
        // A word or phrase that fits a line stays whole, though its script would let it be broken.
        if room(word) <= LINE {
            all.push(format!("{word} "));
            continue;
        }
        let letters: Vec<char> = word.chars().collect();
        let mut piece = String::new();
        for (at, &c) in letters.iter().enumerate() {
            let next = letters.get(at + 1).copied().unwrap_or(' ');
            let before = at.checked_sub(1).map(|at| letters[at]);
            let breaks = match c {
                // A consonant begins a syllable, unless it closes one (asat) or is stacked.
                '\u{1000}'..='\u{102a}' | '\u{103f}' => !matches!(next, '\u{103a}' | '\u{1039}') && before != Some('\u{1039}'),
                '\u{e40}'..='\u{e44}' => true,
                c => wide(c) && !stops(&c.to_string()),
            };
            if breaks && !piece.is_empty() {
                all.push(std::mem::take(&mut piece));
            }
            piece.push(c);
        }
        piece.push(' ');
        all.push(piece);
    }
    all
}

/// Cuts a text into lines short enough to read at a glance, ending one where a sentence ends.
pub fn lines(text: &str) -> Vec<String> {
    let mut all: Vec<String> = Vec::new();
    let mut line = String::new();
    for piece in pieces(text) {
        if !line.trim().is_empty() && room(&line) + room(piece.trim_end()) > LINE {
            all.push(std::mem::take(&mut line));
        }
        line.push_str(&piece);
        // A sentence's end always ends a line, unless it is a word or two; a comma only when the line is half full.
        let least = if ends(piece.trim_end()) { LINE / 3.0 } else { LINE / 2.0 };
        if piece.ends_with(' ') && stops(piece.trim_end()) && room(&line) > least {
            all.push(std::mem::take(&mut line));
        }
    }
    all.push(line);
    all.into_iter()
        .map(|line| line.trim().chars().take(MAX_CAPTION_CHARS).collect::<String>())
        .filter(|line| !line.is_empty())
        .collect()
}

/// When each line is said, in a voice `seconds` long with these pauses. The time that is not a pause is shared by how
/// long the lines are; a line that begins a sentence begins where the nearest pause ends.
pub fn timed(lines: &[String], seconds: f64, pauses: &[(f64, f64)]) -> Vec<Said> {
    // Spoken stretches, from the pauses between them.
    let mut spoken: Vec<(f64, f64)> = Vec::new();
    let mut at = 0.0;
    for &(from, to) in pauses {
        if from > at + 0.02 {
            spoken.push((at, from.min(seconds)));
        }
        at = to.max(at);
    }
    if at < seconds - 0.02 {
        spoken.push((at, seconds));
    }
    if spoken.is_empty() {
        spoken.push((0.0, seconds));
    }
    let said: f64 = spoken.iter().map(|(from, to)| to - from).sum();
    let moment = |mut gone: f64| {
        for (from, to) in &spoken {
            if gone < to - from {
                return from + gone;
            }
            gone -= to - from;
        }
        spoken.last().map_or(seconds, |(_, to)| *to)
    };
    let all: f64 = lines.iter().map(|line| room(line)).sum::<f64>().max(1.0);
    let mut gone = 0.0;
    let mut starts: Vec<f64> = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let mut start = moment(gone / all * said);
        if i > 0 && stops(&lines[i - 1]) {
            // Not the pause the line before it began at: that one is still to be said.
            let least = starts[i - 1] + room(&lines[i - 1]) / all * said / 2.0;
            let near = spoken
                .iter()
                .skip(1)
                .map(|(from, _)| *from)
                .filter(|from| *from >= least)
                .min_by(|a, b| (a - start).abs().total_cmp(&(b - start).abs()));
            start = near.filter(|from| (from - start).abs() < 0.9).unwrap_or(start);
        }
        // Never before the line before it, and each is seen for a moment.
        start = start.max(starts.last().map_or(0.0, |last| last + 0.2));
        starts.push(start);
        gone += room(line);
    }
    let whole = |time: f64| (time * 100.0).round() / 100.0;
    lines
        .iter()
        .enumerate()
        .map(|(i, line)| Said {
            text: line.clone(),
            start: whole(starts[i]),
            end: whole(starts.get(i + 1).copied().unwrap_or_else(|| seconds.max(starts[i] + 0.2))),
        })
        .collect()
}

/// `#RRGGBB` the way a subtitle file writes it.
fn ink(colour: &str) -> String {
    let part = |at: usize| colour.get(at..at + 2).unwrap_or("ff");
    format!("&H{}{}{}&", part(5), part(3), part(1))
}

fn dark(colour: &str) -> bool {
    let part = |at: usize| f64::from(colour.get(at..at + 2).and_then(|hex| u8::from_str_radix(hex, 16).ok()).unwrap_or(255));
    part(1) * 0.299 + part(3) * 0.587 + part(5) * 0.114 < 140.0
}

fn clock(time: f64) -> String {
    let all = (time * 100.0).round().max(0.0) as u64;
    format!("{}:{:02}:{:02}.{:02}", all / 360_000, all / 6000 % 60, all / 100 % 60, all % 100)
}

/// The words with the font of each script named, and nothing in them that the format would read as an order.
fn plain(text: &str, size: f64) -> String {
    let mut out = String::new();
    let mut now = "";
    for c in text.chars() {
        let font = match c {
            c if burmese(c) => Some(BURMESE),
            c if thai(c) => Some(THAI),
            c if c.is_alphanumeric() => Some(LATIN),
            // Spaces and stops stay in the font they are among.
            _ => now.is_empty().then_some(LATIN),
        };
        if let Some((name, tall)) = font.filter(|(name, _)| *name != now) {
            let _ = write!(out, "{{\\fn{name}\\fs{:.1}}}", size * tall);
            now = name;
        }
        match c {
            '{' => out.push('('),
            '}' => out.push(')'),
            '\\' => out.push('/'),
            '\n' => out.push_str("\\N"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// The subtitle file for a frame of this size.
pub fn file(captions: &[Caption], (width, height): (u32, u32)) -> String {
    let side = width / 20;
    let mut out = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\nPlayResY: {height}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Plain,{0},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,3,0,5,{side},{side},0,1\nStyle: Boxed,{0},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,3,12,0,5,{side},{side},0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
        LATIN.0
    );
    for one in captions {
        let size = one.size * f64::from(width);
        let (x, y) = (one.x * f64::from(width), one.y * f64::from(height));
        let look = if one.boxed {
            let letters = if dark(&one.colour) { "#ffffff" } else { "#111111" };
            format!("\\1c{}\\3c{}\\bord{:.1}", ink(letters), ink(&one.colour), size * 0.25)
        } else {
            let edge = if dark(&one.colour) { "#ffffff" } else { "#000000" };
            format!(
                "\\1c{}\\3c{}\\3a&H50&\\bord{:.1}\\blur{:.1}",
                ink(&one.colour),
                ink(edge),
                size * 0.06,
                size * 0.05
            )
        };
        let _ = writeln!(
            out,
            "Dialogue: 0,{},{},{},,0,0,0,,{{\\an5\\pos({x:.0},{y:.0}){look}}}{}",
            clock(one.start),
            clock(one.end),
            if one.boxed { "Boxed" } else { "Plain" },
            plain(&one.text, size)
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_becomes_short_lines_that_end_with_sentences() {
        let text = "Honey never spoils. Pots of it, three thousand years old, were found in Egypt and were still good to eat!";
        let cut = lines(text);
        assert_eq!(cut[0], "Honey never spoils.");
        assert_eq!(cut.join(" "), text);
        assert!(cut.iter().all(|line| room(line) <= LINE), "{cut:?}");
        // No spaces to break at: nothing is lost, and no line begins with a mark that belongs to the letter before.
        for text in [
            "မြန်မာနိုင်ငံသည်အရှေ့တောင်အာရှတွင်ရှိသောနိုင်ငံတစ်နိုင်ငံဖြစ်သည်",
            "ประเทศไทยเป็นประเทศที่ตั้งอยู่ในเอเชียตะวันออกเฉียงใต้และเป็นที่รู้จัก",
            "蜂蜜永远不会变质因为它几乎不含水分所以细菌无法在其中生存",
        ] {
            let cut = lines(text);
            assert!(cut.len() > 1, "{cut:?}");
            assert_eq!(cut.concat(), text);
            assert!(cut.iter().all(|line| !mark(line.chars().next().unwrap())), "{cut:?}");
        }
        // A phrase between spaces is not broken when a line can hold it.
        let spaced = "ပျားရည် မည်သည့်အခါမှ ပျက်စီးမသည့် အကြောင်းရင်း သိပါသလား။";
        let cut = lines(spaced);
        assert!(cut.len() > 1 && cut.join(" ") == spaced, "{cut:?}");
        assert!(lines("  \n ").is_empty());
    }

    #[test]
    fn lines_are_timed_by_their_length_and_the_pauses() {
        let two = ["Ten letter.".to_owned(), "Ten letter.".to_owned()];
        // The pause is not shared out, and the second sentence begins when it ends.
        let said = timed(&two, 5.0, &[(2.2, 3.0)]);
        assert_eq!((said[0].start, said[0].end), (0.0, 3.0));
        assert_eq!((said[1].start, said[1].end), (3.0, 5.0));
        let many: Vec<String> = (0..40).map(|_| "hello there".to_owned()).collect();
        let said = timed(&many, 20.0, &[(0.0, 0.4), (19.5, 20.0)]);
        assert!(said.windows(2).all(|pair| pair[0].end == pair[1].start && pair[0].start < pair[1].start));
        assert!(said[0].start >= 0.39 && said[39].end == 20.0);
        // Two short lines near one pause: only one of them begins there, and each is there long enough to read.
        let three = [
            "Honey never spoils.".to_owned(),
            "Bees dry it out,".to_owned(),
            "leaving too little water".to_owned(),
        ];
        let said = timed(&three, 5.0, &[(1.3, 1.6)]);
        assert_eq!(said[1].start, 1.6);
        assert!(said.iter().all(|one| one.end - one.start > 0.6), "{said:?}");
        assert!(timed(&two, 2.0, &[(0.0, 2.0)]).iter().all(|one| one.start.is_finite()));
    }

    #[test]
    fn words_give_no_orders() {
        let one = Caption {
            text: "{\\pos(0,0)}hi\\N\nမြန်မာ".into(),
            start: 1.0,
            end: 62.5,
            x: 0.5,
            y: 0.8,
            size: 0.07,
            colour: "#ffd60a".into(),
            boxed: false,
        };
        let made = file(&[one], (1080, 1920));
        let line = made.lines().last().unwrap();
        assert!(
            line.starts_with("Dialogue: 0,0:00:01.00,0:01:02.50,Plain,,0,0,0,,{\\an5\\pos(540,1536)\\1c&H0ad6ff&"),
            "{line}"
        );
        assert!(line.contains("(/pos(0,0))hi/N\\N{\\fnNoto Sans Myanmar"), "{line}");
    }
}
