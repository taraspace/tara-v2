//! Where a video's files are kept: keys made only of ids, never of a name a person typed.
use hmac::{Hmac, Mac};
use sha2::Sha256;
use uuid::Uuid;

fn keyed(secret: &[u8], data: &str) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("any key length works");
    mac.update(data.as_bytes());
    mac
}

/// A hex signature over `data`, for the short-lived addresses of files kept in a folder.
pub fn sign(secret: &[u8], data: &str) -> String {
    keyed(secret, data).finalize().into_bytes().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Compares in constant time.
pub fn signed(secret: &[u8], data: &str, signature: &str) -> bool {
    let bytes: Option<Vec<u8>> = (signature.len() == 64 && signature.is_ascii())
        .then(|| (0..64).step_by(2).map(|at| u8::from_str_radix(&signature[at..at + 2], 16).ok()).collect())
        .flatten();
    bytes.is_some_and(|bytes| keyed(secret, data).verify_slice(&bytes).is_ok())
}

pub fn video_key(account: Uuid, id: Uuid) -> String {
    format!("unslop/{account}/{id}.mp4")
}

pub fn poster_key(account: Uuid, id: Uuid) -> String {
    format!("unslop/{account}/{id}.jpg")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_signature_holds_only_for_what_was_signed() {
        let signature = sign(b"secret", "a|video|10");
        assert!(signed(b"secret", "a|video|10", &signature));
        assert!(!signed(b"secret", "a|video|11", &signature));
        assert!(!signed(b"other", "a|video|10", &signature));
        assert!(!signed(b"secret", "a|video|10", "zz"));
    }

    #[test]
    fn keys_hold_only_ids() {
        let (a, b) = (Uuid::nil(), Uuid::nil());
        assert_eq!(video_key(a, b), format!("unslop/{a}/{b}.mp4"));
        assert!(poster_key(a, b).ends_with(".jpg"));
    }
}
