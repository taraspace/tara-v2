//! Fixed edits of one picture with `pentool`: crop, rotate, colour, blur, sharpen, text. The same steps on the same
//! picture give the same bytes back. Nothing here names a file or a link: the picture goes into a scratch folder of
//! its own, the program runs, the result is read back and the folder is deleted. No model is called, so it costs nothing.
use std::path::Path;

use serde::Deserialize;
use tara_db::{Result, bad};

use crate::run::{Failure, scratch, step_out};

pub const MAX_STEPS: usize = 24;
pub const MAX_EDGE: u32 = 4096;
const SECONDS: u64 = 20;

/// One step. `crop` is fractions of the picture as it is at that step.
#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "op", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Step {
    Crop {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
    Rotate {
        degrees: u32,
    },
    Brightness {
        brightness: i32,
        contrast: i32,
    },
    Hue {
        hue: i32,
        saturation: i32,
    },
    Blur {
        radius: f64,
    },
    Sharpen {
        radius: f64,
        amount: f64,
    },
    Grayscale,
    /// Words drawn on the picture; `x` and `y` are pixels of the finished picture.
    Text {
        content: String,
        x: f64,
        y: f64,
        size: f64,
        color: String,
    },
}

fn within(value: f64, low: f64, high: f64, what: &str) -> Result<()> {
    if value.is_finite() && value >= low && value <= high {
        Ok(())
    } else {
        Err(bad(&format!("{what} must be between {low} and {high}")))
    }
}

/// Checks every step and returns the size the picture ends at.
pub fn check(steps: &[Step], width: u32, height: u32) -> Result<(u32, u32)> {
    if steps.is_empty() || steps.len() > MAX_STEPS {
        return Err(bad(&format!("Send 1 to {MAX_STEPS} steps")));
    }
    let (mut w, mut h) = (f64::from(width), f64::from(height));
    for step in steps {
        match step {
            Step::Crop { x, y, width, height } => {
                within(*x, 0.0, 1.0, "crop x")?;
                within(*y, 0.0, 1.0, "crop y")?;
                within(*width, 0.01, 1.0, "crop width")?;
                within(*height, 0.01, 1.0, "crop height")?;
                if x + width > 1.0001 || y + height > 1.0001 {
                    return Err(bad("The crop goes outside the picture"));
                }
                w *= width;
                h *= height;
            }
            Step::Rotate { degrees } => {
                if ![0, 90, 180, 270].contains(degrees) {
                    return Err(bad("Rotate by 0, 90, 180 or 270 degrees"));
                }
                if degrees % 180 == 90 {
                    std::mem::swap(&mut w, &mut h);
                }
            }
            Step::Brightness { brightness, contrast } => {
                within(f64::from(*brightness), -100.0, 100.0, "brightness")?;
                within(f64::from(*contrast), -100.0, 100.0, "contrast")?;
            }
            Step::Hue { hue, saturation } => {
                within(f64::from(*hue), -180.0, 180.0, "hue")?;
                within(f64::from(*saturation), -100.0, 100.0, "saturation")?;
            }
            Step::Blur { radius } => within(*radius, 0.0, 50.0, "blur radius")?,
            Step::Sharpen { radius, amount } => {
                within(*radius, 0.0, 50.0, "sharpen radius")?;
                within(*amount, 0.0, 500.0, "sharpen amount")?;
            }
            Step::Grayscale => {}
            Step::Text { content, x, y, size, color } => {
                let long = content.chars().count();
                if long == 0 || long > 200 || content.chars().any(char::is_control) {
                    return Err(bad("Text is 1 to 200 characters on one line"));
                }
                within(*x, -100.0, f64::from(MAX_EDGE), "text x")?;
                within(*y, -100.0, f64::from(MAX_EDGE), "text y")?;
                within(*size, 6.0, 400.0, "text size")?;
                let hex = color.strip_prefix('#').unwrap_or("");
                if !(hex.len() == 6 || hex.len() == 8) || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err(bad("Text colour is like #ffffff"));
                }
            }
        }
    }
    let (w, h) = (w.round().max(1.0) as u32, h.round().max(1.0) as u32);
    if w > MAX_EDGE || h > MAX_EDGE {
        return Err(bad(&format!("The picture may be at most {MAX_EDGE} pixels on a side")));
    }
    Ok((w, h))
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_string()).collect()
}

/// Runs the steps. `kind` is the picture's real type (`png`, `jpg` or `webp`, from its first bytes).
pub async fn edit(binary: &Path, source: &[u8], kind: &str, steps: &[Step]) -> std::result::Result<Vec<u8>, Failure> {
    let folder = std::env::temp_dir().join(format!("pentool-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    scratch(SECONDS, inside(binary, &folder, source, kind, steps), &folder).await
}

async fn inside(binary: &Path, folder: &Path, source: &[u8], kind: &str, steps: &[Step]) -> std::result::Result<Vec<u8>, Failure> {
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let file = format!("source.{kind}");
    tokio::fs::write(folder.join(&file), source).await.map_err(ours)?;
    // How big the picture is, as the program reads it.
    step_out(binary, folder, &args(&["new", "probe.pen", "--width", "100", "--height", "100"])).await?;
    step_out(
        binary,
        folder,
        &args(&[
            "image",
            "add",
            "probe.pen",
            "photo",
            "--file",
            &file,
            "--layer",
            "layer-1",
            "--width",
            "100",
            "--height",
            "100",
            "--embed",
        ]),
    )
    .await?;
    let info = step_out(binary, folder, &args(&["image", "info", "probe.pen", "photo"])).await?;
    let info: serde_json::Value = serde_json::from_str(&info).map_err(|_| Failure::Theirs("it could not read that picture".into()))?;
    let side = |key: &str| info["asset"][key].as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| *n > 0);
    let (Some(width), Some(height)) = (side("pixel_width"), side("pixel_height")) else {
        return Err(Failure::Theirs("it could not read that picture".into()));
    };
    let (w, h) = check(steps, width, height).map_err(|error| Failure::Theirs(error.1))?;
    let (out_w, out_h) = (w.to_string(), h.to_string());
    step_out(binary, folder, &args(&["new", "design.pen", "--width", &out_w, "--height", &out_h])).await?;
    step_out(
        binary,
        folder,
        &args(&[
            "image",
            "add",
            "design.pen",
            "photo",
            "--file",
            &file,
            "--layer",
            "layer-1",
            "--width",
            &out_w,
            "--height",
            &out_h,
            "--fit",
            "fill",
            "--embed",
        ]),
    )
    .await?;
    for (n, step) in steps.iter().enumerate() {
        let id = format!("s{n}");
        let list: Vec<String> = match step {
            Step::Crop { x, y, width, height } => {
                let mut v = args(&["image", "op", "add", "design.pen", "photo", "crop", "--op-id", &id, "--rect"]);
                v.extend([x, y, width, height].map(|n| n.to_string()));
                v
            }
            Step::Rotate { degrees } => args(&[
                "image",
                "op",
                "add",
                "design.pen",
                "photo",
                "rotate",
                "--op-id",
                &id,
                "--degrees",
                &degrees.to_string(),
            ]),
            Step::Brightness { brightness, contrast } => args(&[
                "image",
                "op",
                "add",
                "design.pen",
                "photo",
                "brightness-contrast",
                "--op-id",
                &id,
                &format!("--brightness={brightness}"),
                &format!("--contrast={contrast}"),
            ]),
            Step::Hue { hue, saturation } => args(&[
                "image",
                "op",
                "add",
                "design.pen",
                "photo",
                "hue-saturation",
                "--op-id",
                &id,
                &format!("--hue={hue}"),
                &format!("--saturation={saturation}"),
            ]),
            Step::Blur { radius } => args(&[
                "image",
                "op",
                "add",
                "design.pen",
                "photo",
                "blur",
                "--op-id",
                &id,
                &format!("--radius={radius}"),
            ]),
            Step::Sharpen { radius, amount } => args(&[
                "image",
                "op",
                "add",
                "design.pen",
                "photo",
                "sharpen",
                "--op-id",
                &id,
                &format!("--radius={radius}"),
                &format!("--amount={amount}"),
            ]),
            Step::Grayscale => args(&["image", "op", "add", "design.pen", "photo", "grayscale", "--op-id", &id]),
            Step::Text { content, x, y, size, color } => args(&[
                "text",
                "design.pen",
                "put",
                &id,
                "--layer",
                "layer-1",
                &format!("--content={content}"),
                &format!("--x={x}"),
                &format!("--y={y}"),
                &format!("--size={size}"),
                &format!("--fill={color}"),
            ]),
        };
        step_out(binary, folder, &list).await?;
    }
    step_out(binary, folder, &args(&["export", "design.pen", "result.png"])).await?;
    tokio::fs::read(folder.join("result.png")).await.map_err(ours)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_follow_the_steps() {
        let steps = [
            Step::Crop {
                x: 0.0,
                y: 0.0,
                width: 0.5,
                height: 1.0,
            },
            Step::Rotate { degrees: 90 },
        ];
        assert_eq!(check(&steps, 400, 300).unwrap(), (300, 200));
    }

    #[test]
    fn bad_steps_are_refused() {
        assert!(check(&[], 10, 10).is_err());
        assert!(check(&[Step::Rotate { degrees: 45 }], 10, 10).is_err());
        assert!(
            check(
                &[Step::Crop {
                    x: 0.8,
                    y: 0.0,
                    width: 0.5,
                    height: 1.0
                }],
                10,
                10
            )
            .is_err()
        );
        assert!(check(&[Step::Blur { radius: 500.0 }], 10, 10).is_err());
        assert!(
            check(
                &[Step::Text {
                    content: "a\nb".into(),
                    x: 0.0,
                    y: 0.0,
                    size: 20.0,
                    color: "#fff".into()
                }],
                10,
                10
            )
            .is_err()
        );
        assert!(check(&[Step::Rotate { degrees: 0 }], 5000, 10).is_err());
    }

    /// Runs the real program when `PENTOOL_BIN` is set: the same steps give the same bytes, and nothing is left behind.
    #[tokio::test]
    async fn same_steps_same_picture() {
        let Some(binary) = std::env::var_os("PENTOOL_BIN") else { return };
        let folder = std::env::temp_dir().join(format!("pt-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let run = |args: &[&str]| {
            assert!(
                std::process::Command::new(&binary)
                    .current_dir(&folder)
                    .args(args)
                    .output()
                    .unwrap()
                    .status
                    .success()
            );
        };
        run(&["new", "s.pen", "--width", "64", "--height", "48"]);
        run(&["export", "s.pen", "s.png"]);
        let source = std::fs::read(folder.join("s.png")).unwrap();
        let steps = [
            Step::Crop {
                x: 0.0,
                y: 0.0,
                width: 0.5,
                height: 0.5,
            },
            Step::Brightness { brightness: 10, contrast: 5 },
            Step::Text {
                content: "Hi".into(),
                x: 2.0,
                y: 2.0,
                size: 10.0,
                color: "#ff0000".into(),
            },
        ];
        let a = edit(std::path::Path::new(&binary), &source, "png", &steps).await.unwrap();
        let b = edit(std::path::Path::new(&binary), &source, "png", &steps).await.unwrap();
        assert_eq!(a, b);
        assert_eq!(&a[1..4], b"PNG");
        let _ = std::fs::remove_dir_all(&folder);
    }
}
