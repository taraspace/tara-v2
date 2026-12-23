//! Fixed edits of one picture. The same steps on the same picture give the same bytes; no model is asked.
use std::io::Cursor;

use image::{DynamicImage, ImageDecoder as _, ImageReader, Rgba, RgbaImage, imageops};
use serde::Deserialize;

use crate::export::{Format, encode, unmultiplied};
use crate::geometry::Area;
use crate::{Deadline, Result, limits, scene};

/// The steps' names, in the order a screen lists them.
pub const STEPS: [&str; 23] = [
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
];

fn full() -> f64 {
    255.0
}

fn even() -> f64 {
    1.0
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
        Step::Flip { .. } | Step::Auto | Step::Grayscale | Step::Sepia | Step::Invert => Ok(()),
    })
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
        _ => picture,
    })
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
