//! Which font draws which words. The bundled ones cover Latin, Burmese and Thai and are the same on every machine;
//! the machine's own are read once, and only when a design names one or uses a character the bundled ones lack.
use std::sync::{Arc, LazyLock};

use resvg::usvg::fontdb::{Database, Family, ID, Query, Source, Style, Weight};
use resvg::usvg::{FontResolver, FontStyle};
use svgtypes::FontFamily;

const BUNDLED: [&[u8]; 8] = [
    include_bytes!("../assets/fonts/AtkinsonHyperlegible-Regular.ttf"),
    include_bytes!("../assets/fonts/AtkinsonHyperlegible-Bold.ttf"),
    include_bytes!("../assets/fonts/AtkinsonHyperlegible-Italic.ttf"),
    include_bytes!("../assets/fonts/AtkinsonHyperlegible-BoldItalic.ttf"),
    include_bytes!("../assets/fonts/NotoSansMyanmar-Regular.ttf"),
    include_bytes!("../assets/fonts/NotoSansMyanmar-Bold.ttf"),
    include_bytes!("../assets/fonts/NotoSansThai-Regular.ttf"),
    include_bytes!("../assets/fonts/NotoSansThai-Bold.ttf"),
];
const SANS: &str = "Atkinson Hyperlegible";
/// What stands for `serif` and `monospace`, best first; the bundled sans when the machine has none of them.
const SERIF: [&str; 4] = ["Noto Serif", "Georgia", "DejaVu Serif", "Times New Roman"];
const MONO: [&str; 4] = ["Noto Sans Mono", "Consolas", "DejaVu Sans Mono", "Courier New"];

static OURS: LazyLock<Arc<Database>> = LazyLock::new(|| {
    let mut db = Database::new();
    for font in BUNDLED {
        db.load_font_source(Source::Binary(Arc::new(font)));
    }
    generics(&mut db);
    Arc::new(db)
});

static ALL: LazyLock<Arc<Database>> = LazyLock::new(|| {
    let mut db = Database::clone(&OURS);
    db.load_system_fonts();
    generics(&mut db);
    Arc::new(db)
});

fn generics(db: &mut Database) {
    let pick = |names: &[&str]| names.iter().find(|name| has(db, name)).copied().unwrap_or(SANS).to_owned();
    let (serif, mono) = (pick(&SERIF), pick(&MONO));
    db.set_serif_family(serif);
    db.set_monospace_family(mono);
    db.set_sans_serif_family(SANS);
    db.set_cursive_family(SANS);
    db.set_fantasy_family(SANS);
}

fn has(db: &Database, name: &str) -> bool {
    db.faces().any(|face| face.families.iter().any(|(family, _)| family.eq_ignore_ascii_case(name)))
}

fn covers(db: &Database, id: ID, c: char) -> bool {
    db.with_face_data(id, |data, index| {
        ttf_parser::Face::parse(data, index).is_ok_and(|face| face.glyph_index(c).is_some())
    })
    .unwrap_or(false)
}

/// The fonts that can draw these `(family, words)`.
pub fn for_words<'a>(words: impl Iterator<Item = (&'a str, &'a str)>) -> Arc<Database> {
    let mut seen = std::collections::HashSet::new();
    for (family, text) in words {
        let known = family.split(',').map(|name| name.trim().trim_matches(['"', '\''])).next().is_none_or(|name| {
            name.is_empty() || matches!(name.to_ascii_lowercase().as_str(), "sans-serif" | "system-ui" | "cursive" | "fantasy") || has(&OURS, name)
        });
        if !known {
            return ALL.clone();
        }
        seen.extend(text.chars().filter(|c| !c.is_ascii() && !c.is_control() && !joins(*c)));
    }
    // One face of each bundled family is enough to ask: the weights of a family cover the same characters.
    let faces: Vec<ID> = OURS
        .faces()
        .filter(|face| face.weight == Weight::NORMAL && face.style == Style::Normal)
        .map(|face| face.id)
        .collect();
    if seen.iter().all(|c| faces.iter().any(|id| covers(&OURS, *id, *c))) {
        OURS.clone()
    } else {
        ALL.clone()
    }
}

/// Characters that only join or shape others; a font without them still draws the words.
fn joins(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{2060}' | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}')
}

pub fn resolver() -> FontResolver<'static> {
    FontResolver {
        select_font: Box::new(|font, db| named(db, font.families(), font.weight(), font.style() != FontStyle::Normal)),
        select_fallback: Box::new(|c, used, db| other(db, c, used)),
    }
}

/// The face a list of families asks for.
fn named(db: &Database, families: &[FontFamily], weight: u16, italic: bool) -> Option<ID> {
    let mut names: Vec<Family<'_>> = families
        .iter()
        .map(|family| match family {
            FontFamily::Serif => Family::Serif,
            FontFamily::Monospace => Family::Monospace,
            FontFamily::Named(name) => Family::Name(name),
            _ => Family::SansSerif,
        })
        .collect();
    names.push(Family::SansSerif);
    db.query(&Query {
        families: &names,
        weight: Weight(weight),
        style: if italic { Style::Italic } else { Style::Normal },
        ..Query::default()
    })
}

/// The face closest in weight and slant to the first one used, among those that have the character; ours first.
fn other(db: &Database, c: char, used: &[ID]) -> Option<ID> {
    let base = db.face(*used.first()?)?;
    let far = |weight: Weight, style: Style| u32::from(weight.0.abs_diff(base.weight.0)) + if style == base.style { 0 } else { 150 };
    let mut faces: Vec<_> = db.faces().enumerate().filter(|(_, face)| !used.contains(&face.id)).collect();
    faces.sort_by_key(|(at, face)| (*at >= BUNDLED.len(), far(face.weight, face.style)));
    faces.into_iter().map(|(_, face)| face.id).find(|id| covers(db, *id, c))
}

/// The face that draws this character in words set in `family`: the same choice the drawing makes.
pub fn drawing(db: &Database, family: &str, weight: u16, italic: bool, c: char) -> Option<ID> {
    let base = named(db, &svgtypes::parse_font_families(family).unwrap_or_default(), weight, italic)?;
    if covers(db, base, c) { Some(base) } else { other(db, c, &[base]) }
}

/// Every font family a design can name on this machine.
pub fn families() -> Vec<String> {
    let mut names: Vec<String> = ALL.faces().filter_map(|face| face.families.first().map(|(name, _)| name.clone())).collect();
    names.sort();
    names.dedup();
    names
}
