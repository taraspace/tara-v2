//! Breaking words into lines and measuring them, with the same shaping the drawing uses.
use std::collections::HashMap;
use std::fmt::Write as _;

use resvg::usvg;

use crate::model::{Align, Text};
use crate::scene::{escape, options};

#[derive(Clone, Debug)]
pub struct Line {
    pub words: String,
    pub width: f64,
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
            hard.iter()
                .map(|line| Line {
                    words: (*line).to_owned(),
                    width: widths[line],
                })
                .collect()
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

/// The width of each distinct piece, all shaped in one pass.
fn measure<'a>(text: &Text, pieces: &[&'a str]) -> HashMap<&'a str, f64> {
    let mut widths: HashMap<&str, f64> = pieces.iter().map(|piece| (*piece, 0.0)).collect();
    let asked: Vec<&str> = widths.keys().copied().filter(|piece| !piece.is_empty()).collect();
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
    if let Ok(tree) = usvg::Tree::from_str(&svg, &options([(text.font_family.as_str(), all.as_str())].into_iter(), None)) {
        for (at, piece) in asked.iter().enumerate() {
            if let Some(node) = tree.node_by_id(&format!("m{at}")) {
                widths.insert(piece, f64::from(node.bounding_box().width()));
            }
        }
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
    lines
        .iter()
        .map(|line| Line {
            words: line.clone(),
            width: widths[line.as_str()],
        })
        .collect()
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
