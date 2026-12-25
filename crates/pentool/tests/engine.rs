//! What a person can ask for works, what they cannot is refused, and nothing changes when it is.
use std::sync::Arc;
use std::time::Duration;

use pentool::{CompareLayout, Deadline, Doc, Format, Options, Pictures, Step, compare, edit_photo};
use serde_json::{Value, json};

fn soon() -> Deadline {
    Deadline::after(Duration::from_secs(60))
}

fn options(format: Format) -> Options {
    Options {
        format,
        page: None,
        edge: None,
        transparent: false,
        quality: 90,
    }
}

fn made(operations: Value) -> Doc {
    let mut doc = Doc::new(400, 300).unwrap();
    doc.apply(operations.as_array().unwrap(), &soon()).unwrap();
    doc
}

fn refused(doc: &mut Doc, operation: Value) -> String {
    let before = doc.to_json();
    let error = doc
        .apply(
            &[
                json!({"type": "put-shape", "id": "extra", "shape": "circle", "cx": 5, "cy": 5, "r": 5}),
                operation,
            ],
            &soon(),
        )
        .unwrap_err();
    assert_eq!(doc.to_json(), before, "a refused batch changed the design");
    error
}

fn pixels(doc: &Doc, pictures: &Pictures) -> image::RgbaImage {
    let drawn = doc.draw(&options(Format::Png), pictures, &soon()).unwrap();
    image::load_from_memory(&drawn.bytes).unwrap().into_rgba8()
}

fn photo(width: u32, height: u32) -> Vec<u8> {
    let picture = image::RgbImage::from_fn(width, height, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90]));
    let mut out = std::io::Cursor::new(vec![]);
    picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn everything() -> Doc {
    made(json!([
        {"type": "set-style", "name": "brand", "value": "#ff0000"},
        {"type": "put-shape", "id": "box", "shape": "rect", "x": 10, "y": 10, "width": 100, "height": 60, "radius": 8, "fill": "$brand", "shadow": {"blur": 6, "y": 3}},
        {"type": "put-shape", "id": "dot", "shape": "circle", "cx": 200, "cy": 60, "r": 30, "fill": "rgba(0,0,255,0.5)"},
        {"type": "put-shape", "id": "star", "shape": "star", "x": 250, "y": 20, "width": 80, "height": 80, "fill": {"type": "linear", "angle": 90, "stops": [{"offset": 0, "color": "gold"}, {"offset": 1, "color": "#f00"}]}},
        {"type": "put-shape", "id": "arrow", "shape": "arrow", "x1": 20, "y1": 150, "x2": 120, "y2": 150, "stroke": "#000", "strokeWidth": 4},
        {"type": "put-path", "id": "wave", "d": "M150 150 q 20 -30 40 0 t 40 0", "stroke": "#080", "stroke_width": 3, "fill": "none"},
        {"type": "put-text", "id": "title", "text": "Hello မြန်မာ ไทย", "x": 20, "y": 220, "size": 28, "weight": "bold"},
        {"type": "put-text", "id": "box-text", "content": "These words wrap in a narrow box", "x": 250, "top": 180, "width": 120, "height": 60, "fit": true, "size": 30},
        {"type": "put-svg", "id": "logo", "svg": "<svg viewBox='0 0 10 10' xmlns='http://www.w3.org/2000/svg'><rect width='10' height='10' fill='#0f0'/></svg>", "x": 340, "y": 250, "width": 40, "height": 40}
    ]))
}

#[test]
fn every_format_draws_and_the_design_survives_saving() {
    let doc = everything();
    let again = Doc::parse(&doc.to_json()).unwrap();
    assert_eq!(again.to_json(), doc.to_json());
    let none = Pictures::new();
    for (format, start) in [
        (Format::Png, &b"\x89PNG"[..]),
        (Format::Jpeg, b"\xff\xd8"),
        (Format::Webp, b"RIFF"),
        (Format::Pdf, b"%PDF"),
        (Format::Svg, b"<svg"),
    ] {
        let first = doc.draw(&options(format), &none, &soon()).unwrap();
        assert!(first.bytes.starts_with(start), "{format:?}");
        // The PDF writer numbers its objects in no fixed order; every picture is the same to the byte.
        let second = again.draw(&options(format), &none, &soon()).unwrap();
        assert!(format == Format::Pdf || first.bytes == second.bytes, "{format:?} is not the same twice");
    }
    let picture = pixels(&doc, &none);
    assert_eq!(picture.dimensions(), (400, 300));
    assert_eq!(picture.get_pixel(60, 40).0, [255, 0, 0, 255]);
    assert_eq!(picture.get_pixel(200, 60).0[2], 255);
    assert_eq!(picture.get_pixel(360, 270).0, [0, 255, 0, 255]);
    let ink = picture
        .enumerate_pixels()
        .filter(|(x, y, p)| *x < 240 && (195..230).contains(y) && p[0] < 100)
        .count();
    assert!(ink > 300, "the words were not drawn");
}

#[test]
fn putting_again_changes_only_what_is_sent() {
    let mut doc = everything();
    doc.apply(
        json!([{"type": "put-shape", "id": "box", "shape": "rect", "fill": "#0000ff"}])
            .as_array()
            .unwrap(),
        &soon(),
    )
    .unwrap();
    let doc: Value = serde_json::from_str(&doc.to_json()).unwrap();
    let first = &doc["pages"][0]["layers"][0]["nodes"][0];
    assert_eq!((&first["id"], &first["width"], &first["radius_x"]), (&json!("box"), &json!(100), &json!(8)));
    assert_eq!(first["style"]["fill"]["fallback"], "#0000ff");
    assert!(first["shadow"].is_object());
    assert_eq!(doc["revision"], 2);
}

fn area(doc: &mut Doc, id: &str) -> (f64, f64, f64, f64) {
    let done = doc.apply(&[json!({"type": "set", "id": id, "visible": true})], &soon()).unwrap();
    let c = &done.changed[0];
    (c.x, c.y, c.width, c.height)
}

#[test]
fn moving_turning_grouping_and_ordering() {
    let mut doc = everything();
    let run = |doc: &mut Doc, ops: Value| doc.apply(ops.as_array().unwrap(), &soon()).unwrap();
    run(&mut doc, json!([{"type": "place", "id": "box", "x": 0, "y": 0, "width": 50}]));
    assert_eq!(area(&mut doc, "box"), (0.0, 0.0, 50.0, 30.0));
    run(&mut doc, json!([{"type": "rotate", "id": "box", "degrees": 90}]));
    assert_eq!(area(&mut doc, "box"), (10.0, -10.0, 30.0, 50.0));
    // A turned shape stays where it is when its size changes back and forth.
    run(&mut doc, json!([{"type": "set", "id": "box", "rotate": 0}]));
    assert_eq!(area(&mut doc, "box"), (0.0, 0.0, 50.0, 30.0));
    run(
        &mut doc,
        json!([{"type": "create-group", "id": "g", "ids": ["dot", "box"]}, {"type": "move", "ids": ["g"], "dx": 10, "dy": 5}]),
    );
    assert_eq!(area(&mut doc, "box"), (10.0, 5.0, 50.0, 30.0));
    run(
        &mut doc,
        json!([{"type": "rotate", "id": "g", "degrees": 180}, {"type": "rotate", "id": "g", "degrees": 180}, {"type": "reparent", "id": "box", "layer": "layer-1"}]),
    );
    let (x, y, w, h) = area(&mut doc, "box");
    assert!((x - 10.0).abs() < 0.02 && (y - 5.0).abs() < 0.02 && (w - 50.0).abs() < 0.02 && (h - 30.0).abs() < 0.02);
    run(
        &mut doc,
        json!([{"type": "ungroup", "id": "g"}, {"type": "order", "id": "title", "to": "back"}, {"type": "duplicate", "id": "logo", "new_id": "logo-b"}, {"type": "delete", "ids": ["star", "gone"]}]),
    );
    let value: Value = serde_json::from_str(&doc.to_json()).unwrap();
    let ids: Vec<&str> = value["pages"][0]["layers"][0]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|n| n["id"].as_str())
        .collect();
    assert_eq!(ids[0], "title");
    assert!(ids.contains(&"logo-b") && !ids.contains(&"star") && !ids.contains(&"g"));
    run(
        &mut doc,
        json!([{"type": "align", "ids": ["dot"], "horizontal": "center", "vertical": "middle"}]),
    );
    let (x, y, w, h) = area(&mut doc, "dot");
    assert_eq!((x + w / 2.0, y + h / 2.0), (200.0, 150.0));
    run(
        &mut doc,
        json!([{"type": "arrange", "ids": ["box", "dot", "logo"], "direction": "row", "gap": 10, "x": 0, "y": 0}]),
    );
    assert_eq!(area(&mut doc, "dot").0, 60.0);
}

#[test]
fn a_style_repaints_what_follows_it_and_pages_are_their_own() {
    let mut doc = everything();
    doc.apply(json!([{"type": "set-style", "name": "brand", "value": "#00ff00"}, {"type": "add-page", "id": "two", "background": "#123456"}, {"type": "put-shape", "id": "b2", "page": "two", "shape": "rect", "x": 0, "y": 0, "width": 9, "height": 9, "fill": "#fff"}]).as_array().unwrap(), &soon()).unwrap();
    assert_eq!(pixels(&doc, &Pictures::new()).get_pixel(60, 40).0, [0, 255, 0, 255]);
    let two = doc
        .draw(
            &Options {
                page: Some("two".into()),
                ..options(Format::Png)
            },
            &Pictures::new(),
            &soon(),
        )
        .unwrap();
    assert_eq!(
        image::load_from_memory(&two.bytes).unwrap().into_rgba8().get_pixel(100, 100).0,
        [0x12, 0x34, 0x56, 255]
    );
    let pdf = doc.draw(&options(Format::Pdf), &Pictures::new(), &soon()).unwrap().bytes;
    assert!(String::from_utf8_lossy(&pdf).contains("/Count 2"));
}

#[test]
fn new_objects_without_an_id_get_one() {
    let mut doc = Doc::new(400, 300).unwrap();
    let applied = doc
        .apply(
            json!([
                {"type": "put-shape", "shape": "circle", "cx": 20, "cy": 20, "r": 10, "fill": "#f00"},
                {"type": "put-text", "content": "Hi", "x": 10, "y": 50},
                {"type": "put-shape", "shape": "circle", "cx": 60, "cy": 20, "r": 10, "fill": "#0f0"}
            ])
            .as_array()
            .unwrap(),
            &soon(),
        )
        .unwrap();
    let ids: Vec<&str> = applied.changed.iter().map(|changed| changed.id.as_str()).collect();
    assert_eq!(ids, ["circle-1", "text-1", "circle-2"]);
}

#[test]
fn restoration_steps_run_and_are_deterministic() {
    let source = photo(80, 60);
    let steps: Vec<Step> = serde_json::from_value(json!([
        {"op": "denoise", "radius": 1.5, "strength": 60},
        {"op": "despeckle", "threshold": 30},
        {"op": "clarity", "radius": 8, "amount": 40},
        {"op": "tint", "color": "#b07a4a", "amount": 30},
        {"op": "stroke", "tool": "clone", "points": [[0.2, 0.2], [0.3, 0.25]], "radius": 0.05, "source": {"dx": 0.1, "dy": 0.05}},
        {"op": "stroke", "tool": "heal", "points": [[0.4, 0.4], [0.5, 0.45]], "radius": 0.05, "source": {"dx": -0.1, "dy": 0.0}},
        {"op": "stroke", "tool": "smudge", "points": [[0.5, 0.5], [0.7, 0.6]], "radius": 0.04},
        {"op": "stroke", "tool": "dodge", "points": [[0.3, 0.3]], "radius": 0.05, "strength": 0.5},
        {"op": "stroke", "tool": "burn", "points": [[0.6, 0.3]], "radius": 0.05, "strength": 0.5},
        {"op": "stroke", "tool": "blur", "points": [[0.2, 0.7]], "radius": 0.05},
        {"op": "stroke", "tool": "sharpen", "points": [[0.4, 0.7]], "radius": 0.05},
        {"op": "stroke", "tool": "saturate", "points": [[0.6, 0.7]], "radius": 0.05, "strength": 0.5},
        {"op": "stroke", "tool": "desaturate", "points": [[0.7, 0.7]], "radius": 0.05, "strength": 0.5},
        {"op": "stroke", "tool": "paint", "points": [[0.8, 0.5]], "radius": 0.03, "color": "#ff0000", "opacity": 0.5},
        {"op": "stroke", "tool": "patch", "points": [[0.2, 0.4], [0.3, 0.45]], "radius": 0.05, "source": {"dx": 0.1, "dy": 0.0}},
        {"op": "stroke", "tool": "inpaint", "points": [[0.7, 0.2], [0.8, 0.25]], "radius": 0.03},
        {"op": "descratch", "threshold": 18, "radius": 2, "strength": 80}
    ]))
    .unwrap();
    let first = edit_photo(&source, &steps, 4096, Format::Png, &soon()).unwrap();
    let second = edit_photo(&source, &steps, 4096, Format::Png, &soon()).unwrap();
    assert_eq!(first.bytes, second.bytes);
    assert_ne!(first.bytes, source);
    let bad: Vec<Step> = serde_json::from_value(json!([{"op": "stroke", "tool": "clone", "points": [[0.5, 0.5]], "radius": 0.05}])).unwrap();
    assert!(edit_photo(&source, &bad, 4096, Format::Png, &soon()).is_err());
    let bad: Vec<Step> = serde_json::from_value(json!([{"op": "stroke", "tool": "paint", "points": [[0.5, 0.5]], "radius": 0.05}])).unwrap();
    assert!(edit_photo(&source, &bad, 4096, Format::Png, &soon()).is_err());
}

/// Grain is clearly softer after `denoise` with no strength said.
#[test]
fn denoise_takes_grain_away() {
    let grain = |x: u32, y: u32| if (x * 7 + y * 13) % 5 < 2 { 132u8 } else { 120 };
    let picture = image::RgbImage::from_fn(120, 90, |x, y| image::Rgb([grain(x, y); 3]));
    let mut source = std::io::Cursor::new(vec![]);
    picture.write_to(&mut source, image::ImageFormat::Png).unwrap();
    let done = edit_photo(source.get_ref(), &steps(json!([{"op": "denoise", "radius": 2}])), 4096, Format::Png, &soon()).unwrap();
    let after = image::load_from_memory(&done.bytes).unwrap().to_rgb8();
    let spread = |picture: &image::RgbImage| {
        let inside: Vec<u8> = picture
            .enumerate_pixels()
            .filter(|(x, y, _)| (10..110).contains(x) && (10..80).contains(y))
            .map(|(_, _, p)| p[0])
            .collect();
        inside.iter().max().unwrap() - inside.iter().min().unwrap()
    };
    assert_eq!(spread(&picture), 12);
    assert!(spread(&after) <= 8, "still {}", spread(&after));
}

/// Bright scratches of one to five pixels are gone after `descratch` as it is when nothing is said, on dark and
/// light ground; a small light thing that is no scratch stays.
#[test]
fn descratch_takes_scratches_away_and_leaves_the_rest() {
    for ground in [60u8, 120, 170] {
        let picture = image::RgbImage::from_fn(400, 300, |x, y| {
            let slant = x as i64 - y as i64 / 10;
            let scratch = [(60, 1), (120, 2), (180, 3), (240, 5)]
                .iter()
                .any(|(at, wide)| (*at..at + wide).contains(&slant));
            let light = (320..350).contains(&x) && (100..130).contains(&y);
            image::Rgb(if scratch {
                [250, 246, 235]
            } else if light {
                [230; 3]
            } else {
                [ground; 3]
            })
        });
        let mut source = std::io::Cursor::new(vec![]);
        picture.write_to(&mut source, image::ImageFormat::Png).unwrap();
        let done = edit_photo(source.get_ref(), &steps(json!([{"op": "descratch"}])), 4096, Format::Png, &soon()).unwrap();
        let after = image::load_from_memory(&done.bytes).unwrap().to_rgb8();
        let worst = |from: i64, to: i64| {
            (0..300u32)
                .flat_map(|y| (from..to).map(move |x| (x, y)))
                .map(|(x, y)| after.get_pixel((x + i64::from(y) / 10) as u32, y)[0].abs_diff(ground))
                .max()
                .unwrap()
        };
        let left = [worst(55, 66), worst(115, 127), worst(175, 188), worst(235, 250)];
        assert!(
            left.iter().all(|off| *off <= 12),
            "on {ground}, scratches of 1, 2, 3 and 5 pixels are still off by {left:?}"
        );
        assert_eq!(after.get_pixel(335, 115)[0], 230);
    }
}

#[test]
fn compare_shows_before_and_after_and_measures_them() {
    let source = photo(80, 60);
    let steps: Vec<Step> = serde_json::from_value(json!([{"op": "brightness", "brightness": 30}])).unwrap();
    let after = edit_photo(&source, &steps, 4096, Format::Png, &soon()).unwrap().bytes;
    let side = compare(&source, &after, CompareLayout::SideBySide, &soon()).unwrap();
    assert_eq!((side.width, side.height), (168, 60));
    assert_eq!(&side.bytes[..8], b"\x89PNG\r\n\x1a\n");
    assert!(side.metrics["changedPercent"].as_f64().unwrap() > 0.0);
    assert_eq!(compare(&source, &after, CompareLayout::Split, &soon()).unwrap().width, 80);
    assert_eq!(compare(&source, &after, CompareLayout::Difference, &soon()).unwrap().width, 80);
}

#[test]
fn bad_operations_are_refused_whole_and_say_why() {
    let mut doc = everything();
    for (operation, says) in [
        (json!({"type": "explode"}), "is not an operation"),
        (json!({"type": "put-shape", "id": "n", "shape": "rect", "x": 1}), "missing"),
        (json!({"type": "put-shape", "id": "n", "shape": "blob"}), "not a shape"),
        (json!({"type": "set", "id": "nobody", "fill": "#fff"}), "There is no object"),
        (json!({"type": "set", "id": "box", "colr": "#fff"}), "it takes"),
        (json!({"type": "set", "id": "box", "fill": "notacolour"}), ""),
        (json!({"type": "set", "id": "box", "fill": "$nope"}), "no style"),
        (json!({"type": "set", "id": "box", "fill": "url(#x)"}), ""),
        (json!({"type": "set", "id": "box", "blend": "x;y"}), "blend"),
        (json!({"type": "set", "id": "box", "opacity": 5}), "opacity"),
        (json!({"type": "set", "id": "box", "x": 1e9}), "number"),
        (json!({"type": "put-path", "id": "p", "d": "hello"}), ""),
        (
            json!({"type": "put-text", "id": "t", "content": "x", "x": 0, "y": 0, "layer": "none"}),
            "layer-1",
        ),
        (
            json!({"type": "put-svg", "id": "s", "svg": "<svg xmlns='http://www.w3.org/2000/svg'><image href='http://x/y.png'/></svg>"}),
            "",
        ),
        (json!({"type": "put-svg", "id": "s", "svg": "<!DOCTYPE x [<!ENTITY a 'b'>]><svg/>"}), ""),
        (json!({"type": "set-canvas", "width": 100000}), "canvas"),
        (json!({"type": "delete-page", "id": "page-1"}), "at least one"),
        (json!({"type": "rename", "id": "dot", "new_id": "box"}), ""),
        (json!("text"), ""),
    ] {
        let error = refused(&mut doc, operation.clone());
        assert!(error.contains(says), "{operation}: {error}");
    }
    for source in [
        "",
        "{}",
        "[]",
        r#"{"format":"pentool","version":3,"pages":[]}"#,
        r#"{"format":"pentool","version":4,"pages":[]}"#,
    ] {
        assert!(Doc::parse(source).is_err());
    }
    let late = Deadline::after(Duration::ZERO);
    assert!(doc.draw(&options(Format::Png), &Pictures::new(), &late).is_err());
}

#[test]
fn a_group_cannot_go_inside_itself() {
    let mut doc = made(json!([
        {"type": "create-group", "id": "a"}, {"type": "create-group", "id": "b", "group": "a"},
        {"type": "put-shape", "id": "s", "shape": "rect", "x": 0, "y": 0, "width": 5, "height": 5, "group": "b"}
    ]));
    refused(&mut doc, json!({"type": "reparent", "id": "a", "group": "b"}));
    refused(&mut doc, json!({"type": "reparent", "id": "a", "group": "a"}));
}

#[test]
fn pictures_are_laid_in_and_a_missing_one_is_told() {
    let doc = made(json!([{"type": "put-image", "id": "p", "picture": "cat.png", "x": 0, "y": 0, "width": 400, "height": 300, "radius": 20}]));
    assert_eq!(doc.pictures(), ["cat.png"]);
    let have = Pictures::from([("cat.png".to_owned(), Arc::new(photo(3000, 2000)))]);
    let picture = pixels(&doc, &have);
    assert_eq!(picture.get_pixel(1, 1).0, [255, 255, 255, 255]);
    assert_ne!(picture.get_pixel(200, 150).0, [255, 255, 255, 255]);
    assert!(!doc.draw(&options(Format::Png), &Pictures::new(), &soon()).unwrap().notes.is_empty());
    let broken = Pictures::from([("cat.png".to_owned(), Arc::new(b"not a picture".to_vec()))]);
    let _ = doc.draw(&options(Format::Png), &broken, &soon());
}

fn steps(value: Value) -> Vec<Step> {
    serde_json::from_value(value).unwrap()
}

#[test]
fn photo_steps_run_in_order_and_twice_the_same() {
    let all = steps(json!([
        {"op": "crop", "x": 0, "y": 0, "width": 0.5, "height": 1}, {"op": "rotate", "degrees": 90}, {"op": "auto"}, {"op": "brightness", "brightness": 10, "contrast": 20},
        {"op": "levels", "black": 5, "white": 250, "gamma": 1.1}, {"op": "temperature", "temperature": 20}, {"op": "hue", "hue": 30, "saturation": 10}, {"op": "sepia"},
        {"op": "exposure", "stops": 0.5}, {"op": "tone", "highlights": -40, "shadows": 30, "whites": 5, "blacks": -5}, {"op": "vibrance", "vibrance": 40},
        {"op": "curves", "points": [[0, 0], [128, 150], [255, 255]], "channel": "red"}, {"op": "color", "range": "blue", "hue": -10, "saturation": 40, "lightness": 10},
        {"op": "invert"}, {"op": "grayscale"}, {"op": "blur", "radius": 2}, {"op": "sharpen", "radius": 1, "amount": 80}, {"op": "vignette", "amount": 30},
        {"op": "flip", "direction": "horizontal"}, {"op": "resize", "width": 100}, {"op": "text", "content": "Hi မြန်မာ", "x": 5, "y": 5, "size": 20, "color": "#ffffff"},
        {"op": "round", "radius": 0.1}, {"op": "opacity", "opacity": 0.9}
    ]));
    let source = photo(200, 100);
    let one = edit_photo(&source, &all, 4096, Format::Png, &soon()).unwrap();
    assert_eq!((one.width, one.height), (100, 100));
    assert_eq!(one.bytes, edit_photo(&source, &all, 4096, Format::Png, &soon()).unwrap().bytes);
    let tilted = edit_photo(&source, &steps(json!([{"op": "rotate", "degrees": 45}])), 4096, Format::Png, &soon()).unwrap();
    assert!(tilted.width > 200);
    let small = edit_photo(&photo(1000, 500), &steps(json!([{"op": "invert"}])), 256, Format::Jpeg, &soon()).unwrap();
    assert_eq!((small.width, small.height), (256, 128));
}

#[test]
fn a_blur_keeps_a_flat_picture_flat_and_grey_is_grey() {
    let flat = image::RgbImage::from_pixel(64, 64, image::Rgb([200, 100, 50]));
    let mut out = std::io::Cursor::new(vec![]);
    flat.write_to(&mut out, image::ImageFormat::Png).unwrap();
    for radius in [0.3, 1.0, 7.5, 50.0] {
        let done = edit_photo(out.get_ref(), &steps(json!([{"op": "blur", "radius": radius}])), 4096, Format::Png, &soon()).unwrap();
        assert!(
            image::load_from_memory(&done.bytes)
                .unwrap()
                .into_rgb8()
                .pixels()
                .all(|p| p.0 == [200, 100, 50]),
            "{radius}"
        );
    }
    let grey = edit_photo(out.get_ref(), &steps(json!([{"op": "grayscale"}])), 4096, Format::Png, &soon()).unwrap();
    let p = image::load_from_memory(&grey.bytes).unwrap().into_rgb8().get_pixel(3, 3).0;
    assert!(p[0] == p[1] && p[1] == p[2]);
}

/// One flat colour through one step.
fn shade(colour: [u8; 3], step: Value) -> [i32; 3] {
    let mut out = std::io::Cursor::new(vec![]);
    image::RgbImage::from_pixel(2, 2, image::Rgb(colour))
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    let done = edit_photo(out.get_ref(), &steps(json!([step])), 4096, Format::Png, &soon()).unwrap();
    image::load_from_memory(&done.bytes).unwrap().into_rgb8().get_pixel(0, 0).0.map(i32::from)
}

#[test]
fn fine_controls_change_only_their_own_part() {
    // Shadows lift the dark grey much and the light one hardly; highlights the other way round.
    let lift = |grey: u8, step: Value| shade([grey; 3], step)[0] - i32::from(grey);
    let (dark, light) = (
        lift(50, json!({"op": "tone", "shadows": 100})),
        lift(220, json!({"op": "tone", "shadows": 100})),
    );
    assert!(dark > 20 && (0..4).contains(&light), "{dark} {light}");
    let (dark, light) = (
        lift(50, json!({"op": "tone", "highlights": -100})),
        lift(205, json!({"op": "tone", "highlights": -100})),
    );
    assert!((-4..=0).contains(&dark) && light < -20, "{dark} {light}");
    // The strongest settings never turn a lighter grey into a darker one.
    for (a, b) in [(100, 100), (-100, -100), (100, -100), (-100, 100)] {
        let all: Vec<i32> = (0..=255)
            .step_by(15)
            .map(|v| shade([v; 3], json!({"op": "tone", "shadows": a, "highlights": b, "whites": a, "blacks": b}))[0])
            .collect();
        assert!(all.is_sorted(), "{a} {b} {all:?}");
    }
    // One colour range: the blue moves, the red and the grey do not.
    let bluer = json!({"op": "color", "range": "blue", "saturation": 80, "lightness": -30});
    assert_ne!(shade([90, 120, 200], bluer.clone()), [90, 120, 200]);
    assert_eq!(shade([200, 60, 50], bluer.clone()), [200, 60, 50]);
    assert_eq!(shade([128, 128, 128], bluer), [128, 128, 128]);
    // Turning a pure red a third of the wheel is a pure green.
    assert_eq!(shade([255, 0, 0], json!({"op": "color", "range": "red", "hue": 120})), [0, 255, 0]);
    // A step set to nothing changes nothing.
    for still in [
        json!({"op": "exposure", "stops": 0}),
        json!({"op": "tone"}),
        json!({"op": "vibrance", "vibrance": 0}),
        json!({"op": "curves", "points": [[0, 0], [255, 255]]}),
        json!({"op": "color", "range": "orange"}),
    ] {
        assert_eq!(shade([201, 120, 37], still.clone()), [201, 120, 37], "{still}");
    }
    assert_eq!(
        shade(
            [100, 100, 100],
            json!({"op": "curves", "points": [[0, 0], [100, 180], [255, 255]], "channel": "green"})
        ),
        [100, 180, 100]
    );
}

#[test]
fn a_part_left_out_changes_nothing() {
    for (short, whole) in [
        (
            json!({"op": "brightness", "contrast": 18}),
            json!({"op": "brightness", "brightness": 0, "contrast": 18}),
        ),
        (json!({"op": "hue", "saturation": -18}), json!({"op": "hue", "hue": 0, "saturation": -18})),
        (
            json!({"op": "levels", "black": 20}),
            json!({"op": "levels", "black": 20, "white": 255, "gamma": 1}),
        ),
        (
            json!({"op": "temperature", "tint": 9}),
            json!({"op": "temperature", "temperature": 0, "tint": 9}),
        ),
    ] {
        assert_eq!(shade([200, 90, 40], short), shade([200, 90, 40], whole));
    }
}

#[test]
fn bad_photo_steps_are_refused() {
    let source = photo(20, 20);
    for bad in [
        json!([]),
        json!([{"op": "crop", "x": 0.6, "y": 0, "width": 0.6, "height": 1}]),
        json!([{"op": "blur", "radius": 5000}]),
        json!([{"op": "resize"}]),
        json!([{"op": "exposure", "stops": 9}]),
        json!([{"op": "tone", "shadows": 101}]),
        json!([{"op": "curves", "points": [[0, 0]]}]),
        json!([{"op": "curves", "points": [[10, 0], [10, 50]]}]),
        json!([{"op": "resize", "width": 999999}]),
        json!([{"op": "text", "content": "", "x": 0, "y": 0, "size": 20, "color": "#fff"}]),
        json!([{"op": "text", "content": "a", "x": 0, "y": 0, "size": 20, "color": "<svg>"}]),
        Value::Array(vec![json!({"op": "invert"}); 25]),
    ] {
        assert!(edit_photo(&source, &steps(bad.clone()), 4096, Format::Png, &soon()).is_err(), "{bad}");
    }
    assert!(serde_json::from_value::<Step>(json!({"op": "blur", "radius": 1, "file": "/etc/passwd"})).is_err());
    assert!(edit_photo(b"nonsense", &steps(json!([{"op": "invert"}])), 4096, Format::Png, &soon()).is_err());
    assert!(edit_photo(&source[..40], &steps(json!([{"op": "invert"}])), 4096, Format::Png, &soon()).is_err());
}

#[test]
fn a_background_the_editor_cannot_paint_comes_drawn() {
    let mut doc = Doc::new(100, 100).unwrap();
    assert!(doc.ground(None).unwrap().is_none());
    let gradient = json!({"type": "linear", "angle": 180, "stops": [{"offset": 0, "color": "#ff9900"}, {"offset": 1, "color": "#cc0000"}]});
    let done = doc.apply(&[json!({"type": "set-canvas", "background": gradient})], &soon()).unwrap();
    assert_eq!(done.notes, ["The canvas background was changed"]);
    assert!(doc.ground(None).unwrap().unwrap().contains("linearGradient"));
    for named in ["tomato", "#f80", "rgba(255, 0, 0, 0.5)"] {
        doc.apply(&[json!({"type": "set-canvas", "background": named})], &soon()).unwrap();
        assert!(doc.ground(None).unwrap().is_some(), "{named}");
    }
}

#[test]
fn parts_give_the_editor_each_object() {
    let doc = everything();
    let parts = doc.parts(None, &Pictures::new(), &soon()).unwrap();
    // The flat box-like ones (dot, arrow, wave) are drawn by the editor itself.
    assert_eq!(parts.len(), 5);
    assert!(parts.iter().all(|part| part.width > 0.0 && part.svg.contains("<svg")));
}

#[test]
fn burmese_syllables_stand_side_by_side() {
    let none = Pictures::new();
    // Dark pixels, and the first and last column that has one.
    let ink = |text: &str, align: &str, x: f64| {
        let doc = made(json!([{"type": "put-text", "id": "t", "text": text, "x": x, "y": 150, "size": 40, "align": align, "fill": "#000"}]));
        let picture = pixels(&doc, &none);
        let dark: Vec<u32> = picture.enumerate_pixels().filter(|(_, _, p)| p[0] < 128).map(|(x, _, _)| x).collect();
        (dark.len() as f64, *dark.iter().min().unwrap(), *dark.iter().max().unwrap())
    };
    // A letter drawn over another hides some of its ink.
    let apart: f64 = ["များ", "ပျော်", "ကြောင်း"].iter().map(|word| ink(word, "left", 20.0).0).sum();
    let (together, left, right) = ink("များပျော်ကြောင်း", "left", 20.0);
    assert!(together > apart * 0.97, "{together} of {apart} is left: the syllables overlap");
    // Centred words are centred by all of their width, English ones beside them too.
    for words in ["များပျော်ကြောင်း", "Hi များ 2026 ပျော်"] {
        let (_, left, right) = ink(words, "center", 200.0);
        assert!((left + right).abs_diff(400) <= 8, "{words} runs from {left} to {right}");
    }
    let (_, start, end) = ink("များပျော်ကြောင်း", "right", 390.0);
    assert!(end.abs_diff(390) <= 6 && (end - start).abs_diff(right - left) <= 2, "{start} to {end}");
    // After an English word a Burmese one looks the same as alone: its vowel still goes before its letter.
    let word = |text: &str| {
        let doc = made(json!([{"type": "put-text", "id": "t", "text": text, "x": 390, "y": 150, "size": 40, "align": "right", "fill": "#000"}]));
        image::imageops::crop_imm(&pixels(&doc, &none), 310, 90, 90, 90).to_image()
    };
    let differ = word("ကျော်")
        .pixels()
        .zip(word("Hi ကျော်").pixels())
        .filter(|(a, b)| a[0].abs_diff(b[0]) > 60)
        .count();
    assert!(differ < 20, "{differ} pixels differ");
}

#[test]
fn a_mask_is_white_only_inside_its_area() {
    let mut source = std::io::Cursor::new(vec![]);
    image::RgbaImage::from_pixel(40, 20, image::Rgba([9, 9, 9, 255]))
        .write_to(&mut source, image::ImageFormat::Png)
        .unwrap();
    let source = source.into_inner();
    let mask = image::load_from_memory(&pentool::mask(&source, [0.5, 0.0, 0.25, 0.5]).unwrap())
        .unwrap()
        .to_rgba8();
    assert_eq!(mask.dimensions(), (40, 20));
    assert_eq!(mask.pixels().filter(|pixel| pixel[0] == 255).count(), 100);
    assert_eq!((mask.get_pixel(20, 0)[0], mask.get_pixel(19, 0)[0], mask.get_pixel(25, 10)[0]), (255, 0, 0));
    assert!(pentool::mask(&source, [1.5, 0.0, 0.2, 0.2]).is_err());
    let small = image::load_from_memory(&pentool::prepare(&source, 20).unwrap()).unwrap();
    assert_eq!((small.width(), small.height()), (20, 10));
}

#[test]
fn a_designs_pictures_are_found_inside_groups_and_swapped_in_place() {
    let mut doc = Doc::new(100, 100).unwrap();
    let put = |id: &str| json!({"type": "put-image", "id": id, "picture": format!("{id}.png"), "x": 0, "y": 0, "width": 50, "height": 50});
    let group = json!({"type": "create-group", "id": "g", "ids": ["me"], "clip": true});
    doc.apply(&[put("me"), put("other"), group], &soon()).unwrap();
    doc.apply(&[json!({"type": "set", "id": "me", "picture": "abc/me-cut.png"})], &soon()).unwrap();
    let mut photos = doc.photos();
    photos.sort();
    assert_eq!(
        photos,
        [("me".to_owned(), "abc/me-cut.png".to_owned()), ("other".to_owned(), "other.png".to_owned())]
    );
}

#[test]
fn a_picture_says_what_it_is() {
    let picture = image::RgbaImage::from_fn(300, 100, |x, _| match x {
        0..150 => image::Rgba([200, 16, 46, 255]),
        150..200 => image::Rgba([255, 255, 255, 255]),
        _ => image::Rgba([0, 0, 0, 0]),
    });
    let mut bytes = std::io::Cursor::new(vec![]);
    picture.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    let facts = pentool::describe(&bytes.into_inner()).unwrap();
    assert_eq!((facts.width, facts.height, facts.see_through), (300, 100, true));
    assert_eq!(facts.colors, ["#c8102e", "#ffffff"]);
    assert!(pentool::describe(b"nonsense").is_err());
}

#[test]
fn what_is_see_through_is_seen_and_counted() {
    // A cut-out as the models return it: the old colours are still under what is see-through.
    let photo = |cut: bool| {
        let picture = image::RgbaImage::from_fn(100, 100, |x, _| image::Rgba([120, 150, 180, if cut && x < 50 { 0 } else { 255 }]));
        let mut bytes = std::io::Cursor::new(vec![]);
        picture.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        bytes.into_inner()
    };
    let (seen, clear) = pentool::preview(&photo(true), 100).unwrap();
    assert_eq!(clear, 50);
    let seen = image::load_from_memory(&seen).unwrap().into_rgba8();
    assert_eq!((seen.get_pixel(2, 2).0, seen.get_pixel(90, 2).0), ([236, 236, 236, 255], [120, 150, 180, 255]));
    assert_eq!(pentool::preview(&photo(false), 100).unwrap().1, 0);
    let compared = pentool::compare(&photo(false), &photo(true), pentool::CompareLayout::SideBySide, &soon()).unwrap();
    assert!(compared.metrics["changedPercent"].as_f64().unwrap() > 45.0);
    assert_eq!(compared.metrics["after"]["seeThroughPercent"], 50);
}

#[test]
fn clear_empties_one_patch_and_nothing_else() {
    // A red ring on see-through, with grey left in its hole and the same grey far away.
    let picture = image::RgbaImage::from_fn(100, 100, |x, y| match (x, y) {
        (40..60, 40..60) | (0..5, 0..5) => image::Rgba([207, 214, 220, 255]),
        (30..70, 30..70) => image::Rgba([200, 16, 46, 255]),
        _ => image::Rgba([0, 0, 0, 0]),
    });
    let mut bytes = std::io::Cursor::new(vec![]);
    picture.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    let step = steps(json!([{"op": "clear", "x": 0.5, "y": 0.5}]));
    let done = edit_photo(bytes.get_ref(), &step, 4096, Format::Png, &soon()).unwrap();
    let done = image::load_from_memory(&done.bytes).unwrap().into_rgba8();
    assert_eq!([(50, 50), (41, 41), (35, 50), (2, 2)].map(|(x, y)| done.get_pixel(x, y)[3]), [0, 0, 255, 255]);
    assert!(pentool::check_steps(&steps(json!([{"op": "clear", "x": 1.5, "y": 0.5}]))).is_err());
}
