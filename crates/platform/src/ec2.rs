//! Minimal Amazon EC2 client (Query protocol, SigV4) for runner machines.
//! Credentials belong to the IAM user `tara-runner-provisioner` in the `tara-customer-vps` account. Its policy
//! only launches instances tagged `tara:runner=true` from the `tara-runner` launch template and only
//! terminates tagged instances. Never log request bodies: user data holds a runner registration.
use crate::lightsail::AwsError;
use std::time::{SystemTime, UNIX_EPOCH};
use tara_cloud::{amz_date, authorization};

#[derive(Clone)]
pub struct Ec2 {
    pub region: String,
    access_key: String,
    secret_key: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Instance {
    pub id: String,
    pub state: String,
    pub launch_time: String,
    /// The `tara:job` tag: the runner job row this machine belongs to.
    pub job: Option<String>,
}

/// RFC 3986 percent-encoding, as SigV4 and the Query API expect.
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn form(params: &[(String, String)]) -> String {
    params.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect::<Vec<_>>().join("&")
}

/// Text of the first `<tag>...</tag>` in `xml`.
fn first<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&format!("</{tag}>"))? + start;
    Some(&xml[start..end])
}

/// Instances in a DescribeInstances or RunInstances response. Each instance block runs from one
/// `<instanceId>` to the next; tags and state are read inside that block.
pub fn parse_instances(xml: &str) -> Vec<Instance> {
    let starts: Vec<usize> = xml.match_indices("<instanceId>").map(|(i, _)| i).collect();
    let mut out = Vec::new();
    for (n, &s) in starts.iter().enumerate() {
        let block = &xml[s..starts.get(n + 1).copied().unwrap_or(xml.len())];
        let Some(id) = first(block, "instanceId") else {
            continue;
        };
        let state = first(block, "instanceState").and_then(|st| first(st, "name")).unwrap_or("unknown");
        let job = first(block, "tagSet").and_then(|tags| {
            tags.split("<item>")
                .find(|item| first(item, "key") == Some("tara:job"))
                .and_then(|item| first(item, "value"))
                .map(str::to_owned)
        });
        out.push(Instance {
            id: id.to_owned(),
            state: state.to_owned(),
            launch_time: first(block, "launchTime").unwrap_or_default().to_owned(),
            job,
        });
    }
    out
}

fn error_of(xml: &str) -> AwsError {
    AwsError {
        code: first(xml, "Code").unwrap_or("UnknownError").to_owned(),
        message: first(xml, "Message").unwrap_or("EC2 request failed").to_owned(),
    }
}

impl Ec2 {
    /// Configured from `RUNNER_AWS_ACCESS_KEY_ID` and `RUNNER_AWS_SECRET_ACCESS_KEY`.
    pub fn from_env(region: &str) -> Option<Self> {
        let access_key = std::env::var("RUNNER_AWS_ACCESS_KEY_ID").ok()?;
        let secret_key = std::env::var("RUNNER_AWS_SECRET_ACCESS_KEY").ok()?;
        if access_key.trim().is_empty() || secret_key.trim().is_empty() {
            return None;
        }
        Some(Self {
            region: region.to_owned(),
            access_key: access_key.trim().to_owned(),
            secret_key: secret_key.trim().to_owned(),
        })
    }

    pub async fn call(&self, client: &reqwest::Client, action: &str, params: &[(String, String)]) -> Result<String, AwsError> {
        let host = format!("ec2.{}.amazonaws.com", self.region);
        let mut all = vec![("Action".to_owned(), action.to_owned()), ("Version".to_owned(), "2016-11-15".to_owned())];
        all.extend_from_slice(params);
        let payload = form(&all);
        let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let date = amz_date(secs);
        let content_type = "application/x-www-form-urlencoded; charset=utf-8";
        let auth = authorization(
            &self.access_key,
            &self.secret_key,
            &self.region,
            "ec2",
            "POST",
            "/",
            &[("content-type", content_type), ("host", &host), ("x-amz-date", &date)],
            payload.as_bytes(),
            &date,
        );
        let response = client
            .post(format!("https://{host}/"))
            .header("content-type", content_type)
            .header("x-amz-date", &date)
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
        let text = response.text().await.unwrap_or_default();
        if ok { Ok(text) } else { Err(error_of(&text)) }
    }

    /// Launches one machine from the launch template. `token` makes the call idempotent.
    pub async fn run_instance(
        &self,
        client: &reqwest::Client,
        template: &str,
        instance_type: &str,
        user_data_b64: &str,
        job: &str,
        token: &str,
    ) -> Result<Instance, AwsError> {
        let mut p: Vec<(String, String)> = [
            ("LaunchTemplate.LaunchTemplateName", template),
            ("InstanceType", instance_type),
            ("MinCount", "1"),
            ("MaxCount", "1"),
            ("UserData", user_data_b64),
            ("ClientToken", token),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        for (n, resource) in ["instance", "volume"].iter().enumerate() {
            let s = n + 1;
            p.push((format!("TagSpecification.{s}.ResourceType"), (*resource).into()));
            p.push((format!("TagSpecification.{s}.Tag.1.Key"), "tara:runner".into()));
            p.push((format!("TagSpecification.{s}.Tag.1.Value"), "true".into()));
            p.push((format!("TagSpecification.{s}.Tag.2.Key"), "tara:job".into()));
            p.push((format!("TagSpecification.{s}.Tag.2.Value"), job.into()));
        }
        let xml = self.call(client, "RunInstances", &p).await?;
        parse_instances(&xml).into_iter().next().ok_or(AwsError {
            code: "NoInstance".into(),
            message: "RunInstances returned no instance".into(),
        })
    }

    pub async fn terminate(&self, client: &reqwest::Client, id: &str) -> Result<(), AwsError> {
        match self.call(client, "TerminateInstances", &[("InstanceId.1".into(), id.into())]).await {
            Err(e) if e.code == "InvalidInstanceID.NotFound" => Ok(()),
            other => other.map(|_| ()),
        }
    }

    /// Every runner machine that is not yet terminated.
    pub async fn runners(&self, client: &reqwest::Client) -> Result<Vec<Instance>, AwsError> {
        let mut params: Vec<(String, String)> = vec![
            ("Filter.1.Name".into(), "tag:tara:runner".into()),
            ("Filter.1.Value.1".into(), "true".into()),
            ("Filter.2.Name".into(), "instance-state-name".into()),
            ("MaxResults".into(), "1000".into()),
        ];
        for (n, s) in ["pending", "running", "shutting-down", "stopping", "stopped"].iter().enumerate() {
            params.push((format!("Filter.2.Value.{}", n + 1), (*s).into()));
        }
        let xml = self.call(client, "DescribeInstances", &params).await?;
        Ok(parse_instances(&xml))
    }
}
