//! Minimal Amazon Lightsail client (JSON 1.1 protocol, SigV4) for customers' buckets.
//! Credentials belong to the IAM user `tara-vps-provisioner` in the `tara-customer-vps` account,
//! whose policy allows Lightsail in one region only. Never log request bodies: user data holds SSH keys.
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};
use tara_cloud::{amz_date, authorization};

#[derive(Clone)]
pub struct Lightsail {
    pub region: String,
    access_key: String,
    secret_key: String,
}

#[derive(Debug)]
pub struct AwsError {
    pub code: String,
    pub message: String,
}
impl AwsError {
    pub fn not_found(&self) -> bool {
        self.code.ends_with("NotFoundException")
    }
}

impl Lightsail {
    /// Configured from `LIGHTSAIL_ACCESS_KEY_ID`, `LIGHTSAIL_SECRET_ACCESS_KEY` and the region of
    /// `config/servers.json`. `None` turns the server feature off.
    pub fn from_env(region: &str) -> Option<Self> {
        let access_key = std::env::var("LIGHTSAIL_ACCESS_KEY_ID").ok()?;
        let secret_key = std::env::var("LIGHTSAIL_SECRET_ACCESS_KEY").ok()?;
        if access_key.trim().is_empty() || secret_key.trim().is_empty() {
            return None;
        }
        Some(Self {
            region: region.to_owned(),
            access_key: access_key.trim().to_owned(),
            secret_key: secret_key.trim().to_owned(),
        })
    }

    pub async fn call(&self, client: &reqwest::Client, action: &str, body: &Value) -> Result<Value, AwsError> {
        let host = format!("lightsail.{}.amazonaws.com", self.region);
        let payload = serde_json::to_vec(body).unwrap_or_default();
        let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let date = amz_date(secs);
        let target = format!("Lightsail_20161128.{action}");
        let content_type = "application/x-amz-json-1.1";
        let auth = authorization(
            &self.access_key,
            &self.secret_key,
            &self.region,
            "lightsail",
            "POST",
            "/",
            &[
                ("content-type", content_type),
                ("host", &host),
                ("x-amz-date", &date),
                ("x-amz-target", &target),
            ],
            &payload,
            &date,
        );
        let response = client
            .post(format!("https://{host}/"))
            .header("content-type", content_type)
            .header("x-amz-date", &date)
            .header("x-amz-target", &target)
            .header("authorization", auth)
            .timeout(std::time::Duration::from_secs(30))
            .body(payload)
            .send()
            .await
            .map_err(|e| AwsError {
                code: "NetworkError".into(),
                message: e.without_url().to_string(),
            })?;
        let ok = response.status().is_success();
        let value: Value = response.json().await.unwrap_or(Value::Null);
        if ok {
            return Ok(value);
        }
        let code = value.get("__type").and_then(Value::as_str).unwrap_or("UnknownError");
        Err(AwsError {
            code: code.rsplit('#').next().unwrap_or(code).to_owned(),
            message: value
                .get("message")
                .or_else(|| value.get("Message"))
                .and_then(Value::as_str)
                .unwrap_or("Lightsail request failed")
                .to_owned(),
        })
    }

    /// Creates a private bucket and returns its `bucket` object (name, url, state).
    pub async fn create_bucket(&self, client: &reqwest::Client, name: &str, bundle_id: &str, tags: &[(&str, &str)]) -> Result<Value, AwsError> {
        let tags: Vec<Value> = tags.iter().map(|(k, v)| json!({"key": k, "value": v})).collect();
        let v = self
            .call(client, "CreateBucket", &json!({"bucketName": name, "bundleId": bundle_id, "tags": tags}))
            .await?;
        Ok(v.get("bucket").cloned().unwrap_or(Value::Null))
    }

    /// Deletes a bucket and every object in it.
    pub async fn delete_bucket(&self, client: &reqwest::Client, name: &str) -> Result<(), AwsError> {
        self.call(client, "DeleteBucket", &json!({"bucketName": name, "forceDelete": true}))
            .await
            .map(|_| ())
    }

    /// Every bucket in the region.
    pub async fn buckets(&self, client: &reqwest::Client) -> Result<Vec<Value>, AwsError> {
        let mut out = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let body = match &token {
                Some(t) => json!({"pageToken": t}),
                None => json!({}),
            };
            let page = self.call(client, "GetBuckets", &body).await?;
            if let Some(list) = page.get("buckets").and_then(Value::as_array) {
                out.extend(list.iter().cloned());
            }
            token = page.get("nextPageToken").and_then(Value::as_str).map(str::to_owned);
            if token.is_none() {
                return Ok(out);
            }
        }
    }

    /// A new access key for one bucket: `(access_key_id, secret_access_key)`. The secret is returned
    /// only here; never store or log it.
    pub async fn create_bucket_key(&self, client: &reqwest::Client, bucket: &str) -> Result<(String, String), AwsError> {
        let v = self.call(client, "CreateBucketAccessKey", &json!({"bucketName": bucket})).await?;
        let key = &v["accessKey"];
        match (key["accessKeyId"].as_str(), key["secretAccessKey"].as_str()) {
            (Some(id), Some(secret)) => Ok((id.to_owned(), secret.to_owned())),
            _ => Err(AwsError {
                code: "MissingAccessKey".into(),
                message: "Lightsail returned no access key".into(),
            }),
        }
    }

    /// Ids of a bucket's access keys.
    pub async fn bucket_keys(&self, client: &reqwest::Client, bucket: &str) -> Result<Vec<String>, AwsError> {
        let v = self.call(client, "GetBucketAccessKeys", &json!({"bucketName": bucket})).await?;
        Ok(v.get("accessKeys")
            .and_then(Value::as_array)
            .map(|keys| keys.iter().filter_map(|k| k["accessKeyId"].as_str().map(str::to_owned)).collect())
            .unwrap_or_default())
    }

    pub async fn delete_bucket_key(&self, client: &reqwest::Client, bucket: &str, key_id: &str) -> Result<(), AwsError> {
        self.call(client, "DeleteBucketAccessKey", &json!({"bucketName": bucket, "accessKeyId": key_id}))
            .await
            .map(|_| ())
    }
}
