//! The one document format (`"format": "pentool", "version": 4`): pages of layers of nodes.
use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Result, limits};

pub const VERSION: u32 = 4;
pub const INK: &str = "#111827";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Doc {
    pub format: String,
    pub version: u32,
    /// Goes up by one with every change, so everyone looking at a design can tell whether theirs is the latest.
    #[serde(default)]
    pub revision: u64,
    #[serde(default)]
    pub name: String,
    /// Named colours: a fill or stroke that names one follows it when it changes.
    #[serde(default)]
    pub styles: BTreeMap<String, Token>,
    pub pages: Vec<Page>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Token {
    #[serde(rename = "type")]
    pub kind: String,
    pub value: Paint,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Page {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub canvas: Canvas,
    pub layers: Vec<Layer>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Canvas {
    pub width: f64,
    pub height: f64,
    #[serde(default = "white")]
    pub background: Paint,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Layer {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "yes")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub opacity: f64,
    #[serde(default)]
    pub nodes: Vec<Node>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    #[serde(flatten)]
    pub shape: Shape,
    #[serde(default)]
    pub style: Style,
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    pub visible: bool,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub opacity: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Shadow>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub blur: f64,
    #[serde(default, skip_serializing_if = "is_plain")]
    pub transform: Option<[f64; 6]>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Shape {
    Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        radius_x: f64,
        #[serde(default)]
        radius_y: f64,
    },
    Ellipse {
        cx: f64,
        cy: f64,
        radius_x: f64,
        radius_y: f64,
    },
    Line {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
    },
    /// Absolute M, L, C and Z only.
    Path {
        d: String,
        #[serde(default, skip_serializing_if = "is_no")]
        even_odd: bool,
    },
    Text(Text),
    /// A picture the caller supplies by name when the design is drawn.
    Image {
        picture: String,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        fit: Fit,
        #[serde(default, skip_serializing_if = "is_zero")]
        radius: f64,
    },
    Group {
        #[serde(default)]
        children: Vec<Node>,
        /// The first child is not drawn: it cuts the others to its outline.
        #[serde(default, skip_serializing_if = "is_no")]
        clip: bool,
    },
}

/// `y` is the baseline of the first line, as in SVG. With a `width` the words wrap in a box that starts at `x`;
/// without one, `align` says which end of each line sits on `x`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Text {
    pub content: String,
    pub x: f64,
    pub y: f64,
    #[serde(default = "sans")]
    pub font_family: String,
    pub font_size: f64,
    #[serde(default = "regular", skip_serializing_if = "is_regular")]
    pub font_weight: u16,
    #[serde(default, skip_serializing_if = "is_no")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "Align::is_left")]
    pub align: Align,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub letter_spacing: f64,
    /// A multiple of the font size.
    #[serde(default = "line_height", skip_serializing_if = "is_line_height")]
    pub line_height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    #[serde(alias = "start")]
    Left,
    #[serde(alias = "middle")]
    Center,
    #[serde(alias = "end")]
    Right,
}

impl Align {
    fn is_left(&self) -> bool {
        *self == Self::Left
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    #[default]
    Cover,
    Contain,
    Fill,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Style {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<Held<Paint>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<Held<Paint>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_width: Option<Held<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_linecap: Option<Held<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_linejoin: Option<Held<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_miterlimit: Option<Held<f64>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dash: Vec<f64>,
}

/// A value, and the named style it follows, if any.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Held<T> {
    pub fallback: T,
    #[serde(rename = "ref", default, skip_serializing_if = "Option::is_none")]
    pub named: Option<String>,
}

impl<T> Held<T> {
    pub fn new(value: T) -> Self {
        Self { fallback: value, named: None }
    }
}

/// A CSS colour (or `none`), or a gradient.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Paint {
    Flat(String),
    Gradient(Gradient),
}

impl Paint {
    pub fn none() -> Self {
        Self::Flat("none".into())
    }

    pub fn is_none(&self) -> bool {
        matches!(self, Self::Flat(colour) if colour == "none")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Gradient {
    /// `angle` as in CSS: 0 points up, 90 to the right, 180 (the default) down.
    Linear {
        #[serde(default = "down")]
        angle: f64,
        stops: Vec<Stop>,
    },
    /// Centre and radius are fractions of the shape's box (the radius, of its longer side).
    Radial {
        #[serde(default = "half")]
        cx: f64,
        #[serde(default = "half")]
        cy: f64,
        #[serde(default = "half")]
        radius: f64,
        stops: Vec<Stop>,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stop {
    pub offset: f64,
    pub color: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Shadow {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub blur: f64,
    #[serde(default = "shade")]
    pub color: String,
}

fn yes() -> bool {
    true
}
fn is_yes(value: &bool) -> bool {
    *value
}
fn is_no(value: &bool) -> bool {
    !*value
}
fn one() -> f64 {
    1.0
}
fn is_one(value: &f64) -> bool {
    *value == 1.0
}
fn is_zero(value: &f64) -> bool {
    *value == 0.0
}
fn is_plain(value: &Option<[f64; 6]>) -> bool {
    value.is_none_or(|m| m == [1.0, 0.0, 0.0, 1.0, 0.0, 0.0])
}
fn half() -> f64 {
    0.5
}
fn down() -> f64 {
    180.0
}
fn white() -> Paint {
    Paint::Flat("#ffffff".into())
}
fn shade() -> String {
    "rgba(0,0,0,0.35)".into()
}
fn sans() -> String {
    "sans-serif".into()
}
fn regular() -> u16 {
    400
}
fn is_regular(value: &u16) -> bool {
    *value == 400
}
fn line_height() -> f64 {
    1.2
}
fn is_line_height(value: &f64) -> bool {
    *value == 1.2
}

impl Node {
    pub fn new(id: &str, shape: Shape) -> Self {
        Self {
            id: id.into(),
            shape,
            style: Style::default(),
            visible: true,
            opacity: 1.0,
            blend: None,
            shadow: None,
            blur: 0.0,
            transform: None,
        }
    }

    pub fn children(&self) -> &[Node] {
        match &self.shape {
            Shape::Group { children, .. } => children,
            _ => &[],
        }
    }

    pub fn fill(&self) -> Paint {
        self.style.fill.as_ref().map_or_else(Paint::none, |held| held.fallback.clone())
    }

    pub fn stroke_width(&self) -> f64 {
        match (&self.style.stroke, &self.style.stroke_width) {
            (Some(paint), Some(width)) if !paint.fallback.is_none() => width.fallback.max(0.0),
            _ => 0.0,
        }
    }

    pub fn walk<'a>(&'a self, visit: &mut dyn FnMut(&'a Node)) {
        visit(self);
        self.children().iter().for_each(|child| child.walk(visit));
    }
}

impl Page {
    pub fn blank(id: &str, name: &str, width: f64, height: f64) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            canvas: Canvas {
                width,
                height,
                background: white(),
            },
            layers: vec![Layer::blank("layer-1", "Layer 1")],
        }
    }

    pub fn walk<'a>(&'a self, visit: &mut dyn FnMut(&'a Node)) {
        self.layers.iter().flat_map(|layer| &layer.nodes).for_each(|node| node.walk(visit));
    }
}

impl Layer {
    pub fn blank(id: &str, name: &str) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            visible: true,
            locked: false,
            opacity: 1.0,
            nodes: vec![],
        }
    }
}

pub fn check_canvas(width: f64, height: f64) -> Result<()> {
    if (1.0..=limits::EDGE).contains(&width) && (1.0..=limits::EDGE).contains(&height) && width * height <= limits::PIXELS {
        Ok(())
    } else {
        Err(format!("The canvas is 1 to {} pixels each way", limits::EDGE))
    }
}

impl Doc {
    pub fn new(width: u32, height: u32) -> Result<Self> {
        let (width, height) = (f64::from(width), f64::from(height));
        check_canvas(width, height)?;
        Ok(Self {
            format: "pentool".into(),
            version: VERSION,
            revision: 0,
            name: "Untitled".into(),
            styles: BTreeMap::new(),
            pages: vec![Page::blank("page-1", "Page 1", width, height)],
        })
    }

    pub fn parse(source: &str) -> Result<Self> {
        let value: Value = serde_json::from_str(source).map_err(|error| format!("The design is not valid JSON: {error}"))?;
        if value["format"] != "pentool" || value["version"] != VERSION {
            return Err(format!("This is not a pentool design of version {VERSION}"));
        }
        if value["components"].as_array().is_some_and(|list| !list.is_empty()) {
            return Err("This design uses components, which pentool 1.0 does not have".into());
        }
        let doc: Self = serde_json::from_value(value).map_err(|error| format!("The design could not be read: {error}"))?;
        doc.check()?;
        Ok(doc)
    }

    /// Bounds everything a drawing costs. Run on every document read and after every change.
    pub(crate) fn check(&self) -> Result<()> {
        if self.pages.is_empty() || self.pages.len() > limits::PAGES {
            return Err(format!("A design has 1 to {} pages", limits::PAGES));
        }
        let (mut ids, mut count, mut effects) = (HashSet::new(), 0, 0);
        for page in &self.pages {
            check_canvas(page.canvas.width, page.canvas.height)?;
            if page.layers.is_empty() || page.layers.len() > limits::LAYERS {
                return Err(format!("A page has 1 to {} layers", limits::LAYERS));
            }
            for node in page.layers.iter().flat_map(|layer| &layer.nodes) {
                check_node(node, 1, &mut ids, &mut count, &mut effects)?;
            }
        }
        Ok(())
    }

    pub fn to_json(&self) -> String {
        let mut value = serde_json::to_value(self).unwrap_or_default();
        tidy(&mut value);
        value.to_string()
    }

    /// The picture objects of this design, those in groups too: each one's id and the picture it shows.
    pub fn photos(&self) -> Vec<(String, String)> {
        let mut found = vec![];
        for page in &self.pages {
            page.walk(&mut |node| {
                if let Shape::Image { picture, .. } = &node.shape {
                    found.push((node.id.clone(), picture.clone()));
                }
            });
        }
        found
    }

    /// The names of the pictures this design shows, for the caller to fetch.
    pub fn pictures(&self) -> Vec<String> {
        let mut names = vec![];
        for page in &self.pages {
            page.walk(&mut |node| {
                if let Shape::Image { picture, .. } = &node.shape
                    && !names.contains(picture)
                {
                    names.push(picture.clone());
                }
            });
        }
        names
    }
}

fn check_node<'a>(node: &'a Node, depth: usize, ids: &mut HashSet<&'a str>, count: &mut usize, effects: &mut usize) -> Result<()> {
    *count += 1;
    *effects += usize::from(node.shadow.is_some()) + usize::from(node.blur > 0.0) + usize::from(node.blend.is_some());
    if depth > limits::DEPTH {
        return Err(format!("Groups go at most {} deep", limits::DEPTH));
    }
    if *count > limits::NODES {
        return Err(format!("A design has at most {} objects", limits::NODES));
    }
    if *effects > limits::EFFECTS {
        return Err(format!("A design has at most {} shadows, blurs and blends", limits::EFFECTS));
    }
    if !ids.insert(&node.id) {
        return Err(format!("Two objects are called \"{}\"", node.id));
    }
    let far = |list: &[f64]| list.iter().any(|v| !v.is_finite() || v.abs() > limits::NUMBER);
    let bad = match &node.shape {
        Shape::Rect {
            x,
            y,
            width,
            height,
            radius_x,
            radius_y,
        } => far(&[*x, *y, *width, *height, *radius_x, *radius_y]) || *width < 0.0 || *height < 0.0,
        Shape::Ellipse { cx, cy, radius_x, radius_y } => far(&[*cx, *cy, *radius_x, *radius_y]) || *radius_x < 0.0 || *radius_y < 0.0,
        Shape::Line { x1, y1, x2, y2 } => far(&[*x1, *y1, *x2, *y2]),
        Shape::Path { d, .. } => d.len() > limits::PATH,
        Shape::Text(text) => {
            far(&[text.x, text.y, text.letter_spacing, text.width.unwrap_or(0.0)])
                || text.content.len() > limits::TEXT * 4
                || !(0.1..=4096.0).contains(&text.font_size)
                || !(0.1..=10.0).contains(&text.line_height)
        }
        Shape::Image { x, y, width, height, .. } => far(&[*x, *y, *width, *height]) || *width < 0.0 || *height < 0.0,
        Shape::Group { .. } => false,
    };
    if bad || far(&node.transform.unwrap_or_default()) || !(0.0..=limits::BLUR).contains(&node.blur) || !(0.0..=1.0).contains(&node.opacity) {
        return Err(format!("\"{}\" has a size or position out of range", node.id));
    }
    if let Some(shadow) = &node.shadow
        && (far(&[shadow.x, shadow.y]) || !(0.0..=limits::BLUR).contains(&shadow.blur))
    {
        return Err(format!("\"{}\" has a shadow out of range", node.id));
    }
    node.children().iter().try_for_each(|child| check_node(child, depth + 1, ids, count, effects))
}

/// Whole numbers without `.0`, and no more digits than a picture can show: smaller files that read well.
fn tidy(value: &mut Value) {
    match value {
        Value::Object(map) => map.values_mut().for_each(tidy),
        Value::Array(list) => list.iter_mut().for_each(tidy),
        Value::Number(number) => {
            if let Some(n) = number.as_f64().filter(|_| number.is_f64()) {
                let n = (n * 1e6).round() / 1e6;
                *value = if n.fract() == 0.0 { Value::from(n as i64) } else { Value::from(n) };
            }
        }
        _ => {}
    }
}
