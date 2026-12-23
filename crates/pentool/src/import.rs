//! An SVG as shapes that can be edited. It is read as untrusted text: no files, no links, no pictures inside it, and
//! nothing that multiplies itself.
use resvg::usvg::{self, roxmltree};

use crate::geometry::data;
use crate::model::{Gradient, Held, Node, Paint, Shape, Stop};
use crate::{Result, limits, scene};

const REFUSED: [&str; 8] = ["image", "marker", "pattern", "mask", "filter", "foreignObject", "script", "animate"];

pub struct Imported {
    pub nodes: Vec<Node>,
    pub notes: Vec<String>,
}

fn check(svg: &str) -> Result<()> {
    if svg.len() > limits::PATH * 2 {
        return Err("That SVG is too long".into());
    }
    if svg.contains("<!DOCTYPE") || svg.contains("<!ENTITY") {
        return Err("Leave the DOCTYPE out of the SVG".into());
    }
    let doc = roxmltree::Document::parse(svg).map_err(|error| format!("The SVG could not be read: {error}"))?;
    let mut size = 0;
    for element in doc.descendants().filter(roxmltree::Node::is_element) {
        let name = element.tag_name().name();
        if REFUSED.contains(&name) {
            return Err(format!("The SVG uses <{name}>, which cannot become shapes here; leave it out"));
        }
        // The library walks it by calling itself.
        if element.ancestors().take(64).count() == 64 {
            return Err("The SVG has groups too deep inside each other".into());
        }
        size += 1;
        if name == "use" {
            let link = element
                .attributes()
                .find(|a| a.name() == "href")
                .map_or("", |a| a.value())
                .trim_start_matches('#')
                .to_owned();
            if let Some(target) = doc.descendants().find(|node| node.attribute("id") == Some(&link)) {
                let inside = target.descendants().filter(roxmltree::Node::is_element);
                for inner in inside {
                    size += 1;
                    if inner.tag_name().name() == "use" {
                        return Err("The SVG has <use> inside <use>; write the shapes out".into());
                    }
                }
            }
        }
        if size > limits::NODES {
            return Err(format!("The SVG has more than {} elements", limits::NODES));
        }
    }
    Ok(())
}

pub fn read(svg: &str, id: &str) -> Result<Imported> {
    // `fill="currentColor"` and friends are fine; a missing namespace is the commonest slip and is harmless.
    let named;
    let svg = if svg.contains("http://www.w3.org/2000/svg") {
        svg
    } else {
        named = svg.replacen("<svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"", 1);
        &named
    };
    check(svg)?;
    let tree =
        usvg::Tree::from_str(svg, &scene::options([("sans-serif", svg)].into_iter(), None)).map_err(|error| format!("The SVG could not be read: {error}"))?;
    let mut out = Imported { nodes: vec![], notes: vec![] };
    let mut next = 0;
    out.nodes = children(tree.root(), id, &mut next, &mut out.notes);
    if out.nodes.is_empty() {
        return Err("The SVG has nothing in it to draw".into());
    }
    out.notes.dedup();
    Ok(out)
}

fn children(group: &usvg::Group, id: &str, next: &mut usize, notes: &mut Vec<String>) -> Vec<Node> {
    let mut nodes = vec![];
    for child in group.children() {
        match child {
            usvg::Node::Path(path) if path.is_visible() => nodes.extend(shape(path, id, next)),
            usvg::Node::Text(text) => {
                notes.push("Words in the SVG became outlines; use put-text for words that stay editable".into());
                nodes.extend(children(text.flattened(), id, next, notes));
            }
            usvg::Node::Group(inner) => {
                let mut inside = children(inner, id, next, notes);
                let clip = inner.clip_path().and_then(|clip| {
                    let [usvg::Node::Path(path)] = clip.root().children() else { return None };
                    let d = data(path.data(), inner.abs_transform().pre_concat(clip.transform()).pre_concat(path.abs_transform()))?;
                    Some(d)
                });
                if inner.clip_path().is_some() && clip.is_none() {
                    notes.push("A clip in the SVG was too involved to keep".into());
                }
                let opacity = f64::from(inner.opacity().get());
                let blend = (inner.blend_mode() != usvg::BlendMode::Normal).then(|| blend_name(inner.blend_mode()).to_owned());
                if inside.is_empty() {
                    continue;
                }
                if clip.is_none() && opacity == 1.0 && blend.is_none() {
                    nodes.append(&mut inside);
                    continue;
                }
                let clipped = clip.is_some();
                if let Some(d) = clip {
                    inside.insert(0, Node::new(&name(id, next), Shape::Path { d, even_odd: false }));
                }
                let mut node = Node::new(
                    &name(id, next),
                    Shape::Group {
                        children: inside,
                        clip: clipped,
                    },
                );
                (node.opacity, node.blend) = (opacity, blend);
                nodes.push(node);
            }
            _ => {}
        }
    }
    nodes
}

fn name(id: &str, next: &mut usize) -> String {
    *next += 1;
    format!("{id}-{next}")
}

fn shape(path: &usvg::Path, id: &str, next: &mut usize) -> Option<Node> {
    let m = path.abs_transform();
    let even_odd = path.fill().is_some_and(|fill| fill.rule() == usvg::FillRule::EvenOdd);
    let mut node = Node::new(
        &name(id, next),
        Shape::Path {
            d: data(path.data(), m)?,
            even_odd,
        },
    );
    node.style.fill = Some(Held::new(
        path.fill().map_or_else(Paint::none, |fill| paint(fill.paint(), fill.opacity().get())),
    ));
    if let Some(stroke) = path.stroke() {
        let scale = f64::from((m.sx * m.sy - m.kx * m.ky).abs().sqrt());
        node.style.stroke = Some(Held::new(paint(stroke.paint(), stroke.opacity().get())));
        node.style.stroke_width = Some(Held::new(f64::from(stroke.width().get()) * scale));
        let cap = match stroke.linecap() {
            usvg::LineCap::Butt => None,
            usvg::LineCap::Round => Some("round"),
            usvg::LineCap::Square => Some("square"),
        };
        let join = match stroke.linejoin() {
            usvg::LineJoin::Round => Some("round"),
            usvg::LineJoin::Bevel => Some("bevel"),
            _ => None,
        };
        node.style.stroke_linecap = cap.map(|v| Held::new(v.into()));
        node.style.stroke_linejoin = join.map(|v| Held::new(v.into()));
        node.style.dash = stroke.dasharray().unwrap_or_default().iter().map(|v| f64::from(*v) * scale).collect();
    }
    Some(node)
}

fn hex(colour: usvg::Color, opacity: f32) -> String {
    let solid = (opacity * 255.0).round() as u8;
    let end = if solid == 255 { String::new() } else { format!("{solid:02x}") };
    format!("#{:02x}{:02x}{:02x}{end}", colour.red, colour.green, colour.blue)
}

fn paint(paint: &usvg::Paint, opacity: f32) -> Paint {
    let stops = |list: &[usvg::Stop]| {
        list.iter()
            .take(limits::STOPS)
            .map(|stop| Stop {
                offset: f64::from(stop.offset().get()),
                color: hex(stop.color(), stop.opacity().get() * opacity),
            })
            .collect()
    };
    match paint {
        usvg::Paint::Color(colour) => Paint::Flat(hex(*colour, opacity)),
        // Kept as a gradient that runs the same way across the shape's own box.
        usvg::Paint::LinearGradient(gradient) => {
            let t = gradient.transform();
            let (dx, dy) = (gradient.x2() - gradient.x1(), gradient.y2() - gradient.y1());
            let (dx, dy) = (t.sx * dx + t.kx * dy, t.ky * dx + t.sy * dy);
            Paint::Gradient(Gradient::Linear {
                angle: f64::from(dx.atan2(-dy).to_degrees().rem_euclid(360.0).round()),
                stops: stops(gradient.stops()),
            })
        }
        usvg::Paint::RadialGradient(gradient) => Paint::Gradient(Gradient::Radial {
            cx: 0.5,
            cy: 0.5,
            radius: 0.5,
            stops: stops(gradient.stops()),
        }),
        usvg::Paint::Pattern(_) => Paint::Flat("#808080".into()),
    }
}

fn blend_name(mode: usvg::BlendMode) -> &'static str {
    use usvg::BlendMode as B;
    match mode {
        B::Normal => "normal",
        B::Multiply => "multiply",
        B::Screen => "screen",
        B::Overlay => "overlay",
        B::Darken => "darken",
        B::Lighten => "lighten",
        B::ColorDodge => "color-dodge",
        B::ColorBurn => "color-burn",
        B::HardLight => "hard-light",
        B::SoftLight => "soft-light",
        B::Difference => "difference",
        B::Exclusion => "exclusion",
        B::Hue => "hue",
        B::Saturation => "saturation",
        B::Color => "color",
        B::Luminosity => "luminosity",
    }
}
