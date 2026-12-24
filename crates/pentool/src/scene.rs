//! One page as one SVG scene. Every output (PNG, JPEG, WebP, SVG, PDF, the editor's parts) is drawn from this, so
//! they cannot disagree.
use std::fmt::Write as _;
use std::str::FromStr as _;
use std::sync::Arc;

use resvg::usvg;

use crate::geometry::{Area, local};
use crate::model::{Fit, Gradient, INK, Node, Page, Paint, Shape, Stop, Style};
use crate::{Pictures, Result, fonts, text};

pub fn escape(words: &str) -> String {
    let mut out = String::with_capacity(words.len());
    for c in words.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' => out.push_str("    "),
            // Not allowed in XML at all.
            c if c.is_control() || matches!(c, '\u{FFFE}' | '\u{FFFF}') => {}
            c => out.push(c),
        }
    }
    out
}

/// How usvg reads a scene: only fonts that are here and only pictures it was handed. It never opens a file or link.
pub fn options<'a, 'w>(words: impl Iterator<Item = (&'w str, &'w str)>, pictures: Option<&'a Pictures>) -> usvg::Options<'a> {
    usvg::Options {
        font_family: "sans-serif".into(),
        fontdb: fonts::for_words(words),
        font_resolver: fonts::resolver(),
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _| None),
            resolve_string: Box::new(move |name, _| kind(pictures?.get(name)?)),
        },
        ..usvg::Options::default()
    }
}

fn kind(bytes: &Arc<Vec<u8>>) -> Option<usvg::ImageKind> {
    match image::guess_format(bytes).ok()? {
        image::ImageFormat::Png => Some(usvg::ImageKind::PNG(bytes.clone())),
        image::ImageFormat::Jpeg => Some(usvg::ImageKind::JPEG(bytes.clone())),
        image::ImageFormat::WebP => Some(usvg::ImageKind::WEBP(bytes.clone())),
        _ => None,
    }
}

/// `#rrggbb` and how solid it is; `None` for no colour at all.
pub fn colour(value: &str) -> Result<Option<(String, f64)>> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("none") || value.eq_ignore_ascii_case("transparent") {
        return Ok(None);
    }
    let c = svgtypes::Color::from_str(value)
        .map_err(|_| format!("\"{value}\" is not a colour; use one like #ff2a6d, #ff2a6d80, rgba(255,42,109,0.5), hsl(340,100%,58%), a CSS name or none"))?;
    Ok(Some((
        format!("#{:02x}{:02x}{:02x}", c.red, c.green, c.blue),
        (f64::from(c.alpha) / 255.0 * 1000.0).round() / 1000.0,
    )))
}

pub struct Scene<'a> {
    pictures: &'a Pictures,
    defs: String,
    body: String,
    next: usize,
    words: Vec<(String, String)>,
    pub notes: Vec<String>,
}

impl<'a> Scene<'a> {
    pub fn new(pictures: &'a Pictures) -> Self {
        Self {
            pictures,
            defs: String::new(),
            body: String::new(),
            next: 0,
            words: vec![],
            notes: vec![],
        }
    }

    pub fn page(&mut self, page: &Page, background: bool) {
        if background {
            let area = Area::new(0.0, 0.0, page.canvas.width, page.canvas.height);
            let fill = self.paint("fill", &page.canvas.background, &area);
            let _ = write!(self.body, "<rect width=\"{}\" height=\"{}\"{fill}/>", area.width, area.height);
        }
        for layer in page.layers.iter().filter(|layer| layer.visible) {
            if layer.opacity < 1.0 {
                let _ = write!(self.body, "<g opacity=\"{}\">", layer.opacity);
            }
            layer.nodes.iter().for_each(|node| self.node(node));
            if layer.opacity < 1.0 {
                self.body.push_str("</g>");
            }
        }
    }

    pub fn tree(&self, view: &Area) -> Result<usvg::Tree> {
        let svg = format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{w}\" height=\"{h}\" viewBox=\"{x} {y} {w} {h}\"><defs>{}</defs>{}</svg>",
            self.defs,
            self.body,
            x = view.x,
            y = view.y,
            w = view.width,
            h = view.height,
        );
        let options = options(self.words.iter().map(|(family, words)| (family.as_str(), words.as_str())), Some(self.pictures));
        usvg::Tree::from_str(&svg, &options).map_err(|error| format!("The design could not be drawn: {error}"))
    }

    fn define(&mut self) -> String {
        self.next += 1;
        format!("~{}", self.next)
    }

    pub fn node(&mut self, node: &Node) {
        if !node.visible {
            return;
        }
        let mut attributes = format!(" id=\"{}\"", escape(&node.id));
        if let Some(m) = &node.transform {
            let _ = write!(attributes, " transform=\"matrix({} {} {} {} {} {})\"", m[0], m[1], m[2], m[3], m[4], m[5]);
        }
        if node.opacity < 1.0 {
            let _ = write!(attributes, " opacity=\"{}\"", node.opacity);
        }
        if let Some(blend) = &node.blend {
            let _ = write!(attributes, " style=\"mix-blend-mode:{}\"", escape(blend));
        }
        if let Some(filter) = self.filter(node) {
            let _ = write!(attributes, " filter=\"url(#{filter})\"");
        }
        match &node.shape {
            Shape::Group { children, clip } => {
                let mut children = children.as_slice();
                if *clip && let Some((first, rest)) = children.split_first() {
                    children = rest;
                    let id = self.define();
                    let around = std::mem::take(&mut self.body);
                    let place = first.transform.map_or(String::new(), |m| {
                        format!(" transform=\"matrix({} {} {} {} {} {})\"", m[0], m[1], m[2], m[3], m[4], m[5])
                    });
                    self.draw(first, &place, true);
                    let cut = std::mem::replace(&mut self.body, around);
                    let _ = write!(self.defs, "<clipPath id=\"{id}\">{cut}</clipPath>");
                    let _ = write!(attributes, " clip-path=\"url(#{id})\"");
                }
                let _ = write!(self.body, "<g{attributes}>");
                children.iter().for_each(|child| self.node(child));
                self.body.push_str("</g>");
            }
            Shape::Text(_) | Shape::Image { .. } => {
                let _ = write!(self.body, "<g{attributes}>");
                self.draw(node, "", false);
                self.body.push_str("</g>");
            }
            _ => self.draw(node, &attributes, false),
        }
    }

    /// The bare shape. As a clip it needs no paint.
    fn draw(&mut self, node: &Node, attributes: &str, clip: bool) {
        let mut look = if clip { String::new() } else { self.style(node) };
        match &node.shape {
            Shape::Rect {
                x,
                y,
                width,
                height,
                radius_x,
                radius_y,
            } => {
                let _ = write!(
                    self.body,
                    "<rect{attributes} x=\"{x}\" y=\"{y}\" width=\"{width}\" height=\"{height}\" rx=\"{radius_x}\" ry=\"{radius_y}\"{look}/>"
                );
            }
            Shape::Ellipse { cx, cy, radius_x, radius_y } => {
                let _ = write!(
                    self.body,
                    "<ellipse{attributes} cx=\"{cx}\" cy=\"{cy}\" rx=\"{radius_x}\" ry=\"{radius_y}\"{look}/>"
                );
            }
            Shape::Line { x1, y1, x2, y2 } => {
                let _ = write!(self.body, "<line{attributes} x1=\"{x1}\" y1=\"{y1}\" x2=\"{x2}\" y2=\"{y2}\"{look}/>");
            }
            Shape::Path { d, even_odd } => {
                if *even_odd {
                    look.push_str(if clip { " clip-rule=\"evenodd\"" } else { " fill-rule=\"evenodd\"" });
                }
                let _ = write!(self.body, "<path{attributes} d=\"{}\"{look}/>", escape(d));
            }
            Shape::Text(words) => {
                let (x, anchor) = text::anchor(words);
                let font = text::attributes(words);
                for (at, line) in text::set(words).lines.iter().enumerate().filter(|(_, line)| !line.words.is_empty()) {
                    let y = words.y + at as f64 * words.font_size * words.line_height;
                    if line.runs.is_empty() {
                        let _ = write!(
                            self.body,
                            "<text{attributes} xml:space=\"preserve\" x=\"{x}\" y=\"{y}\" text-anchor=\"{anchor}\" {font}{look}>{}</text>",
                            escape(&line.words)
                        );
                        continue;
                    }
                    // Each run is placed from the left: SVG would centre it by itself, and not count moved letters.
                    let start = x - match anchor {
                        "middle" => line.width / 2.0,
                        "end" => line.width,
                        _ => 0.0,
                    };
                    let _ = write!(self.body, "<text{attributes} xml:space=\"preserve\" y=\"{y}\" {font}{look}>");
                    for run in &line.runs {
                        let _ = write!(self.body, "<tspan x=\"{}\"", start + run.x);
                        if !run.moves.is_empty() {
                            let moves: Vec<String> = run.moves.iter().map(|by| format!("{by:.2}")).collect();
                            let _ = write!(self.body, " dx=\"{}\"", moves.join(" "));
                        }
                        let _ = write!(self.body, ">{}</tspan>", escape(&run.words));
                    }
                    self.body.push_str("</text>");
                }
                self.words.push((words.font_family.clone(), words.content.clone()));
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
                if !self.pictures.contains_key(picture) {
                    self.notes
                        .push(format!("The picture \"{picture}\" is not there, so \"{}\" is drawn as a grey box", node.id));
                    let _ = write!(
                        self.body,
                        "<rect x=\"{x}\" y=\"{y}\" width=\"{width}\" height=\"{height}\" rx=\"{radius}\" fill=\"#d4d4d8\"/>"
                    );
                    return;
                }
                let mut cut = String::new();
                if *radius > 0.0 {
                    let id = self.define();
                    let _ = write!(
                        self.defs,
                        "<clipPath id=\"{id}\"><rect x=\"{x}\" y=\"{y}\" width=\"{width}\" height=\"{height}\" rx=\"{radius}\"/></clipPath>"
                    );
                    cut = format!(" clip-path=\"url(#{id})\"");
                }
                let ratio = match fit {
                    Fit::Cover => "xMidYMid slice",
                    Fit::Contain => "xMidYMid meet",
                    Fit::Fill => "none",
                };
                let _ = write!(
                    self.body,
                    "<image x=\"{x}\" y=\"{y}\" width=\"{width}\" height=\"{height}\" preserveAspectRatio=\"{ratio}\"{cut} xlink:href=\"{}\"/>",
                    escape(picture)
                );
            }
            Shape::Group { .. } => {}
        }
    }

    fn style(&mut self, node: &Node) -> String {
        if matches!(node.shape, Shape::Group { .. } | Shape::Image { .. }) {
            return String::new();
        }
        let gradient = |held: &Option<crate::model::Held<Paint>>| matches!(held, Some(held) if matches!(held.fallback, Paint::Gradient(_)));
        // Only a gradient needs to know the shape's box, and measuring text costs the most.
        let area = if gradient(&node.style.fill) || gradient(&node.style.stroke) {
            local(node)
        } else {
            None
        }
        .unwrap_or(Area::new(0.0, 0.0, 1.0, 1.0));
        let fill = match (&node.style.fill, &node.shape) {
            (None, Shape::Text(_)) => Paint::Flat(INK.into()),
            (_, Shape::Line { .. }) => Paint::none(),
            _ => node.fill(),
        };
        let mut out = self.paint("fill", &fill, &area);
        let Style {
            stroke,
            stroke_linecap,
            stroke_linejoin,
            stroke_miterlimit,
            dash,
            ..
        } = &node.style;
        let width = node.stroke_width();
        if width > 0.0
            && let Some(stroke) = stroke
        {
            out.push_str(&self.paint("stroke", &stroke.fallback, &area));
            let _ = write!(out, " stroke-width=\"{width}\"");
            for (name, held) in [("stroke-linecap", stroke_linecap), ("stroke-linejoin", stroke_linejoin)] {
                if let Some(held) = held {
                    let _ = write!(out, " {name}=\"{}\"", escape(&held.fallback));
                }
            }
            if let Some(limit) = stroke_miterlimit {
                let _ = write!(out, " stroke-miterlimit=\"{}\"", limit.fallback.max(1.0));
            }
            if !dash.is_empty() {
                let list: Vec<String> = dash.iter().map(f64::to_string).collect();
                let _ = write!(out, " stroke-dasharray=\"{}\"", list.join(" "));
            }
        }
        out
    }

    fn paint(&mut self, name: &str, paint: &Paint, area: &Area) -> String {
        match paint {
            Paint::Flat(value) => match colour(value) {
                Ok(Some((hex, solid))) if solid < 1.0 => format!(" {name}=\"{hex}\" {name}-opacity=\"{solid}\""),
                Ok(Some((hex, _))) => format!(" {name}=\"{hex}\""),
                _ => format!(" {name}=\"none\""),
            },
            Paint::Gradient(gradient) => {
                let id = self.define();
                let (cx, cy) = area.centre();
                let stops = match gradient {
                    Gradient::Linear { angle, stops } => {
                        let (sin, cos) = angle.to_radians().sin_cos();
                        // As CSS draws it: the ends sit where the corners get exactly the first and last colour.
                        let half = (((area.width * sin).abs() + (area.height * cos).abs()) / 2.0).max(0.01);
                        let _ = write!(
                            self.defs,
                            "<linearGradient id=\"{id}\" gradientUnits=\"userSpaceOnUse\" x1=\"{:.3}\" y1=\"{:.3}\" x2=\"{:.3}\" y2=\"{:.3}\">",
                            cx - sin * half,
                            cy + cos * half,
                            cx + sin * half,
                            cy - cos * half
                        );
                        stops
                    }
                    Gradient::Radial { cx, cy, radius, stops } => {
                        let _ = write!(
                            self.defs,
                            "<radialGradient id=\"{id}\" gradientUnits=\"userSpaceOnUse\" cx=\"{:.3}\" cy=\"{:.3}\" r=\"{:.3}\">",
                            area.x + cx * area.width,
                            area.y + cy * area.height,
                            (radius * area.width.max(area.height)).max(0.01)
                        );
                        stops
                    }
                };
                for Stop { offset, color } in stops {
                    let (hex, solid) = colour(color).ok().flatten().unwrap_or(("#000000".into(), 0.0));
                    let _ = write!(self.defs, "<stop offset=\"{offset}\" stop-color=\"{hex}\" stop-opacity=\"{solid}\"/>");
                }
                self.defs.push_str(if matches!(gradient, Gradient::Linear { .. }) {
                    "</linearGradient>"
                } else {
                    "</radialGradient>"
                });
                format!(" {name}=\"url(#{id})\"")
            }
        }
    }

    /// A blur, then the shadow of the result, in one filter with a region that holds all of it.
    fn filter(&mut self, node: &Node) -> Option<String> {
        let shadow = node.shadow.as_ref().filter(|shadow| colour(&shadow.color).ok().flatten().is_some());
        if node.blur <= 0.0 && shadow.is_none() {
            return None;
        }
        let area = inked(node)?;
        let reach = area.grow(node.blur * 3.0 + 1.0);
        let reach = match shadow {
            None => reach,
            Some(shadow) => {
                let cast = Area::new(reach.x + shadow.x, reach.y + shadow.y, reach.width, reach.height).grow(shadow.blur * 1.5 + 1.0);
                Area::join([reach, cast]).unwrap_or(reach)
            }
        };
        let id = self.define();
        let _ = write!(
            self.defs,
            "<filter id=\"{id}\" filterUnits=\"userSpaceOnUse\" color-interpolation-filters=\"sRGB\" x=\"{:.2}\" y=\"{:.2}\" width=\"{:.2}\" height=\"{:.2}\">",
            reach.x, reach.y, reach.width, reach.height
        );
        if node.blur > 0.0 {
            let _ = write!(self.defs, "<feGaussianBlur stdDeviation=\"{}\"/>", node.blur);
        }
        if let Some(shadow) = shadow
            && let Ok(Some((hex, solid))) = colour(&shadow.color)
        {
            // As in CSS, a blur of 20 spreads the edge over 20 pixels.
            let _ = write!(
                self.defs,
                "<feDropShadow dx=\"{}\" dy=\"{}\" stdDeviation=\"{}\" flood-color=\"{hex}\" flood-opacity=\"{solid}\"/>",
                shadow.x,
                shadow.y,
                shadow.blur / 2.0
            );
        }
        self.defs.push_str("</filter>");
        Some(id)
    }
}

/// The node's own box with its strokes, and for a group, everything its children spill.
fn inked(node: &Node) -> Option<Area> {
    match &node.shape {
        Shape::Group { children, clip: false } => Area::join(children.iter().filter(|child| child.visible).filter_map(drawn)),
        Shape::Text(text) => local(node).map(|area| area.grow(node.stroke_width() + text.font_size * 0.4)),
        Shape::Path { .. } => local(node).map(|area| area.grow(node.stroke_width() * 2.0)),
        _ => local(node).map(|area| area.grow(node.stroke_width())),
    }
}

/// Everything a node paints, with its shadow and blur, in its parent's space.
pub fn drawn(node: &Node) -> Option<Area> {
    let mut area = inked(node)?.grow(node.blur * 3.0);
    if let Some(shadow) = &node.shadow {
        let cast = Area::new(area.x + shadow.x, area.y + shadow.y, area.width, area.height).grow(shadow.blur * 1.5);
        area = Area::join([area, cast])?;
    }
    Some(node.transform.map_or(area, |m| area.moved(&m)))
}
