//! Every change to a design is one of these operations, whoever makes it: Tara, the editor or a program.
use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::geometry::{self, Area, Matrix, PLAIN, apply, area, local, point, turn};
use crate::model::{Align, Doc, Fit, Gradient, Held, Layer, Node, Page, Paint, Shadow, Shape, Text, Token, check_canvas};
use crate::{Deadline, Result, import, limits, scene, text};

pub const OPERATIONS: [&str; 25] = [
    "put-shape",
    "put-path",
    "put-text",
    "put-image",
    "put-svg",
    "set",
    "set-property",
    "delete",
    "duplicate",
    "rename",
    "order",
    "move",
    "place",
    "rotate",
    "flip",
    "arrange",
    "align",
    "create-group",
    "ungroup",
    "reparent",
    "set-style",
    "set-canvas",
    "add-page",
    "delete-page",
    "add-layer",
];

#[derive(Debug, Serialize)]
pub struct Changed {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Default, Serialize)]
pub struct Applied {
    /// What was made or changed, and the box each now covers.
    pub changed: Vec<Changed>,
    pub removed: Vec<String>,
    pub notes: Vec<String>,
}

/// Other words people and models use for the same key.
const SAME: [(&str, &str); 25] = [
    ("w", "width"),
    ("h", "height"),
    ("r", "radius"),
    ("rx", "radius_x"),
    ("ry", "radius_y"),
    ("corner_radius", "radius"),
    ("border_radius", "radius"),
    ("size", "font_size"),
    ("weight", "font_weight"),
    ("font", "font_family"),
    ("family", "font_family"),
    ("text", "content"),
    ("path", "d"),
    ("anchor", "align"),
    ("text_align", "align"),
    ("text_anchor", "align"),
    ("spacing", "letter_spacing"),
    ("color", "fill"),
    ("colour", "fill"),
    ("blend_mode", "blend"),
    ("rotation", "rotate"),
    ("stroke_linecap", "linecap"),
    ("stroke_linejoin", "linejoin"),
    ("stroke_dasharray", "dash"),
    ("fill_opacity", "opacity"),
];

struct Args {
    map: Map<String, Value>,
    asked: BTreeSet<&'static str>,
}

impl Args {
    fn new(value: &Value, plain: bool) -> Result<Self> {
        let given = value.as_object().ok_or("Each operation is an object with a \"type\"")?;
        let mut map = Map::new();
        for (key, value) in given {
            let mut name = String::new();
            for (at, c) in key.chars().enumerate() {
                match c {
                    '-' => name.push('_'),
                    c if c.is_ascii_uppercase() => {
                        if at > 0 {
                            name.push('_');
                        }
                        name.push(c.to_ascii_lowercase());
                    }
                    c => name.push(c),
                }
            }
            if !plain && let Some((_, same)) = SAME.iter().find(|(other, _)| *other == name) {
                name = (*same).into();
            }
            // Older callers say "replace"; putting an object that exists always changes it in place.
            if name != "mode" && name != "type" {
                map.insert(name, value.clone());
            }
        }
        Ok(Self { map, asked: BTreeSet::new() })
    }

    fn take(&mut self, key: &'static str) -> Option<Value> {
        self.asked.insert(key);
        self.map.remove(key)
    }

    fn has(&self, keys: &[&str]) -> bool {
        keys.iter().any(|key| self.map.contains_key(*key))
    }

    fn number(&mut self, key: &'static str) -> Result<Option<f64>> {
        let value = match self.take(key) {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::Number(n)) => n.as_f64(),
            Some(Value::String(s)) => s.trim().trim_end_matches("px").trim_end_matches('°').trim().parse().ok(),
            _ => None,
        };
        value
            .filter(|v| v.abs() <= limits::NUMBER)
            .map(Some)
            .ok_or_else(|| format!("{key} must be a number"))
    }

    fn need(&mut self, key: &'static str) -> Result<f64> {
        self.number(key)?.ok_or_else(|| format!("{key} is missing"))
    }

    fn string(&mut self, key: &'static str) -> Result<Option<String>> {
        match self.take(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(Value::Number(n)) => Ok(Some(n.to_string())),
            _ => Err(format!("{key} must be text")),
        }
    }

    fn need_string(&mut self, key: &'static str) -> Result<String> {
        self.string(key)?.ok_or_else(|| format!("{key} is missing"))
    }

    fn flag(&mut self, key: &'static str) -> Result<Option<bool>> {
        match self.take(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Bool(b)) => Ok(Some(b)),
            _ => Err(format!("{key} must be true or false")),
        }
    }

    fn ids(&mut self) -> Result<Vec<String>> {
        let given = match (self.take("ids"), self.take("id")) {
            (Some(ids), _) | (None, Some(ids)) => ids,
            _ => return Err("id is missing".into()),
        };
        let list = match given {
            Value::String(id) => vec![id],
            Value::Array(list) => list.into_iter().filter_map(|id| id.as_str().map(str::to_owned)).collect(),
            _ => vec![],
        };
        if list.is_empty() {
            Err("ids must be a list of object ids".into())
        } else {
            Ok(list)
        }
    }

    fn done(self) -> Result<()> {
        let Some(key) = self.map.keys().next() else { return Ok(()) };
        Err(format!(
            "\"{key}\" is not used here; it takes: {}",
            self.asked.into_iter().collect::<Vec<_>>().join(", ")
        ))
    }
}

/// Where a node is: page, layer, then the way down through groups.
struct Spot(usize, usize, Vec<usize>);

fn find(nodes: &[Node], id: &str, way: &mut Vec<usize>) -> bool {
    for (at, node) in nodes.iter().enumerate() {
        way.push(at);
        if node.id == id || find(node.children(), id, way) {
            return true;
        }
        way.pop();
    }
    false
}

fn spot(doc: &Doc, id: &str) -> Option<Spot> {
    for (p, page) in doc.pages.iter().enumerate() {
        for (l, layer) in page.layers.iter().enumerate() {
            let mut way = vec![];
            if find(&layer.nodes, id, &mut way) {
                return Some(Spot(p, l, way));
            }
        }
    }
    None
}

fn seek(doc: &Doc, id: &str) -> Result<Spot> {
    spot(doc, id).ok_or_else(|| {
        let mut have = vec![];
        doc.pages.iter().for_each(|page| page.walk(&mut |node| have.push(node.id.as_str())));
        let more = if have.len() > 30 { ", …" } else { "" };
        have.truncate(30);
        format!(
            "There is no object \"{id}\"; there is: {}{more}",
            if have.is_empty() { "nothing yet".into() } else { have.join(", ") }
        )
    })
}

fn siblings<'a>(doc: &'a mut Doc, spot: &Spot) -> &'a mut Vec<Node> {
    let mut list = &mut doc.pages[spot.0].layers[spot.1].nodes;
    for at in &spot.2[..spot.2.len() - 1] {
        match &mut list[*at].shape {
            Shape::Group { children, .. } => list = children,
            _ => unreachable!("only groups have children"),
        }
    }
    list
}

fn at(spot: &Spot) -> usize {
    *spot.2.last().unwrap_or(&0)
}

fn node<'a>(doc: &'a mut Doc, id: &str) -> Result<&'a mut Node> {
    let spot = seek(doc, id)?;
    let last = at(&spot);
    Ok(&mut siblings(doc, &spot)[last])
}

fn remove(doc: &mut Doc, id: &str) -> Result<Node> {
    let spot = seek(doc, id)?;
    let last = at(&spot);
    Ok(siblings(doc, &spot).remove(last))
}

/// What a node's parents do to it, all together.
fn above(doc: &Doc, spot: &Spot) -> Matrix {
    let mut m = PLAIN;
    let mut list = &doc.pages[spot.0].layers[spot.1].nodes;
    for at in &spot.2[..spot.2.len() - 1] {
        m = geometry::after(&list[*at].transform.unwrap_or(PLAIN), &m);
        list = match &list[*at].shape {
            Shape::Group { children, .. } => children,
            _ => break,
        };
    }
    m
}

fn undo(m: &Matrix) -> Option<Matrix> {
    let [a, b, c, d, e, f] = *m;
    let det = a * d - b * c;
    (det.abs() > 1e-12).then(|| [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det])
}

fn pick_layer<'a>(doc: &'a mut Doc, page: Option<&str>, layer: Option<&str>) -> Result<&'a mut Layer> {
    let page_at = match (page, layer) {
        (Some(id), _) => doc
            .pages
            .iter()
            .position(|page| page.id == id)
            .ok_or_else(|| format!("There is no page \"{id}\""))?,
        (None, Some(layer)) => doc.pages.iter().position(|page| page.layers.iter().any(|l| l.id == layer)).unwrap_or(0),
        _ => 0,
    };
    let page = &mut doc.pages[page_at];
    let have = page.layers.iter().map(|l| l.id.clone()).collect::<Vec<_>>().join(", ");
    match layer {
        Some(id) => page
            .layers
            .iter_mut()
            .find(|l| l.id == id)
            .ok_or_else(|| format!("There is no layer \"{id}\"; there is: {have}")),
        None => page.layers.last_mut().ok_or_else(|| "The page has no layers".into()),
    }
}

fn good_id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 100
        || id
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | '~' | '<' | '>' | '"' | '(' | ')'))
    {
        return Err(format!("\"{id}\" cannot be an id; use up to 100 letters, digits, - and _"));
    }
    Ok(())
}

fn free_id(doc: &Doc, base: &str) -> String {
    let mut used = std::collections::HashSet::new();
    doc.pages.iter().for_each(|page| {
        page.walk(&mut |node| {
            used.insert(node.id.as_str());
        })
    });
    (2..).map(|n| format!("{base}-{n}")).find(|id| !used.contains(id.as_str())).unwrap_or_default()
}

/// An id for a new object that was sent without one, so a model that forgets never loses the whole edit.
fn auto_id(doc: &Doc, base: &str) -> String {
    let mut used = std::collections::HashSet::new();
    doc.pages.iter().for_each(|page| {
        page.walk(&mut |node| {
            used.insert(node.id.as_str());
        })
    });
    (1..).map(|n| format!("{base}-{n}")).find(|id| !used.contains(id.as_str())).unwrap_or_default()
}

fn paint(value: Value) -> Result<Paint> {
    match value {
        Value::Null => Ok(Paint::none()),
        Value::String(s) => Ok(if scene::colour(&s)?.is_none() { Paint::none() } else { Paint::Flat(s) }),
        Value::Object(_) => {
            let gradient: Gradient = serde_json::from_value(value)
                .map_err(|error| format!("The gradient could not be read ({error}); write it as {{\"type\":\"linear\",\"angle\":90,\"stops\":[{{\"offset\":0,\"color\":\"#ff2a6d\"}},{{\"offset\":1,\"color\":\"#3a0ca3\"}}]}}"))?;
            let (Gradient::Linear { stops, .. } | Gradient::Radial { stops, .. }) = &gradient;
            if stops.len() < 2 || stops.len() > limits::STOPS {
                return Err(format!("A gradient has 2 to {} stops", limits::STOPS));
            }
            for pair in stops.windows(2) {
                if pair[1].offset < pair[0].offset {
                    return Err("Gradient stops go in order, from offset 0 to 1".into());
                }
            }
            for stop in stops {
                scene::colour(&stop.color)?;
                if !(0.0..=1.0).contains(&stop.offset) {
                    return Err("A gradient stop's offset is 0 to 1".into());
                }
            }
            let sizes = match &gradient {
                Gradient::Linear { angle, .. } => angle.abs() <= limits::NUMBER,
                Gradient::Radial { cx, cy, radius, .. } => [cx, cy, radius].iter().all(|v| v.abs() <= 100.0),
            };
            if sizes {
                Ok(Paint::Gradient(gradient))
            } else {
                Err("The gradient is out of range".into())
            }
        }
        _ => Err("A colour is text like #ff2a6d, or a gradient".into()),
    }
}

/// A colour, a gradient, or `$name` of one saved with set-style.
fn held(value: Value, styles: &std::collections::BTreeMap<String, Token>) -> Result<Held<Paint>> {
    if let Value::String(s) = &value
        && let Some(name) = s.strip_prefix('$')
    {
        let token = styles
            .get(name)
            .ok_or_else(|| format!("There is no style \"{name}\"; make it with set-style first"))?;
        return Ok(Held {
            fallback: token.value.clone(),
            named: Some(name.into()),
        });
    }
    Ok(Held::new(paint(value)?))
}

const BLENDS: [&str; 15] = [
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
];

/// Changes what the arguments say about a node and nothing else. Used by every operation that puts or sets.
fn update(node: &mut Node, args: &mut Args, styles: &std::collections::BTreeMap<String, Token>, notes: &mut Vec<String>) -> Result<()> {
    // A turned shape keeps turning around its own middle when its numbers change.
    let turned = node.transform.and_then(|m| local(node).map(|area| (m, area.centre())));
    numbers(node, args, notes)?;
    if let (Some((mut m, before)), Some(now)) = (turned, local(node)) {
        let now = now.centre();
        if now != before {
            let shown = point(&m, before.0, before.1);
            let moved = point(&m, now.0, now.1);
            m[4] += shown.0 + now.0 - before.0 - moved.0;
            m[5] += shown.1 + now.1 - before.1 - moved.1;
            node.transform = Some(m);
        }
    }
    if let Some(degrees) = args.number("rotate")?
        && let Some(area) = local(node)
    {
        let (x, y) = area.centre();
        node.transform = (degrees % 360.0 != 0.0).then(|| turn(degrees, x, y));
    }
    if let Some(value) = args.take("fill") {
        let fill = held(value, styles)?;
        if matches!(node.shape, Shape::Line { .. }) {
            // A line has only a stroke; colouring it means that.
            if !fill.fallback.is_none() {
                node.style.stroke = Some(fill);
            }
        } else {
            node.style.fill = Some(fill);
        }
    }
    if let Some(value) = args.take("stroke") {
        node.style.stroke = Some(held(value, styles)?);
        if node.style.stroke_width.is_none() {
            node.style.stroke_width = Some(Held::new(1.0));
        }
    }
    if let Some(width) = args.number("stroke_width")? {
        if !(0.0..=10_000.0).contains(&width) {
            return Err("stroke_width is 0 to 10000".into());
        }
        node.style.stroke_width = Some(Held::new(width));
    }
    for (key, allowed) in [("linecap", ["butt", "round", "square"]), ("linejoin", ["miter", "round", "bevel"])] {
        if let Some(value) = args.string(key)? {
            if !allowed.contains(&value.as_str()) {
                return Err(format!("{key} is {}", allowed.join(", ")));
            }
            *(if key == "linecap" {
                &mut node.style.stroke_linecap
            } else {
                &mut node.style.stroke_linejoin
            }) = Some(Held::new(value));
        }
    }
    if let Some(value) = args.take("dash") {
        let list: Option<Vec<f64>> = match &value {
            Value::Null => Some(vec![]),
            Value::Number(n) => n.as_f64().map(|n| vec![n]),
            Value::Array(list) => list.iter().map(Value::as_f64).collect(),
            _ => None,
        };
        node.style.dash = list
            .filter(|list| list.len() <= 16 && list.iter().all(|v| (0.0..=limits::NUMBER).contains(v)) && (list.is_empty() || list.iter().sum::<f64>() >= 0.5))
            .ok_or("dash is a list of lengths like [12, 6]")?;
    }
    if let Some(value) = args.number("opacity")? {
        if !(0.0..=1.0).contains(&value) {
            return Err("opacity is 0 to 1".into());
        }
        node.opacity = value;
    }
    if let Some(value) = args.flag("visible")? {
        node.visible = value;
    }
    if args.has(&["blend"]) {
        node.blend = args.string("blend")?.filter(|name| name != "normal");
        if let Some(name) = &node.blend
            && !BLENDS.contains(&name.as_str())
        {
            return Err(format!("blend is normal, {}", BLENDS.join(", ")));
        }
    }
    if let Some(value) = args.number("blur")? {
        node.blur = value;
    }
    match args.take("shadow") {
        None => {}
        Some(Value::Null | Value::Bool(false)) => node.shadow = None,
        Some(Value::String(s)) if s == "none" => node.shadow = None,
        Some(value) => {
            let shadow: Shadow = serde_json::from_value(value).map_err(|_| "A shadow is {\"x\":0,\"y\":8,\"blur\":24,\"color\":\"rgba(0,0,0,0.35)\"}")?;
            scene::colour(&shadow.color)?;
            node.shadow = Some(shadow);
        }
    }
    Ok(())
}

fn set(args: &mut Args, key: &'static str, to: &mut f64) -> Result<()> {
    if let Some(value) = args.number(key)? {
        *to = value;
    }
    Ok(())
}

/// The numbers and words that make a shape what it is.
fn numbers(node: &mut Node, args: &mut Args, notes: &mut Vec<String>) -> Result<()> {
    match &mut node.shape {
        Shape::Rect {
            x,
            y,
            width,
            height,
            radius_x,
            radius_y,
        } => {
            set(args, "x", x)?;
            set(args, "y", y)?;
            set(args, "width", width)?;
            set(args, "height", height)?;
            if let Some(radius) = args.number("radius")? {
                (*radius_x, *radius_y) = (radius.max(0.0), radius.max(0.0));
            }
            set(args, "radius_x", radius_x)?;
            set(args, "radius_y", radius_y)?;
        }
        Shape::Image {
            picture,
            x,
            y,
            width,
            height,
            fit,
            radius,
        } => {
            set(args, "x", x)?;
            set(args, "y", y)?;
            set(args, "width", width)?;
            set(args, "height", height)?;
            set(args, "radius", radius)?;
            if let Some(name) = args.string("picture")? {
                *picture = name;
            }
            if let Some(value) = args.string("fit")? {
                *fit = match value.as_str() {
                    "cover" => Fit::Cover,
                    "contain" => Fit::Contain,
                    "fill" => Fit::Fill,
                    _ => return Err("fit is cover, contain or fill".into()),
                };
            }
        }
        Shape::Ellipse { cx, cy, radius_x, radius_y } => {
            if let Some(radius) = args.number("radius")? {
                (*radius_x, *radius_y) = (radius, radius);
            }
            set(args, "radius_x", radius_x)?;
            set(args, "radius_y", radius_y)?;
            set(args, "cx", cx)?;
            set(args, "cy", cy)?;
            let (left, top) = (*cx - *radius_x, *cy - *radius_y);
            let (x, y) = (args.number("x")?, args.number("y")?);
            let (width, height) = (args.number("width")?, args.number("height")?);
            if width.is_some() || height.is_some() || x.is_some() || y.is_some() {
                *radius_x = width.map_or(*radius_x, |v| v / 2.0);
                *radius_y = height.map_or(*radius_y, |v| v / 2.0);
                *cx = x.unwrap_or(left) + *radius_x;
                *cy = y.unwrap_or(top) + *radius_y;
            }
        }
        Shape::Line { x1, y1, x2, y2 } => {
            set(args, "x1", x1)?;
            set(args, "y1", y1)?;
            set(args, "x2", x2)?;
            set(args, "y2", y2)?;
            boxed(node, args)?;
        }
        Shape::Path { d, even_odd } => {
            if let Some(data) = args.string("d")? {
                if data.len() > limits::PATH {
                    return Err("That path is too long".into());
                }
                *d = geometry::path(&data, &PLAIN)?;
                if geometry::outline(d).is_none() {
                    return Err("That path draws nothing".into());
                }
            }
            if let Some(rule) = args.string("fill_rule")? {
                *even_odd = rule == "evenodd";
            }
            boxed(node, args)?;
        }
        Shape::Text(words) => letters(words, args, notes)?,
        Shape::Group { clip, .. } => {
            if let Some(value) = args.flag("clip")? {
                *clip = value;
            }
            boxed(node, args)?;
        }
    }
    Ok(())
}

/// `x`, `y`, `width`, `height` for a shape that has no such numbers of its own: its box goes there.
fn boxed(node: &mut Node, args: &mut Args) -> Result<()> {
    let (x, y, width, height) = (args.number("x")?, args.number("y")?, args.number("width")?, args.number("height")?);
    if x.is_none() && y.is_none() && width.is_none() && height.is_none() {
        return Ok(());
    }
    let now = area(node).ok_or("An empty group has no size to change")?;
    let to = Area::new(x.unwrap_or(now.x), y.unwrap_or(now.y), width.unwrap_or(now.width), height.unwrap_or(now.height));
    if to.width < 0.0 || to.height < 0.0 {
        return Err("width and height cannot be below 0".into());
    }
    apply(node, &now.onto(&to));
    Ok(())
}

fn letters(words: &mut Text, args: &mut Args, notes: &mut Vec<String>) -> Result<()> {
    if let Some(content) = args.string("content")? {
        if content.chars().count() > limits::TEXT {
            return Err(format!("Words are at most {} characters", limits::TEXT));
        }
        words.content = content;
    }
    set(args, "x", &mut words.x)?;
    if let Some(family) = args.string("font_family")? {
        if family.len() > 200 {
            return Err("That font name is too long".into());
        }
        words.font_family = family;
    }
    set(args, "font_size", &mut words.font_size)?;
    match args.take("font_weight") {
        None | Some(Value::Null) => {}
        Some(Value::String(s)) if s == "bold" => words.font_weight = 700,
        Some(Value::String(s)) if s == "normal" => words.font_weight = 400,
        Some(value) => {
            let weight = value
                .as_f64()
                .or_else(|| value.as_str()?.parse().ok())
                .filter(|v| (1.0..=1000.0).contains(v))
                .ok_or("font_weight is 100 to 900, or bold")?;
            words.font_weight = weight as u16;
        }
    }
    if let Some(italic) = args.flag("italic")? {
        words.italic = italic;
    }
    if let Some(align) = args.string("align")? {
        words.align = match align.as_str() {
            "left" | "start" => Align::Left,
            "center" | "centre" | "middle" => Align::Center,
            "right" | "end" => Align::Right,
            _ => return Err("align is left, center or right".into()),
        };
    }
    set(args, "letter_spacing", &mut words.letter_spacing)?;
    set(args, "line_height", &mut words.line_height)?;
    if args.has(&["width"]) {
        words.width = args.number("width")?.filter(|width| *width > 0.0);
    }
    if !(0.1..=4096.0).contains(&words.font_size) || !(0.1..=10.0).contains(&words.line_height) {
        return Err("font_size is 0.1 to 4096, and line_height 0.1 to 10 times that".into());
    }
    let height = args.number("height")?;
    let fit = args.flag("fit")?.unwrap_or(false);
    if let (Some(width), Some(height)) = (words.width, height) {
        let fits = |words: &Text| {
            let set = text::set(words);
            let whole = words
                .content
                .split_whitespace()
                .all(|word| set.lines.iter().any(|line| line.words.contains(word)));
            set.area[3] <= height && (whole || words.font_size < 8.0) && set.lines.iter().all(|line| line.width <= width + 0.5)
        };
        if !fits(words) {
            if fit {
                let (mut low, mut high) = (1.0, words.font_size);
                for _ in 0..9 {
                    words.font_size = f64::midpoint(low, high);
                    if fits(words) { low = words.font_size } else { high = words.font_size }
                }
                words.font_size = (low * 10.0).floor() / 10.0;
            } else {
                notes.push(format!("The words do not fit a box {width} by {height}; use fit: true to make them smaller"));
            }
        }
    }
    // The top of the words, for whoever does not think in baselines.
    let (y, top) = (args.number("y")?, args.number("top")?);
    if let Some(top) = top {
        words.y = top + words.font_size * text::ASCENT;
    } else if let Some(y) = y {
        words.y = y;
    }
    Ok(())
}

fn points(value: Value) -> Result<Vec<(f64, f64)>> {
    let bad = "points is a list like [[0,0],[100,0],[50,80]]";
    let flat: Vec<f64> = match value {
        Value::String(s) => s
            .split([',', ' '])
            .filter(|part| !part.is_empty())
            .map(|part| part.parse().map_err(|_| bad))
            .collect::<std::result::Result<_, _>>()?,
        Value::Array(list) => {
            let mut flat = vec![];
            for item in &list {
                match item {
                    Value::Array(pair) => flat.extend(pair.iter().filter_map(Value::as_f64)),
                    Value::Object(pair) => flat.extend([&pair.get("x"), &pair.get("y")].into_iter().filter_map(|v| v.and_then(Value::as_f64))),
                    other => flat.extend(other.as_f64()),
                }
            }
            flat
        }
        _ => return Err(bad.into()),
    };
    if flat.len() < 4 || !flat.len().is_multiple_of(2) || flat.len() > 20_000 {
        Err(bad.into())
    } else {
        Ok(flat.chunks(2).map(|p| (p[0], p[1])).collect())
    }
}

fn joined(points: &[(f64, f64)], close: bool) -> String {
    let mut d = String::new();
    for (at, (x, y)) in points.iter().enumerate() {
        d.push_str(&format!("{}{x} {y} ", if at == 0 { "M " } else { "L " }));
    }
    if close {
        d.push('Z');
    }
    d
}

/// Polygons, stars and arrows are kept as paths, so they stay editable point by point.
fn outline(kind: &str, args: &mut Args) -> Result<String> {
    if kind == "arrow" {
        let (x1, y1, x2, y2) = (args.need("x1")?, args.need("y1")?, args.need("x2")?, args.need("y2")?);
        let length = (x2 - x1).hypot(y2 - y1);
        let head = args.number("head")?.unwrap_or((length * 0.2).clamp(8.0, 60.0));
        let back = (y1 - y2).atan2(x1 - x2);
        let end = |turn: f64| (x2 + head * (back + turn).cos(), y2 + head * (back + turn).sin());
        let (a, b) = (end(0.5), end(-0.5));
        return Ok(format!("M {x1} {y1} L {x2} {y2} L {} {} L {x2} {y2} L {} {}", a.0, a.1, b.0, b.1));
    }
    if let Some(list) = args.take("points").filter(|value| !value.is_number()) {
        return Ok(joined(&points(list)?, true));
    }
    let area = match (args.number("x")?, args.number("y")?, args.number("width")?, args.number("height")?) {
        (Some(x), Some(y), Some(width), Some(height)) => Area::new(x, y, width, height),
        _ => {
            let (cx, cy, r) = (args.number("cx")?, args.number("cy")?, args.number("radius")?);
            let (Some(cx), Some(cy), Some(r)) = (cx, cy, r) else {
                return Err(format!("A {kind} needs x, y, width and height, or cx, cy and radius"));
            };
            Area::new(cx - r, cy - r, r * 2.0, r * 2.0)
        }
    };
    let star = kind == "star";
    let sides = args.number("sides")?.unwrap_or(if star { 5.0 } else { 6.0 }).clamp(3.0, 200.0) as usize;
    let inner = if star { args.number("inner")?.unwrap_or(0.45).clamp(0.01, 1.0) } else { 1.0 };
    let count = if star { sides * 2 } else { sides };
    let (cx, cy) = area.centre();
    let corners: Vec<(f64, f64)> = (0..count)
        .map(|at| {
            let angle = std::f64::consts::TAU * at as f64 / count as f64 - std::f64::consts::FRAC_PI_2;
            let reach = if star && at % 2 == 1 { inner } else { 1.0 };
            (cx + area.width / 2.0 * reach * angle.cos(), cy + area.height / 2.0 * reach * angle.sin())
        })
        .collect();
    Ok(joined(&corners, true))
}

fn starting(kind: &str, args: &Args) -> Result<Shape> {
    let need = |keys: &[&str]| match keys.iter().find(|key| !args.map.contains_key(**key)) {
        Some(key) => Err(format!("{key} is missing")),
        None => Ok(()),
    };
    Ok(match kind {
        "rect" | "rrect" | "square" => {
            need(&["x", "y", "width", "height"])?;
            Shape::Rect {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 0.0,
                radius_x: 0.0,
                radius_y: 0.0,
            }
        }
        "ellipse" | "circle" => {
            if args.has(&["cx"]) {
                need(&["cx", "cy"])?;
                if !args.has(&["radius"]) {
                    need(&["radius_x", "radius_y"])?;
                }
            } else {
                need(&["x", "y", "width", "height"])?;
            }
            Shape::Ellipse {
                cx: 0.0,
                cy: 0.0,
                radius_x: 0.0,
                radius_y: 0.0,
            }
        }
        "line" => {
            need(&["x1", "y1", "x2", "y2"])?;
            Shape::Line {
                x1: 0.0,
                y1: 0.0,
                x2: 0.0,
                y2: 0.0,
            }
        }
        "path" => {
            need(&["d"])?;
            Shape::Path {
                d: String::new(),
                even_odd: false,
            }
        }
        "text" => {
            need(&["content", "x"])?;
            if !args.has(&["top"]) {
                need(&["y"])?;
            }
            Shape::Text(Text {
                content: String::new(),
                x: 0.0,
                y: 0.0,
                font_family: "sans-serif".into(),
                font_size: 24.0,
                font_weight: 400,
                italic: false,
                align: Align::Left,
                letter_spacing: 0.0,
                line_height: 1.2,
                width: None,
            })
        }
        "image" => {
            need(&["picture", "x", "y", "width", "height"])?;
            Shape::Image {
                picture: String::new(),
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 0.0,
                fit: Fit::Cover,
                radius: 0.0,
            }
        }
        _ => return Err(format!("\"{kind}\" is not a shape; use rect, ellipse, circle, line, polygon, star or arrow")),
    })
}

fn same_kind(shape: &Shape, kind: &str) -> bool {
    match shape {
        Shape::Rect { .. } => matches!(kind, "rect" | "rrect" | "square"),
        Shape::Ellipse { .. } => matches!(kind, "ellipse" | "circle"),
        Shape::Line { .. } => kind == "line",
        Shape::Path { .. } => kind == "path",
        Shape::Text(_) => kind == "text",
        Shape::Image { .. } => kind == "image",
        Shape::Group { .. } => false,
    }
}

struct Run<'a> {
    doc: &'a mut Doc,
    touched: Vec<String>,
    removed: Vec<String>,
    notes: Vec<String>,
}

impl Run<'_> {
    fn put(&mut self, kind: &str, mut args: Args) -> Result<()> {
        let id = match args.string("id")? {
            Some(id) if !id.trim().is_empty() => id,
            _ => auto_id(self.doc, if kind.is_empty() { "shape" } else { kind }),
        };
        good_id(&id)?;
        let mut kind = kind.to_owned();
        if matches!(kind.as_str(), "polygon" | "star" | "arrow") {
            if args.has(&["x", "cx", "x1", "points"]) || spot(self.doc, &id).is_none() {
                let d = outline(&kind, &mut args)?;
                args.map.insert("d".into(), Value::String(d));
            }
            if kind == "arrow" {
                for key in ["linecap", "linejoin"] {
                    args.map.entry(key).or_insert(json!("round"));
                }
                args.map.insert("fill".into(), json!("none"));
            }
            kind = "path".into();
        }
        let there = spot(self.doc, &id);
        let mut made = match &there {
            Some(_) => {
                let old = node(self.doc, &id)?.clone();
                if kind.is_empty() || same_kind(&old.shape, &kind) {
                    old
                } else {
                    Node {
                        shape: starting(&kind, &args)?,
                        transform: None,
                        ..old
                    }
                }
            }
            None if kind.is_empty() => return Err("shape is missing; use rect, ellipse, circle, line, polygon, star or arrow".into()),
            None => Node::new(&id, starting(&kind, &args)?),
        };
        update(&mut made, &mut args, &self.doc.styles, &mut self.notes)?;
        let group = args.string("group")?;
        let place = (args.string("page")?, args.string("layer")?);
        if there.is_some() {
            *node(self.doc, &id)? = made;
        } else {
            self.insert(made, group.as_deref(), (place.0.as_deref(), place.1.as_deref()))?;
        }
        self.touched.push(id);
        args.done()
    }

    fn insert(&mut self, made: Node, group: Option<&str>, place: (Option<&str>, Option<&str>)) -> Result<()> {
        match group {
            None => pick_layer(self.doc, place.0, place.1)?.nodes.push(made),
            Some(group) => match &mut node(self.doc, group)?.shape {
                Shape::Group { children, .. } => children.push(made),
                _ => return Err(format!("\"{group}\" is not a group")),
            },
        }
        Ok(())
    }

    fn areas(&mut self, ids: &[String]) -> Result<Vec<Area>> {
        ids.iter()
            .map(|id| area(node(self.doc, id)?).ok_or_else(|| format!("\"{id}\" is empty")))
            .collect()
    }

    fn shift(&mut self, id: &str, dx: f64, dy: f64) -> Result<()> {
        apply(node(self.doc, id)?, &geometry::shift(dx, dy));
        self.touched.push(id.into());
        Ok(())
    }

    fn one(&mut self, operation: &Value) -> Result<()> {
        let kind = operation.get("type").and_then(Value::as_str).unwrap_or_default().replace('_', "-");
        let mut args = Args::new(
            operation,
            matches!(kind.as_str(), "set-property" | "set-style" | "align" | "arrange" | "order" | "rename"),
        )?;
        match kind.as_str() {
            "put-shape" => {
                let shape = args.string("shape")?.unwrap_or_default();
                return self.put(&shape, args);
            }
            "put-path" => return self.put("path", args),
            "put-text" => return self.put("text", args),
            "put-image" => return self.put("image", args),
            "put-svg" => {
                let id = match args.string("id")? {
                    Some(id) if !id.trim().is_empty() => id,
                    _ => auto_id(self.doc, "svg"),
                };
                good_id(&id)?;
                let made = import::read(&args.need_string("svg")?, &id)?;
                self.notes.extend(made.notes);
                let mut group = Node::new(
                    &id,
                    Shape::Group {
                        children: made.nodes,
                        clip: false,
                    },
                );
                boxed(&mut group, &mut args)?;
                let inside = args.string("group")?;
                let place = (args.string("page")?, args.string("layer")?);
                match spot(self.doc, &id) {
                    Some(_) => *node(self.doc, &id)? = group,
                    None => self.insert(group, inside.as_deref(), (place.0.as_deref(), place.1.as_deref()))?,
                }
                self.touched.push(id);
            }
            "set" => {
                let ids = args.ids()?;
                let given = args.map.clone();
                for id in ids {
                    let mut one = Args {
                        map: given.clone(),
                        asked: BTreeSet::new(),
                    };
                    let mut made = node(self.doc, &id)?.clone();
                    update(&mut made, &mut one, &self.doc.styles, &mut self.notes)?;
                    one.done().map_err(|error| format!("{id}: {error}"))?;
                    *node(self.doc, &id)? = made;
                    self.touched.push(id);
                }
                return Ok(());
            }
            "set-property" => {
                let id = args.need_string("id")?;
                let property = args.need_string("property")?;
                let value = args.take("value").ok_or("value is missing")?;
                args.done()?;
                return self.one(&json!({"type": "set", "id": id, property: value}));
            }
            "delete" => {
                for id in args.ids()? {
                    // Someone else may have deleted it a moment ago; it is gone either way.
                    if spot(self.doc, &id).is_some() {
                        remove(self.doc, &id)?;
                    }
                    self.removed.push(id);
                }
            }
            "duplicate" => {
                let id = args.need_string("id")?;
                let new = match args.string("new_id")? {
                    Some(new) => new,
                    None => free_id(self.doc, &id),
                };
                good_id(&new)?;
                let mut copy = node(self.doc, &id)?.clone();
                fn again(node: &mut Node, new: &str, next: &mut usize) {
                    if let Shape::Group { children, .. } = &mut node.shape {
                        for child in children {
                            *next += 1;
                            child.id = format!("{new}-{next}");
                            again(child, new, next);
                        }
                    }
                }
                copy.id.clone_from(&new);
                again(&mut copy, &new, &mut 0);
                apply(
                    &mut copy,
                    &geometry::shift(args.number("dx")?.unwrap_or(20.0), args.number("dy")?.unwrap_or(20.0)),
                );
                let spot = seek(self.doc, &id)?;
                let next = at(&spot) + 1;
                siblings(self.doc, &spot).insert(next, copy);
                self.touched.push(new);
            }
            "rename" => {
                let (id, new) = (args.need_string("id")?, args.need_string("new_id")?);
                good_id(&new)?;
                node(self.doc, &id)?.id.clone_from(&new);
                self.removed.push(id);
                self.touched.push(new);
            }
            "order" => {
                let id = args.need_string("id")?;
                let spot = seek(self.doc, &id)?;
                let now = at(&spot);
                let to = args.string("to")?;
                let index = args.number("index")?;
                let (over, under) = (args.string("above")?, args.string("below")?);
                let list = siblings(self.doc, &spot);
                let node = list.remove(now);
                let beside = |other: &str| {
                    list.iter()
                        .position(|node| node.id == other)
                        .ok_or_else(|| format!("\"{other}\" is not beside \"{id}\" in the same layer or group"))
                };
                let next = match (to.as_deref(), index, &over, &under) {
                    (Some("front"), ..) => list.len(),
                    (Some("back"), ..) => 0,
                    (Some("forward"), ..) => now + 1,
                    (Some("backward"), ..) => now.saturating_sub(1),
                    (_, Some(index), ..) => index.max(0.0) as usize,
                    (_, _, Some(other), _) => beside(other)? + 1,
                    (_, _, _, Some(other)) => beside(other)?,
                    _ => return Err("order takes to (front, back, forward or backward), index, above or below".into()),
                };
                let next = next.min(list.len());
                list.insert(next, node);
                self.touched.push(id);
            }
            "move" => {
                let ids = args.ids()?;
                let (dx, dy) = (args.number("dx")?.unwrap_or(0.0), args.number("dy")?.unwrap_or(0.0));
                for id in ids {
                    self.shift(&id, dx, dy)?;
                }
            }
            "place" => {
                let id = args.need_string("id")?;
                let now = self.areas(std::slice::from_ref(&id))?[0];
                let (x, y) = (args.number("x")?.unwrap_or(now.x), args.number("y")?.unwrap_or(now.y));
                let ratio = |to: f64, from: f64| if from > 0.0 { to / from } else { 1.0 };
                let words = matches!(node(self.doc, &id)?.shape, Shape::Text(_));
                let (sx, sy) = match (args.number("width")?, args.number("height")?) {
                    (Some(w), Some(h)) if words => (ratio(w, now.width).min(ratio(h, now.height)), ratio(w, now.width).min(ratio(h, now.height))),
                    (Some(w), Some(h)) => (ratio(w, now.width), ratio(h, now.height)),
                    // One side alone keeps the shape's proportions.
                    (Some(w), None) => (ratio(w, now.width), ratio(w, now.width)),
                    (None, Some(h)) => (ratio(h, now.height), ratio(h, now.height)),
                    _ => (1.0, 1.0),
                };
                if sx <= 0.0 || sy <= 0.0 {
                    return Err("width and height must be above 0".into());
                }
                apply(node(self.doc, &id)?, &[sx, 0.0, 0.0, sy, x - now.x * sx, y - now.y * sy]);
                self.touched.push(id);
            }
            "rotate" | "flip" => {
                let ids = args.ids()?;
                let whole = Area::join(self.areas(&ids)?).ok_or("There is nothing to turn")?;
                let (x, y) = whole.centre();
                let m = if kind == "rotate" {
                    let degrees = match args.number("degrees")? {
                        Some(degrees) => degrees,
                        None => args.number("rotate")?.ok_or("degrees is missing")?,
                    };
                    turn(degrees, args.number("cx")?.unwrap_or(x), args.number("cy")?.unwrap_or(y))
                } else {
                    match args.string("direction")?.as_deref() {
                        None | Some("horizontal") => [-1.0, 0.0, 0.0, 1.0, 2.0 * x, 0.0],
                        Some("vertical") => [1.0, 0.0, 0.0, -1.0, 0.0, 2.0 * y],
                        _ => return Err("direction is horizontal or vertical".into()),
                    }
                };
                for id in ids {
                    apply(node(self.doc, &id)?, &m);
                    self.touched.push(id);
                }
            }
            "arrange" => self.arrange(&mut args)?,
            "align" => self.align(&mut args)?,
            "create-group" => {
                let id = match args.string("id")? {
                    Some(id) if !id.trim().is_empty() => id,
                    _ => auto_id(self.doc, "group"),
                };
                good_id(&id)?;
                if spot(self.doc, &id).is_some() {
                    return Err(format!("There is already an object \"{id}\""));
                }
                let ids = if args.has(&["ids"]) {
                    let own = args.map.remove("id");
                    let ids = args.ids()?;
                    if let Some(own) = own {
                        args.map.insert("id".into(), own);
                    }
                    ids
                } else {
                    vec![]
                };
                let clip = args.flag("clip")?.unwrap_or(false);
                let page = args.string("page")?;
                let layer = args.string("layer")?;
                let parent = args.string("group")?;
                let mut group = Node::new(&id, Shape::Group { children: vec![], clip });
                if ids.is_empty() {
                    self.insert(group, parent.as_deref(), (page.as_deref(), layer.as_deref()))?;
                } else {
                    // In the order they lie on the page, where the top one was.
                    let mut spots = ids
                        .iter()
                        .map(|id| seek(self.doc, id).map(|s| ((s.0, s.1, s.2.clone()), id.clone())))
                        .collect::<Result<Vec<_>>>()?;
                    spots.sort();
                    spots.dedup();
                    let home = &spots[spots.len() - 1].0;
                    if spots
                        .iter()
                        .any(|(s, _)| (s.0, s.1, &s.2[..s.2.len() - 1]) != (home.0, home.1, &home.2[..home.2.len() - 1]))
                    {
                        return Err("Those objects are not side by side in one layer or group; use reparent first".into());
                    }
                    let spot = Spot(home.0, home.1, home.2.clone());
                    let list = siblings(self.doc, &spot);
                    let next = at(&spot) + 1 - spots.len();
                    let mut children = vec![];
                    for (_, id) in &spots {
                        if let Some(at) = list.iter().position(|node| node.id == *id) {
                            children.push(list.remove(at));
                        }
                    }
                    if clip {
                        // The one named first does the cutting.
                        children.sort_by_key(|child| child.id != ids[0]);
                    }
                    group.shape = Shape::Group { children, clip };
                    list.insert(next.min(list.len()), group);
                }
                self.touched.push(id);
            }
            "ungroup" => {
                let id = args.need_string("id")?;
                let spot = seek(self.doc, &id)?;
                let next = at(&spot);
                let list = siblings(self.doc, &spot);
                let Shape::Group { .. } = &list[next].shape else {
                    return Err(format!("\"{id}\" is not a group"));
                };
                let group = list.remove(next);
                let m = group.transform;
                if let Shape::Group { children, .. } = group.shape {
                    for (offset, mut child) in children.into_iter().enumerate() {
                        if let Some(m) = &m {
                            apply(&mut child, m);
                        }
                        self.touched.push(child.id.clone());
                        list.insert(next + offset, child);
                    }
                }
                self.removed.push(id);
            }
            "reparent" => {
                let ids = args.ids()?;
                let group = match args.string("target_group")? {
                    Some(group) => Some(group),
                    None => args.string("group")?,
                };
                let target = args.string("target_layer")?;
                let layer = args.string("layer")?.or(target);
                let page = args.string("page")?;
                for id in ids {
                    let from = seek(self.doc, &id)?;
                    let mut m = above(self.doc, &from);
                    let mut moved = remove(self.doc, &id)?;
                    if let Some(group) = &group {
                        let to = spot(self.doc, group).ok_or_else(|| format!("There is no group \"{group}\" outside \"{id}\""))?;
                        let inside = above(self.doc, &to);
                        let own = node(self.doc, group)?.transform.unwrap_or(PLAIN);
                        let whole = geometry::after(&own, &inside);
                        m = geometry::after(&m, &undo(&whole).ok_or("That group is squashed flat")?);
                    }
                    // It stays where it was on the page.
                    if m != PLAIN {
                        apply(&mut moved, &m);
                    }
                    self.insert(moved, group.as_deref(), (page.as_deref(), layer.as_deref()))?;
                    self.touched.push(id);
                }
            }
            "set-style" => {
                let name = match args.string("name")? {
                    Some(name) => name,
                    None => args.need_string("id")?,
                };
                good_id(&name)?;
                let value = args.take("value").ok_or("value is missing: a colour or a gradient")?;
                let gone = value.is_null();
                let value = paint(value)?;
                if gone {
                    self.doc.styles.remove(&name);
                } else {
                    let kind = if matches!(value, Paint::Flat(_)) { "color" } else { "gradient" };
                    self.doc.styles.insert(
                        name.clone(),
                        Token {
                            kind: kind.into(),
                            value: value.clone(),
                        },
                    );
                }
                if self.doc.styles.len() > 200 {
                    return Err("A design has at most 200 styles".into());
                }
                for node in self.doc.pages.iter_mut().flat_map(|page| &mut page.layers).flat_map(|layer| &mut layer.nodes) {
                    follow(node, &name, (!gone).then_some(&value), &mut self.touched);
                }
            }
            "set-canvas" => {
                let page = args.string("page")?;
                let at = match &page {
                    None => 0,
                    Some(id) => self
                        .doc
                        .pages
                        .iter()
                        .position(|page| page.id == *id)
                        .ok_or_else(|| format!("There is no page \"{id}\""))?,
                };
                let canvas = &mut self.doc.pages[at].canvas;
                set(&mut args, "width", &mut canvas.width)?;
                set(&mut args, "height", &mut canvas.height)?;
                check_canvas(canvas.width, canvas.height)?;
                for key in ["background", "fill"] {
                    if let Some(value) = args.take(key) {
                        canvas.background = paint(value)?;
                        self.notes.push("The canvas background was changed".into());
                    }
                }
            }
            "add-page" => {
                let id = match args.string("id")? {
                    Some(id) => id,
                    None => format!("page-{}", self.doc.pages.len() + 1),
                };
                good_id(&id)?;
                if self.doc.pages.iter().any(|page| page.id == id) {
                    return Err(format!("There is already a page \"{id}\""));
                }
                let first = &self.doc.pages[0].canvas;
                let mut page = Page::blank(&id, &args.string("name")?.unwrap_or_else(|| id.clone()), first.width, first.height);
                set(&mut args, "width", &mut page.canvas.width)?;
                set(&mut args, "height", &mut page.canvas.height)?;
                check_canvas(page.canvas.width, page.canvas.height)?;
                if let Some(value) = args.take("background") {
                    page.canvas.background = paint(value)?;
                }
                // Layer names are looked up through the whole design, so each page has its own.
                page.layers[0].id = args.string("layer")?.unwrap_or_else(|| format!("{id}-layer-1"));
                self.doc.pages.push(page);
            }
            "delete-page" => {
                let id = args.need_string("id")?;
                let before = self.doc.pages.len();
                if before == 1 {
                    return Err("A design keeps at least one page".into());
                }
                self.doc.pages.retain(|page| page.id != id);
                if self.doc.pages.len() == before {
                    return Err(format!("There is no page \"{id}\""));
                }
            }
            "add-layer" => {
                let id = match args.string("id")? {
                    Some(id) if !id.trim().is_empty() => id,
                    _ => {
                        let used = self
                            .doc
                            .pages
                            .iter()
                            .flat_map(|page| page.layers.iter().map(|layer| layer.id.as_str()))
                            .collect::<std::collections::HashSet<_>>();
                        (1..).map(|n| format!("layer-{n}")).find(|id| !used.contains(id.as_str())).unwrap_or_default()
                    }
                };
                good_id(&id)?;
                let page = args.string("page")?;
                let page = match &page {
                    None => &mut self.doc.pages[0],
                    Some(id) => self
                        .doc
                        .pages
                        .iter_mut()
                        .find(|page| page.id == *id)
                        .ok_or_else(|| format!("There is no page \"{id}\""))?,
                };
                if page.layers.iter().any(|layer| layer.id == id) {
                    return Err(format!("There is already a layer \"{id}\""));
                }
                page.layers.push(Layer::blank(&id, &args.string("name")?.unwrap_or_else(|| id.clone())));
            }
            _ => return Err(format!("\"{kind}\" is not an operation; use one of: {}", OPERATIONS.join(", "))),
        }
        args.done()
    }

    fn arrange(&mut self, args: &mut Args) -> Result<()> {
        let ids = args.ids()?;
        let areas = self.areas(&ids)?;
        let whole = Area::join(areas.iter().copied()).ok_or("There is nothing to arrange")?;
        let direction = args.string("direction")?.unwrap_or_else(|| "row".into());
        let align = args.string("align")?.unwrap_or_else(|| "start".into());
        let part = match align.as_str() {
            "start" | "top" | "left" => 0.0,
            "center" | "centre" | "middle" => 0.5,
            "end" | "bottom" | "right" => 1.0,
            _ => return Err("align is start, center or end".into()),
        };
        let gap = args.number("gap")?;
        let (x, y) = (args.number("x")?.unwrap_or(whole.x), args.number("y")?.unwrap_or(whole.y));
        let (width, height) = (args.number("width")?, args.number("height")?);
        let columns = match direction.as_str() {
            "row" => ids.len(),
            "column" => 1,
            "grid" => (args.number("columns")?.unwrap_or((ids.len() as f64).sqrt().ceil()).max(1.0) as usize).min(ids.len()),
            _ => return Err("direction is row, column or grid".into()),
        };
        let rows = ids.len().div_ceil(columns);
        let widest = |column: usize| areas.iter().skip(column).step_by(columns).map(|a| a.width).fold(0.0, f64::max);
        let tallest = |row: usize| areas.iter().skip(row * columns).take(columns).map(|a| a.height).fold(0.0, f64::max);
        let across: Vec<f64> = (0..columns).map(widest).collect();
        let down: Vec<f64> = (0..rows).map(tallest).collect();
        // Told how much room there is and no gap, the objects spread to fill it.
        let spread = |room: Option<f64>, sizes: &[f64]| match (gap, room) {
            (None, Some(room)) if sizes.len() > 1 => (room - sizes.iter().sum::<f64>()) / (sizes.len() - 1) as f64,
            _ => gap.unwrap_or(16.0),
        };
        let (gap_x, gap_y) = (spread(width, &across), spread(height, &down));
        for (at, (id, area)) in ids.iter().zip(&areas).enumerate() {
            let (column, row) = (at % columns, at / columns);
            let left = x + across[..column].iter().sum::<f64>() + gap_x * column as f64 + (across[column] - area.width) * part;
            let top = y + down[..row].iter().sum::<f64>() + gap_y * row as f64 + (down[row] - area.height) * part;
            self.shift(id, left - area.x, top - area.y)?;
        }
        Ok(())
    }

    fn align(&mut self, args: &mut Args) -> Result<()> {
        let ids = args.ids()?;
        let areas = self.areas(&ids)?;
        let margin = args.number("margin")?.unwrap_or(0.0);
        let to = args.string("to")?;
        let frame = match to.as_deref() {
            None if ids.len() == 1 => None,
            None | Some("selection") => Area::join(areas.iter().copied()),
            Some("canvas" | "page") => None,
            Some(other) => Some(self.areas(&[other.to_owned()])?[0]),
        };
        let frame = match frame {
            Some(frame) => frame,
            None => {
                let page = seek(self.doc, &ids[0])?.0;
                let canvas = &self.doc.pages[page].canvas;
                Area::new(0.0, 0.0, canvas.width, canvas.height)
            }
        }
        .grow(-margin);
        let part = |word: Option<String>, words: [&str; 3]| -> Result<Option<f64>> {
            let Some(word) = word else { return Ok(None) };
            match word.as_str() {
                "center" | "centre" | "middle" => Ok(Some(0.5)),
                word if word == words[0] => Ok(Some(0.0)),
                word if word == words[2] => Ok(Some(1.0)),
                _ => Err(format!("Use {}", words.join(", "))),
            }
        };
        let across = part(args.string("horizontal")?, ["left", "center", "right"])?;
        let down = part(args.string("vertical")?, ["top", "middle", "bottom"])?;
        if across.is_none() && down.is_none() {
            return Err("align takes horizontal (left, center, right), vertical (top, middle, bottom) or both".into());
        }
        for (id, area) in ids.iter().zip(&areas) {
            let dx = across.map_or(0.0, |part| frame.x + (frame.width - area.width) * part - area.x);
            let dy = down.map_or(0.0, |part| frame.y + (frame.height - area.height) * part - area.y);
            self.shift(id, dx, dy)?;
        }
        Ok(())
    }
}

/// Repaints everything that follows a style; without a value it keeps its colour and follows nothing.
fn follow(node: &mut Node, name: &str, value: Option<&Paint>, touched: &mut Vec<String>) {
    for held in [&mut node.style.fill, &mut node.style.stroke].into_iter().flatten() {
        if held.named.as_deref() == Some(name) {
            match value {
                Some(value) => held.fallback = value.clone(),
                None => held.named = None,
            }
            touched.push(node.id.clone());
        }
    }
    if let Shape::Group { children, .. } = &mut node.shape {
        children.iter_mut().for_each(|child| follow(child, name, value, touched));
    }
}

impl Doc {
    /// Applies operations in order, all or none.
    pub fn apply(&mut self, operations: &[Value], deadline: &Deadline) -> Result<Applied> {
        let mut next = self.clone();
        let mut run = Run {
            doc: &mut next,
            touched: vec![],
            removed: vec![],
            notes: vec![],
        };
        for (at, operation) in operations.iter().enumerate() {
            deadline.check()?;
            run.one(operation).map_err(|error| {
                let kind = operation["type"].as_str().unwrap_or("no type");
                format!("Operation {} ({kind}): {error}. Nothing was changed", at + 1)
            })?;
        }
        let Run {
            touched, removed, mut notes, ..
        } = run;
        next.check()?;
        let mut seen = std::collections::HashSet::new();
        let mut changed = vec![];
        for id in touched.into_iter().rev().filter(|id| seen.insert(id.clone())).take(200) {
            deadline.check()?;
            let Some(spot) = spot(&next, &id) else { continue };
            let up = above(&next, &spot);
            let canvas = &next.pages[spot.0].canvas;
            let (width, height) = (canvas.width, canvas.height);
            let Some(area) = area(node(&mut next, &id)?).map(|area| area.moved(&up)) else {
                continue;
            };
            if area.right() < 0.0 || area.bottom() < 0.0 || area.x > width || area.y > height {
                notes.push(format!("\"{id}\" is outside the canvas"));
            } else if area.x < -0.5 && area.right() < width || area.right() > width + 0.5 && area.x > 0.0 {
                let words = matches!(node(&mut next, &id)?.shape, Shape::Text(_));
                if words {
                    notes.push(format!("\"{id}\" runs off the side of the canvas"));
                }
            }
            let [x, y, width, height] = [area.x, area.y, area.width, area.height].map(|v| (v * 100.0).round() / 100.0);
            changed.push(Changed { id, x, y, width, height });
        }
        changed.reverse();
        notes.dedup();
        notes.truncate(20);
        next.revision = self.revision + 1;
        *self = next;
        Ok(Applied { changed, removed, notes })
    }
}
