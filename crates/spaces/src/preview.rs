//! Small pictures for lists: made from a photo the first time one is asked for, kept beside it, deleted with it. Who may
//! see one is decided by the routes, exactly as for the photo itself.
use std::io::Cursor;

use bytes::Bytes;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, codecs::jpeg::JpegEncoder};
use sqlx::Row;
use uuid::Uuid;

use crate::{Spaces, data::File};

/// The longest side: sharp in a grid of three on a phone's dense screen.
const SIDE: u32 = 480;
/// A photo this light is sent as it is.
const LIGHT: i64 = 48 * 1024;
/// A picture may claim to be far larger than its file; past this it is not opened.
const MOST_SIDE: u32 = 12_000;
const MOST_MEMORY: u64 = 200 << 20;

/// Pictures opened at once by one copy of the core.
pub(crate) const AT_ONCE: usize = 2;

pub(crate) fn key(photo: &str) -> String {
    format!("{photo}.small")
}

/// Whether a list is better off with a preview. A GIF would stop moving, so it stays itself.
pub(crate) fn wanted(file: &File) -> bool {
    file.size > LIGHT && matches!(file.content_type.as_str(), "image/jpeg" | "image/png" | "image/webp")
}

/// JPEG, or PNG for a picture one can see through. `None` when it cannot be opened, or a small one would be no lighter.
fn make(photo: &[u8]) -> Option<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(photo)).with_guessed_format().ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MOST_SIDE);
    limits.max_image_height = Some(MOST_SIDE);
    limits.max_alloc = Some(MOST_MEMORY);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let way_up = decoder.orientation().ok()?;
    let mut small = DynamicImage::from_decoder(decoder).ok()?.thumbnail(SIDE, SIDE);
    small.apply_orientation(way_up);
    let mut out = Vec::new();
    let clear = small.color().has_alpha() && small.to_rgba8().pixels().any(|pixel| pixel[3] < 255);
    if clear {
        small.to_rgba8().write_to(&mut Cursor::new(&mut out), ImageFormat::Png).ok()?;
    } else {
        small.to_rgb8().write_with_encoder(JpegEncoder::new_with_quality(&mut out, 78)).ok()?;
    }
    (out.len() < photo.len()).then_some(out)
}

pub(crate) fn kind(small: &[u8]) -> &'static str {
    if small.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else {
        "image/jpeg"
    }
}

impl Spaces {
    /// The small picture of a file the caller has already been let in to see. `None`: send the photo itself.
    pub(crate) async fn preview(&self, space: Uuid, file: &File) -> Option<Bytes> {
        if !wanted(file) {
            return None;
        }
        let photo = file.key(space);
        let small = key(&photo);
        if let Some(kept) = self.storage.find(&small).await.ok()? {
            return Some(kept);
        }
        let _slot = self.previews.acquire().await.ok()?;
        // Someone else may have made it while this one waited.
        if let Some(kept) = self.storage.find(&small).await.ok()? {
            return Some(kept);
        }
        let whole = self.storage.get(&photo).await.ok()?;
        let made = Bytes::from(tokio::task::spawn_blocking(move || make(&whole)).await.ok()??);
        if self.storage.put(&small, made.clone()).await.is_ok() {
            // Deleted meanwhile: its preview must not outlive it.
            let there = sqlx::query("SELECT state <> 'removed' AS there FROM core.space_file WHERE id = $1")
                .bind(file.id)
                .fetch_optional(&self.db)
                .await;
            if !matches!(there, Ok(Some(row)) if row.get::<bool, _>("there")) {
                self.storage.delete(&small).await.ok();
            }
        }
        Some(made)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(side: u32, alpha: u8) -> Vec<u8> {
        // Noise, so it does not shrink to nothing.
        let picture = image::RgbaImage::from_fn(side, side / 2, |x, y| {
            image::Rgba([(x * 7 + y * 13) as u8, (x * y) as u8, (x ^ y) as u8, alpha])
        });
        let mut out = Vec::new();
        picture.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn a_photo_gets_a_small_light_picture() {
        let photo = png(1600, 255);
        let small = make(&photo).unwrap();
        assert_eq!(kind(&small), "image/jpeg");
        assert!(small.len() * 5 < photo.len(), "{} of {}", small.len(), photo.len());
        let opened = image::load_from_memory(&small).unwrap();
        assert_eq!((opened.width(), opened.height()), (SIDE, SIDE / 2));
        // One that can be seen through stays so.
        assert_eq!(kind(&make(&png(1600, 90)).unwrap()), "image/png");
    }

    #[test]
    fn what_is_no_picture_or_far_too_large_is_not_opened() {
        assert!(make(b"not a picture").is_none());
        let mut bomb = png(64, 255);
        // The width a PNG claims is in bytes 16 to 19.
        bomb[16..20].copy_from_slice(&60_000_u32.to_be_bytes());
        assert!(make(&bomb).is_none());
    }
}
