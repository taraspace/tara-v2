//! Breaking words into lines and measuring them, with the same shaping the drawing uses.
use std::collections::HashMap;
use std::fmt::Write as _;

use resvg::usvg;
use resvg::usvg::fontdb::{Database, ID};

use crate::fonts;
use crate::model::{Align, Text};
use crate::scene::{escape, options};

#[derive(Clone, Debug)]
pub struct Line {
    pub words: String,
    pub width: f64,
    /// The line in parts that are each placed on their own; empty when the words can be drawn as they are.
    pub runs: Vec<Run>,
}

/// Words of one script.
#[derive(Clone, Debug)]
pub struct Run {
    pub words: String,
    /// Where it starts, from the start of the line.
    pub x: f64,
    /// How far each character moves the ones from it on (SVG's `dx`); empty when nothing has to move. See `short`.
    pub moves: Vec<f64>,
}

/// The lines as drawn, and the box they fill: `(x, y, width, height)`.
pub struct Set {
    pub lines: Vec<Line>,
    pub area: [f64; 4],
}

/// How far letters reach above the baseline; close enough for every bundled font, and what the web editor uses.
pub const ASCENT: f64 = 0.95;

pub fn set(text: &Text) -> Set {
    let hard: Vec<&str> = text.content.split('\n').map(|line| line.trim_end_matches('\r')).collect();
    let lines = match text.width.filter(|width| *width > 0.0) {
        None => {
            let widths = measure(text, &hard);
            hard.iter().map(|line| placed(text, (*line).to_owned(), &widths)).collect()
        }
        Some(limit) => wrap(text, &hard, limit),
    };
    let widest = lines.iter().map(|line| line.width).fold(0.0, f64::max);
    let x = match (text.width, text.align) {
        (Some(_), _) | (None, Align::Left) => text.x,
        (None, Align::Center) => text.x - widest / 2.0,
        (None, Align::Right) => text.x - widest,
    };
    let height = text.font_size * (1.25 + text.line_height * (lines.len().max(1) - 1) as f64);
    let area = [x, text.y - text.font_size * ASCENT, text.width.unwrap_or(widest), height];
    Set { lines, area }
}

/// Where a line starts and how SVG anchors it.
pub fn anchor(text: &Text) -> (f64, &'static str) {
    let width = text.width.unwrap_or(0.0);
    match text.align {
        Align::Left => (text.x, "start"),
        Align::Center => (text.x + width / 2.0, "middle"),
        Align::Right => (text.x + width, "end"),
    }
}

pub fn attributes(text: &Text) -> String {
    let mut out = format!(
        "font-family=\"{}\" font-size=\"{}\" font-weight=\"{}\"",
        escape(&text.font_family),
        text.font_size,
        text.font_weight
    );
    if text.italic {
        out.push_str(" font-style=\"italic\"");
    }
    if text.letter_spacing != 0.0 {
        let _ = write!(out, " letter-spacing=\"{}\"", text.letter_spacing);
    }
    out
}

/// The width of each distinct piece and of its runs, all shaped in one pass.
fn measure<'a>(text: &Text, pieces: &[&'a str]) -> HashMap<&'a str, f64> {
    let mut widths: HashMap<&str, f64> = pieces.iter().map(|piece| (*piece, 0.0)).collect();
    let parted: Vec<(&str, Vec<&str>)> = widths.keys().map(|piece| (*piece, runs(piece))).filter(|(_, runs)| runs.len() > 1).collect();
    widths.extend(parted.iter().flat_map(|(_, runs)| runs).map(|run| (*run, 0.0)));
    let whole = |piece: &str| !parted.iter().any(|(words, _)| *words == piece);
    let asked: Vec<&str> = widths.keys().copied().filter(|piece| !piece.is_empty() && whole(piece)).collect();
    if asked.is_empty() {
        return widths;
    }
    let mut svg = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\">");
    let shared = attributes(text);
    for (at, piece) in asked.iter().enumerate() {
        let _ = write!(svg, "<text id=\"m{at}\" xml:space=\"preserve\" y=\"100\" {shared}>{}</text>", escape(piece));
    }
    svg.push_str("</svg>");
    let all: String = asked.concat();
    let options = options([(text.font_family.as_str(), all.as_str())].into_iter(), None);
    if let Ok(tree) = usvg::Tree::from_str(&svg, &options) {
        for (at, piece) in asked.iter().enumerate() {
            if let Some(node) = tree.node_by_id(&format!("m{at}")) {
                let lacks: f64 = short(text, &options.fontdb, piece).iter().map(|(_, by)| by).sum();
                widths.insert(piece, f64::from(node.bounding_box().width()) + lacks);
            }
        }
    }
    for (piece, runs) in &parted {
        let wide = runs.iter().map(|run| widths[run]).sum::<f64>() + text.letter_spacing * (runs.len() - 1) as f64;
        widths.insert(piece, wide);
    }
    widths
}

fn wrap(text: &Text, hard: &[&str], limit: f64) -> Vec<Line> {
    let mut parts: Vec<Vec<&str>> = hard.iter().map(|line| pieces(line)).collect();
    let mut widths = measure(text, &parts.concat());
    // A piece wider than the whole box is cut between letters.
    let long = |piece: &&str| widths[*piece] > limit;
    if parts.iter().flatten().any(&long) {
        parts = parts
            .into_iter()
            .map(|line| {
                line.into_iter()
                    .flat_map(|piece| if long(&piece) { letters(piece) } else { vec![piece] })
                    .collect()
            })
            .collect();
        widths.extend(measure(text, &parts.concat()));
    }
    let mut lines = vec![];
    for line in parts {
        let (mut words, mut width) = (String::new(), 0.0);
        for piece in line {
            let bare = piece.trim_end();
            // The space that would end a line may hang over the edge.
            let needs = if bare.len() == piece.len() {
                widths[piece]
            } else {
                widths[piece] * bare.chars().count() as f64 / piece.chars().count() as f64
            };
            if !words.is_empty() && width + needs > limit + 0.01 {
                lines.push(std::mem::take(&mut words));
                width = 0.0;
            }
            words.push_str(piece);
            width += widths[piece];
        }
        lines.push(words);
    }
    let lines: Vec<String> = lines.into_iter().map(|line| line.trim_end().to_owned()).collect();
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    let widths = measure(text, &refs);
    lines.iter().map(|line| placed(text, line.clone(), &widths)).collect()
}

fn placed(text: &Text, words: String, widths: &HashMap<&str, f64>) -> Line {
    let db = fonts::for_words([(text.font_family.as_str(), words.as_str())].into_iter());
    let mut x = 0.0;
    let mut placed = vec![];
    for run in runs(&words) {
        let mut moves = vec![];
        for (next, by) in short(text, &db, run) {
            moves.resize(run.chars().count(), 0.0);
            // What the last syllable lacks moves nothing; it is only part of the width.
            if let Some(at) = moves.get_mut(next) {
                *at += by;
            }
        }
        placed.push(Run {
            words: run.to_owned(),
            x,
            moves,
        });
        x += widths.get(run).copied().unwrap_or_default() + text.letter_spacing;
    }
    if placed.len() < 2 && placed.iter().all(|run| run.moves.is_empty()) {
        placed.clear();
    }
    let width = widths[words.as_str()];
    Line { words, width, runs: placed }
}

/// A line cut where its script changes. Shaping follows the rules of the first script it meets, so Burmese after an
/// English word would keep its vowels in typing order (ေ belongs before its letter). Spaces, digits and signs stay with
/// the words before them.
fn runs(line: &str) -> Vec<&str> {
    let script = |c: char| match c {
        '\u{1000}'..='\u{109F}' | '\u{A9E0}'..='\u{A9FF}' | '\u{AA60}'..='\u{AA7F}' => Some(1),
        // The other scripts of South and Southeast Asia, one block of 128 each.
        '\u{0900}'..='\u{0FFF}' | '\u{1780}'..='\u{17FF}' => Some(c as u32 >> 7),
        c if c.is_alphabetic() => Some(0),
        _ => None,
    };
    let mut cuts = vec![0];
    let mut now = None;
    for (byte, c) in line.char_indices() {
        let next = script(c);
        if next.is_some() && now.is_some() && next != now {
            cuts.push(byte);
        }
        now = next.or(now);
    }
    cut(line, cuts)
}

/// usvg 0.45 gives letters that belong together the width of the widest one, not of all of them. In Burmese that is
/// a whole syllable (များ), so the next one was drawn over it. This is what each such syllable lacks: `(the character
/// after it, how much)`. usvg 0.48 adds them up itself; when svg2pdf can use that, this and `moves` can go.
fn short(text: &Text, db: &Database, words: &str) -> Vec<(usize, f64)> {
    // Latin, Greek and Cyrillic letters stand alone; right-to-left words are not placed in reading order.
    let alone = words.chars().all(|c| c < '\u{0300}');
    if alone
        || words
            .chars()
            .any(|c| matches!(c, '\u{0590}'..='\u{08FF}' | '\u{FB1D}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFC}'))
    {
        return vec![];
    }
    let mut faces: HashMap<char, Option<ID>> = HashMap::new();
    let mut face = |c: char| {
        *faces
            .entry(c)
            .or_insert_with(|| fonts::drawing(db, &text.font_family, text.font_weight, text.italic, c))
    };
    let mut fonts: Vec<ID> = words.chars().filter(|c| *c >= '\u{0300}').filter_map(&mut face).collect();
    fonts.sort();
    fonts.dedup();
    let mut out = vec![];
    for id in fonts {
        let glyphs = db.with_face_data(id, |data, index| {
            let font = rustybuzz::Face::from_slice(data, index)?;
            let mut buffer = rustybuzz::UnicodeBuffer::new();
            buffer.push_str(words);
            buffer.set_direction(rustybuzz::Direction::LeftToRight);
            let scale = text.font_size / f64::from(font.units_per_em());
            let shaped = rustybuzz::shape(&font, &[], buffer);
            let glyphs = shaped.glyph_infos().iter().zip(shaped.glyph_positions());
            Some(
                glyphs
                    .map(|(info, at)| (info.cluster as usize, f64::from(at.x_advance) * scale))
                    .collect::<Vec<_>>(),
            )
        });
        let glyphs = glyphs.flatten().unwrap_or_default();
        let mut syllables = glyphs.chunk_by(|a, b| a.0 == b.0).peekable();
        while let Some(syllable) = syllables.next() {
            let start = syllable[0].0;
            let lacks = syllable.iter().map(|(_, wide)| wide).sum::<f64>() - syllable.iter().map(|(_, wide)| *wide).fold(0.0, f64::max);
            // Each syllable counts once, in the font that draws it.
            if lacks > 0.0 && words[start..].chars().next().and_then(&mut face) == Some(id) {
                let end = syllables.peek().map_or(words.len(), |next| next[0].0);
                out.push((words[..end].chars().count(), lacks));
            }
        }
    }
    out
}

/// The smallest parts a line may be broken into: words with the space after them, Burmese syllables, CJK characters.
fn pieces(line: &str) -> Vec<&str> {
    let chars: Vec<(usize, char)> = line.char_indices().collect();
    let mut cuts = vec![0];
    for at in 1..chars.len() {
        let (byte, c) = chars[at];
        let before = chars[at - 1].1;
        let after = chars.get(at + 1).map(|next| next.1);
        let word = before.is_whitespace() && !c.is_whitespace() || before == '-' && c.is_alphanumeric() || before == '\u{200B}';
        let burmese = matches!(c, '\u{1000}'..='\u{102A}' | '\u{103F}' | '\u{104C}'..='\u{104F}')
            && before != '\u{1039}'
            && !matches!(after, Some('\u{103A}' | '\u{1039}'))
            && matches!(before, '\u{1000}'..='\u{109F}');
        let ideograph = |c: char| matches!(c, '\u{3041}'..='\u{30FF}' | '\u{3400}'..='\u{9FFF}');
        let cjk = (ideograph(c) || ideograph(before)) && !matches!(c, '\u{3001}'..='\u{301F}' | '\u{FF01}'..='\u{FF1F}' | 'ー') && !c.is_whitespace();
        if word || burmese || cjk {
            cuts.push(byte);
        }
    }
    cut(line, cuts)
}

/// Single letters, each with the marks that sit on it.
fn letters(piece: &str) -> Vec<&str> {
    let mark = |c: char| matches!(c, '\u{0300}'..='\u{036F}' | '\u{102B}'..='\u{103E}' | '\u{0E31}' | '\u{0E33}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}' | '\u{200B}'..='\u{200F}' | '\u{FE00}'..='\u{FE0F}' | '\u{1F3FB}'..='\u{1F3FF}');
    let mut cuts = vec![0];
    let mut before = ' ';
    for (byte, c) in piece.char_indices() {
        if byte > 0 && !mark(c) && !matches!(before, '\u{200D}' | '\u{1039}') {
            cuts.push(byte);
        }
        before = c;
    }
    cut(piece, cuts)
}

fn cut(text: &str, mut cuts: Vec<usize>) -> Vec<&str> {
    cuts.push(text.len());
    cuts.windows(2).map(|pair| &text[pair[0]..pair[1]]).filter(|piece| !piece.is_empty()).collect()
}
