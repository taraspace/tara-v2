//! Drawing a design: PNG, JPEG, WebP, SVG and PDF, and the single parts the web editor lays on its own canvas.
use std::sync::Arc;

use image::{DynamicImage, ExtendedColorType, ImageEncoder as _, RgbaImage};
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg;
use serde::Serialize;

use crate::geometry::Area;
use crate::model::{Doc, Fit, Node, Page, Paint, Shape};
use crate::scene::{Scene, drawn};
use crate::{Deadline, Pictures, Result, limits, photo};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Png,
    Jpeg,
    Webp,
    Svg,
    Pdf,
}

impl Format {
    pub fn named(name: &str) -> Result<Self> {
        Ok(match name.to_ascii_lowercase().as_str() {
            "png" => Self::Png,
            "jpg" | "jpeg" => Self::Jpeg,
            "webp" => Self::Webp,
            "svg" => Self::Svg,
            "pdf" => Self::Pdf,
            _ => return Err(format!("\"{name}\" is not a format; use png, jpg, webp, svg or pdf")),
        })
    }

    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Svg => "image/svg+xml",
            Self::Pdf => "application/pdf",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Options {
    pub format: Format,
    /// A page's id. Without one, a PDF holds every page and the rest show the first.
    pub page: Option<String>,
    /// The longest side of a picture, in pixels; without it, the canvas as it is.
    pub edge: Option<u32>,
    /// Leaves the background out (PNG, WebP and SVG).
    pub transparent: bool,
    /// For JPEG, 1 to 100.
    pub quality: u8,
}

impl Options {
    pub fn new(format: Format) -> Self {
        Self {
            format,
            page: None,
            edge: None,
            transparent: false,
            quality: 90,
        }
    }
}

pub struct Drawn {
    pub bytes: Vec<u8>,
    /// Pixels for a picture, canvas units for SVG and PDF.
    pub width: u32,
    pub height: u32,
    pub notes: Vec<String>,
}

/// One object as a picture of its own: where it goes on the canvas and what to draw there.
#[derive(Debug, Serialize)]
pub struct Part {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The object itself, `[x, y, width, height]`, without the room its line and shadow take: what a hand grabs.
    #[serde(rename = "box")]
    pub frame: [f64; 4],
    pub svg: String,
}

/// Buffers drawn at once: each group that fades, clips, blurs or blends needs one the size of the picture.
const MEMORY: f64 = 768.0 * 1024.0 * 1024.0;

impl Doc {
    pub(crate) fn page(&self, id: Option<&str>) -> Result<&Page> {
        match id {
            None => self.pages.first().ok_or_else(|| "The design has no pages".into()),
            Some(id) => self.pages.iter().find(|page| page.id == id).ok_or_else(|| {
                let have: Vec<&str> = self.pages.iter().map(|page| page.id.as_str()).collect();
                format!("There is no page \"{id}\"; there is: {}", have.join(", "))
            }),
        }
    }

    pub fn draw(&self, options: &Options, pictures: &Pictures, deadline: &Deadline) -> Result<Drawn> {
        if options.format == Format::Pdf {
            return self.pdf(options, pictures, deadline);
        }
        let page = self.page(options.page.as_deref())?;
        let canvas = &page.canvas;
        let longest = canvas.width.max(canvas.height);
        let scale = match (options.format, options.edge) {
            (Format::Svg, _) | (_, None) => 1.0,
            (_, Some(edge)) => f64::from(edge).clamp(1.0, limits::EDGE) / longest,
        };
        let (width, height) = ((canvas.width * scale).round().max(1.0), (canvas.height * scale).round().max(1.0));
        let pictures = ready(
            page.layers.iter().flat_map(|layer| &layer.nodes),
            pictures,
            if options.format == Format::Svg { 2.0 } else { scale },
            deadline,
        )?;
        deadline.check()?;
        let mut scene = Scene::new(&pictures);
        scene.page(page, !(options.transparent && options.format != Format::Jpeg));
        let tree = scene.tree(&Area::new(0.0, 0.0, canvas.width, canvas.height))?;
        deadline.check()?;
        let notes = std::mem::take(&mut scene.notes);
        let done = |bytes| Drawn {
            bytes,
            width: width as u32,
            height: height as u32,
            notes,
        };
        if options.format == Format::Svg {
            return Ok(done(tree.to_string(&small()).into_bytes()));
        }
        if width * height > limits::PIXELS {
            return Err("That picture is too large; ask for a smaller one".into());
        }
        let deep = page
            .layers
            .iter()
            .map(|layer| usize::from(layer.opacity < 1.0) + layer.nodes.iter().map(buffers).max().unwrap_or(0))
            .max()
            .unwrap_or(0);
        if width * height * 4.0 * (deep + 2) as f64 > MEMORY {
            return Err("There are too many effects inside each other to draw at this size; ask for a smaller picture".into());
        }
        let mut pixels = Pixmap::new(width as u32, height as u32).ok_or("That picture is too large")?;
        if options.format == Format::Jpeg {
            pixels.fill(resvg::tiny_skia::Color::WHITE);
        }
        resvg::render(
            &tree,
            Transform::from_scale((width / canvas.width) as f32, (height / canvas.height) as f32),
            &mut pixels.as_mut(),
        );
        deadline.check()?;
        // A page with a solid background has no see-through pixels, and is smaller and quicker without the channel.
        let solid = options.format == Format::Jpeg || !options.transparent && matches!(&page.canvas.background, Paint::Flat(value) if solid(value));
        let bytes = encode(unmultiplied(pixels), options.format, options.quality, solid)?;
        Ok(done(bytes))
    }

    fn pdf(&self, options: &Options, pictures: &Pictures, deadline: &Deadline) -> Result<Drawn> {
        use pdf_writer::{Content, Finish as _, Name, Pdf, Rect, Ref, TextStr};
        /// CSS pixels are 96 to the inch, PDF points 72.
        const POINT: f32 = 0.75;
        let pages: Vec<&Page> = match &options.page {
            Some(id) => vec![self.page(Some(id))?],
            None => self.pages.iter().collect(),
        };
        let mut notes = vec![];
        let mut next = Ref::new(1);
        let mut pdf = Pdf::new();
        let (catalog, tree_ref) = (next.bump(), next.bump());
        let page_refs: Vec<Ref> = pages.iter().map(|_| next.bump()).collect();
        pdf.catalog(catalog).pages(tree_ref);
        pdf.pages(tree_ref).count(page_refs.len() as i32).kids(page_refs.iter().copied());
        for (page, page_ref) in pages.iter().zip(&page_refs) {
            deadline.check()?;
            let pictures = ready(page.layers.iter().flat_map(|layer| &layer.nodes), pictures, 2.0, deadline)?;
            let mut scene = Scene::new(&pictures);
            scene.page(page, true);
            let (width, height) = (page.canvas.width as f32, page.canvas.height as f32);
            let tree = scene.tree(&Area::new(0.0, 0.0, page.canvas.width, page.canvas.height))?;
            notes.append(&mut scene.notes);
            // Shadows and blurs become pictures inside the PDF; keep those sharp, but within bounds.
            let sharp = (4096.0 / width.max(height)).clamp(1.0, 3.0);
            let (chunk, art) = svg2pdf::to_chunk(
                &tree,
                svg2pdf::ConversionOptions {
                    raster_scale: sharp,
                    ..Default::default()
                },
            )
            .map_err(|error| format!("The PDF could not be made: {error}"))?;
            let mut moved = std::collections::HashMap::new();
            let chunk = chunk.renumber(|old| *moved.entry(old).or_insert_with(|| next.bump()));
            let art = moved.get(&art).copied().unwrap_or(art);
            pdf.extend(&chunk);
            let content_ref = next.bump();
            let (w, h) = (width * POINT, height * POINT);
            let mut content = Content::new();
            // The art is one unit square that is stretched to the page.
            content.transform([w, 0.0, 0.0, h, 0.0, 0.0]);
            content.x_object(Name(b"Art"));
            pdf.stream(content_ref, &content.finish());
            let mut leaf = pdf.page(*page_ref);
            leaf.parent(tree_ref).media_box(Rect::new(0.0, 0.0, w, h)).contents(content_ref);
            leaf.resources().x_objects().pair(Name(b"Art"), art);
            leaf.finish();
        }
        let info = next.bump();
        pdf.document_info(info).title(TextStr(&self.name)).producer(TextStr("Tara"));
        Ok(Drawn {
            bytes: pdf.finish(),
            width: pages[0].canvas.width as u32,
            height: pages[0].canvas.height as u32,
            notes,
        })
    }

    /// The page's background alone as an SVG, unless it is one solid `#rrggbb`, which the editor paints itself.
    pub fn ground(&self, page: Option<&str>) -> Result<Option<String>> {
        let page = self.page(page)?;
        if matches!(&page.canvas.background, Paint::Flat(value) if value.len() == 7 && value.starts_with('#')) {
            return Ok(None);
        }
        let none = Pictures::new();
        let mut scene = Scene::new(&none);
        let bare = Page {
            layers: vec![],
            ..page.clone()
        };
        scene.page(&bare, true);
        Ok(Some(
            scene.tree(&Area::new(0.0, 0.0, page.canvas.width, page.canvas.height))?.to_string(&small()),
        ))
    }

    /// The top objects a plain canvas cannot draw the same way (gradients, shadows, groups, wrapped words, pictures).
    pub fn parts(&self, page: Option<&str>, pictures: &Pictures, deadline: &Deadline) -> Result<Vec<Part>> {
        let page = self.page(page)?;
        let mut parts = vec![];
        for node in page
            .layers
            .iter()
            .filter(|layer| layer.visible)
            .flat_map(|layer| &layer.nodes)
            .filter(|node| node.visible && !plain(node))
        {
            deadline.check()?;
            let Some(area) = drawn(node) else { continue };
            let own = crate::geometry::area(node).unwrap_or(area);
            let (x, y) = (area.x.floor() - 1.0, area.y.floor() - 1.0);
            let area = Area::new(x, y, (area.right() + 1.0).ceil() - x, (area.bottom() + 1.0).ceil() - y);
            let pictures = ready(std::iter::once(node), pictures, 1.0, deadline)?;
            let mut scene = Scene::new(&pictures);
            scene.node(node);
            let svg = scene.tree(&area)?.to_string(&small());
            parts.push(Part {
                id: node.id.clone(),
                x: area.x,
                y: area.y,
                width: area.width,
                height: area.height,
                frame: [own.x, own.y, own.width, own.height],
                svg,
            });
        }
        Ok(parts)
    }
}

/// SVG without spaces for people, and with a thousandth of a pixel: finer cannot be seen, and is most of the file.
fn small() -> usvg::WriteOptions {
    usvg::WriteOptions {
        indent: usvg::Indent::None,
        coordinates_precision: 3,
        ..Default::default()
    }
}

/// Whether the web editor's own canvas draws this node exactly.
fn plain(node: &Node) -> bool {
    let flat = |paint: Option<&crate::model::Held<Paint>>| paint.is_none_or(|held| matches!(held.fallback, Paint::Flat(_)));
    let style = &node.style;
    let bare = node.opacity == 1.0
        && node.blend.is_none()
        && node.shadow.is_none()
        && node.blur == 0.0
        && node.transform.is_none()
        && flat(style.fill.as_ref())
        && flat(style.stroke.as_ref())
        && style.dash.is_empty();
    bare && match &node.shape {
        Shape::Rect { radius_x, radius_y, .. } => radius_x == radius_y,
        Shape::Ellipse { .. } | Shape::Line { .. } => true,
        // More than one piece is more than the editor's pen can hold.
        Shape::Path { d, even_odd } => !even_odd && d.matches('M').count() == 1,
        Shape::Text(_) | Shape::Image { .. } | Shape::Group { .. } => false,
    }
}

/// How many buffers a node needs inside each other.
fn buffers(node: &Node) -> usize {
    let own = node.opacity < 1.0 || node.blend.is_some() || matches!(node.shape, Shape::Group { clip: true, .. });
    usize::from(own) + 3 * usize::from(node.shadow.is_some() || node.blur > 0.0) + node.children().iter().map(buffers).max().unwrap_or(0)
}

/// The pictures these nodes show, upright and no larger than they will be seen, so a 40-megapixel photo in a small
/// frame costs what a small one does.
fn ready<'a>(nodes: impl Iterator<Item = &'a Node>, pictures: &Pictures, scale: f64, deadline: &Deadline) -> Result<Pictures> {
    let mut need: std::collections::HashMap<&str, f64> = std::collections::HashMap::new();
    for node in nodes {
        gather(node, scale, &mut need);
    }
    let mut out = Pictures::new();
    for (name, edge) in need {
        deadline.check()?;
        if let Some(bytes) = pictures.get(name) {
            let edge = edge.ceil().clamp(1.0, 4096.0) as u32;
            let made = photo::upright(bytes, edge).map_err(|error| format!("The picture \"{name}\" could not be read: {error}"))?;
            out.insert(name.to_owned(), made.map_or_else(|| bytes.clone(), Arc::new));
        }
    }
    Ok(out)
}

fn gather<'a>(node: &'a Node, scale: f64, need: &mut std::collections::HashMap<&'a str, f64>) {
    if !node.visible {
        return;
    }
    let scale = node.transform.map_or(scale, |m| scale * m[0].hypot(m[1]).max(m[2].hypot(m[3])));
    if let Shape::Image {
        picture, width, height, fit, ..
    } = &node.shape
    {
        // Cover shows a part of the picture, so the whole of it has to be larger than the frame.
        let spare = if *fit == Fit::Cover { 1.5 } else { 1.0 };
        let edge = width.max(*height) * scale * spare;
        need.entry(picture).and_modify(|have| *have = have.max(edge)).or_insert(edge);
    }
    node.children().iter().for_each(|child| gather(child, scale, need));
}

fn solid(value: &str) -> bool {
    matches!(crate::scene::colour(value), Ok(Some((_, alpha))) if alpha == 1.0)
}

pub fn unmultiplied(pixels: Pixmap) -> RgbaImage {
    let (width, height) = (pixels.width(), pixels.height());
    let mut bytes = pixels.take();
    for pixel in bytes.as_chunks_mut::<4>().0.iter_mut() {
        let alpha = u32::from(pixel[3]);
        if alpha != 0 && alpha != 255 {
            for value in &mut pixel[..3] {
                *value = ((u32::from(*value) * 255 + alpha / 2) / alpha).min(255) as u8;
            }
        }
    }
    RgbaImage::from_raw(width, height, bytes).unwrap_or_default()
}

pub fn encode(picture: RgbaImage, format: Format, quality: u8, solid: bool) -> Result<Vec<u8>> {
    use image::codecs::{jpeg::JpegEncoder, png, webp::WebPEncoder};
    let mut out = vec![];
    let (width, height) = picture.dimensions();
    let (bytes, colour) = if solid {
        (DynamicImage::ImageRgba8(picture).into_rgb8().into_raw(), ExtendedColorType::Rgb8)
    } else {
        (picture.into_raw(), ExtendedColorType::Rgba8)
    };
    match format {
        Format::Jpeg => JpegEncoder::new_with_quality(&mut out, quality.clamp(1, 100)).write_image(&bytes, width, height, colour),
        Format::Webp => WebPEncoder::new_lossless(&mut out).write_image(&bytes, width, height, colour),
        _ => png::PngEncoder::new_with_quality(&mut out, png::CompressionType::Fast, png::FilterType::Adaptive).write_image(&bytes, width, height, colour),
    }
    .map_err(|error| format!("The picture could not be written: {error}"))?;
    Ok(out)
}
