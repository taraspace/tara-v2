//! Minimal AWS clients for email: SES v2 (REST JSON), SQS (JSON protocol) and S3 object reads, signed with
//! the hand-rolled SigV4 in `lightsail.rs`. Credentials: `EMAIL_AWS_ACCESS_KEY_ID` /
//! `EMAIL_AWS_SECRET_ACCESS_KEY` (IAM user `tara-email`, policy `TaraEmail`).
use crate::lightsail::AwsError;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use tara_cloud::{amz_date, authorization};

pub struct Aws {
    pub region: String,
    access_key: String,
    secret_key: String,
}

fn now_date() -> String {
    amz_date(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()))
}
fn sha_hex(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
/// Percent-encodes one path segment the way SigV4 expects (unreserved characters stay).
pub fn encode_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
fn error(status: u16, kind: Option<&str>, body: &[u8]) -> AwsError {
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let code = kind
        .map(|k| k.split(':').next().unwrap_or(k).to_owned())
        .or_else(|| v.get("__type").and_then(Value::as_str).map(|t| t.rsplit('#').next().unwrap_or(t).to_owned()))
        .unwrap_or_else(|| format!("Http{status}"));
    let message = v
        .get("message")
        .or_else(|| v.get("Message"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(300)
        .collect();
    AwsError { code, message }
}
fn transport(e: reqwest::Error) -> AwsError {
    AwsError {
        code: "Transport".into(),
        message: e.without_url().to_string(),
    }
}

impl Aws {
    pub fn from_env(region: &str) -> Option<Self> {
        let access_key = std::env::var("EMAIL_AWS_ACCESS_KEY_ID").ok()?;
        let secret_key = std::env::var("EMAIL_AWS_SECRET_ACCESS_KEY").ok()?;
        if access_key.trim().is_empty() || secret_key.trim().is_empty() {
            return None;
        }
        Some(Self {
            region: region.to_owned(),
            access_key: access_key.trim().to_owned(),
            secret_key: secret_key.trim().to_owned(),
        })
    }

    /// One signed request. `path` must already be encoded. Returns status, the error-type header and the body.
    #[allow(clippy::too_many_arguments)]
    async fn send(
        &self,
        client: &reqwest::Client,
        service: &str,
        host: &str,
        method: &str,
        path: &str,
        extra: &[(&str, &str)],
        payload: Vec<u8>,
    ) -> Result<(u16, Option<String>, bytes::Bytes), AwsError> {
        let date = now_date();
        let hash = sha_hex(&payload);
        let mut headers: Vec<(&str, &str)> = vec![("host", host), ("x-amz-date", &date)];
        if service == "s3" {
            headers.push(("x-amz-content-sha256", &hash));
        }
        headers.extend_from_slice(extra);
        headers.sort_by(|a, b| a.0.cmp(b.0));
        let auth = authorization(
            &self.access_key,
            &self.secret_key,
            &self.region,
            service,
            method,
            path,
            &headers,
            &payload,
            &date,
        );
        let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut req = client
            .request(m, format!("https://{host}{path}"))
            .header("authorization", auth)
            .timeout(std::time::Duration::from_secs(30));
        for (k, v) in &headers {
            if *k != "host" {
                req = req.header(*k, *v);
            }
        }
        let res = req.body(payload).send().await.map_err(transport)?;
        let status = res.status().as_u16();
        let kind = res.headers().get("x-amzn-errortype").and_then(|v| v.to_str().ok()).map(str::to_owned);
        let body = res.bytes().await.map_err(transport)?;
        Ok((status, kind, body))
    }

    /// SES v2 REST call; `path` starts with `/v2/email/`.
    pub async fn ses(&self, client: &reqwest::Client, method: &str, path: &str, body: Option<&Value>) -> Result<Value, AwsError> {
        let host = format!("email.{}.amazonaws.com", self.region);
        let payload = body.map(|b| serde_json::to_vec(b).unwrap_or_default());
        let extra: &[(&str, &str)] = if payload.is_some() { &[("content-type", "application/json")] } else { &[] };
        let (status, kind, bytes) = self.send(client, "ses", &host, method, path, extra, payload.unwrap_or_default()).await?;
        if !(200..300).contains(&status) {
            return Err(error(status, kind.as_deref(), &bytes));
        }
        Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn sqs(&self, client: &reqwest::Client, action: &str, body: &Value) -> Result<Value, AwsError> {
        let host = format!("sqs.{}.amazonaws.com", self.region);
        let target = format!("AmazonSQS.{action}");
        let (status, kind, bytes) = self
            .send(
                client,
                "sqs",
                &host,
                "POST",
                "/",
                &[("content-type", "application/x-amz-json-1.0"), ("x-amz-target", &target)],
                serde_json::to_vec(body).unwrap_or_default(),
            )
            .await?;
        if !(200..300).contains(&status) {
            return Err(error(status, kind.as_deref(), &bytes));
        }
        Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    /// Long-polls a queue (20 s). Returns `(receipt handle, body)` pairs.
    pub async fn receive(&self, client: &reqwest::Client, queue: &str) -> Result<Vec<(String, String)>, AwsError> {
        let v = self
            .sqs(
                client,
                "ReceiveMessage",
                &json!({"QueueUrl": queue, "MaxNumberOfMessages": 10, "WaitTimeSeconds": 20, "VisibilityTimeout": 60}),
            )
            .await?;
        Ok(v.get("Messages")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|m| Some((m.get("ReceiptHandle")?.as_str()?.to_owned(), m.get("Body")?.as_str()?.to_owned())))
                    .collect()
            })
            .unwrap_or_default())
    }
    pub async fn delete_message(&self, client: &reqwest::Client, queue: &str, handle: &str) -> Result<(), AwsError> {
        self.sqs(client, "DeleteMessage", &json!({"QueueUrl": queue, "ReceiptHandle": handle}))
            .await
            .map(|_| ())
    }

    fn s3_path(key: &str) -> String {
        key.split('/').map(encode_segment).collect::<Vec<_>>().join("/")
    }
    /// Size of an S3 object in bytes.
    pub async fn s3_size(&self, client: &reqwest::Client, bucket: &str, key: &str) -> Result<i64, AwsError> {
        let host = format!("{bucket}.s3.{}.amazonaws.com", self.region);
        let path = format!("/{}", Self::s3_path(key));
        let date = now_date();
        let hash = sha_hex(b"");
        let headers = [("host", host.as_str()), ("x-amz-content-sha256", hash.as_str()), ("x-amz-date", date.as_str())];
        let auth = authorization(&self.access_key, &self.secret_key, &self.region, "s3", "HEAD", &path, &headers, b"", &date);
        let res = client
            .head(format!("https://{host}{path}"))
            .header("authorization", auth)
            .header("x-amz-content-sha256", &hash)
            .header("x-amz-date", &date)
            .timeout(std::time::Duration::from_secs(30))
            .send()
            .await
            .map_err(transport)?;
        if !res.status().is_success() {
            return Err(error(res.status().as_u16(), None, b""));
        }
        Ok(res
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(0))
    }
    /// Reads a whole S3 object (inbound mail, at most about 40 MB). Waits for `inbound_raw` to get its route.
    #[allow(dead_code)]
    pub async fn s3_get(&self, client: &reqwest::Client, bucket: &str, key: &str) -> Result<bytes::Bytes, AwsError> {
        let host = format!("{bucket}.s3.{}.amazonaws.com", self.region);
        let (status, _, body) = self
            .send(client, "s3", &host, "GET", &format!("/{}", Self::s3_path(key)), &[], Vec::new())
            .await?;
        if !(200..300).contains(&status) {
            let code = if status == 404 { "NoSuchKey".to_owned() } else { format!("Http{status}") };
            return Err(AwsError { code, message: String::new() });
        }
        Ok(body)
    }
}
