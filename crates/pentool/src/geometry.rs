//! Boxes, moves and path data.
use resvg::tiny_skia::{Path, PathBuilder, Point, Transform};
use svgtypes::{SimplePathSegment, SimplifyingPathParser};

use crate::model::{Node, Shape};
use crate::{Result, text};

/// `[a, b, c, d, e, f]` as in SVG's `matrix()`.
pub type Matrix = [f64; 6];
pub const PLAIN: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// `first`, then `then`.
pub fn after(first: &Matrix, then: &Matrix) -> Matrix {
    let ([a, b, c, d, e, f], [g, h, i, j, k, l]) = (first, then);
    [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l]
}

pub fn point(m: &Matrix, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

pub fn shift(x: f64, y: f64) -> Matrix {
    [1.0, 0.0, 0.0, 1.0, x, y]
}

pub fn turn(degrees: f64, x: f64, y: f64) -> Matrix {
    let (sin, cos) = degrees.to_radians().sin_cos();
    [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y]
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Area {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self { x, y, width, height }
    }

    pub fn right(&self) -> f64 {
        self.x + self.width
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.height
    }

    pub fn centre(&self) -> (f64, f64) {
        (self.x + self.width / 2.0, self.y + self.height / 2.0)
    }

    pub fn grow(&self, by: f64) -> Self {
        Self::new(self.x - by, self.y - by, self.width + by * 2.0, self.height + by * 2.0)
    }

    pub fn around(points: impl IntoIterator<Item = (f64, f64)>) -> Option<Self> {
        let mut edges: Option<[f64; 4]> = None;
        for (x, y) in points {
            let [left, top, right, bottom] = edges.unwrap_or([x, y, x, y]);
            edges = Some([left.min(x), top.min(y), right.max(x), bottom.max(y)]);
        }
        edges.map(|[left, top, right, bottom]| Self::new(left, top, right - left, bottom - top))
    }

    pub fn join(areas: impl IntoIterator<Item = Area>) -> Option<Self> {
        Self::around(areas.into_iter().flat_map(|area| [(area.x, area.y), (area.right(), area.bottom())]))
    }

    pub fn moved(&self, m: &Matrix) -> Self {
        let corners = [(self.x, self.y), (self.right(), self.y), (self.x, self.bottom()), (self.right(), self.bottom())];
        Self::around(corners.map(|(x, y)| point(m, x, y))).unwrap_or(*self)
    }

    /// The move that takes this box onto another.
    pub fn onto(&self, to: &Area) -> Matrix {
        let part = |from: f64, to: f64| if from > 0.0 { to / from } else { 1.0 };
        let (sx, sy) = (part(self.width, to.width), part(self.height, to.height));
        [sx, 0.0, 0.0, sy, to.x - self.x * sx, to.y - self.y * sy]
    }
}

/// The node's own box, before its transform. `None` for an empty group.
pub fn local(node: &Node) -> Option<Area> {
    Some(match &node.shape {
        Shape::Rect { x, y, width, height, .. } | Shape::Image { x, y, width, height, .. } => Area::new(*x, *y, *width, *height),
        Shape::Ellipse { cx, cy, radius_x, radius_y } => Area::new(cx - radius_x, cy - radius_y, radius_x * 2.0, radius_y * 2.0),
        Shape::Line { x1, y1, x2, y2 } => Area::around([(*x1, *y1), (*x2, *y2)])?,
        Shape::Path { d, .. } => {
            let box_ = outline(d)?.compute_tight_bounds()?;
            let [x, y, width, height] = [box_.x(), box_.y(), box_.width(), box_.height()].map(f64::from);
            Area::new(x, y, width, height)
        }
        Shape::Text(text) => {
            let [x, y, width, height] = text::set(text).area;
            Area::new(x, y, width, height)
        }
        // What a clip hides does not count.
        Shape::Group { children, clip: true } => area(children.first()?)?,
        Shape::Group { children, .. } => Area::join(children.iter().filter(|child| child.visible).filter_map(area))?,
    })
}

/// The box a node covers in its parent, without its stroke.
pub fn area(node: &Node) -> Option<Area> {
    let area = local(node)?;
    let Some(m) = node.transform else { return Some(area) };
    let turned = m[1] != 0.0 || m[2] != 0.0;
    Some(match &node.shape {
        Shape::Ellipse { radius_x, radius_y, .. } if turned => {
            let (cx, cy) = area.centre();
            let (x, y) = point(&m, cx, cy);
            let (w, h) = ((m[0] * radius_x).hypot(m[2] * radius_y), (m[1] * radius_x).hypot(m[3] * radius_y));
            Area::new(x - w, y - h, w * 2.0, h * 2.0)
        }
        _ => area.moved(&m),
    })
}

/// Moves a node. Where the move keeps a shape what it is, its own numbers change, so it stays plain to edit; a turn,
/// a flip or a stretch the shape cannot hold becomes its `transform`.
pub fn apply(node: &mut Node, m: &Matrix) {
    let [sx, b, c, sy, dx, dy] = *m;
    let even = (sx - sy).abs() < 1e-9;
    let upright = b == 0.0 && c == 0.0 && sx > 0.0 && sy > 0.0;
    let stroked = node.stroke_width() > 0.0;
    let holds = match &node.shape {
        Shape::Text(_) => even,
        // An uneven stretch would need the outline thicker one way than the other; keep it even instead.
        Shape::Group { children, .. } => {
            even || children
                .iter()
                .all(|child| !matches!(child.shape, Shape::Text(_) | Shape::Group { .. }) && child.transform.is_none())
        }
        _ => true,
    };
    if node.transform.is_some() || !upright || !holds {
        node.transform = Some(after(&node.transform.unwrap_or(PLAIN), m));
        return;
    }
    let scale = (sx * sy).sqrt();
    if stroked
        && scale != 1.0
        && !matches!(node.shape, Shape::Group { .. })
        && even
        && let Some(width) = &mut node.style.stroke_width
    {
        width.fallback *= scale;
    }
    if scale != 1.0 {
        if let Some(shadow) = &mut node.shadow {
            (shadow.x, shadow.y, shadow.blur) = (shadow.x * sx, shadow.y * sy, shadow.blur * scale);
        }
        node.blur *= scale;
        node.style.dash.iter_mut().for_each(|dash| *dash *= scale);
    }
    match &mut node.shape {
        Shape::Rect {
            x,
            y,
            width,
            height,
            radius_x,
            radius_y,
        } => {
            (*x, *y, *width, *height) = (*x * sx + dx, *y * sy + dy, *width * sx, *height * sy);
            (*radius_x, *radius_y) = (*radius_x * scale, *radius_y * scale);
        }
        Shape::Image {
            x, y, width, height, radius, ..
        } => {
            (*x, *y, *width, *height) = (*x * sx + dx, *y * sy + dy, *width * sx, *height * sy);
            *radius *= scale;
        }
        Shape::Ellipse { cx, cy, radius_x, radius_y } => (*cx, *cy, *radius_x, *radius_y) = (*cx * sx + dx, *cy * sy + dy, *radius_x * sx, *radius_y * sy),
        Shape::Line { x1, y1, x2, y2 } => (*x1, *y1, *x2, *y2) = (*x1 * sx + dx, *y1 * sy + dy, *x2 * sx + dx, *y2 * sy + dy),
        Shape::Path { d, .. } => {
            if let Ok(moved) = path(d, m) {
                *d = moved;
            }
        }
        Shape::Text(text) => {
            (text.x, text.y) = (text.x * sx + dx, text.y * sy + dy);
            text.font_size *= sx;
            text.letter_spacing *= sx;
            text.width = text.width.map(|width| width * sx);
        }
        Shape::Group { children, .. } => children.iter_mut().for_each(|child| apply(child, m)),
    }
}

fn num(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

fn segments(d: &str) -> Result<Vec<SimplePathSegment>> {
    SimplifyingPathParser::from(d)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|error| format!("The path data could not be read: {error}"))
}

/// Any SVG path data as absolute M, L, C and Z, moved by `m`.
pub fn path(d: &str, m: &Matrix) -> Result<String> {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(d.len());
    let mut at = (0.0, 0.0);
    let mut start = at;
    for segment in segments(d)? {
        if !out.is_empty() {
            out.push(' ');
        }
        let p = |x: f64, y: f64| {
            let (x, y) = point(m, x, y);
            (num(x), num(y))
        };
        let _ = match segment {
            SimplePathSegment::MoveTo { x, y } => {
                (at, start) = ((x, y), (x, y));
                let (x, y) = p(x, y);
                write!(out, "M {x} {y}")
            }
            SimplePathSegment::LineTo { x, y } => {
                at = (x, y);
                let (x, y) = p(x, y);
                write!(out, "L {x} {y}")
            }
            SimplePathSegment::CurveTo { x1, y1, x2, y2, x, y } => {
                at = (x, y);
                let (a, b, c) = (p(x1, y1), p(x2, y2), p(x, y));
                write!(out, "C {} {} {} {} {} {}", a.0, a.1, b.0, b.1, c.0, c.1)
            }
            SimplePathSegment::Quadratic { x1, y1, x, y } => {
                let third = |from: f64, to: f64| from + (to - from) * 2.0 / 3.0;
                let (a, b, c) = (p(third(at.0, x1), third(at.1, y1)), p(third(x, x1), third(y, y1)), p(x, y));
                at = (x, y);
                write!(out, "C {} {} {} {} {} {}", a.0, a.1, b.0, b.1, c.0, c.1)
            }
            SimplePathSegment::ClosePath => {
                at = start;
                out.push('Z');
                Ok(())
            }
        };
    }
    if out.is_empty() { Err("The path is empty".into()) } else { Ok(out) }
}

pub fn outline(d: &str) -> Option<Path> {
    let mut path = PathBuilder::new();
    let mut at = (0.0, 0.0);
    let mut one = |x: f64, y: f64| {
        at = (x, y);
        (x as f32, y as f32)
    };
    for segment in segments(d).ok()? {
        match segment {
            SimplePathSegment::MoveTo { x, y } => {
                let p = one(x, y);
                path.move_to(p.0, p.1);
            }
            SimplePathSegment::LineTo { x, y } => {
                let p = one(x, y);
                path.line_to(p.0, p.1);
            }
            SimplePathSegment::CurveTo { x1, y1, x2, y2, x, y } => path.cubic_to(x1 as f32, y1 as f32, x2 as f32, y2 as f32, x as f32, y as f32),
            SimplePathSegment::Quadratic { x1, y1, x, y } => path.quad_to(x1 as f32, y1 as f32, x as f32, y as f32),
            SimplePathSegment::ClosePath => path.close(),
        }
    }
    path.finish()
}

/// A usvg path as path data, moved by `m`.
pub fn data(source: &Path, m: Transform) -> Option<String> {
    use resvg::tiny_skia::PathSegment as S;
    use std::fmt::Write as _;
    let moved = source.clone().transform(m)?;
    let mut out = String::new();
    let mut at = Point::zero();
    for segment in moved.segments() {
        let _ = match segment {
            S::MoveTo(p) => {
                at = p;
                write!(out, "M {} {} ", p.x, p.y)
            }
            S::LineTo(p) => {
                at = p;
                write!(out, "L {} {} ", p.x, p.y)
            }
            S::QuadTo(q, p) => {
                let from = at;
                at = p;
                let third = |a: f32, b: f32| a + (b - a) * 2.0 / 3.0;
                write!(
                    out,
                    "C {} {} {} {} {} {} ",
                    third(from.x, q.x),
                    third(from.y, q.y),
                    third(p.x, q.x),
                    third(p.y, q.y),
                    p.x,
                    p.y
                )
            }
            S::CubicTo(a, b, p) => {
                at = p;
                write!(out, "C {} {} {} {} {} {} ", a.x, a.y, b.x, b.y, p.x, p.y)
            }
            S::Close => {
                out.push_str("Z ");
                Ok(())
            }
        };
    }
    path(&out, &PLAIN).ok()
}
