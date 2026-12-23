//! The web editor does the same photo steps in the browser (`apps/web/lib/images/look.ts`). Both sides are held to
//! `look-values.json`: this test checks the engine against it, `apps/web/test/look.test.ts` checks the browser.

use std::time::Duration;

use image::{ImageFormat, RgbaImage};
use pentool::{Deadline, Format, Step, edit_photo};
use serde_json::{Value, json};

const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/look-values.json");

fn cases() -> Vec<Value> {
    vec![
        json!([{"op": "exposure", "stops": 0.7}]),
        json!([{"op": "brightness", "brightness": 12, "contrast": 30}]),
        json!([{"op": "tone", "highlights": -60, "shadows": 50, "whites": 20, "blacks": -30}]),
        json!([{"op": "levels", "black": 12, "white": 230, "gamma": 1.4}]),
        json!([{"op": "temperature", "temperature": 40, "tint": -20}]),
        json!([{"op": "hue", "hue": 35, "saturation": 25}]),
        json!([{"op": "vibrance", "vibrance": 60}]),
        json!([{"op": "color", "range": "blue", "hue": 20, "saturation": 40, "lightness": 30}]),
        json!([{"op": "color", "range": "red", "hue": -15, "saturation": -50, "lightness": -20}]),
        json!([{"op": "grayscale"}]),
        json!([{"op": "sepia"}]),
        json!([{"op": "invert"}]),
        json!([{"op": "auto"}]),
        json!([{"op": "blur", "radius": 2}]),
        json!([{"op": "sharpen", "radius": 1.5, "amount": 80}]),
        json!([{"op": "vignette", "amount": 70}]),
        json!([{"op": "exposure", "stops": -0.4}, {"op": "vibrance", "vibrance": 30}, {"op": "brightness", "contrast": 15, "brightness": 0}]),
    ]
}

fn source() -> RgbaImage {
    RgbaImage::from_fn(12, 10, |x, y| {
        let (x, y) = (x as u8, y as u8);
        image::Rgba([20 + x * 18, 30 + y * 21, 235 - x * 9 - y * 10, 255])
    })
}

#[test]
fn the_engine_and_the_browser_agree() {
    let mut png = std::io::Cursor::new(vec![]);
    source().write_to(&mut png, ImageFormat::Png).unwrap();
    let now: Vec<Value> = cases()
        .into_iter()
        .map(|steps| {
            let list: Vec<Step> = serde_json::from_value(steps.clone()).unwrap();
            let deadline = Deadline::after(Duration::from_secs(20));
            let made = edit_photo(png.get_ref(), &list, 4096, Format::Png, &deadline).unwrap();
            json!({"steps": steps, "pixels": image::load_from_memory(&made.bytes).unwrap().into_rgba8().into_raw()})
        })
        .collect();
    let now = json!({"width": 12, "height": 10, "source": source().into_raw(), "cases": now});
    // `LOOK_VALUES=write cargo test -p pentool --test look_values` after the maths is changed on purpose.
    if std::env::var("LOOK_VALUES").is_ok_and(|v| v == "write") {
        std::fs::write(FILE, now.to_string() + "\n").unwrap();
    }
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(FILE).unwrap()).unwrap();
    // One step of rounding is left for another kind of processor.
    for (kept, now) in kept["cases"].as_array().unwrap().iter().zip(now["cases"].as_array().unwrap()) {
        assert_eq!(kept["steps"], now["steps"]);
        let pairs = kept["pixels"].as_array().unwrap().iter().zip(now["pixels"].as_array().unwrap());
        assert!(
            pairs.into_iter().all(|(a, b)| a.as_i64().unwrap().abs_diff(b.as_i64().unwrap()) <= 1),
            "{}",
            now["steps"]
        );
    }
}
