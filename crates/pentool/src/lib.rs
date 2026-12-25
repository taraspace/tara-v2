//! Pentool 1.0: Tara's picture engine, part of the core. A design is a small JSON document (`model`), changed by
//! operations (`ops`) and turned into one scene (`scene`) that every output is drawn from (`export`). `photo` edits
//! a picture in fixed steps. No files, no network, no process of its own: bytes in, bytes out.
//!
//! It runs inside the core, so anything a person can send is bounded here (`limits`) and a long call stops at its
//! `Deadline`.
#![forbid(unsafe_code)]

mod export;
mod fonts;
mod geometry;
mod import;
mod model;
mod ops;
mod photo;
mod scene;
mod text;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

pub use export::{Drawn, Format, Options, Part};
pub use fonts::families;
pub use model::Doc;
pub use ops::{Applied, Changed, OPERATIONS};
pub use photo::{CompareLayout, Compared, Edited, Facts, STEPS, Step, check as check_steps, compare, describe, edit as edit_photo, mask, prepare, preview};

/// The operations, for whoever writes them. The same words are given to Tara.
pub const GUIDE: &str = include_str!("../GUIDE.md");

/// What went wrong, in words for the person (or model) who asked.
pub type Result<T> = std::result::Result<T, String>;

/// Pictures a design shows, by the name it knows them by. The caller fetches them; the engine never does.
pub type Pictures = HashMap<String, Arc<Vec<u8>>>;

pub mod limits {
    /// Canvas and picture sides, in pixels.
    pub const EDGE: f64 = 8192.0;
    pub const PIXELS: f64 = 40_000_000.0;
    /// A photo as it arrives; it is scaled down to the caller's edge as soon as it is read.
    pub const PHOTO_PIXELS: u64 = 60_000_000;
    pub const NODES: usize = 5_000;
    pub const DEPTH: usize = 16;
    pub const PAGES: usize = 50;
    pub const LAYERS: usize = 100;
    pub const NUMBER: f64 = 100_000.0;
    pub const TEXT: usize = 20_000;
    pub const PATH: usize = 200_000;
    pub const STOPS: usize = 32;
    pub const BLUR: f64 = 200.0;
    /// Shadows, blurs and blends each need a buffer of their own while drawing.
    pub const EFFECTS: usize = 200;
    pub const STEPS: usize = 24;
}

/// When to stop. Checked between operations and steps, never inside one: each of those is bounded by `limits`.
#[derive(Clone, Copy, Debug)]
pub struct Deadline(Instant);

impl Deadline {
    pub fn after(time: Duration) -> Self {
        Self(Instant::now() + time)
    }

    pub(crate) fn check(&self) -> Result<()> {
        if Instant::now() < self.0 {
            Ok(())
        } else {
            Err("That took too long; try something smaller".into())
        }
    }
}
