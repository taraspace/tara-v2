//! Which files a Space takes, judged by their bytes, and what is removed from pictures and videos before they are kept:
//! where and when they were taken, and other notes inside the file. Taken is only what can be shown, played or read:
//! never programs, archives, web pages, or office files with macros.
use tara_db::{Error, Result, bad};

fn unreadable() -> Error {
    bad("This file could not be read. It may be damaged")
}

/// What a file of any other kind is served as: always saved, never opened. Only its owner sees one (`Spaces::add_file`).
pub const OTHER: &str = "application/octet-stream";

/// The type to serve it as. Nothing that a browser would run is accepted.
pub fn kind(name: &str, bytes: &[u8]) -> Result<&'static str> {
    let ending = name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    let found = match bytes {
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, ..] => Some("image/png"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        [b'%', b'P', b'D', b'F', b'-', ..] => Some("application/pdf"),
        [b'I', b'D', b'3', ..] => Some("audio/mpeg"),
        // An MP3 with no tags starts with a frame of sound: its sync bits, then layer III.
        [0xff, second, third, ..] if ending == "mp3" && second & 0xe6 == 0xe2 && third >> 4 != 0x0f => Some("audio/mpeg"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'A', b'V', b'E', ..] => Some("audio/wav"),
        [b'O', b'g', b'g', b'S', ..] => Some("audio/ogg"),
        [b'f', b'L', b'a', b'C', ..] => Some("audio/flac"),
        [_, _, _, _, b'f', b't', b'y', b'p', a, b, c, d, ..] => movie_kind(&[*a, *b, *c, *d], &ending),
        // Matroska looks the same but for this word; browsers play only WebM.
        [0x1a, 0x45, 0xdf, 0xa3, ..] if holds(&bytes[..bytes.len().min(64)], b"webm") => Some("video/webm"),
        [b'P', b'K', 3, 4, ..] => office_kind(bytes, &ending),
        _ => None,
    };
    if let Some(found) = found {
        return Ok(found);
    }
    let text = std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0);
    match (text, ending.as_str()) {
        (true, "txt" | "log" | "json" | "srt" | "vtt") => Ok("text/plain"),
        (true, "md") => Ok("text/markdown"),
        (true, "csv") => Ok("text/csv"),
        _ => Err(bad(
            "A Space takes pictures (JPEG, PNG, GIF, WebP), sound (MP3, M4A, WAV, OGG, FLAC), video (MP4, MOV, WebM), PDF, Word, Excel and PowerPoint without macros, and text files",
        )),
    }
}

fn holds(all: &[u8], part: &[u8]) -> bool {
    all.windows(part.len()).any(|window| window == part)
}

/// An MP4 family file by its brand. HEIC and AVIF pictures use the same box and are not taken.
fn movie_kind(brand: &[u8; 4], ending: &str) -> Option<&'static str> {
    match brand {
        b"M4A " | b"M4B " => Some("audio/mp4"),
        b"qt  " => Some("video/quicktime"),
        b"mp41" | b"mp42" | b"avc1" | b"M4V " | b"MSNV" | b"dash" | b"iso2" | b"iso3" | b"iso4" | b"iso5" | b"iso6" | b"isom" | b"3gp4" | b"3gp5" => {
            Some(if ending == "m4a" { "audio/mp4" } else { "video/mp4" })
        }
        _ => None,
    }
}

/// A zip is taken only as the office file its name says it is, and never with macros or controls inside. The names of a
/// zip's parts are not compressed, so they can be looked for.
fn office_kind(bytes: &[u8], ending: &str) -> Option<&'static str> {
    let (part, kind): (&[u8], _) = match ending {
        "docx" => (b"word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "xlsx" => (b"xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "pptx" => (
            b"ppt/presentation.xml",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ),
        _ => return None,
    };
    let runs = holds(bytes, b"vbaProject") || holds(bytes, b"/activeX/");
    (holds(bytes, b"[Content_Types].xml") && holds(bytes, part) && !runs).then_some(kind)
}

/// GIF, PDF, office files, WebM and sound other than M4A are kept as they are.
pub fn strip(kind: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    match kind {
        "image/jpeg" => jpeg(bytes),
        "image/png" => png(bytes),
        "image/webp" => webp(bytes),
        "video/mp4" | "video/quicktime" | "audio/mp4" => {
            let mut out = bytes.to_vec();
            movie(&mut out, 0)?;
            Ok(out)
        }
        _ => Ok(bytes.to_vec()),
    }
}

/// Empties an MP4's notes (a phone writes where it was filmed there) and the times it was made. Nothing moves: the file
/// says where its sound and pictures are by counting bytes.
fn movie(all: &mut [u8], depth: usize) -> Result<()> {
    // Real files go four boxes deep.
    if depth > 6 {
        return Err(unreadable());
    }
    let mut at = 0;
    while all.len() - at >= 8 {
        let small = u32::from_be_bytes([all[at], all[at + 1], all[at + 2], all[at + 3]]);
        let name = [all[at + 4], all[at + 5], all[at + 6], all[at + 7]];
        let (head, size) = match small {
            // To the end of the file.
            0 => (8, all.len() - at),
            1 => {
                let long: [u8; 8] = all.get(at + 8..at + 16).and_then(|b| b.try_into().ok()).ok_or_else(unreadable)?;
                (16, usize::try_from(u64::from_be_bytes(long)).map_err(|_| unreadable())?)
            }
            size => (8, size as usize),
        };
        let end = at.checked_add(size).filter(|&end| size >= head && end <= all.len()).ok_or_else(unreadable)?;
        let body = &mut all[at + head..end];
        match &name {
            b"moov" | b"trak" | b"mdia" => movie(body, depth + 1)?,
            // Version, then the times it was made and changed, as 4 or 8 bytes each.
            b"mvhd" | b"tkhd" | b"mdhd" => {
                let times = if body.first() == Some(&1) { 16 } else { 8 };
                body.get_mut(4..4 + times).ok_or_else(unreadable)?.fill(0);
            }
            b"udta" | b"meta" | b"uuid" => {
                body.fill(0);
                all[at + 4..at + 8].copy_from_slice(b"free");
            }
            _ => {}
        }
        at = end;
    }
    Ok(())
}

/// The one thing kept from a photo's notes: which way up it is.
fn orientation(exif: &[u8]) -> Option<u16> {
    let tiff = exif.strip_prefix(b"Exif\0\0")?;
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at: usize| {
        let b: [u8; 2] = tiff.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) })
    };
    let long = |at: usize| {
        let b: [u8; 4] = tiff.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if little { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) })
    };
    let start = long(4)? as usize;
    let count = short(start)? as usize;
    (0..count)
        .filter_map(|n| start.checked_add(2 + n * 12))
        .find(|&at| short(at) == Some(0x0112))
        .and_then(|at| short(at + 8))
        .filter(|value| (2..=8).contains(value))
}

fn orientation_segment(value: u16) -> Vec<u8> {
    let mut out = vec![0xff, 0xe1, 0x00, 0x22];
    out.extend_from_slice(b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01");
    out.extend_from_slice(&value.to_be_bytes());
    out.extend_from_slice(&[0; 6]);
    out
}

/// Drops the notes (Exif, XMP, IPTC, comments, extra pictures) and anything after the end of the image.
fn jpeg(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut kept = Vec::with_capacity(bytes.len());
    let mut turned = None;
    let mut at = 2;
    loop {
        if *bytes.get(at).ok_or_else(unreadable)? != 0xff {
            return Err(unreadable());
        }
        let marker = *bytes.get(at + 1).ok_or_else(unreadable)?;
        if marker == 0xff {
            at += 1;
            continue;
        }
        if marker == 0xd9 {
            kept.extend_from_slice(&[0xff, 0xd9]);
            break;
        }
        let length = bytes.get(at + 2..at + 4).ok_or_else(unreadable)?;
        let length = u16::from_be_bytes([length[0], length[1]]) as usize;
        let end = at + 2 + length;
        let segment = bytes.get(at..end).filter(|_| length >= 2).ok_or_else(unreadable)?;
        let body = &segment[4..];
        match marker {
            0xe1 => turned = turned.or_else(|| orientation(body)),
            0xe2 if body.starts_with(b"MPF\0") => {}
            0xed | 0xfe => {}
            _ => kept.extend_from_slice(segment),
        }
        at = end;
        // After a scan header come the picture's own bytes, up to the next marker.
        if marker == 0xda {
            let from = at;
            loop {
                match bytes.get(at..at + 2) {
                    Some([0xff, next]) if !matches!(next, 0x00 | 0xd0..=0xd7 | 0xff) => break,
                    Some(_) => at += 1,
                    None => return Err(unreadable()),
                }
            }
            kept.extend_from_slice(&bytes[from..at]);
        }
    }
    let mut out = vec![0xff, 0xd8];
    if let Some(value) = turned {
        out.extend(orientation_segment(value));
    }
    out.extend(kept);
    Ok(out)
}

fn png(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut out = bytes.get(..8).ok_or_else(unreadable)?.to_vec();
    let mut at = 8;
    loop {
        let header = bytes.get(at..at + 8).ok_or_else(unreadable)?;
        let length = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
        let name = &header[4..8];
        let end = at.checked_add(12).and_then(|n| n.checked_add(length)).ok_or_else(unreadable)?;
        let chunk = bytes.get(at..end).ok_or_else(unreadable)?;
        if !matches!(name, b"eXIf" | b"tEXt" | b"zTXt" | b"iTXt" | b"tIME") {
            out.extend_from_slice(chunk);
        }
        if name == b"IEND" {
            return Ok(out);
        }
        at = end;
    }
}

fn webp(bytes: &[u8]) -> Result<Vec<u8>> {
    let size = bytes.get(4..8).ok_or_else(unreadable)?;
    let size = u32::from_le_bytes([size[0], size[1], size[2], size[3]]) as usize;
    let all = bytes.get(..size.checked_add(8).ok_or_else(unreadable)?).ok_or_else(unreadable)?;
    let mut out = all.get(..12).ok_or_else(unreadable)?.to_vec();
    let mut at = 12;
    while at < all.len() {
        let header = all.get(at..at + 8).ok_or_else(unreadable)?;
        let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        let end = at.checked_add(8 + (length & 1)).and_then(|n| n.checked_add(length)).ok_or_else(unreadable)?;
        let chunk = all.get(at..end).ok_or_else(unreadable)?;
        match &header[..4] {
            b"EXIF" | b"XMP " => {}
            b"VP8X" => {
                let from = out.len();
                out.extend_from_slice(chunk);
                // The flags that say notes follow.
                if let Some(flags) = out.get_mut(from + 8) {
                    *flags &= !0x0c;
                }
            }
            _ => out.extend_from_slice(chunk),
        }
        at = end;
    }
    let size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment(marker: u8, body: &[u8]) -> Vec<u8> {
        let mut out = vec![0xff, marker];
        out.extend_from_slice(&((body.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(body);
        out
    }

    #[test]
    fn a_photo_loses_its_notes_but_not_which_way_up_it_is() {
        let mut exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0".to_vec();
        exif.extend_from_slice(b"GPS-SECRET");
        let mut photo = vec![0xff, 0xd8];
        photo.extend(segment(0xe1, &exif));
        photo.extend(segment(0xfe, b"home address"));
        photo.extend(segment(0xdb, b"tables"));
        photo.extend(segment(0xda, b"scan"));
        photo.extend_from_slice(&[1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9]);
        photo.extend_from_slice(b"EXTRA-PICTURE-WITH-GPS");
        let out = strip("image/jpeg", &photo).unwrap();
        for gone in [&b"GPS-SECRET"[..], b"home address", b"EXTRA"] {
            assert!(!holds(&out, gone));
        }
        assert!(holds(&out, b"tables") && out.ends_with(&[1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9]));
        // The new first segment: marker, length, then the Exif that is left.
        assert_eq!(orientation(&out[6..]), Some(6));
        assert!(strip("image/jpeg", &[0xff, 0xd8, 0xff, 0xda, 0, 2, 9]).is_err());
    }

    #[test]
    fn png_and_webp_lose_their_notes() {
        let chunk = |name: &[u8], body: &[u8]| [&(body.len() as u32).to_be_bytes()[..], name, body, &[0; 4]].concat();
        let png = [
            &b"\x89PNG\r\n\x1a\n"[..],
            &chunk(b"IHDR", b"head"),
            &chunk(b"eXIf", b"GPS"),
            &chunk(b"tEXt", b"who"),
            &chunk(b"IEND", b""),
            b"tail",
        ]
        .concat();
        let out = strip("image/png", &png).unwrap();
        assert!(holds(&out, b"head") && !holds(&out, b"GPS") && !holds(&out, b"who") && !holds(&out, b"tail"));

        let part = |name: &[u8], body: &[u8]| [name, &(body.len() as u32).to_le_bytes(), body, &[0u8; 1][..body.len() & 1]].concat();
        let inside = [
            &b"WEBP"[..],
            &part(b"VP8X", &[0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
            &part(b"VP8 ", b"pixels"),
            &part(b"EXIF", b"GPS"),
        ]
        .concat();
        let webp = [&b"RIFF"[..], &(inside.len() as u32).to_le_bytes(), &inside].concat();
        let out = strip("image/webp", &webp).unwrap();
        assert!(holds(&out, b"pixels") && !holds(&out, b"GPS"));
        assert_eq!(out[20], 0);
        assert_eq!(u32::from_le_bytes(out[4..8].try_into().unwrap()) as usize, out.len() - 8);
    }

    fn part(name: &[u8], body: &[u8]) -> Vec<u8> {
        [&((body.len() + 8) as u32).to_be_bytes()[..], name, body].concat()
    }

    #[test]
    fn a_video_loses_where_and_when_it_was_filmed_and_nothing_moves() {
        let header = [&[0, 0, 0, 0][..], b"MADE", b"EDIT", b"length"].concat();
        let track = part(b"trak", &[part(b"tkhd", &header), part(b"meta", b"GPS-TWO")].concat());
        let inside = [part(b"mvhd", &header), track, part(b"udta", b"GPS-ONE")].concat();
        let film = [part(b"ftyp", b"mp42\0\0\0\0"), part(b"moov", &inside), part(b"mdat", b"pictures udta")].concat();
        assert_eq!(kind("a.mp4", &film).unwrap(), "video/mp4");
        let out = strip("video/mp4", &film).unwrap();
        for gone in [&b"GPS-ONE"[..], b"GPS-TWO", b"MADE", b"EDIT"] {
            assert!(!holds(&out, gone));
        }
        assert_eq!(out.len(), film.len());
        assert!(holds(&out, b"length") && out.ends_with(b"pictures udta"));
        // Sizes that lie, and boxes in boxes without end.
        assert!(strip("video/mp4", &[&[0, 0, 0, 99][..], b"moov"].concat()).is_err());
        assert!(strip("video/mp4", &[&[0, 0, 0, 1][..], b"moov", &[0xff; 8]].concat()).is_err());
        let deep = (0..50).fold(Vec::new(), |inner, _| part(b"moov", &inner));
        assert!(strip("video/mp4", &deep).is_err());
    }

    #[test]
    fn sound_video_and_office_files_are_told_from_their_bytes() {
        let docx = b"PK\x03\x04 [Content_Types].xml word/document.xml";
        for (name, bytes, expected) in [
            ("a.mp3", &b"ID3\x04rest"[..], "audio/mpeg"),
            ("a.mp3", &[0xff, 0xfb, 0x90, 0x64], "audio/mpeg"),
            ("a.wav", b"RIFF\0\0\0\0WAVEfmt ", "audio/wav"),
            ("a.ogg", b"OggS\0", "audio/ogg"),
            ("a.flac", b"fLaC\0", "audio/flac"),
            ("a.m4a", b"\0\0\0\x0cftypM4A ", "audio/mp4"),
            ("a.m4a", b"\0\0\0\x0cftypmp42", "audio/mp4"),
            ("a.mov", b"\0\0\0\x0cftypqt  ", "video/quicktime"),
            ("a.webm", b"\x1a\x45\xdf\xa3 webm", "video/webm"),
            ("a.docx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            ("a.json", b"{}", "text/plain"),
        ] {
            assert_eq!(kind(name, bytes).unwrap(), expected, "{name}");
        }
        for (name, bytes) in [
            ("a.zip", &docx[..]),
            ("a.xlsx", docx),
            ("a.docx", b"PK\x03\x04 [Content_Types].xml word/document.xml word/vbaProject.bin"),
            ("a.heic", b"\0\0\0\x0cftypheic"),
            ("a.mkv", b"\x1a\x45\xdf\xa3 matroska"),
            ("a.mp3", b"MZ\x90\0"),
            ("a.mp4", b"\x7fELF\x02\x01\x01\0\0\0\0\0"),
        ] {
            assert!(kind(name, bytes).is_err(), "{name}");
        }
    }

    #[test]
    fn the_bytes_decide_the_type() {
        assert_eq!(kind("a.txt", &[0xff, 0xd8, 0xff, 0]).unwrap(), "image/jpeg");
        assert_eq!(kind("a.md", b"# hi").unwrap(), "text/markdown");
        for (name, bytes) in [("a.html", &b"<script>"[..]), ("a.svg", b"<svg/>"), ("a.png", b"not a png"), ("a.txt", b"a\0b")] {
            assert!(kind(name, bytes).is_err(), "{name}");
        }
    }
}
