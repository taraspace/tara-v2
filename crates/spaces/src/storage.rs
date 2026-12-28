//! Where file bytes are kept: a private R2 bucket, or a folder on this computer for development. Nothing here
//! decides who may read them; the routes do. R2 is called through its S3 API with requests signed here.
use std::{
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::body::Body;
use bytes::Bytes;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use tara_db::{Error, Result, StatusCode};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

#[derive(Clone)]
pub struct R2 {
    pub client: reqwest::Client,
    pub account_id: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    /// Whether people are given links straight to the bucket (`SPACES_DIRECT=1`). Off: see docs/areas/spaces.md.
    pub direct: bool,
}

#[derive(Clone)]
pub enum Storage {
    /// Spaces work, but take no files.
    Off,
    Folder(PathBuf),
    R2(Box<R2>),
}

fn off() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "File storage is not set up".into())
}

fn failed(why: &str) -> Error {
    tracing::error!(why, "file storage failed");
    Error(StatusCode::BAD_GATEWAY, "File storage did not answer. Try again shortly.".into())
}

impl Storage {
    /// R2 when all four `SPACES_R2_*` are set, else a folder when `SPACES_DIR` is.
    pub fn read(client: reqwest::Client, var: impl Fn(&str) -> Option<String>) -> Self {
        let set = |name: &str| var(name).filter(|value| !value.trim().is_empty());
        let r2 = (|| {
            Some(R2 {
                client: client.clone(),
                account_id: set("SPACES_R2_ACCOUNT_ID")?,
                bucket: set("SPACES_R2_BUCKET")?,
                access_key: set("SPACES_R2_ACCESS_KEY_ID")?,
                secret_key: set("SPACES_R2_SECRET_ACCESS_KEY")?,
                direct: set("SPACES_DIRECT").as_deref() == Some("1"),
            })
        })();
        match (r2, set("SPACES_DIR")) {
            (Some(r2), _) => Storage::R2(Box::new(r2)),
            (None, Some(folder)) => Storage::Folder(folder.into()),
            (None, None) => Storage::Off,
        }
    }

    /// `key` is made of ids only, never of a name someone chose.
    pub async fn put(&self, key: &str, body: Bytes) -> Result<()> {
        match self {
            Storage::Off => Err(off()),
            Storage::Folder(folder) => {
                let path = folder.join(key);
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent).await.map_err(|_| failed("folder"))?;
                }
                tokio::fs::write(path, body).await.map_err(|_| failed("write"))
            }
            Storage::R2(r2) => r2.send(reqwest::Method::PUT, key, body).await.map(drop),
        }
    }

    /// A link that reads one object for `seconds` (R2 only: a folder or no storage has none). Whoever holds it can
    /// read that one object until it ends, so give it only to someone the routes have let in.
    pub fn presign_get(&self, key: &str, seconds: u64) -> Option<String> {
        match self {
            Storage::R2(r2) => Some(r2.presign("GET", key, seconds)),
            _ => None,
        }
    }

    /// Like `presign_get`, for a picture, sound or video shown on a page: it is served as `kind`, straight from the
    /// bucket. Links made in the same five minutes are the same, so a browser that has a picture keeps it; each lasts
    /// between five and ten minutes.
    pub fn direct(&self, key: &str, kind: &str) -> Option<String> {
        let Storage::R2(r2) = self else { return None };
        if !r2.direct {
            return None;
        }
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        // Only types this crate itself told from the bytes come here; `/` is the one character of theirs to escape.
        let kind = kind.replace('/', "%2F");
        Some(r2.presign_at(
            "GET",
            key,
            now - now % (DIRECT_SECONDS / 2),
            DIRECT_SECONDS,
            &format!("&response-content-type={kind}"),
        ))
    }

    /// A link that writes one object, by PUT, for `seconds`: the browser sends a large file straight to the bucket and
    /// no byte of it passes through the core. R2 only; the bucket needs a CORS rule that allows PUT from the web origin.
    pub fn presign_put(&self, key: &str, seconds: u64) -> Option<String> {
        match self {
            Storage::R2(r2) => Some(r2.presign("PUT", key, seconds)),
            _ => None,
        }
    }

    /// Writes one object of `size` bytes from a stream, passed on as it arrives and never held in memory. R2 only.
    pub async fn put_stream(&self, key: &str, size: u64, body: reqwest::Body) -> Result<()> {
        let Storage::R2(r2) = self else { return Err(off()) };
        let answer = r2
            .client
            .put(r2.presign("PUT", key, 600))
            .header(reqwest::header::CONTENT_LENGTH, size)
            .body(body)
            .timeout(Duration::from_secs(600))
            .send()
            .await
            .map_err(|_| failed("unreachable"))?;
        if answer.status().is_success() {
            Ok(())
        } else {
            Err(failed(answer.status().as_str()))
        }
    }

    /// The folder this stores into (development), so a route can write a stream to a file without holding it in memory.
    pub fn folder_path(&self, key: &str) -> Option<PathBuf> {
        match self {
            Storage::Folder(folder) => Some(folder.join(key)),
            _ => None,
        }
    }

    /// How many bytes an object holds, or `None` if there is no such object.
    pub async fn size(&self, key: &str) -> Result<Option<u64>> {
        match self {
            Storage::Off => Err(off()),
            Storage::Folder(folder) => Ok(tokio::fs::metadata(folder.join(key)).await.ok().map(|meta| meta.len())),
            Storage::R2(r2) => r2.head(key).await,
        }
    }

    /// For good. An object that is not there counts as deleted, so trying again is safe.
    pub async fn delete(&self, key: &str) -> Result<()> {
        match self {
            Storage::Off => Err(off()),
            Storage::Folder(folder) => match tokio::fs::remove_file(folder.join(key)).await {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(failed("delete")),
                _ => Ok(()),
            },
            Storage::R2(r2) => r2.send(reqwest::Method::DELETE, key, Bytes::new()).await.map(drop),
        }
    }

    pub async fn get(&self, key: &str) -> Result<Bytes> {
        match self {
            Storage::Off => Err(off()),
            Storage::Folder(folder) => tokio::fs::read(folder.join(key)).await.map(Bytes::from).map_err(|_| failed("read")),
            Storage::R2(r2) => r2.send(reqwest::Method::GET, key, Bytes::new()).await,
        }
    }

    /// Like `get`, for an object that may well not be there.
    pub async fn find(&self, key: &str) -> Result<Option<Bytes>> {
        match self {
            Storage::Off => Err(off()),
            Storage::Folder(folder) => Ok(tokio::fs::read(folder.join(key)).await.ok().map(Bytes::from)),
            Storage::R2(r2) => {
                let answer = r2.client.get(r2.presign("GET", key, 60)).timeout(Duration::from_secs(20)).send().await;
                let answer = answer.map_err(|_| failed("unreachable"))?;
                match answer.status().as_u16() {
                    404 => Ok(None),
                    200 => answer.bytes().await.map(Some).map_err(|_| failed("cut off")),
                    other => Err(failed(&other.to_string())),
                }
            }
        }
    }

    /// An object, or its bytes from the first to the last named, passed on as they arrive instead of held in memory.
    pub async fn open(&self, key: &str, part: Option<(u64, u64)>) -> Result<Body> {
        match self {
            Storage::Off => Err(off()),
            // Development only: just the part asked for is read.
            Storage::Folder(folder) => {
                let mut file = tokio::fs::File::open(folder.join(key)).await.map_err(|_| failed("read"))?;
                let (first, last) = part.unwrap_or((0, u64::MAX - 1));
                file.seek(std::io::SeekFrom::Start(first)).await.map_err(|_| failed("read"))?;
                let mut bytes = Vec::new();
                file.take(last - first + 1).read_to_end(&mut bytes).await.map_err(|_| failed("read"))?;
                Ok(Body::from(bytes))
            }
            Storage::R2(r2) => r2.open(key, part).await,
        }
    }
}

/// The longest a direct link opens its file.
const DIRECT_SECONDS: u64 = 600;

/// The longest one answer to a player may take. It asks again, for the rest, if it is cut off.
const OPEN_SECONDS: u64 = 60 * 60;

impl R2 {
    /// A HEAD: the object's length, or `None` when it is not there.
    async fn head(&self, key: &str) -> Result<Option<u64>> {
        let host = format!("{}.r2.cloudflarestorage.com", self.account_id);
        let path = format!("/{}/{key}", self.bucket);
        let time = timestamp(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs());
        let hash = hex(&Sha256::digest(b""));
        let headers = [("host", host.as_str()), ("x-amz-content-sha256", &hash), ("x-amz-date", &time)];
        let authorization = authorization(&self.access_key, &self.secret_key, "auto", "HEAD", &path, &headers, &hash);
        let response = self
            .client
            .head(format!("https://{host}{path}"))
            .header("x-amz-content-sha256", &hash)
            .header("x-amz-date", &time)
            .header("authorization", authorization)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| failed("unreachable"))?;
        if response.status().as_u16() == 404 {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(failed(response.status().as_str()));
        }
        Ok(response
            .headers()
            .get("content-length")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse().ok()))
    }

    async fn open(&self, key: &str, part: Option<(u64, u64)>) -> Result<Body> {
        let mut request = self.client.get(self.presign("GET", key, 60)).timeout(Duration::from_secs(OPEN_SECONDS));
        if let Some((first, last)) = part {
            request = request.header("range", format!("bytes={first}-{last}"));
        }
        // The answer must start soon; how long the rest takes is up to the viewer.
        let response = tokio::time::timeout(Duration::from_secs(20), request.send())
            .await
            .map_err(|_| failed("too slow"))?
            .map_err(|_| failed("unreachable"))?;
        // A whole file where a part was asked for would be the wrong bytes.
        let expected = if part.is_some() { 206 } else { 200 };
        if response.status().as_u16() != expected {
            return Err(failed(response.status().as_str()));
        }
        if part.is_none() {
            return Ok(Body::from_stream(response.bytes_stream()));
        }
        // A part is small, so it is read at once and waits here for a slow viewer, not at the storage.
        let (put, take) = tokio::sync::mpsc::unbounded_channel();
        let mut rest = response;
        tokio::spawn(async move {
            loop {
                let next = rest.chunk().await.transpose();
                let last = !matches!(next, Some(Ok(_)));
                if next.is_some_and(|chunk| put.send(chunk).is_err()) || last {
                    break;
                }
            }
        });
        Ok(Body::from_stream(futures_util::stream::unfold(take, |mut take| async {
            Some((take.recv().await?, take))
        })))
    }

    fn presign(&self, method: &str, key: &str, seconds: u64) -> String {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        self.presign_at(method, key, now, seconds, "")
    }

    /// `more` is further query, escaped, in order and after `X-Amz-` in the alphabet; the signature covers it.
    fn presign_at(&self, method: &str, key: &str, from: u64, seconds: u64, more: &str) -> String {
        let host = format!("{}.r2.cloudflarestorage.com", self.account_id);
        let path = format!("/{}/{key}", self.bucket);
        let time = timestamp(from);
        let scope = format!("{}/auto/s3/aws4_request", &time[..8]);
        let credential = format!("{}%2F{}", self.access_key, scope.replace('/', "%2F"));
        let query =
            format!("X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential={credential}&X-Amz-Date={time}&X-Amz-Expires={seconds}&X-Amz-SignedHeaders=host{more}");
        let canonical = format!("{method}\n{path}\n{query}\nhost:{host}\n\nhost\nUNSIGNED-PAYLOAD");
        let to_sign = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
        let signing = [&time[..8], "auto", "s3", "aws4_request"]
            .iter()
            .fold(format!("AWS4{}", self.secret_key).into_bytes(), |key, part| sign(&key, part));
        format!("https://{host}{path}?{query}&X-Amz-Signature={}", hex(&sign(&signing, &to_sign)))
    }

    async fn send(&self, method: reqwest::Method, key: &str, body: Bytes) -> Result<Bytes> {
        let host = format!("{}.r2.cloudflarestorage.com", self.account_id);
        let path = format!("/{}/{key}", self.bucket);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        let time = timestamp(now);
        let hash = hex(&Sha256::digest(&body));
        let headers = [("host", host.as_str()), ("x-amz-content-sha256", &hash), ("x-amz-date", &time)];
        let authorization = authorization(&self.access_key, &self.secret_key, "auto", method.as_str(), &path, &headers, &hash);
        let response = self
            .client
            .request(method, format!("https://{host}{path}"))
            .header("x-amz-content-sha256", &hash)
            .header("x-amz-date", &time)
            .header("authorization", authorization)
            .body(body)
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|_| failed("unreachable"))?;
        if !response.status().is_success() {
            return Err(failed(response.status().as_str()));
        }
        response.bytes().await.map_err(|_| failed("cut off"))
    }
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn keyed(key: &[u8], data: &str) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("any key length works");
    mac.update(data.as_bytes());
    mac
}

pub(crate) fn sign(key: &[u8], data: &str) -> Vec<u8> {
    keyed(key, data).finalize().into_bytes().to_vec()
}

/// Compares in constant time.
pub(crate) fn signed(key: &[u8], data: &str, signature: &str) -> bool {
    let bytes: Option<Vec<u8>> = (signature.len() == 64 && signature.is_ascii())
        .then(|| (0..64).step_by(2).map(|at| u8::from_str_radix(&signature[at..at + 2], 16).ok()).collect())
        .flatten();
    bytes.is_some_and(|bytes| keyed(key, data).verify_slice(&bytes).is_ok())
}

/// AWS Signature Version 4. `headers` are lowercase, sorted, and include `host` and `x-amz-date`.
fn authorization(access: &str, secret: &str, region: &str, method: &str, path: &str, headers: &[(&str, &str)], payload: &str) -> String {
    let time = headers.iter().find(|(name, _)| *name == "x-amz-date").map_or("", |(_, value)| value);
    let day = &time[..8.min(time.len())];
    let names = headers.iter().map(|(name, _)| *name).collect::<Vec<_>>().join(";");
    let lines: String = headers.iter().map(|(name, value)| format!("{name}:{value}\n")).collect();
    let canonical = format!("{method}\n{path}\n\n{lines}\n{names}\n{payload}");
    let scope = format!("{day}/{region}/s3/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let key = [day, region, "s3", "aws4_request"]
        .iter()
        .fold(format!("AWS4{secret}").into_bytes(), |key, part| sign(&key, part));
    format!(
        "AWS4-HMAC-SHA256 Credential={access}/{scope},SignedHeaders={names},Signature={}",
        hex(&sign(&key, &to_sign))
    )
}

/// `20130524T000000Z`. The day-to-date arithmetic is Howard Hinnant's `civil_from_days`.
fn timestamp(seconds: u64) -> String {
    let (days, rest) = ((seconds / 86_400) as i64, seconds % 86_400);
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}{month:02}{day:02}T{:02}{:02}{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The signed GET example in Amazon's S3 documentation.
    #[test]
    fn signs_as_amazon_documents() {
        let empty = hex(&Sha256::digest(b""));
        let headers = [
            ("host", "examplebucket.s3.amazonaws.com"),
            ("range", "bytes=0-9"),
            ("x-amz-content-sha256", empty.as_str()),
            ("x-amz-date", "20130524T000000Z"),
        ];
        let signed = authorization(
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "us-east-1",
            "GET",
            "/test.txt",
            &headers,
            &empty,
        );
        assert!(
            signed.ends_with("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"),
            "{signed}"
        );
    }

    #[test]
    fn dates() {
        assert_eq!(timestamp(0), "19700101T000000Z");
        assert_eq!(timestamp(1_369_353_600), "20130524T000000Z");
        assert_eq!(timestamp(1_709_251_199), "20240229T235959Z");
    }

    #[test]
    fn a_signature_is_checked() {
        let good = hex(&sign(b"k", "data"));
        assert!(signed(b"k", "data", &good));
        assert!(!signed(b"k", "other", &good));
        for wrong in ["", "zz", &"é".repeat(32)] {
            assert!(!signed(b"k", "data", wrong));
        }
    }

    fn bucket(direct: bool) -> Storage {
        Storage::R2(Box::new(R2 {
            client: reqwest::Client::new(),
            account_id: "account".into(),
            bucket: "bucket".into(),
            access_key: "access".into(),
            secret_key: "very-secret".into(),
            direct,
        }))
    }

    #[test]
    fn a_direct_link_opens_one_file_for_ten_minutes_at_most() {
        let link = bucket(true).direct("spaces/a/b", "video/mp4").unwrap();
        assert!(link.starts_with("https://account.r2.cloudflarestorage.com/bucket/spaces/a/b?"), "{link}");
        assert!(link.contains("&X-Amz-Expires=600&") && link.contains("&response-content-type=video%2Fmp4&X-Amz-Signature="));
        assert!(!link.contains("very-secret"));
        let signature = |link: &str| link.rsplit_once('=').unwrap().1.to_owned();
        for other in [bucket(true).direct("spaces/a/c", "video/mp4"), bucket(true).direct("spaces/a/b", "text/html")] {
            assert_ne!(signature(&link), signature(&other.unwrap()));
        }
        for off in [Storage::Off, bucket(false)] {
            assert!(off.direct("spaces/a/b", "video/mp4").is_none());
        }
    }

    /// Against the real bucket (`SPACES_DIRECT=1` too), with a file of its own that it deletes: what a direct link opens, and what it does not.
    #[tokio::test]
    #[ignore = "needs a real R2 bucket"]
    async fn r2_direct_link() {
        let storage = Storage::read(reqwest::Client::new(), |name| std::env::var(name).ok());
        let key = format!("check/{}", uuid::Uuid::new_v4());
        storage.put(&key, Bytes::from(vec![7; 8 << 20])).await.unwrap();
        let link = storage.direct(&key, "video/mp4").unwrap();
        let client = reqwest::Client::new();
        let ask = async |url: String| client.get(url).header("range", "bytes=0-9").send().await.unwrap();
        let good = ask(link.clone()).await;
        let (status, kind) = (good.status().as_u16(), good.headers()["content-type"].to_str().unwrap().to_owned());
        let mut refused = Vec::new();
        for wrong in [
            link.replace(&key, "check/other"),
            link.replace("video%2Fmp4", "text%2Fhtml"),
            link.replace("Expires=600", "Expires=60000"),
            link.split_once('?').unwrap().0.to_owned(),
        ] {
            refused.push(ask(wrong).await.status().as_u16());
        }
        let written = client.put(link.clone()).body("x").send().await.unwrap().status().as_u16();
        for round in 1..=3 {
            let began = std::time::Instant::now();
            let answer = client.get(link.clone()).send().await.unwrap();
            let first = began.elapsed();
            let size = answer.bytes().await.unwrap().len();
            println!("round {round}: first byte {first:?}, {size} bytes in {:?}", began.elapsed());
        }
        storage.delete(&key).await.unwrap();
        let after = ask(link).await.status().as_u16();
        println!("good {status} {kind}, changed links {refused:?}, write {written}, after deleting {after}");
        assert_eq!((status, kind.as_str(), after), (206, "video/mp4", 404));
        assert!(refused.iter().all(|status| (400..=403).contains(status)) && written == 403);
    }

    /// Against the real bucket: `cargo test -p tara-spaces r2_round_trip -- --ignored` with `SPACES_R2_*` set.
    #[tokio::test]
    #[ignore = "needs a real R2 bucket"]
    async fn r2_round_trip() {
        let storage = Storage::read(reqwest::Client::new(), |name| std::env::var(name).ok());
        assert!(matches!(storage, Storage::R2(_)), "set all four SPACES_R2_*");
        storage.put("check/round-trip", Bytes::from_static(b"tara")).await.unwrap();
        assert_eq!(storage.get("check/round-trip").await.unwrap(), "tara");
        assert!(storage.get("check/not-there").await.is_err());
        for (part, expected) in [(None, "tara"), (Some((1, 2)), "ar"), (Some((3, 3)), "a")] {
            let body = storage.open("check/round-trip", part).await.unwrap();
            assert_eq!(axum::body::to_bytes(body, 10).await.unwrap(), expected);
        }
        storage.delete("check/round-trip").await.unwrap();
        assert!(storage.get("check/round-trip").await.is_err());
        storage.delete("check/round-trip").await.unwrap();
    }
}
