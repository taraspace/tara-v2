//! Fixed edits of one picture. The same steps on the same picture give the same bytes; no model is asked.
use std::{collections::HashMap, io::Cursor};

use image::{DynamicImage, ImageDecoder as _, ImageReader, Rgba, RgbaImage, imageops};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::export::{Format, encode, unmultiplied};
use crate::geometry::Area;
use crate::{Deadline, Result, limits, scene};

/// The steps' names, in the order a screen lists them.
pub const STEPS: [&str; 30] = [
    "crop",
    "rotate",
    "flip",
    "resize",
    "auto",
    "brightness",
    "exposure",
    "tone",
    "curves",
    "levels",
    "temperature",
    "hue",
    "vibrance",
    "color",
    "grayscale",
    "sepia",
    "invert",
    "blur",
    "sharpen",
    "vignette",
    "round",
    "text",
    "opacity",
    "denoise",
    "despeckle",
    "clarity",
    "tint",
    "stroke",
    "descratch",
    "clear",
];

fn full() -> f64 {
    255.0
}

fn even() -> f64 {
    1.0
}

fn denoise_radius() -> f64 {
    1.5
}

fn despeckle_threshold() -> f64 {
    30.0
}

fn clarity_radius() -> f64 {
    12.0
}

fn tint_amount() -> f64 {
    50.0
}

fn stroke_radius() -> f64 {
    0.04
}

fn stroke_feather() -> f64 {
    0.5
}

fn stroke_strength() -> f64 {
    1.0
}

/// Out of 100.
fn denoise_strength() -> f64 {
    50.0
}

fn descratch_threshold() -> f64 {
    18.0
}

fn descratch_radius() -> f64 {
    2.0
}

/// Out of 100: a scratch is taken away whole unless asked otherwise.
fn descratch_strength() -> f64 {
    100.0
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Step {
    /// Fractions of the picture as it is at that step.
    Crop {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
    /// Clockwise. Anything but a quarter turn leaves see-through corners.
    Rotate {
        degrees: f64,
    },
    Flip {
        direction: Direction,
    },
    /// One side alone keeps the proportions.
    Resize {
        width: Option<u32>,
        height: Option<u32>,
    },
    /// Stretches the tones to the full range.
    Auto,
    Brightness {
        #[serde(default)]
        brightness: f64,
        #[serde(default)]
        contrast: f64,
    },
    /// Camera stops, -3 to 3: one stop up is twice the light.
    Exposure {
        stops: f64,
    },
    /// Each -100 to 100 and only its own part of the range.
    Tone {
        #[serde(default)]
        highlights: f64,
        #[serde(default)]
        shadows: f64,
        #[serde(default)]
        whites: f64,
        #[serde(default)]
        blacks: f64,
    },
    /// A smooth line through 2 to 16 points `[in, out]`, 0 to 255.
    Curves {
        points: Vec<[f64; 2]>,
        #[serde(default)]
        channel: Channel,
    },
    /// `black` and `white` are 0 to 255, `gamma` 0.1 to 10.
    Levels {
        #[serde(default)]
        black: f64,
        #[serde(default = "full")]
        white: f64,
        #[serde(default = "even")]
        gamma: f64,
    },
    /// -100 (cool, green) to 100 (warm, magenta).
    Temperature {
        #[serde(default)]
        temperature: f64,
        #[serde(default)]
        tint: f64,
    },
    Hue {
        #[serde(default)]
        hue: f64,
        #[serde(default)]
        saturation: f64,
    },
    /// Saturation that is strongest on dull colours, so bright ones do not burn.
    Vibrance {
        vibrance: f64,
    },
    /// One range of colours alone: a bluer sky, a calmer red.
    Color {
        range: Range,
        #[serde(default)]
        hue: f64,
        #[serde(default)]
        saturation: f64,
        #[serde(default)]
        lightness: f64,
    },
    Grayscale,
    Sepia,
    Invert,
    Blur {
        radius: f64,
    },
    Sharpen {
        radius: f64,
        amount: f64,
    },
    Vignette {
        amount: f64,
    },
    /// Round corners, as a fraction of the shorter side (0.5 is a circle or a pill).
    Round {
        radius: f64,
    },
    Opacity {
        opacity: f64,
    },
    /// `x` and `y` are where the words' top left goes, in pixels of the picture as it is at that step.
    Text {
        content: String,
        x: f64,
        y: f64,
        size: f64,
        color: String,
    },
    /// Smooths noise and grain; `strength` is 0 to 100.
    Denoise {
        #[serde(default = "denoise_radius")]
        radius: f64,
        #[serde(default = "denoise_strength")]
        strength: f64,
    },
    /// Removes tiny dust spots by replacing outliers with the 3x3 median; `threshold` is 0 to 255.
    Despeckle {
        #[serde(default = "despeckle_threshold")]
        threshold: f64,
    },
    /// Local contrast (unsharp mask with a wide radius); `amount` is 0 to 100.
    Clarity {
        #[serde(default = "clarity_radius")]
        radius: f64,
        amount: f64,
    },
    /// Tints by luminance towards a colour, for sepia, duotone and hand tinting; `amount` is 0 to 100.
    Tint {
        color: String,
        #[serde(default = "tint_amount")]
        amount: f64,
    },
    /// A brush stroke: points and radius are fractions of the picture; `source` is for clone/heal.
    Stroke {
        tool: Brush,
        points: Vec<[f64; 2]>,
        #[serde(default = "stroke_radius")]
        radius: f64,
        #[serde(default = "stroke_feather")]
        feather: f64,
        #[serde(default = "even")]
        opacity: f64,
        #[serde(default = "stroke_strength")]
        strength: f64,
        #[serde(default)]
        source: Option<Source>,
        #[serde(default)]
        color: Option<String>,
    },
    /// Finds thin bright scratches/cracks above the local tone and inpaints them.
    Descratch {
        #[serde(default = "descratch_threshold")]
        threshold: f64,
        #[serde(default = "descratch_radius")]
        radius: f64,
        #[serde(default = "descratch_strength")]
        strength: f64,
    },
    /// Makes one patch of plain colour see-through: the pixels joined to the point (fractions of the picture) that are
    /// within `tolerance` (0 to 128) of its colour. For what a cut-out left behind, such as the gap in a handle.
    Clear {
        x: f64,
        y: f64,
        #[serde(default = "clear_tolerance")]
        tolerance: f64,
    },
}

fn clear_tolerance() -> f64 {
    24.0
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Brush {
    Clone,
    Heal,
    Patch,
    Inpaint,
    Smudge,
    Dodge,
    Burn,
    Blur,
    Sharpen,
    Saturate,
    Desaturate,
    Paint,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    #[serde(default)]
    pub dx: f64,
    #[serde(default)]
    pub dy: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Horizontal,
    Vertical,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    All,
    Red,
    Green,
    Blue,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Range {
    Red,
    Orange,
    Yellow,
    Green,
    Cyan,
    Blue,
    Purple,
    Magenta,
}

impl Range {
    /// Where the ranges sit on the colour wheel, in the order they are declared.
    const HUES: [f32; 8] = [0.0, 30.0, 60.0, 120.0, 180.0, 225.0, 270.0, 315.0];

    /// How much a hue belongs here: all of it near the middle, nothing at the next range's middle.
    fn holds(self, hue: f32) -> f32 {
        let at = self as usize;
        let away = (hue - Self::HUES[at] + 540.0).rem_euclid(360.0) - 180.0;
        let next = Self::HUES[(at + if away < 0.0 { 7 } else { 1 }) % 8];
        let gap = ((next - Self::HUES[at] + 540.0).rem_euclid(360.0) - 180.0).abs();
        smooth(2.0 * (1.0 - away.abs() / gap))
    }
}

fn smooth(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    v * v * (3.0 - 2.0 * v)
}

pub struct Edited {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum CompareLayout {
    SideBySide,
    Split,
    Difference,
}

pub struct Compared {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub metrics: Value,
}

fn look_of(picture: &RgbaImage) -> (f64, f64, f64, f64) {
    let pixels = picture.as_raw().as_chunks::<4>().0;
    let n = pixels.len().max(1) as f64;
    let mut sum = 0.0f64;
    let mut sum2 = 0.0f64;
    let mut bright = 0usize;
    for pixel in pixels {
        let light = f64::from(pixel[0]) * 0.213 + f64::from(pixel[1]) * 0.715 + f64::from(pixel[2]) * 0.072;
        sum += light;
        sum2 += light * light;
        if light > 230.0 {
            bright += 1;
        }
    }
    let mean = sum / n;
    let spread = (sum2 / n - mean * mean).max(0.0).sqrt();
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    let mut sharp = 0.0f64;
    let mut edges = 0usize;
    let at = |x: usize, y: usize| {
        let p = picture.get_pixel(x as u32, y as u32);
        f64::from(p[0]) * 0.213 + f64::from(p[1]) * 0.715 + f64::from(p[2]) * 0.072
    };
    if w >= 3 && h >= 3 {
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let lap = 4.0 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1);
                sharp += lap.abs();
                edges += 1;
            }
        }
    }
    (mean, spread, sharp / edges.max(1) as f64, bright as f64 / n * 100.0)
}

/// Makes a before/after comparison picture and measures both pictures. The result is a PNG.
pub fn compare(before: &[u8], after: &[u8], layout: CompareLayout, deadline: &Deadline) -> Result<Compared> {
    let mut before_img = open(before, 640)?;
    let mut after_open = open(after, 640)?;
    // A cut-out keeps its old colours under what is see-through, so it must be shown and counted as see-through.
    let (clear_b, clear_a) = (on_squares(&mut before_img), on_squares(&mut after_open));
    deadline.check()?;
    let (w, h) = before_img.dimensions();
    let after_img = if after_open.dimensions() == (w, h) {
        after_open
    } else {
        DynamicImage::ImageRgba8(after_open)
            .resize_exact(w, h, imageops::FilterType::CatmullRom)
            .into_rgba8()
    };
    let (mean_b, contrast_b, sharp_b, bright_b) = look_of(&before_img);
    let (mean_a, contrast_a, sharp_a, bright_a) = look_of(&after_img);
    let mut changed = 0usize;
    for (b, a) in before_img.as_raw().as_chunks::<4>().0.iter().zip(after_img.as_raw().as_chunks::<4>().0.iter()) {
        let diff = (0..3).map(|at| b[at].abs_diff(a[at])).max().unwrap_or(0);
        if diff > 12 {
            changed += 1;
        }
    }
    let total = (w as usize * h as usize).max(1);
    let (out_w, out_h, canvas) = match layout {
        CompareLayout::SideBySide => {
            let gap = 8u32;
            let mut canvas = RgbaImage::from_pixel(w * 2 + gap, h, Rgba([24, 24, 28, 255]));
            imageops::overlay(&mut canvas, &before_img, 0, 0);
            imageops::overlay(&mut canvas, &after_img, i64::from(w + gap), 0);
            (w * 2 + gap, h, canvas)
        }
        CompareLayout::Split => {
            let mut canvas = before_img.clone();
            let half = w / 2;
            for y in 0..h {
                for x in half..w {
                    canvas.put_pixel(x, y, *after_img.get_pixel(x, y));
                }
                canvas.put_pixel(half.min(w - 1), y, Rgba([255, 255, 255, 255]));
            }
            (w, h, canvas)
        }
        CompareLayout::Difference => {
            let mut canvas = RgbaImage::new(w, h);
            for (at, (b, a)) in before_img
                .as_raw()
                .as_chunks::<4>()
                .0
                .iter()
                .zip(after_img.as_raw().as_chunks::<4>().0.iter())
                .enumerate()
            {
                let x = (at % w as usize) as u32;
                let y = (at / w as usize) as u32;
                canvas.put_pixel(
                    x,
                    y,
                    Rgba([
                        b[0].abs_diff(a[0]).saturating_mul(2),
                        b[1].abs_diff(a[1]).saturating_mul(2),
                        b[2].abs_diff(a[2]).saturating_mul(2),
                        255,
                    ]),
                );
            }
            (w, h, canvas)
        }
    };
    deadline.check()?;
    let bytes = encode(canvas, Format::Png, 92, true)?;
    Ok(Compared {
        bytes,
        width: out_w,
        height: out_h,
        metrics: json!({
            "before": {"meanLuma": mean_b, "contrast": contrast_b, "sharpness": sharp_b, "brightShare": bright_b, "seeThroughPercent": clear_b},
            "after": {"meanLuma": mean_a, "contrast": contrast_a, "sharpness": sharp_a, "brightShare": bright_a, "seeThroughPercent": clear_a},
            "changedPercent": changed as f64 / total as f64 * 100.0,
        }),
    })
}

fn within(value: f64, low: f64, high: f64, what: &str) -> Result<()> {
    if value >= low && value <= high {
        Ok(())
    } else {
        Err(format!("{what} must be between {low} and {high}"))
    }
}

/// Checks the steps without a picture, so bad ones are refused before anything is fetched.
pub fn check(steps: &[Step]) -> Result<()> {
    if steps.is_empty() || steps.len() > limits::STEPS {
        return Err(format!("Send 1 to {} steps", limits::STEPS));
    }
    steps.iter().try_for_each(|step| match step {
        Step::Crop { x, y, width, height } => {
            within(*x, 0.0, 1.0, "crop x")?;
            within(*y, 0.0, 1.0, "crop y")?;
            within(*width, 0.001, 1.0, "crop width")?;
            within(*height, 0.001, 1.0, "crop height")?;
            if x + width > 1.0001 || y + height > 1.0001 {
                Err("The crop goes outside the picture".into())
            } else {
                Ok(())
            }
        }
        Step::Rotate { degrees } => within(*degrees, -360.0, 360.0, "degrees"),
        Step::Resize { width, height } => {
            if width.is_none() && height.is_none() {
                return Err("resize takes width, height or both".into());
            }
            [width, height]
                .into_iter()
                .flatten()
                .try_for_each(|side| within(f64::from(*side), 1.0, limits::EDGE, "resize"))
        }
        Step::Brightness { brightness, contrast } => {
            within(*brightness, -100.0, 100.0, "brightness")?;
            within(*contrast, -100.0, 100.0, "contrast")
        }
        Step::Exposure { stops } => within(*stops, -3.0, 3.0, "stops"),
        Step::Tone {
            highlights,
            shadows,
            whites,
            blacks,
        } => {
            within(*highlights, -100.0, 100.0, "highlights")?;
            within(*shadows, -100.0, 100.0, "shadows")?;
            within(*whites, -100.0, 100.0, "whites")?;
            within(*blacks, -100.0, 100.0, "blacks")
        }
        Step::Curves { points, .. } => {
            if !(2..=16).contains(&points.len()) {
                return Err("curves takes 2 to 16 points".into());
            }
            points.iter().flatten().try_for_each(|v| within(*v, 0.0, 255.0, "a curve point"))?;
            if points.windows(2).any(|pair| pair[1][0] < pair[0][0] + 1.0) {
                return Err("Curve points go from dark to light, at least 1 apart".into());
            }
            Ok(())
        }
        Step::Vibrance { vibrance } => within(*vibrance, -100.0, 100.0, "vibrance"),
        Step::Color {
            hue, saturation, lightness, ..
        } => {
            within(*hue, -180.0, 180.0, "hue")?;
            within(*saturation, -100.0, 100.0, "saturation")?;
            within(*lightness, -100.0, 100.0, "lightness")
        }
        Step::Levels { black, white, gamma } => {
            within(*black, 0.0, 254.0, "black")?;
            within(*white, black + 1.0, 255.0, "white")?;
            within(*gamma, 0.1, 10.0, "gamma")
        }
        Step::Temperature { temperature, tint } => {
            within(*temperature, -100.0, 100.0, "temperature")?;
            within(*tint, -100.0, 100.0, "tint")
        }
        Step::Hue { hue, saturation } => {
            within(*hue, -180.0, 180.0, "hue")?;
            within(*saturation, -100.0, 100.0, "saturation")
        }
        Step::Blur { radius } => within(*radius, 0.0, limits::BLUR, "blur radius"),
        Step::Sharpen { radius, amount } => {
            within(*radius, 0.0, 50.0, "sharpen radius")?;
            within(*amount, 0.0, 500.0, "sharpen amount")
        }
        Step::Vignette { amount } => within(*amount, 0.0, 100.0, "vignette"),
        Step::Round { radius } => within(*radius, 0.0, 0.5, "round"),
        Step::Opacity { opacity } => within(*opacity, 0.0, 1.0, "opacity"),
        Step::Text { content, x, y, size, color } => {
            let long = content.chars().count();
            if long == 0 || long > 500 || content.chars().any(|c| c.is_control() && c != '\n') {
                return Err("Text is 1 to 500 characters".into());
            }
            within(*x, -limits::EDGE, limits::EDGE, "text x")?;
            within(*y, -limits::EDGE, limits::EDGE, "text y")?;
            within(*size, 4.0, 2000.0, "text size")?;
            scene::colour(color).map(|_| ())
        }
        Step::Denoise { radius, strength } => {
            within(*radius, 0.1, 50.0, "denoise radius")?;
            within(*strength, 0.0, 100.0, "denoise strength")
        }
        Step::Despeckle { threshold } => within(*threshold, 0.0, 255.0, "despeckle threshold"),
        Step::Clarity { radius, amount } => {
            within(*radius, 0.1, 100.0, "clarity radius")?;
            within(*amount, 0.0, 100.0, "clarity amount")
        }
        Step::Tint { color, amount } => {
            within(*amount, 0.0, 100.0, "tint amount")?;
            rgb_colour(color).map(|_| ())
        }
        Step::Stroke {
            tool,
            points,
            radius,
            feather,
            opacity,
            strength,
            source,
            color,
        } => {
            if points.is_empty() || points.len() > 200 {
                return Err("A stroke takes 1 to 200 points".into());
            }
            for [x, y] in points {
                within(*x, 0.0, 1.0, "stroke x")?;
                within(*y, 0.0, 1.0, "stroke y")?;
            }
            within(*radius, 0.001, 0.5, "stroke radius")?;
            within(*feather, 0.0, 1.0, "stroke feather")?;
            within(*opacity, 0.0, 1.0, "stroke opacity")?;
            within(*strength, 0.0, 1.0, "stroke strength")?;
            if matches!(tool, Brush::Clone | Brush::Heal | Brush::Patch) {
                let Some(source) = source else {
                    return Err("clone, heal and patch need source {dx, dy} (fractions of the picture)".into());
                };
                within(source.dx, -1.0, 1.0, "source dx")?;
                within(source.dy, -1.0, 1.0, "source dy")?;
            }
            if *tool == Brush::Paint {
                let Some(color) = color else {
                    return Err("paint needs a color".into());
                };
                rgb_colour(color)?;
            } else if let Some(color) = color {
                rgb_colour(color)?;
            }
            Ok(())
        }
        Step::Descratch { threshold, radius, strength } => {
            within(*threshold, 4.0, 80.0, "descratch threshold")?;
            within(*radius, 0.5, 12.0, "descratch radius")?;
            within(*strength, 0.0, 100.0, "descratch strength")
        }
        Step::Clear { x, y, tolerance } => {
            within(*x, 0.0, 1.0, "clear x")?;
            within(*y, 0.0, 1.0, "clear y")?;
            within(*tolerance, 0.0, 128.0, "clear tolerance")
        }
        Step::Flip { .. } | Step::Auto | Step::Grayscale | Step::Sepia | Step::Invert => Ok(()),
    })
}

fn rgb_colour(color: &str) -> Result<[f32; 3]> {
    let (hex, _) = scene::colour(color)?.ok_or_else(|| format!("\"{color}\" is not a colour"))?;
    let at = |from: usize| u8::from_str_radix(&hex[from..from + 2], 16).map(f32::from).unwrap_or(0.0);
    Ok([at(1), at(3), at(5)])
}

fn decoder(bytes: &[u8]) -> Result<impl image::ImageDecoder + '_> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|error| error.to_string())?;
    let mut bounds = image::Limits::default();
    bounds.max_alloc = Some(limits::PHOTO_PIXELS * 8);
    reader.limits(bounds);
    let decoder = reader.into_decoder().map_err(|_| "It is not a PNG, JPEG or WebP picture that can be read")?;
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > limits::PHOTO_PIXELS {
        return Err(format!("The picture is too large; at most {} megapixels", limits::PHOTO_PIXELS / 1_000_000));
    }
    Ok(decoder)
}

/// Upright, as the camera meant it, and no larger than `edge`.
fn open(bytes: &[u8], edge: u32) -> Result<RgbaImage> {
    let mut decoder = decoder(bytes)?;
    let turn = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|error| format!("The picture could not be read: {error}"))?;
    if picture.width().max(picture.height()) > edge {
        picture = shrink(picture, edge);
    }
    picture.apply_orientation(turn);
    Ok(picture.into_rgba8())
}

fn shrink(picture: DynamicImage, edge: u32) -> DynamicImage {
    let scale = f64::from(edge) / f64::from(picture.width().max(picture.height()));
    let side = |v: u32| ((f64::from(v) * scale).round() as u32).max(1);
    let (width, height) = (side(picture.width()), side(picture.height()));
    // Averaging each block first makes a large step quick; the last part is done carefully.
    let picture = if scale < 0.4 {
        picture.thumbnail_exact(width * 2, height * 2)
    } else {
        picture
    };
    picture.resize_exact(width, height, imageops::FilterType::CatmullRom)
}

/// A picture ready to be laid in a design, or `None` when it already is.
pub(crate) fn upright(bytes: &[u8], edge: u32) -> Result<Option<Vec<u8>>> {
    let mut decoder = decoder(bytes)?;
    let (width, height) = decoder.dimensions();
    let turn = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    if turn == image::metadata::Orientation::NoTransforms && width.max(height) <= edge.saturating_mul(3) / 2 + 64 {
        return Ok(None);
    }
    let clear = decoder.color_type().has_alpha();
    drop(decoder);
    let picture = open(bytes, edge)?;
    encode(picture, if clear { Format::Png } else { Format::Jpeg }, 92, !clear).map(Some)
}

/// What a picture is, for choosing where it goes.
#[derive(Clone, Debug, PartialEq)]
pub struct Facts {
    pub width: u32,
    pub height: u32,
    /// Some of it really is see-through (a cut-out, a logo), not only able to be.
    pub see_through: bool,
    /// Its main colours, most used first, as `#rrggbb`. What is see-through is not counted.
    pub colors: Vec<String>,
}

pub fn describe(bytes: &[u8]) -> Result<Facts> {
    let shown = decoder(bytes)?;
    let (mut width, mut height) = shown.dimensions();
    drop(shown);
    let small = open(bytes, 160)?;
    // The camera may have been held sideways.
    if (width > height) != (small.width() > small.height()) && small.width() != small.height() {
        (width, height) = (height, width);
    }
    let clear = small.pixels().filter(|pixel| pixel[3] < 128).count();
    // Close shades together, each with how often it is there. A soft edge mixes with what is behind it, so only solid pixels count.
    let mut seen: HashMap<[u8; 3], HashMap<[u8; 3], u64>> = HashMap::new();
    let mut solid = 0;
    for pixel in small.pixels().filter(|pixel| pixel[3] >= 250) {
        let [red, green, blue, _] = pixel.0;
        *seen
            .entry([red >> 5, green >> 5, blue >> 5])
            .or_default()
            .entry([red, green, blue])
            .or_default() += 1;
        solid += 1;
    }
    let mut groups: Vec<(u64, [u64; 3])> = seen
        .into_values()
        .map(|shades| {
            let count: u64 = shades.values().sum();
            let (most, often) = shades
                .iter()
                .max_by_key(|(shade, often)| (**often, **shade))
                .map_or(([0; 3], 0), |(a, b)| (*a, *b));
            // A flat colour (a logo's) is given exactly; a photo's shades are averaged.
            let colour = if often * 2 >= count {
                most.map(u64::from)
            } else {
                [0, 1, 2].map(|part| shades.iter().map(|(shade, often)| u64::from(shade[part]) * often).sum::<u64>() / count)
            };
            (count, colour)
        })
        .collect();
    groups.sort_unstable_by(|a, b| b.cmp(a));
    let mut colors: Vec<[u64; 3]> = vec![];
    for (count, colour) in groups {
        // A stray speck is not one of its colours.
        if count * 100 < solid || colors.len() == 5 {
            break;
        }
        // One colour's shades are one colour here.
        if colors.iter().all(|one| one.iter().zip(colour).map(|(a, b)| a.abs_diff(b)).sum::<u64>() > 90) {
            colors.push(colour);
        }
    }
    Ok(Facts {
        width,
        height,
        see_through: clear * 100 > (small.width() * small.height()) as usize,
        colors: colors.iter().map(|[red, green, blue]| format!("#{red:02x}{green:02x}{blue:02x}")).collect(),
    })
}

/// A picture for a model to work on: upright, and no side over `edge`.
pub fn prepare(bytes: &[u8], edge: u32) -> Result<Vec<u8>> {
    let clear = decoder(bytes)?.color_type().has_alpha();
    let picture = open(bytes, edge)?;
    encode(picture, if clear { Format::Png } else { Format::Jpeg }, 92, !clear)
}

/// A small copy to look at, and how much of the picture is see-through (percent). What is see-through is shown as grey
/// squares: a viewer that ignores it would show the colours a cut-out still carries there, as if nothing had been cut.
pub fn preview(bytes: &[u8], edge: u32) -> Result<(Vec<u8>, u32)> {
    let mut picture = open(bytes, edge)?;
    let clear = on_squares(&mut picture);
    Ok((encode(picture, if clear > 0 { Format::Png } else { Format::Jpeg }, 92, true)?, clear))
}

fn on_squares(picture: &mut RgbaImage) -> u32 {
    let mut clear = 0u64;
    for (x, y, pixel) in picture.enumerate_pixels_mut() {
        let alpha = u32::from(pixel[3]);
        if alpha == 255 {
            continue;
        }
        clear += u64::from(alpha < 128);
        let under = if (x / 12 + y / 12) % 2 == 0 { 236 } else { 196 };
        for part in 0..3 {
            pixel[part] = ((u32::from(pixel[part]) * alpha + under * (255 - alpha)) / 255) as u8;
        }
        pixel[3] = 255;
    }
    (clear * 100).div_ceil(u64::from(picture.width()) * u64::from(picture.height())) as u32
}

/// A mask the size of a picture: white inside `area` (x, y, width, height, as fractions of the picture), black elsewhere.
pub fn mask(bytes: &[u8], area: [f64; 4]) -> Result<Vec<u8>> {
    let [x, y, width, height] = area;
    if area.iter().any(|part| !part.is_finite()) || width <= 0.0 || height <= 0.0 || x >= 1.0 || y >= 1.0 || x + width <= 0.0 || y + height <= 0.0 {
        return Err("area is x, y, width and height as fractions of the picture, 0 to 1".into());
    }
    let (wide, high) = decoder(bytes)?.dimensions();
    let inside = |at: u32, size: u32, from: f64, long: f64| {
        let part = (f64::from(at) + 0.5) / f64::from(size);
        part >= from && part <= from + long
    };
    let picture = RgbaImage::from_fn(wide, high, |px, py| {
        let on = inside(px, wide, x, width) && inside(py, high, y, height);
        image::Rgba(if on { [255; 4] } else { [0, 0, 0, 255] })
    });
    encode(picture, Format::Png, 100, true)
}

/// Applies the steps in order. A picture larger than `edge` is made smaller first.
pub fn edit(source: &[u8], steps: &[Step], edge: u32, format: Format, deadline: &Deadline) -> Result<Edited> {
    check(steps)?;
    if matches!(format, Format::Svg | Format::Pdf) {
        return Err("A photo is saved as png, jpg or webp".into());
    }
    let mut picture = open(source, edge)?;
    let mut at = 0;
    while at < steps.len() {
        deadline.check()?;
        // Colour steps next to each other are worked out together, so nothing is rounded in between.
        let run = steps[at..].iter().take_while(|step| tone(step, None).is_some()).count();
        if run > 0 {
            let tones: Vec<Tone> = steps[at..at + run].iter().filter_map(|step| tone(step, Some(&picture))).collect();
            recolour(&mut picture, &tones);
            at += run;
            continue;
        }
        picture = one(picture, &steps[at], edge)?;
        at += 1;
    }
    deadline.check()?;
    if format == Format::Jpeg {
        for pixel in picture.pixels_mut().filter(|pixel| pixel[3] < 255) {
            let alpha = u32::from(pixel[3]);
            for value in &mut pixel.0[..3] {
                *value = ((u32::from(*value) * alpha + 255 * (255 - alpha)) / 255) as u8;
            }
        }
    }
    let solid = format == Format::Jpeg || picture.as_raw().as_chunks::<4>().0.iter().all(|pixel| pixel[3] == 255);
    let (width, height) = picture.dimensions();
    Ok(Edited {
        bytes: encode(picture, format, 92, solid)?,
        width,
        height,
    })
}

enum Tone {
    /// One table for each of red, green and blue.
    Curve(Box<[[f32; 256]; 3]>),
    /// Each output colour from the three inputs.
    Mix([[f32; 3]; 3]),
    /// Anything else that needs only the pixel's own colour, 0 to 255.
    Each(Box<dyn Fn([f32; 3]) -> [f32; 3] + Sync>),
}

/// Lifts (or, below zero, deepens) the dark half and leaves the light half alone. Never folds the range over.
fn lift(v: f32, amount: f32) -> f32 {
    let power = if amount > 0.0 { 1.0 / 1.8 } else { 1.8 };
    v + amount.abs() * (1.0 - v).powi(2) * (v.powf(power) - v)
}

/// The value at `x` of a smooth line through the points that never overshoots them (monotone cubic).
fn through(points: &[[f64; 2]], x: f64) -> f64 {
    let last = points.len() - 1;
    if x <= points[0][0] {
        return points[0][1];
    }
    if x >= points[last][0] {
        return points[last][1];
    }
    let slope = |at: usize| (points[at + 1][1] - points[at][1]) / (points[at + 1][0] - points[at][0]);
    let tangent = |at: usize| {
        if at == 0 {
            return slope(0);
        }
        if at == last {
            return slope(last - 1);
        }
        let (a, b) = (slope(at - 1), slope(at));
        if a * b <= 0.0 { 0.0 } else { 2.0 * a * b / (a + b) }
    };
    let at = points.windows(2).position(|pair| x < pair[1][0]).unwrap_or(last - 1);
    let wide = points[at + 1][0] - points[at][0];
    let t = (x - points[at][0]) / wide;
    let (t2, t3) = (t * t, t * t * t);
    (2.0 * t3 - 3.0 * t2 + 1.0) * points[at][1]
        + (t3 - 2.0 * t2 + t) * wide * tangent(at)
        + (3.0 * t2 - 2.0 * t3) * points[at + 1][1]
        + (t3 - t2) * wide * tangent(at + 1)
}

fn luma(c: [f32; 3]) -> f32 {
    c[0] * 0.213 + c[1] * 0.715 + c[2] * 0.072
}

/// Hue in degrees, then saturation and lightness 0 to 1.
fn hsl(c: [f32; 3]) -> [f32; 3] {
    let [r, g, b] = c.map(|v| v / 255.0);
    let (high, low) = (r.max(g).max(b), r.min(g).min(b));
    let (span, light) = (high - low, (high + low) / 2.0);
    if span <= 0.0 {
        return [0.0, 0.0, light];
    }
    let hue = if high == r {
        ((g - b) / span).rem_euclid(6.0)
    } else if high == g {
        (b - r) / span + 2.0
    } else {
        (r - g) / span + 4.0
    };
    [hue * 60.0, span / (1.0 - (2.0 * light - 1.0).abs()).max(1e-4), light]
}

fn rgb([hue, sat, light]: [f32; 3]) -> [f32; 3] {
    let reach = sat * light.min(1.0 - light);
    [0.0, 8.0, 4.0].map(|n: f32| {
        let k = (n + hue / 30.0).rem_euclid(12.0);
        (light - reach * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)) * 255.0
    })
}

/// A step as a change of colour alone, or `None` when it is something else. Without a picture, `Auto` only answers yes.
fn tone(step: &Step, picture: Option<&RgbaImage>) -> Option<Tone> {
    let curve = |f: &dyn Fn(usize, f32) -> f32| {
        let mut tables = Box::new([[0.0; 256]; 3]);
        for (channel, table) in tables.iter_mut().enumerate() {
            for (at, value) in table.iter_mut().enumerate() {
                *value = f(channel, at as f32);
            }
        }
        Some(Tone::Curve(tables))
    };
    match step {
        Step::Brightness { brightness, contrast } => {
            let (add, c) = (*brightness as f32 * 2.55, *contrast as f32 * 2.55);
            let times = (259.0 * (c + 255.0)) / (255.0 * (259.0 - c));
            curve(&|_, v| times * (v + add - 128.0) + 128.0)
        }
        Step::Exposure { stops } => {
            let times = (*stops as f32 / 2.2).exp2();
            curve(&|_, v| v * times)
        }
        Step::Tone {
            highlights,
            shadows,
            whites,
            blacks,
        } => {
            let [highlights, shadows, whites, blacks] = [highlights, shadows, whites, blacks].map(|v| *v as f32 / 100.0);
            curve(&|_, v| {
                let v = lift(v / 255.0, shadows);
                let v = 1.0 - lift(1.0 - v, -highlights);
                (v + 0.2 * (whites * v.powi(4) + blacks * (1.0 - v).powi(4))) * 255.0
            })
        }
        Step::Curves { points, channel } => curve(&|at, v| {
            if *channel == Channel::All || *channel as usize == at + 1 {
                through(points, f64::from(v)) as f32
            } else {
                v
            }
        }),
        Step::Vibrance { vibrance } => {
            let amount = *vibrance as f32 / 100.0;
            Some(Tone::Each(Box::new(move |c| {
                let (high, low) = (c[0].max(c[1]).max(c[2]), c[0].min(c[1]).min(c[2]));
                let times = 1.0 + amount * (1.0 - (high - low) / high.max(1.0));
                let grey = luma(c);
                c.map(|v| grey + (v - grey) * times)
            })))
        }
        Step::Color {
            range,
            hue,
            saturation,
            lightness,
        } => {
            let (range, turn, more, light) = (*range, *hue as f32, *saturation as f32 / 100.0, *lightness as f32 / 100.0);
            Some(Tone::Each(Box::new(move |c| {
                let [h, s, l] = hsl(c);
                // Greys have no colour of their own, so they fade out of every range.
                let part = range.holds(h) * smooth(s / 0.15);
                if part <= 0.0 {
                    return c;
                }
                let room = if light > 0.0 { 1.0 - l } else { l };
                rgb([h + turn * part, (s * (1.0 + more * part)).clamp(0.0, 1.0), l + light * part * room * 0.6])
            })))
        }
        Step::Levels { black, white, gamma } => {
            let (black, span, power) = (*black as f32, (white - black) as f32, 1.0 / *gamma as f32);
            curve(&|_, v| ((v - black) / span).clamp(0.0, 1.0).powf(power) * 255.0)
        }
        Step::Temperature { temperature, tint } => {
            let (warm, tint) = (*temperature as f32 / 100.0 * 0.3, *tint as f32 / 100.0 * 0.2);
            curve(&|channel, v| v * [1.0 + warm, 1.0 - tint, 1.0 - warm][channel])
        }
        Step::Invert => curve(&|_, v| 255.0 - v),
        Step::Auto => {
            let Some(picture) = picture else { return curve(&|_, v| v) };
            let mut counts = [0u64; 256];
            let mut total = 0u64;
            for pixel in picture.as_raw().as_chunks::<4>().0.iter().filter(|pixel| pixel[3] > 0) {
                counts[((u32::from(pixel[0]) * 54 + u32::from(pixel[1]) * 183 + u32::from(pixel[2]) * 19) >> 8) as usize] += 1;
                total += 1;
            }
            let edge = |mut list: Box<dyn Iterator<Item = usize>>, otherwise: usize| {
                let mut sum = 0;
                list.find(|at| {
                    sum += counts[*at];
                    sum > total / 200
                })
                .unwrap_or(otherwise)
            };
            let (low, high) = (edge(Box::new(0..256), 0), edge(Box::new((0..256).rev()), 255));
            // A flat picture has no range to stretch.
            if high < low + 8 {
                return curve(&|_, v| v);
            }
            let (low, span) = (low as f32, (high - low) as f32);
            curve(&|_, v| (v - low) / span * 255.0)
        }
        Step::Hue { hue, saturation } => {
            let (sin, cos) = (*hue as f32).to_radians().sin_cos();
            let s = 1.0 + *saturation as f32 / 100.0;
            let grey = [0.213, 0.715, 0.072];
            let turn = [
                [
                    0.213 + cos * 0.787 - sin * 0.213,
                    0.715 - cos * 0.715 - sin * 0.715,
                    0.072 - cos * 0.072 + sin * 0.928,
                ],
                [
                    0.213 - cos * 0.213 + sin * 0.143,
                    0.715 + cos * 0.285 + sin * 0.140,
                    0.072 - cos * 0.072 - sin * 0.283,
                ],
                [
                    0.213 - cos * 0.213 - sin * 0.787,
                    0.715 - cos * 0.715 + sin * 0.715,
                    0.072 + cos * 0.928 + sin * 0.072,
                ],
            ];
            Some(Tone::Mix(turn.map(|row| std::array::from_fn(|at| grey[at] * (1.0 - s) + row[at] * s))))
        }
        Step::Grayscale => Some(Tone::Mix([[0.299, 0.587, 0.114]; 3])),
        Step::Sepia => Some(Tone::Mix([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]])),
        _ => None,
    }
}

/// Splits rows between a few threads; the result does not depend on how many.
fn rows(bytes: &mut [u8], stride: usize, work: impl Fn(usize, &mut [u8]) + Sync) {
    let lines = bytes.len() / stride.max(1);
    let threads = std::thread::available_parallelism().map_or(1, usize::from).min(4).min(lines / 64 + 1);
    let share = lines.div_ceil(threads).max(1);
    std::thread::scope(|scope| {
        for (part, chunk) in bytes.chunks_mut(share * stride).enumerate() {
            let work = &work;
            scope.spawn(move || chunk.chunks_mut(stride).enumerate().for_each(|(at, row)| work(part * share + at, row)));
        }
    });
}

fn recolour(picture: &mut RgbaImage, tones: &[Tone]) {
    let look = |table: &[f32; 256], v: f32| {
        let v = v.clamp(0.0, 255.0);
        let low = v as usize;
        let part = v - low as f32;
        table[low] + (table[(low + 1).min(255)] - table[low]) * part
    };
    let stride = picture.width() as usize * 4;
    rows(picture, stride, |_, row| {
        for pixel in row.as_chunks_mut::<4>().0.iter_mut() {
            let mut c = [f32::from(pixel[0]), f32::from(pixel[1]), f32::from(pixel[2])];
            for tone in tones {
                c = match tone {
                    Tone::Curve(tables) => std::array::from_fn(|at| look(&tables[at], c[at])),
                    Tone::Each(f) => f(c.map(|v| v.clamp(0.0, 255.0))),
                    Tone::Mix(m) => std::array::from_fn(|at| (m[at][0] * c[0] + m[at][1] * c[1] + m[at][2] * c[2]).clamp(0.0, 255.0)),
                };
            }
            for at in 0..3 {
                pixel[at] = (c[at] + 0.5).clamp(0.0, 255.0) as u8;
            }
        }
    });
}

fn one(mut picture: RgbaImage, step: &Step, edge: u32) -> Result<RgbaImage> {
    let (width, height) = picture.dimensions();
    let (w, h) = (f64::from(width), f64::from(height));
    Ok(match step {
        Step::Crop {
            x,
            y,
            width: part_w,
            height: part_h,
        } => {
            let (left, top) = ((x * w).round().min(w - 1.0) as u32, (y * h).round().min(h - 1.0) as u32);
            let wide = ((part_w * w).round().max(1.0) as u32).min(width - left);
            let high = ((part_h * h).round().max(1.0) as u32).min(height - top);
            imageops::crop_imm(&picture, left, top, wide, high).to_image()
        }
        Step::Flip {
            direction: Direction::Horizontal,
        } => imageops::flip_horizontal(&picture),
        Step::Flip {
            direction: Direction::Vertical,
        } => imageops::flip_vertical(&picture),
        Step::Rotate { degrees } => match degrees.rem_euclid(360.0) {
            0.0 => picture,
            90.0 => imageops::rotate90(&picture),
            180.0 => imageops::rotate180(&picture),
            270.0 => imageops::rotate270(&picture),
            degrees => tilted(&picture, degrees, edge)?,
        },
        Step::Resize { width: to_w, height: to_h } => {
            let to = |v: f64| (v.round().max(1.0) as u32).min(limits::EDGE as u32);
            let (to_w, to_h) = match (to_w, to_h) {
                (Some(a), Some(b)) => (*a, *b),
                (Some(a), None) => (*a, to(h * f64::from(*a) / w)),
                (None, Some(b)) => (to(w * f64::from(*b) / h), *b),
                (None, None) => (width, height),
            };
            if f64::from(to_w) * f64::from(to_h) > limits::PIXELS {
                return Err("That size is too large".into());
            }
            DynamicImage::ImageRgba8(picture)
                .resize_exact(to_w, to_h, imageops::FilterType::CatmullRom)
                .into_rgba8()
        }
        Step::Blur { radius } if *radius > 0.0 => blurred(&picture, *radius),
        Step::Sharpen { radius, amount } if *radius > 0.0 && *amount > 0.0 => {
            let soft = blurred(&picture, *radius);
            let amount = (*amount / 100.0) as f32;
            let stride = width as usize * 4;
            rows(&mut picture, stride, |y, row| {
                let soft = &soft.as_raw()[y * stride..][..stride];
                for (pixel, soft) in row.as_chunks_mut::<4>().0.iter_mut().zip(soft.as_chunks::<4>().0.iter()) {
                    for at in 0..3 {
                        let v = f32::from(pixel[at]);
                        pixel[at] = (v + (v - f32::from(soft[at])) * amount + 0.5).clamp(0.0, 255.0) as u8;
                    }
                }
            });
            picture
        }
        Step::Vignette { amount } => {
            let amount = (*amount / 100.0) as f32;
            let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
            rows(&mut picture, width as usize * 4, |y, row| {
                let dy = (y as f32 + 0.5 - cy) / cy;
                for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                    let dx = (x as f32 + 0.5 - cx) / cx;
                    let far = ((dx * dx + dy * dy) / 2.0).min(1.0);
                    let keep = 1.0 - amount * far * far.sqrt();
                    pixel[..3].iter_mut().for_each(|v| *v = (f32::from(*v) * keep + 0.5) as u8);
                }
            });
            picture
        }
        Step::Round { radius } => {
            let r = (radius * w.min(h)) as f32;
            rows(&mut picture, width as usize * 4, |y, row| {
                let y = y as f32 + 0.5;
                let dy = (r - y).max(y - (h as f32 - r)).max(0.0);
                if dy > 0.0 {
                    for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                        let x = x as f32 + 0.5;
                        let dx = (r - x).max(x - (w as f32 - r)).max(0.0);
                        let keep = (r - dx.hypot(dy) + 0.5).clamp(0.0, 1.0);
                        pixel[3] = (f32::from(pixel[3]) * keep + 0.5) as u8;
                    }
                }
            });
            picture
        }
        Step::Opacity { opacity } => {
            let keep = *opacity as f32;
            picture.pixels_mut().for_each(|pixel| pixel[3] = (f32::from(pixel[3]) * keep + 0.5) as u8);
            picture
        }
        Step::Text { content, x, y, size, color } => {
            let words = crate::model::Text {
                content: content.clone(),
                x: *x,
                y: y + size * crate::text::ASCENT,
                font_family: "sans-serif".into(),
                font_size: *size,
                font_weight: 400,
                italic: false,
                align: crate::model::Align::Left,
                letter_spacing: 0.0,
                line_height: 1.2,
                width: None,
            };
            let mut node = crate::model::Node::new("text", crate::model::Shape::Text(words));
            node.style.fill = Some(crate::model::Held::new(crate::model::Paint::Flat(color.clone())));
            let none = crate::Pictures::new();
            let mut scene = scene::Scene::new(&none);
            scene.node(&node);
            let tree = scene.tree(&Area::new(0.0, 0.0, w, h))?;
            let mut layer = resvg::tiny_skia::Pixmap::new(width, height).ok_or("That picture is too large")?;
            resvg::render(&tree, resvg::tiny_skia::Transform::identity(), &mut layer.as_mut());
            for (under, over) in picture.pixels_mut().zip(unmultiplied(layer).pixels()).filter(|(_, over)| over[3] > 0) {
                *under = over_one(*under, *over);
            }
            picture
        }
        Step::Denoise { radius, strength } if *strength > 0.0 && *radius > 0.0 => {
            let soft = blurred(&picture, *radius);
            let keep = (*strength / 100.0) as f32;
            let stride = width as usize * 4;
            rows(&mut picture, stride, |y, row| {
                let soft = &soft.as_raw()[y * stride..][..stride];
                for (pixel, soft) in row.as_chunks_mut::<4>().0.iter_mut().zip(soft.as_chunks::<4>().0.iter()) {
                    for at in 0..3 {
                        let v = f32::from(pixel[at]);
                        pixel[at] = (v + (f32::from(soft[at]) - v) * keep + 0.5).clamp(0.0, 255.0) as u8;
                    }
                }
            });
            picture
        }
        Step::Despeckle { threshold } => despeckled(&picture, *threshold as f32),
        Step::Clarity { radius, amount } if *amount > 0.0 && *radius > 0.0 => {
            let soft = blurred(&picture, *radius);
            let amount = (*amount / 100.0) as f32;
            let stride = width as usize * 4;
            rows(&mut picture, stride, |y, row| {
                let soft = &soft.as_raw()[y * stride..][..stride];
                for (pixel, soft) in row.as_chunks_mut::<4>().0.iter_mut().zip(soft.as_chunks::<4>().0.iter()) {
                    for at in 0..3 {
                        let v = f32::from(pixel[at]);
                        pixel[at] = (v + (v - f32::from(soft[at])) * amount + 0.5).clamp(0.0, 255.0) as u8;
                    }
                }
            });
            picture
        }
        Step::Tint { color, amount } if *amount > 0.0 => {
            let tint = rgb_colour(color)?;
            let keep = (*amount / 100.0) as f32;
            let stride = width as usize * 4;
            rows(&mut picture, stride, |_, row| {
                for pixel in row.as_chunks_mut::<4>().0.iter_mut() {
                    let c = [f32::from(pixel[0]), f32::from(pixel[1]), f32::from(pixel[2])];
                    let light = luma(c) / 255.0;
                    for at in 0..3 {
                        let target = tint[at] * light;
                        pixel[at] = (c[at] + (target - c[at]) * keep + 0.5).clamp(0.0, 255.0) as u8;
                    }
                }
            });
            picture
        }
        Step::Stroke {
            tool,
            points,
            radius,
            feather,
            opacity,
            strength,
            source,
            color,
        } => stroked(
            &picture,
            StrokeSpec {
                tool: *tool,
                points,
                radius: *radius,
                feather: *feather,
                opacity: *opacity,
                strength: *strength,
                source: *source,
                color: color.as_deref(),
            },
        )?,
        Step::Clear { x, y, tolerance } => cleared(picture, *x, *y, *tolerance),
        Step::Descratch { threshold, radius, strength } if *strength > 0.0 => descratched(&picture, *threshold as f32, *radius, *strength as f32),
        _ => picture,
    })
}

fn cleared(mut picture: RgbaImage, x: f64, y: f64, tolerance: f64) -> RgbaImage {
    let (width, height) = (picture.width() as usize, picture.height() as usize);
    let spot = |part: f64, side: usize| ((part * side as f64) as usize).min(side - 1);
    let start = spot(y, height) * width + spot(x, width);
    let place = |at: usize| ((at % width) as u32, (at / width) as u32);
    let (sx, sy) = place(start);
    let colour = picture.get_pixel(sx, sy).0;
    let far = |pixel: &Rgba<u8>| (0..3).map(|part| pixel[part].abs_diff(colour[part])).max().unwrap_or(0);
    let near = |at: usize| {
        let (x, y) = (at % width, at / width);
        [
            (x > 0).then(|| at - 1),
            (x + 1 < width).then(|| at + 1),
            (y > 0).then(|| at - width),
            (y + 1 < height).then(|| at + width),
        ]
    };
    let mut seen = vec![false; width * height];
    let (mut stack, mut edge) = (vec![start], vec![]);
    seen[start] = true;
    while let Some(at) = stack.pop() {
        let (x, y) = place(at);
        picture.get_pixel_mut(x, y)[3] = 0;
        for next in near(at).into_iter().flatten().filter(|next| !std::mem::replace(&mut seen[*next], true)) {
            let (x, y) = place(next);
            if f64::from(far(picture.get_pixel(x, y))) <= tolerance {
                stack.push(next);
            } else {
                edge.push(next);
            }
        }
    }
    // The rim is part patch and part thing: it keeps as much as it differs, so no hard or coloured edge is left.
    for at in edge {
        let (x, y) = place(at);
        let pixel = picture.get_pixel_mut(x, y);
        let keep = (f64::from(far(pixel)) / (tolerance * 3.0).max(1.0)).min(1.0);
        pixel[3] = (f64::from(pixel[3]) * keep) as u8;
    }
    picture
}

fn despeckled(picture: &RgbaImage, threshold: f32) -> RgbaImage {
    let (width, height) = picture.dimensions();
    let source = picture.clone();
    let mut out = picture.clone();
    let (w, h) = (width as i64, height as i64);
    rows(&mut out, width as usize * 4, |y, row| {
        let cy = y as i64;
        for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let cx = x as i64;
            let mut channels = [[0u8; 9]; 3];
            let mut at = 0;
            for oy in -1..=1 {
                for ox in -1..=1 {
                    let px = source.get_pixel((cx + ox).clamp(0, w - 1) as u32, (cy + oy).clamp(0, h - 1) as u32);
                    for c in 0..3 {
                        channels[c][at] = px[c];
                    }
                    at += 1;
                }
            }
            let mut median = [0u8; 3];
            for c in 0..3 {
                channels[c].sort_unstable();
                median[c] = channels[c][4];
            }
            let under = [f32::from(pixel[0]), f32::from(pixel[1]), f32::from(pixel[2])];
            let middle = [f32::from(median[0]), f32::from(median[1]), f32::from(median[2])];
            if (luma(under) - luma(middle)).abs() > threshold {
                pixel[..3].copy_from_slice(&median);
            }
        }
    });
    out
}

fn sample(img: &RgbaImage, x: f32, y: f32) -> [f32; 4] {
    let (w, h) = (img.width() as i64, img.height() as i64);
    let (cx, cy) = ((x.round() as i64).clamp(0, w - 1), (y.round() as i64).clamp(0, h - 1));
    img.get_pixel(cx as u32, cy as u32).0.map(f32::from)
}

fn patch_mean(img: &RgbaImage, cx: f32, cy: f32, r: f32) -> [f32; 3] {
    let (w, h) = (img.width() as i64, img.height() as i64);
    let step = (r / 6.0).max(1.0);
    let mut sum = [0.0f32; 3];
    let mut n = 0.0f32;
    let mut y = (cy - r).max(0.0);
    while y <= (cy + r).min(h as f32 - 1.0) {
        let mut x = (cx - r).max(0.0);
        while x <= (cx + r).min(w as f32 - 1.0) {
            let px = img.get_pixel(x.round() as u32, y.round() as u32);
            for at in 0..3 {
                sum[at] += f32::from(px[at]);
            }
            n += 1.0;
            x += step;
        }
        y += step;
    }
    if n > 0.0 { sum.map(|v| v / n) } else { [0.0; 3] }
}

struct StrokeSpec<'a> {
    tool: Brush,
    points: &'a [[f64; 2]],
    radius: f64,
    feather: f64,
    opacity: f64,
    strength: f64,
    source: Option<Source>,
    color: Option<&'a str>,
}

fn stroked(picture: &RgbaImage, spec: StrokeSpec<'_>) -> Result<RgbaImage> {
    let StrokeSpec {
        tool,
        points,
        radius,
        feather,
        opacity,
        strength,
        source,
        color,
    } = spec;
    let (w, h) = picture.dimensions();
    let (wf, hf) = (f64::from(w), f64::from(h));
    let r_px = (radius * wf.min(hf)).max(1.0) as f32;
    let feather = feather as f32;
    let inner = r_px * (1.0 - feather).max(0.0);
    let falloff = |d: f32| -> f32 {
        if d >= r_px {
            0.0
        } else if d <= inner {
            1.0
        } else {
            smooth((r_px - d) / (r_px - inner).max(1e-4))
        }
    };
    let mut stamps: Vec<(f32, f32, f32, f32)> = Vec::new();
    if points.len() == 1 {
        stamps.push(((points[0][0] * wf) as f32, (points[0][1] * hf) as f32, 1.0, 0.0));
    } else {
        for pair in points.windows(2) {
            let (x0, y0) = (pair[0][0] * wf, pair[0][1] * hf);
            let (x1, y1) = (pair[1][0] * wf, pair[1][1] * hf);
            let (dx, dy) = (x1 - x0, y1 - y0);
            let len = (dx * dx + dy * dy).sqrt();
            let steps = (len / (f64::from(r_px) * 0.25).max(1.0)).ceil().max(1.0) as usize;
            let (ux, uy) = if len > 0.0 { ((dx / len) as f32, (dy / len) as f32) } else { (1.0, 0.0) };
            for i in 0..=steps {
                let t = i as f64 / steps as f64;
                stamps.push(((x0 + dx * t) as f32, (y0 + dy * t) as f32, ux, uy));
            }
        }
    }
    if stamps.len() > 4096 {
        return Err("That stroke is too long; use fewer points or a larger radius".into());
    }
    let snapshot = picture.clone();
    if tool == Brush::Inpaint {
        let mut mask = vec![false; (w as usize) * (h as usize)];
        for &(cx, cy, _, _) in &stamps {
            let x0 = (cx - r_px).floor().max(0.0) as u32;
            let y0 = (cy - r_px).floor().max(0.0) as u32;
            let x1 = ((cx + r_px).ceil() as i64).clamp(0, w as i64 - 1) as u32;
            let y1 = ((cy + r_px).ceil() as i64).clamp(0, h as i64 - 1) as u32;
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
                    if falloff(d) > 0.0 {
                        mask[y as usize * w as usize + x as usize] = true;
                    }
                }
            }
        }
        let filled = inpaint_masked(&snapshot, &mask, 60);
        let keep = (opacity * strength) as f32;
        let mut out = snapshot.clone();
        for (at, masked) in mask.iter().enumerate() {
            if !masked {
                continue;
            }
            let (x, y) = (at % w as usize, at / w as usize);
            let under = snapshot.get_pixel(x as u32, y as u32);
            let over = filled.get_pixel(x as u32, y as u32);
            let pixel = out.get_pixel_mut(x as u32, y as u32);
            for c in 0..3 {
                pixel[c] = (f32::from(under[c]) + (f32::from(over[c]) - f32::from(under[c])) * keep + 0.5).clamp(0.0, 255.0) as u8;
            }
        }
        return Ok(out);
    }
    let mut out = picture.clone();
    let soft = match tool {
        Brush::Blur => Some(blurred(&snapshot, f64::from(r_px) * 0.35)),
        Brush::Sharpen => Some(blurred(&snapshot, f64::from(r_px) * 0.2)),
        _ => None,
    };
    let source_px = source.map(|s| ((s.dx * wf) as f32, (s.dy * hf) as f32));
    let paint = match color {
        Some(color) => Some(rgb_colour(color)?),
        None => None,
    };
    let opacity = opacity as f32;
    let strength = strength as f32;
    for (cx, cy, ux, uy) in stamps {
        let (dest_mean, src_mean) = if matches!(tool, Brush::Heal | Brush::Patch) {
            let (sdx, sdy) = source_px.unwrap_or((0.0, 0.0));
            (patch_mean(&snapshot, cx, cy, r_px), patch_mean(&snapshot, cx + sdx, cy + sdy, r_px))
        } else {
            ([0.0; 3], [0.0; 3])
        };
        let x0 = (cx - r_px).floor().max(0.0) as u32;
        let y0 = (cy - r_px).floor().max(0.0) as u32;
        let x1 = ((cx + r_px).ceil() as i64).clamp(0, w as i64 - 1) as u32;
        let y1 = ((cy + r_px).ceil() as i64).clamp(0, h as i64 - 1) as u32;
        for y in y0..=y1 {
            for x in x0..=x1 {
                let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
                let wgt = falloff(d);
                if wgt <= 0.0 {
                    continue;
                }
                let k = (wgt * opacity * strength).clamp(0.0, 1.0);
                let under = sample(&snapshot, x as f32, y as f32);
                let mut next = [under[0], under[1], under[2]];
                let mut blend = true;
                match tool {
                    Brush::Clone => {
                        let (sdx, sdy) = source_px.unwrap_or((0.0, 0.0));
                        let src = sample(&snapshot, x as f32 + sdx, y as f32 + sdy);
                        next = [src[0], src[1], src[2]];
                    }
                    Brush::Heal | Brush::Patch => {
                        let (sdx, sdy) = source_px.unwrap_or((0.0, 0.0));
                        let src = sample(&snapshot, x as f32 + sdx, y as f32 + sdy);
                        for at in 0..3 {
                            next[at] = (src[at] + dest_mean[at] - src_mean[at]).clamp(0.0, 255.0);
                        }
                    }
                    Brush::Inpaint => {}
                    Brush::Smudge => {
                        let src = sample(&snapshot, x as f32 - ux * r_px * 0.5, y as f32 - uy * r_px * 0.5);
                        next = [src[0], src[1], src[2]];
                    }
                    Brush::Dodge => {
                        blend = false;
                        for at in 0..3 {
                            next[at] = (under[at] + (255.0 - under[at]) * k).clamp(0.0, 255.0);
                        }
                    }
                    Brush::Burn => {
                        blend = false;
                        for at in 0..3 {
                            next[at] = (under[at] * (1.0 - k)).clamp(0.0, 255.0);
                        }
                    }
                    Brush::Blur => {
                        if let Some(soft) = &soft {
                            let src = sample(soft, x as f32, y as f32);
                            next = [src[0], src[1], src[2]];
                        }
                    }
                    Brush::Sharpen => {
                        blend = false;
                        if let Some(soft) = &soft {
                            let src = sample(soft, x as f32, y as f32);
                            for at in 0..3 {
                                next[at] = (under[at] + (under[at] - src[at]) * k * 2.0).clamp(0.0, 255.0);
                            }
                        }
                    }
                    Brush::Saturate => {
                        blend = false;
                        let grey = luma([under[0], under[1], under[2]]);
                        for at in 0..3 {
                            next[at] = (grey + (under[at] - grey) * (1.0 + k)).clamp(0.0, 255.0);
                        }
                    }
                    Brush::Desaturate => {
                        blend = false;
                        let grey = luma([under[0], under[1], under[2]]);
                        for at in 0..3 {
                            next[at] = (grey + (under[at] - grey) * (1.0 - k)).clamp(0.0, 255.0);
                        }
                    }
                    Brush::Paint => {
                        if let Some(paint) = paint {
                            next = paint;
                        }
                    }
                }
                let pixel = out.get_pixel_mut(x, y);
                for at in 0..3 {
                    let v = if blend { under[at] + (next[at] - under[at]) * k } else { next[at] };
                    pixel[at] = (v + 0.5).clamp(0.0, 255.0) as u8;
                }
            }
        }
    }
    Ok(out)
}

fn inpaint_masked(picture: &RgbaImage, mask: &[bool], iterations: usize) -> RgbaImage {
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    let mut out = picture.clone();
    let mut filled: Vec<bool> = mask.iter().map(|masked| !*masked).collect();
    let (mut left, mut top, mut right, mut bottom) = (w, h, 0usize, 0usize);
    let mut any_mask = false;
    for y in 0..h {
        for x in 0..w {
            if mask[y * w + x] {
                any_mask = true;
                left = left.min(x);
                top = top.min(y);
                right = right.max(x);
                bottom = bottom.max(y);
            }
        }
    }
    if !any_mask {
        return out;
    }
    for _ in 0..iterations {
        let mut updates: Vec<(usize, [f32; 3])> = Vec::new();
        for y in top..=bottom {
            for x in left..=right {
                let idx = y * w + x;
                if !mask[idx] || filled[idx] {
                    continue;
                }
                let mut sum = [0.0f32; 3];
                let mut count = 0.0f32;
                for dy in -1i64..=1 {
                    for dx in -1i64..=1 {
                        if dx == 0 && dy == 0 {
                            continue;
                        }
                        let nx = x as i64 + dx;
                        let ny = y as i64 + dy;
                        if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                            continue;
                        }
                        let near = ny as usize * w + nx as usize;
                        if filled[near] {
                            let p = out.get_pixel(nx as u32, ny as u32);
                            for c in 0..3 {
                                sum[c] += f32::from(p[c]);
                            }
                            count += 1.0;
                        }
                    }
                }
                if count > 0.0 {
                    updates.push((idx, sum.map(|v| v / count)));
                }
            }
        }
        if updates.is_empty() {
            break;
        }
        for (idx, colour) in updates {
            let (x, y) = ((idx % w) as u32, (idx / w) as u32);
            let pixel = out.get_pixel_mut(x, y);
            for c in 0..3 {
                pixel[c] = (colour[c] + 0.5).clamp(0.0, 255.0) as u8;
            }
            filled[idx] = true;
        }
    }
    for _ in 0..24 {
        let prev = out.clone();
        for y in top..=bottom {
            for x in left..=right {
                let idx = y * w + x;
                if !mask[idx] {
                    continue;
                }
                let mut sum = [0.0f32; 3];
                let mut count = 0.0f32;
                for (dx, dy) in [(-1i64, 0i64), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)] {
                    let nx = x as i64 + dx;
                    let ny = y as i64 + dy;
                    if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                        continue;
                    }
                    let p = prev.get_pixel(nx as u32, ny as u32);
                    for c in 0..3 {
                        sum[c] += f32::from(p[c]);
                    }
                    count += 1.0;
                }
                if count > 0.0 {
                    let pixel = out.get_pixel_mut(x as u32, y as u32);
                    for c in 0..3 {
                        pixel[c] = (sum[c] / count + 0.5).clamp(0.0, 255.0) as u8;
                    }
                }
            }
        }
    }
    out
}

fn descratched(picture: &RgbaImage, threshold: f32, radius: f64, strength: f32) -> RgbaImage {
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    let local = blurred(picture, radius);
    let mut mask = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let p = picture.get_pixel(x as u32, y as u32);
            let l = luma([f32::from(p[0]), f32::from(p[1]), f32::from(p[2])]);
            let q = local.get_pixel(x as u32, y as u32);
            let near = luma([f32::from(q[0]), f32::from(q[1]), f32::from(q[2])]);
            if l > near + threshold && l > 140.0 {
                mask[y * w + x] = true;
            }
        }
    }
    let mut grown = mask.clone();
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            if mask[y * w + x] {
                for dy in -1i64..=1 {
                    for dx in -1i64..=1 {
                        let nx = (x as i64 + dx) as usize;
                        let ny = (y as i64 + dy) as usize;
                        grown[ny * w + nx] = true;
                    }
                }
            }
        }
    }
    let filled = inpaint_masked(picture, &grown, 60);
    let keep = (strength / 100.0).clamp(0.0, 1.0);
    let mut out = picture.clone();
    for (at, masked) in grown.iter().enumerate() {
        if !masked {
            continue;
        }
        let (x, y) = ((at % w) as u32, (at / w) as u32);
        let under = picture.get_pixel(x, y);
        let over = filled.get_pixel(x, y);
        let pixel = out.get_pixel_mut(x, y);
        for c in 0..3 {
            pixel[c] = (f32::from(under[c]) + (f32::from(over[c]) - f32::from(under[c])) * keep + 0.5).clamp(0.0, 255.0) as u8;
        }
    }
    out
}

fn over_one(under: Rgba<u8>, over: Rgba<u8>) -> Rgba<u8> {
    let (a, b) = (f32::from(over[3]) / 255.0, f32::from(under[3]) / 255.0);
    let solid = a + b * (1.0 - a);
    let mix = |at: usize| ((f32::from(over[at]) * a + f32::from(under[at]) * b * (1.0 - a)) / solid + 0.5) as u8;
    Rgba([mix(0), mix(1), mix(2), (solid * 255.0 + 0.5) as u8])
}

/// Turned by any angle, in a picture large enough to hold all of it.
fn tilted(picture: &RgbaImage, degrees: f64, edge: u32) -> Result<RgbaImage> {
    let (w, h) = (f64::from(picture.width()), f64::from(picture.height()));
    let (sin, cos) = degrees.to_radians().sin_cos();
    let (wide, high) = (w * cos.abs() + h * sin.abs(), w * sin.abs() + h * cos.abs());
    let scale = (f64::from(edge) / wide.max(high)).min(1.0);
    let (out_w, out_h) = ((wide * scale).ceil() as u32, (high * scale).ceil() as u32);
    let mut out = RgbaImage::new(out_w, out_h);
    let (cx, cy) = (f64::from(out_w) / 2.0, f64::from(out_h) / 2.0);
    let get = |x: i64, y: i64| {
        let inside = x >= 0 && y >= 0 && x < w as i64 && y < h as i64;
        if inside {
            picture.get_pixel(x as u32, y as u32).0.map(f32::from)
        } else {
            [0.0; 4]
        }
    };
    rows(&mut out, out_w as usize * 4, |y, row| {
        for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let (dx, dy) = ((x as f64 + 0.5 - cx) / scale, (y as f64 + 0.5 - cy) / scale);
            let (sx, sy) = (dx * cos + dy * sin + w / 2.0 - 0.5, dy * cos - dx * sin + h / 2.0 - 0.5);
            let (left, top) = (sx.floor(), sy.floor());
            let (fx, fy) = ((sx - left) as f32, (sy - top) as f32);
            let mut sum = [0.0f32; 4];
            for (ox, oy, part) in [
                (0, 0, (1.0 - fx) * (1.0 - fy)),
                (1, 0, fx * (1.0 - fy)),
                (0, 1, (1.0 - fx) * fy),
                (1, 1, fx * fy),
            ] {
                let c = get(left as i64 + ox, top as i64 + oy);
                let weight = part * c[3] / 255.0;
                (0..3).for_each(|at| sum[at] += c[at] * weight);
                sum[3] += weight;
            }
            if sum[3] > 0.0 {
                (0..3).for_each(|at| pixel[at] = (sum[at] / sum[3] + 0.5) as u8);
                pixel[3] = (sum[3] * 255.0 + 0.5) as u8;
            }
        }
    });
    Ok(out)
}

/// Three box blurs look like a Gaussian and cost the same at any radius.
fn blurred(picture: &RgbaImage, sigma: f64) -> RgbaImage {
    let (width, height) = (picture.width() as usize, picture.height() as usize);
    let ideal = (12.0 * sigma * sigma / 3.0 + 1.0).sqrt();
    let low = (((ideal.floor() as i64 - 1) / 2) * 2 + 1).max(1);
    let few = ((12.0 * sigma * sigma - (3 * low * low + 12 * low + 9) as f64) / (-4 * low - 4) as f64).round() as i64;
    let boxes: Vec<usize> = (0..3).map(|at| (if at < few { low } else { low + 2 }) as usize / 2).collect();
    // Colour weighted by how solid it is, so see-through pixels do not bleed in; turned on its side for each direction.
    let mut data: Vec<u8> = picture.as_raw().clone();
    for pixel in data.as_chunks_mut::<4>().0.iter_mut().filter(|pixel| pixel[3] < 255) {
        let alpha = u32::from(pixel[3]);
        pixel[..3].iter_mut().for_each(|v| *v = ((u32::from(*v) * alpha + 127) / 255) as u8);
    }
    let smooth = |data: &mut Vec<u8>, length: usize| {
        rows(data, length * 4, |_, row| {
            let mut from = vec![0u8; row.len()];
            for reach in &boxes {
                from.copy_from_slice(row);
                let size = (reach * 2 + 1) as u32;
                for channel in 0..4 {
                    let at = |i: isize| u32::from(from[i.clamp(0, length as isize - 1) as usize * 4 + channel]);
                    let r = *reach as isize;
                    let mut sum: u32 = (-r..=r).map(at).sum();
                    for i in 0..length as isize {
                        row[i as usize * 4 + channel] = ((sum + size / 2) / size) as u8;
                        sum = sum + at(i + r + 1) - at(i - r);
                    }
                }
            }
        });
    };
    let turned = |data: &[u8], width: usize, height: usize| {
        let mut out = vec![0u8; data.len()];
        rows(&mut out, height * 4, |x, column| {
            for (y, pixel) in column.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                pixel.copy_from_slice(&data[(y * width + x) * 4..][..4]);
            }
        });
        out
    };
    smooth(&mut data, width);
    let mut side = turned(&data, width, height);
    smooth(&mut side, height);
    let mut out = turned(&side, height, width);
    for pixel in out.as_chunks_mut::<4>().0.iter_mut().filter(|pixel| pixel[3] > 0 && pixel[3] < 255) {
        let alpha = u32::from(pixel[3]);
        pixel[..3]
            .iter_mut()
            .for_each(|v| *v = ((u32::from(*v) * 255 + alpha / 2) / alpha).min(255) as u8);
    }
    RgbaImage::from_raw(picture.width(), picture.height(), out).unwrap_or_default()
}
