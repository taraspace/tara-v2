//! Email: customers send from their own domains through Amazon SES and receive mail sent to them, in the
//! shape of Resend's API.
//!
//! - Domains: SES Easy DKIM (three CNAMEs), a custom MAIL FROM on `send.<domain>` (MX + SPF) and a suggested
//!   DMARC record. Optional receiving: an MX on the domain pointing at SES inbound.
//! - Sending: `POST /v1/emails` builds a MIME message and sends it through configuration set `tara-emails`.
//!   Billed per recipient (and per MB of attachments) at SES cost x1.30. SES costs fractions of a millicredit,
//!   so usage accumulates per account in hundredths of a millicredit and whole millicredits are charged as
//!   they add up, inside the same transaction as the email row.
//! - Events: SES → SNS → SQS (`tara-ses-events`), long-polled here. Hard bounces and complaints suppress the
//!   address for that account; a domain above 5% bounces or 0.1% complaints over 7 days (100+ recipients)
//!   is suspended. Each event goes to the customer's webhook, signed with HMAC-SHA256.
//! - Receiving: SES receipt rule `tara-inbound` stores mail in S3 (deleted after 7 days) and notifies
//!   `tara-ses-inbound`; we bill it, record metadata and send `email.received` to the webhook.
//!
//! Never store or log bodies or subjects; suppressed addresses are kept as hashes.
use super::*;
use crate::lightsail::AwsError;
use crate::ses::{Aws, encode_segment};
use axum::response::IntoResponse;
use base64::Engine;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Mutex, OnceLock};
use tara_cloud::amz_date;

pub const REGION: &str = "ap-southeast-1";
pub const REGION_NAME: &str = "Singapore";
const INBOUND_BUCKET: &str = "tara-inbound-mail-535964327365";
/// SES: $0.10 per 1000 messages, x1.30, in hundredths of a millicredit per recipient.
pub const SEND_CMC_PER_RECIPIENT: i64 = 13;
/// SES: $0.12 per GB of attachments, x1.30 = 15.6, rounded up, per started MB.
pub const ATTACH_CMC_PER_MB: i64 = 16;
/// SES receiving: $0.10 per 1000 messages and $0.09 per 1000 chunks of 256 KB, x1.30.
pub const RECEIVE_CMC_PER_MESSAGE: i64 = 13;
pub const RECEIVE_CMC_PER_CHUNK: i64 = 12;
const MB: i64 = 1024 * 1024;
const CHUNK: i64 = 256 * 1024;
pub const MAX_MESSAGE_BYTES: usize = 10 * 1024 * 1024;
const MAX_RECIPIENTS: usize = 50;
const NEW_ACCOUNT_DAILY: i64 = 100;
const SUSPEND_MIN_SAMPLE: i64 = 100;

fn env_num(name: &str, default: i64) -> i64 {
    std::env::var(name).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(default)
}
fn config_set() -> String {
    std::env::var("EMAIL_CONFIG_SET")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "tara-emails".into())
}
/// Queue URL from env; unset means the production queue, an empty value turns the poller off (local dev
/// must not take production's inbound mail).
fn queue(name: &str, default: &str) -> Option<String> {
    match std::env::var(name) {
        Ok(v) => (!v.trim().is_empty()).then(|| v.trim().to_owned()),
        Err(_) => Some(default.to_owned()),
    }
}
fn events_queue() -> Option<String> {
    queue(
        "EMAIL_EVENTS_QUEUE_URL",
        "https://sqs.ap-southeast-1.amazonaws.com/535964327365/tara-ses-events",
    )
}
fn inbound_queue() -> Option<String> {
    queue(
        "EMAIL_INBOUND_QUEUE_URL",
        "https://sqs.ap-southeast-1.amazonaws.com/535964327365/tara-ses-inbound",
    )
}
fn max_domains() -> i64 {
    env_num("EMAIL_DOMAIN_MAX_PER_USER", 3)
}
fn daily_default() -> i64 {
    env_num("EMAIL_DAILY_LIMIT", 1000)
}

static AWS: OnceLock<Option<Aws>> = OnceLock::new();
fn aws() -> Option<&'static Aws> {
    AWS.get_or_init(|| Aws::from_env(REGION)).as_ref()
}
async fn enabled(a: &App) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT enabled FROM core.akm_feature_flags WHERE name='email'")
        .fetch_optional(&a.db)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}
fn unavailable() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Email is not available right now".into())
}
/// Usable when configured and switched on; administrators may use it while it is off, to test.
async fn allowed(a: &App, u: &User) -> Result<&'static Aws> {
    let aws = aws().ok_or_else(unavailable)?;
    if u.role == "admin" || enabled(a).await { Ok(aws) } else { Err(unavailable()) }
}
fn upstream(e: &AwsError) -> Error {
    tracing::warn!(code=%e.code, message=%e.message, "ses call failed");
    Error(
        StatusCode::BAD_GATEWAY,
        "The email provider did not accept the request. Try again shortly.".into(),
    )
}
fn not_found(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("{what} not found"))
}
fn parse_id(id: &str, what: &str) -> Result<Uuid> {
    Uuid::parse_str(id).map_err(|_| not_found(what))
}
fn unprocessable(m: impl Into<String>) -> Error {
    Error(StatusCode::UNPROCESSABLE_ENTITY, m.into())
}

// ---------- prices ----------

pub fn send_cost_cmc(recipients: usize, attachment_bytes: usize) -> i64 {
    recipients as i64 * SEND_CMC_PER_RECIPIENT + (attachment_bytes as i64 + MB - 1) / MB * ATTACH_CMC_PER_MB
}
pub fn receive_cost_cmc(size: i64) -> i64 {
    RECEIVE_CMC_PER_MESSAGE + (size.max(1) + CHUNK - 1) / CHUNK * RECEIVE_CMC_PER_CHUNK
}
/// Hundredths of a millicredit as a credit amount ("0.00013").
pub fn credits_str(cmc: i64) -> String {
    let (whole, frac) = (cmc / 100_000, cmc % 100_000);
    if frac == 0 {
        whole.to_string()
    } else {
        format!("{whole}.{frac:05}").trim_end_matches('0').to_owned()
    }
}

// ---------- validation ----------

fn valid_hostname(d: &str) -> bool {
    let labels: Vec<&str> = d.split('.').collect();
    d.len() <= 253
        && labels.len() >= 2
        && labels
            .iter()
            .all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') && !l.starts_with('-') && !l.ends_with('-'))
        && !labels.last().is_some_and(|t| t.bytes().all(|b| b.is_ascii_digit()))
}
/// A customer's sending domain: lowercase ASCII (punycode for IDNs), not ours or Amazon's.
pub fn clean_domain(s: &str) -> Result<String> {
    let d = s.trim().trim_end_matches('.').to_ascii_lowercase();
    if !valid_hostname(&d) {
        return Err(bad("Enter a domain such as example.com"));
    }
    for blocked in ["taraspace.space", "amazonses.com", "amazonaws.com", "amazon.com"] {
        if d == blocked || d.ends_with(&format!(".{blocked}")) {
            return Err(bad("This domain cannot be used"));
        }
    }
    Ok(d)
}
fn clean_address(a: &str) -> Result<String> {
    let invalid = || bad(&format!("Invalid email address: {}", a.chars().take(100).collect::<String>()));
    let (local, domain) = a.trim().rsplit_once('@').ok_or_else(invalid)?;
    if local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || !local.bytes().all(|b| b.is_ascii_graphic() && !b"<>()[],;:\"\\@".contains(&b))
    {
        return Err(invalid());
    }
    let domain = domain.to_ascii_lowercase();
    if !valid_hostname(&domain) {
        return Err(invalid());
    }
    Ok(format!("{local}@{domain}"))
}
/// `"Name <a@b.c>"` or `a@b.c`.
pub fn parse_mailbox(s: &str) -> Result<(Option<String>, String)> {
    let s = s.trim();
    if s.chars().any(char::is_control) {
        return Err(bad("Email addresses cannot contain line breaks"));
    }
    let (name, addr) = match s.rfind('<') {
        Some(open) if s.ends_with('>') => {
            let name = s[..open].trim().trim_matches('"').trim();
            ((!name.is_empty()).then(|| name.to_owned()), &s[open + 1..s.len() - 1])
        }
        Some(_) => return Err(bad(&format!("Invalid email address: {s}"))),
        None => (None, s),
    };
    if name.as_ref().is_some_and(|n| n.chars().count() > 100) {
        return Err(bad("Display names can be at most 100 characters"));
    }
    Ok((name, clean_address(addr)?))
}

// ---------- MIME ----------

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}
fn wrap76(s: &str) -> String {
    s.as_bytes()
        .chunks(76)
        .map(|c| std::str::from_utf8(c).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\r\n")
}
/// RFC 2047 encoded words for non-ASCII header text, in chunks that keep lines short.
fn encoded_word(s: &str) -> String {
    if s.chars().all(|c| c.is_ascii() && !c.is_ascii_control()) && !s.contains("=?") {
        return s.to_owned();
    }
    let mut parts = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if cur.len() + c.len_utf8() > 45 {
            parts.push(format!("=?UTF-8?B?{}?=", b64(cur.as_bytes())));
            cur.clear();
        }
        cur.push(c);
    }
    if !cur.is_empty() {
        parts.push(format!("=?UTF-8?B?{}?=", b64(cur.as_bytes())));
    }
    parts.join("\r\n ")
}
fn display_name(n: &str) -> String {
    if n.is_ascii() && !n.chars().any(|c| c.is_ascii_control() || c == '"' || c == '\\') {
        format!("\"{n}\"")
    } else {
        encoded_word(n)
    }
}
type Mailbox = (Option<String>, String);
fn mailbox(m: &Mailbox) -> String {
    match &m.0 {
        Some(n) => format!("{} <{}>", display_name(n), m.1),
        None => m.1.clone(),
    }
}
fn mailbox_list(l: &[Mailbox]) -> String {
    l.iter().map(mailbox).collect::<Vec<_>>().join(",\r\n ")
}
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
pub fn rfc2822(secs: u64) -> String {
    let d = amz_date(secs);
    let weekday = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][((secs / 86_400) % 7) as usize];
    let month = MONTHS[d[4..6].parse::<usize>().unwrap_or(1).clamp(1, 12) - 1];
    format!("{weekday}, {} {month} {} {}:{}:{} +0000", &d[6..8], &d[0..4], &d[9..11], &d[11..13], &d[13..15])
}
fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}
fn iso(secs: u64) -> String {
    let d = amz_date(secs);
    format!("{}-{}-{}T{}:{}:{}Z", &d[0..4], &d[4..6], &d[6..8], &d[9..11], &d[11..13], &d[13..15])
}

pub struct Attachment {
    pub filename: String,
    pub content_type: String,
    pub data: Vec<u8>,
}
pub struct Mail {
    pub from: Mailbox,
    pub to: Vec<Mailbox>,
    pub cc: Vec<Mailbox>,
    pub bcc: Vec<Mailbox>,
    pub reply_to: Vec<Mailbox>,
    pub subject: String,
    pub text: Option<String>,
    pub html: Option<String>,
    pub headers: Vec<(String, String)>,
    pub attachments: Vec<Attachment>,
    pub tags: Vec<(String, String)>,
}
impl Mail {
    fn recipients(&self) -> Vec<&str> {
        self.to.iter().chain(&self.cc).chain(&self.bcc).map(|m| m.1.as_str()).collect()
    }
    fn attachment_bytes(&self) -> usize {
        self.attachments.iter().map(|a| a.data.len()).sum()
    }
}
fn leaf(content_type: &str, data: &[u8], extra: &str) -> String {
    format!(
        "Content-Type: {content_type}\r\nContent-Transfer-Encoding: base64\r\n{extra}\r\n{}\r\n",
        wrap76(&b64(data))
    )
}
fn multipart(kind: &str, boundary: &str, parts: &[String]) -> String {
    let mut s = format!("Content-Type: multipart/{kind}; boundary=\"{boundary}\"\r\n\r\n");
    for p in parts {
        s.push_str(&format!("--{boundary}\r\n{p}"));
    }
    s.push_str(&format!("--{boundary}--\r\n"));
    s
}
fn disposition(name: &str) -> String {
    let safe: String = name.chars().filter(|c| !c.is_control() && !matches!(c, '"' | '\\' | '/')).take(200).collect();
    let safe = if safe.trim().is_empty() { "attachment".to_owned() } else { safe };
    if safe.is_ascii() {
        format!("Content-Disposition: attachment; filename=\"{safe}\"\r\n")
    } else {
        let ascii: String = safe.chars().map(|c| if c.is_ascii() { c } else { '_' }).collect();
        format!(
            "Content-Disposition: attachment; filename=\"{ascii}\"; filename*=UTF-8''{}\r\n",
            encode_segment(&safe)
        )
    }
}
/// The raw message. Bcc never appears in the headers; SES gets it in the envelope only.
pub fn build_mime(m: &Mail, date: &str, seed: &str) -> Vec<u8> {
    let mut out = format!("From: {}\r\n", mailbox(&m.from));
    if !m.to.is_empty() {
        out.push_str(&format!("To: {}\r\n", mailbox_list(&m.to)));
    }
    if !m.cc.is_empty() {
        out.push_str(&format!("Cc: {}\r\n", mailbox_list(&m.cc)));
    }
    if !m.reply_to.is_empty() {
        out.push_str(&format!("Reply-To: {}\r\n", mailbox_list(&m.reply_to)));
    }
    out.push_str(&format!("Subject: {}\r\nDate: {date}\r\nMIME-Version: 1.0\r\n", encoded_word(&m.subject)));
    for (k, v) in &m.headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    let text = m.text.as_ref().map(|t| leaf("text/plain; charset=UTF-8", t.as_bytes(), ""));
    let html = m.html.as_ref().map(|h| leaf("text/html; charset=UTF-8", h.as_bytes(), ""));
    let body = match (text, html) {
        (Some(t), Some(h)) => multipart("alternative", &format!("alt-{seed}"), &[t, h]),
        (Some(p), None) | (None, Some(p)) => p,
        (None, None) => leaf("text/plain; charset=UTF-8", b"", ""),
    };
    let entity = if m.attachments.is_empty() {
        body
    } else {
        let mut parts = vec![body];
        for a in &m.attachments {
            parts.push(leaf(&a.content_type, &a.data, &disposition(&a.filename)));
        }
        multipart("mixed", &format!("mix-{seed}"), &parts)
    };
    out.push_str(&entity);
    out.into_bytes()
}

// ---------- request body (Resend shape) ----------

#[derive(Deserialize)]
#[serde(untagged)]
pub enum OneOrMany {
    One(String),
    Many(Vec<String>),
}
impl OneOrMany {
    fn list(&self) -> Vec<&str> {
        match self {
            Self::One(s) => vec![s.as_str()],
            Self::Many(v) => v.iter().map(String::as_str).collect(),
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttachmentBody {
    filename: String,
    content: Option<String>,
    path: Option<String>,
    content_type: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TagBody {
    name: String,
    value: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendBody {
    from: String,
    to: OneOrMany,
    cc: Option<OneOrMany>,
    bcc: Option<OneOrMany>,
    reply_to: Option<OneOrMany>,
    subject: String,
    html: Option<String>,
    text: Option<String>,
    headers: Option<HashMap<String, String>>,
    attachments: Option<Vec<AttachmentBody>>,
    tags: Option<Vec<TagBody>>,
}
const RESERVED_HEADERS: [&str; 13] = [
    "from",
    "to",
    "cc",
    "bcc",
    "subject",
    "date",
    "sender",
    "reply-to",
    "return-path",
    "mime-version",
    "content-type",
    "content-transfer-encoding",
    "message-id",
];
fn guess_type(filename: &str) -> &'static str {
    let ext = filename.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "txt" => "text/plain",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "ics" => "text/calendar",
        "json" => "application/json",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        _ => "application/octet-stream",
    }
}
fn tag_part(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn mailboxes(v: Option<&OneOrMany>) -> Result<Vec<Mailbox>> {
    v.map_or(Ok(Vec::new()), |v| v.list().into_iter().map(parse_mailbox).collect())
}
pub fn prepare(b: SendBody) -> Result<Mail> {
    let from = parse_mailbox(&b.from)?;
    let to = mailboxes(Some(&b.to))?;
    let cc = mailboxes(b.cc.as_ref())?;
    let bcc = mailboxes(b.bcc.as_ref())?;
    let reply_to = mailboxes(b.reply_to.as_ref())?;
    let total = to.len() + cc.len() + bcc.len();
    if to.is_empty() {
        return Err(bad("to needs at least one address"));
    }
    if total > MAX_RECIPIENTS {
        return Err(bad(&format!("At most {MAX_RECIPIENTS} recipients per email (to, cc and bcc together)")));
    }
    let subject = b.subject.trim().to_owned();
    if subject.is_empty() || subject.chars().count() > 500 || subject.chars().any(char::is_control) {
        return Err(bad("subject must be 1-500 characters on one line"));
    }
    let html = b.html.filter(|s| !s.is_empty());
    let text = b.text.filter(|s| !s.is_empty());
    if html.is_none() && text.is_none() {
        return Err(bad("Send html, text or both"));
    }
    let mut headers = Vec::new();
    if let Some(h) = b.headers {
        if h.len() > 20 {
            return Err(bad("At most 20 custom headers"));
        }
        for (k, v) in h {
            if k.is_empty()
                || k.len() > 76
                || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                || RESERVED_HEADERS.contains(&k.to_ascii_lowercase().as_str())
            {
                return Err(bad(&format!("Header {k} cannot be set")));
            }
            if v.len() > 900 || !v.bytes().all(|b| b == b'\t' || (b' '..=b'~').contains(&b)) {
                return Err(bad(&format!("Header {k} must be printable ASCII on one line, at most 900 characters")));
            }
            headers.push((k, v));
        }
        headers.sort();
    }
    let mut attachments = Vec::new();
    for a in b.attachments.unwrap_or_default() {
        if a.path.is_some() {
            return Err(bad("attachments[].path is not supported; send the file as base64 in content"));
        }
        let data = base64::engine::general_purpose::STANDARD
            .decode(a.content.as_deref().unwrap_or("").trim())
            .map_err(|_| bad("attachments[].content must be base64"))?;
        let content_type = match a.content_type {
            Some(t) => {
                let t = t.trim().to_ascii_lowercase();
                if t.len() > 100 || t.split('/').count() != 2 || !t.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$&^_.+-/".contains(&b)) {
                    return Err(bad("attachments[].content_type must look like type/subtype"));
                }
                t
            }
            None => guess_type(&a.filename).to_owned(),
        };
        attachments.push(Attachment {
            filename: a.filename,
            content_type,
            data,
        });
    }
    if attachments.len() > 20 {
        return Err(bad("At most 20 attachments"));
    }
    let mut tags = Vec::new();
    for t in b.tags.unwrap_or_default() {
        if !tag_part(&t.name) || !tag_part(&t.value) {
            return Err(bad("Tag names and values use only letters, numbers, _ and -, up to 256 characters"));
        }
        if t.name.starts_with("tara_") || t.name.starts_with("ses") {
            return Err(bad("Tag names cannot start with tara_ or ses"));
        }
        tags.push((t.name, t.value));
    }
    if tags.len() > 10 {
        return Err(bad("At most 10 tags"));
    }
    Ok(Mail {
        from,
        to,
        cc,
        bcc,
        reply_to,
        subject,
        text,
        html,
        headers,
        attachments,
        tags,
    })
}

// ---------- domains ----------

fn record_status(s: &str) -> &'static str {
    match s {
        "SUCCESS" => "verified",
        "FAILED" => "failed",
        "TEMPORARY_FAILURE" => "temporary_failure",
        _ => "pending",
    }
}
/// DNS records to add, in Resend's shape.
pub fn records(name: &str, tokens: &[String], dkim: &str, mail_from: &str) -> Vec<Value> {
    let mut out: Vec<Value> = tokens
        .iter()
        .map(|t| {
            json!({"record":"DKIM","type":"CNAME","name":format!("{t}._domainkey.{name}"),"value":format!("{t}.dkim.amazonses.com"),"ttl":"Auto","status":record_status(dkim)})
        })
        .collect();
    let mf = record_status(mail_from);
    out.push(json!({"record":"SPF","type":"MX","name":format!("send.{name}"),"value":format!("feedback-smtp.{REGION}.amazonses.com"),"priority":10,"ttl":"Auto","status":mf}));
    out.push(json!({"record":"SPF","type":"TXT","name":format!("send.{name}"),"value":"v=spf1 include:amazonses.com ~all","ttl":"Auto","status":mf}));
    out.push(json!({"record":"DMARC","type":"TXT","name":format!("_dmarc.{name}"),"value":"v=DMARC1; p=none;","ttl":"Auto","status":"recommended"}));
    out.push(json!({"record":"Receiving","type":"MX","name":name,"value":format!("inbound-smtp.{REGION}.amazonaws.com"),"priority":10,"ttl":"Auto","status":"optional"}));
    out
}
const DOMAIN_COLUMNS: &str = "id,name,dkim_tokens,dkim_status,mail_from_status,status,suspended_reason,created_at::text AS created,verified_at::text AS verified,checked_at::text AS checked";
fn domain_json(r: &sqlx::postgres::PgRow) -> Value {
    let name: String = r.get("name");
    let tokens: Vec<String> = r.get("dkim_tokens");
    let dkim: String = r.get("dkim_status");
    let mf: String = r.get("mail_from_status");
    json!({
        "id": r.get::<Uuid,_>("id"),
        "name": name,
        "status": r.get::<String,_>("status"),
        "suspended_reason": r.get::<Option<String>,_>("suspended_reason"),
        "region": REGION,
        "created_at": r.get::<String,_>("created"),
        "verified_at": r.get::<Option<String>,_>("verified"),
        "checked_at": r.get::<Option<String>,_>("checked"),
        "records": records(&name, &tokens, &dkim, &mf),
    })
}
async fn owned_domain(a: &App, u: &User, id: Uuid) -> Result<sqlx::postgres::PgRow> {
    sqlx::query(&format!(
        "SELECT {DOMAIN_COLUMNS} FROM core.akm_email_domains WHERE id=$1 AND user_id=$2 AND status<>'deleted'"
    ))
    .bind(id)
    .bind(u.id)
    .fetch_optional(&a.db)
    .await?
    .ok_or_else(|| not_found("Domain"))
}
fn identity_path(name: &str) -> String {
    format!("/v2/email/identities/{}", encode_segment(name))
}

async fn create_domain(a: &App, u: &User, name: &str) -> Result<Json<Value>> {
    let aws = allowed(a, u).await?;
    let name = clean_domain(name)?;
    let id = Uuid::new_v4();
    let mut tx = a.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 24))")
        .bind(u.id)
        .execute(&mut *tx)
        .await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.akm_email_domains WHERE user_id=$1 AND status<>'deleted'")
        .bind(u.id)
        .fetch_one(&mut *tx)
        .await?;
    if count >= max_domains() {
        return Err(bad(&format!("You can have up to {} domains. Remove one first.", max_domains())));
    }
    let inserted = sqlx::query("INSERT INTO core.akm_email_domains(id,user_id,name,status) VALUES($1,$2,$3,'pending')")
        .bind(id)
        .bind(u.id)
        .bind(&name)
        .execute(&mut *tx)
        .await;
    match inserted {
        Err(sqlx::Error::Database(d)) if d.code().as_deref() == Some("23505") => {
            return Err(Error(StatusCode::CONFLICT, "This domain is already added to an account.".into()));
        }
        r => {
            r?;
        }
    }
    tx.commit().await?;
    let created = aws.ses(&a.client, "POST", "/v2/email/identities", Some(&json!({"EmailIdentity": name}))).await;
    let v = match created {
        Ok(v) => v,
        Err(e) => {
            sqlx::query("DELETE FROM core.akm_email_domains WHERE id=$1").bind(id).execute(&a.db).await?;
            if e.code == "AlreadyExistsException" {
                return Err(Error(
                    StatusCode::CONFLICT,
                    "This domain is already set up elsewhere. Contact support if it is yours.".into(),
                ));
            }
            return Err(upstream(&e));
        }
    };
    let tokens: Vec<String> = v["DkimAttributes"]["Tokens"]
        .as_array()
        .map(|t| t.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
        .unwrap_or_default();
    let dkim = v["DkimAttributes"]["Status"].as_str().unwrap_or("PENDING").to_owned();
    if let Err(e) = aws
        .ses(
            &a.client,
            "PUT",
            &format!("{}/mail-from", identity_path(&name)),
            Some(&json!({"MailFromDomain": format!("send.{name}"), "BehaviorOnMxFailure": "USE_DEFAULT_VALUE"})),
        )
        .await
    {
        tracing::warn!(code=%e.code, message=%e.message, "ses mail-from setup failed");
    }
    sqlx::query("UPDATE core.akm_email_domains SET dkim_tokens=$2, dkim_status=$3, checked_at=now() WHERE id=$1")
        .bind(id)
        .bind(&tokens)
        .bind(&dkim)
        .execute(&a.db)
        .await?;
    Ok(Json(domain_json(&owned_domain(a, u, id).await?)))
}

/// Reads the identity from SES and stores its verification state.
async fn refresh(a: &App, aws: &Aws, id: Uuid, name: &str) -> Result<()> {
    match aws.ses(&a.client, "GET", &identity_path(name), None).await {
        Ok(v) => {
            let dkim = v["DkimAttributes"]["Status"].as_str().unwrap_or("PENDING");
            let mf = v["MailFromAttributes"]["MailFromDomainStatus"].as_str().unwrap_or("PENDING");
            let verified = v["VerifiedForSendingStatus"].as_bool().unwrap_or(false);
            let status = if verified && dkim == "SUCCESS" {
                "verified"
            } else if dkim == "FAILED" {
                "failed"
            } else {
                "pending"
            };
            sqlx::query("UPDATE core.akm_email_domains SET dkim_status=$2, mail_from_status=$3, status=CASE WHEN status IN ('suspended','deleted') THEN status ELSE $4 END, verified_at=CASE WHEN $4='verified' THEN coalesce(verified_at, now()) ELSE verified_at END, checked_at=now() WHERE id=$1")
                .bind(id).bind(dkim).bind(mf).bind(status)
                .execute(&a.db).await?;
        }
        Err(e) if e.not_found() => {
            sqlx::query("UPDATE core.akm_email_domains SET status='failed', checked_at=now() WHERE id=$1 AND status IN ('pending','verified')")
                .bind(id)
                .execute(&a.db)
                .await?;
        }
        Err(e) => return Err(upstream(&e)),
    }
    Ok(())
}

async fn delete_domain(a: &App, u: &User, id: Uuid) -> Result<Json<Value>> {
    let aws = aws().ok_or_else(unavailable)?;
    let r = owned_domain(a, u, id).await?;
    let name: String = r.get("name");
    match aws.ses(&a.client, "DELETE", &identity_path(&name), None).await {
        Ok(_) => {}
        Err(e) if e.not_found() => {}
        Err(e) => return Err(upstream(&e)),
    }
    sqlx::query("UPDATE core.akm_email_domains SET status='deleted', deleted_at=now() WHERE id=$1")
        .bind(id)
        .execute(&a.db)
        .await?;
    Ok(Json(json!({"id": id, "deleted": true})))
}

// ---------- billing ----------

fn balance_column(role: &str) -> &'static str {
    if role == "distributor" || role == "admin" {
        "personal_available"
    } else {
        "available"
    }
}
async fn has_balance(tx: &mut Transaction<'_, Postgres>, user: Uuid, role: &str) -> Result<bool> {
    let left: Option<i64> = sqlx::query_scalar(&format!("SELECT {} FROM core.akm_wallets WHERE user_id=$1", balance_column(role)))
        .bind(user)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(left.unwrap_or(0) >= 1)
}
/// Adds `delta_cmc` (negative pays back) to the account's usage and moves whole millicredits as they add
/// up. The caller makes it idempotent (a new email or inbound row in the same transaction).
async fn bill(tx: &mut Transaction<'_, Postgres>, user: Uuid, role: &str, key: &str, kind: &str, delta_cmc: i64) -> Result<()> {
    sqlx::query("INSERT INTO core.akm_email_accounts(user_id) VALUES($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(user)
        .execute(&mut **tx)
        .await?;
    let (usage, billed): (i64, i64) = sqlx::query_as("SELECT usage_cmc, billed_millicredits FROM core.akm_email_accounts WHERE user_id=$1 FOR UPDATE")
        .bind(user)
        .fetch_one(&mut **tx)
        .await?;
    let (usage, target) = accumulate(usage, delta_cmc);
    let diff = target - billed;
    if diff != 0 {
        credits::spend(tx, user, role, key, kind, -diff).await?;
    }
    sqlx::query("UPDATE core.akm_email_accounts SET usage_cmc=$2, billed_millicredits=$3, updated_at=now() WHERE user_id=$1")
        .bind(user)
        .bind(usage)
        .bind(target)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
/// New usage and the whole millicredits it is worth (rounded up).
pub fn accumulate(usage: i64, delta: i64) -> (i64, i64) {
    let usage = (usage + delta).max(0);
    (usage, (usage + 99) / 100)
}

async fn daily_limit(tx: &mut Transaction<'_, Postgres>, user: Uuid) -> Result<i64> {
    let custom: Option<i32> = sqlx::query_scalar("SELECT daily_limit FROM core.akm_email_accounts WHERE user_id=$1")
        .bind(user)
        .fetch_optional(&mut **tx)
        .await?
        .flatten();
    if let Some(n) = custom {
        return Ok(i64::from(n));
    }
    let seasoned: Option<bool> =
        sqlx::query_scalar("SELECT min(created_at) < now()-interval '7 days' FROM core.akm_emails WHERE user_id=$1 AND status<>'failed'")
            .bind(user)
            .fetch_one(&mut **tx)
            .await?;
    Ok(if seasoned == Some(true) {
        daily_default()
    } else {
        NEW_ACCOUNT_DAILY.min(daily_default())
    })
}
async fn sent_today(db: impl sqlx::PgExecutor<'_>, user: Uuid) -> Result<i64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(sum(recipients),0)::bigint FROM core.akm_emails WHERE user_id=$1 AND status<>'failed' AND created_at>now()-interval '24 hours'",
    )
    .bind(user)
    .fetch_one(db)
    .await?)
}

pub enum Charged {
    New(Uuid),
    Replay(Uuid),
}
/// Checks the daily limit and balance, records the email and charges it, in one transaction.
#[allow(clippy::too_many_arguments)]
pub async fn charge_send(
    a: &App,
    u: &User,
    domain: Uuid,
    from: &str,
    recipients: usize,
    size: usize,
    cost: i64,
    idempotency_key: Option<&str>,
) -> Result<Charged> {
    let mut tx = a.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 23))")
        .bind(u.id)
        .execute(&mut *tx)
        .await?;
    if let Some(k) = idempotency_key {
        let prev: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.akm_emails WHERE user_id=$1 AND idempotency_key=$2")
            .bind(u.id)
            .bind(k)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = prev {
            tx.commit().await?;
            return Ok(Charged::Replay(id));
        }
    }
    let limit = daily_limit(&mut tx, u.id).await?;
    let used = sent_today(&mut *tx, u.id).await?;
    if used + recipients as i64 > limit {
        return Err(Error(
            StatusCode::TOO_MANY_REQUESTS,
            format!(
                "Daily sending limit reached ({limit} recipients per 24 hours). It rises as your account builds a clean sending history; contact support if you need more."
            ),
        ));
    }
    if !has_balance(&mut tx, u.id, &u.role).await? {
        return Err(Error(StatusCode::PAYMENT_REQUIRED, "Not enough credits".into()));
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.akm_emails(id,user_id,domain_id,from_address,recipients,size_bytes,cost_cmc,idempotency_key,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued')")
        .bind(id).bind(u.id).bind(domain).bind(from)
        .bind(recipients as i32).bind(size as i32).bind(cost).bind(idempotency_key)
        .execute(&mut *tx).await?;
    bill(&mut tx, u.id, &u.role, &format!("email:{id}"), "email_send", cost).await?;
    tx.commit().await?;
    Ok(Charged::New(id))
}
/// Pays an email back once (SES refused or rejected it) and marks it failed.
pub async fn refund_send(a: &App, id: Uuid, reason: &str) -> Result<()> {
    let mut tx = a.db.begin().await?;
    let row: Option<(Uuid, i64, String)> = sqlx::query_as("UPDATE core.akm_emails e SET status='failed', refunded=true, error=$2, last_event_at=now() FROM core.akm_users u WHERE e.id=$1 AND NOT e.refunded AND u.id=e.user_id RETURNING e.user_id, e.cost_cmc, u.role")
        .bind(id)
        .bind(reason)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some((user, cost, role)) = row {
        bill(&mut tx, user, &role, &format!("email-refund:{id}"), "email_refund", -cost).await?;
    }
    tx.commit().await?;
    Ok(())
}

// ---------- sending ----------

/// The verified domain that may send for `addr`: the domain itself or a parent of it.
async fn sending_domain(a: &App, u: &User, addr: &str) -> Result<Uuid> {
    let domain = addr.rsplit_once('@').map_or("", |(_, d)| d);
    let row: Option<(Uuid, String, String, Option<String>)> = sqlx::query_as("SELECT id,name,status,suspended_reason FROM core.akm_email_domains WHERE user_id=$1 AND status<>'deleted' AND ($2=name OR $2 LIKE '%.' || name) ORDER BY length(name) DESC LIMIT 1")
        .bind(u.id)
        .bind(domain)
        .fetch_optional(&a.db)
        .await?;
    let forbidden = |m: String| Error(StatusCode::FORBIDDEN, m);
    match row {
        None => Err(forbidden(format!("{domain} is not one of your domains. Add and verify it under Email first."))),
        Some((id, _, s, _)) if s == "verified" => Ok(id),
        Some((_, name, s, reason)) if s == "suspended" => Err(forbidden(format!("Sending from {name} is suspended: {}", reason.unwrap_or_default()))),
        Some((_, name, _, _)) => Err(forbidden(format!("{name} is not verified yet. Add its DNS records, then check again."))),
    }
}
fn address_hash(addr: &str) -> String {
    hash(&format!("email:{}", addr.to_ascii_lowercase()))
}
async fn check_suppressed(a: &App, u: &User, recipients: &[&str]) -> Result<()> {
    let hashes: Vec<String> = recipients.iter().map(|r| address_hash(r)).collect();
    let hit: Vec<String> = sqlx::query_scalar("SELECT address_hash FROM core.akm_email_suppressions WHERE user_id=$1 AND address_hash=ANY($2)")
        .bind(u.id)
        .bind(&hashes)
        .fetch_all(&a.db)
        .await?;
    if let Some(i) = hashes.iter().position(|h| hit.contains(h)) {
        return Err(unprocessable(format!(
            "{} is on your suppression list because it bounced or complained earlier. Remove it on the Email page if you are sure.",
            recipients[i]
        )));
    }
    Ok(())
}
fn send_error(e: &AwsError) -> Error {
    match e.code.as_str() {
        "MessageRejected" | "MailFromDomainNotVerifiedException" | "BadRequestException" | "AccountSuspendedException" | "SendingPausedException" => {
            tracing::warn!(code=%e.code, message=%e.message, "ses refused an email");
            unprocessable(format!("The email was refused: {}", e.message))
        }
        "TooManyRequestsException" | "LimitExceededException" => Error(StatusCode::TOO_MANY_REQUESTS, "Sending rate limit reached. Try again shortly.".into()),
        _ => upstream(e),
    }
}

pub async fn send(a: &App, u: &User, idempotency_key: Option<&str>, b: SendBody) -> Result<Json<Value>> {
    let started = Instant::now();
    let aws = allowed(a, u).await?;
    if let Some(k) = idempotency_key
        && (k.is_empty() || k.len() > 256)
    {
        return Err(bad("Idempotency-Key must be 1-256 characters"));
    }
    let mail = prepare(b)?;
    let mime = build_mime(&mail, &rfc2822(now_secs()), &Uuid::new_v4().simple().to_string());
    if mime.len() > MAX_MESSAGE_BYTES {
        return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, "The email is larger than 10 MB".into()));
    }
    let domain = sending_domain(a, u, &mail.from.1).await?;
    let recipients = mail.recipients();
    check_suppressed(a, u, &recipients).await?;
    let cost = send_cost_cmc(recipients.len(), mail.attachment_bytes());
    let id = match charge_send(a, u, domain, &mail.from.1, recipients.len(), mime.len(), cost, idempotency_key).await? {
        Charged::New(id) => id,
        Charged::Replay(id) => return Ok(Json(json!({"id": id}))),
    };
    let only = |l: &[Mailbox]| l.iter().map(|m| m.1.clone()).collect::<Vec<_>>();
    let mut tags = vec![json!({"Name": "tara_email_id", "Value": id.to_string()})];
    tags.extend(mail.tags.iter().map(|(k, v)| json!({"Name": k, "Value": v})));
    let body = json!({
        "FromEmailAddress": mail.from.1,
        "Destination": {"ToAddresses": only(&mail.to), "CcAddresses": only(&mail.cc), "BccAddresses": only(&mail.bcc)},
        "Content": {"Raw": {"Data": b64(&mime)}},
        "ConfigurationSetName": config_set(),
        "EmailTags": tags,
    });
    let result = aws.ses(&a.client, "POST", "/v2/email/outbound-emails", Some(&body)).await;
    let elapsed = started.elapsed().as_millis() as i64;
    let (status, out) = match result {
        Ok(v) => {
            sqlx::query("UPDATE core.akm_emails SET status=CASE WHEN status='queued' THEN 'sent' ELSE status END, message_id=$2 WHERE id=$1")
                .bind(id)
                .bind(v["MessageId"].as_str())
                .execute(&a.db)
                .await?;
            (200, Ok(Json(json!({"id": id}))))
        }
        Err(e) => {
            refund_send(a, id, &e.code).await?;
            let err = send_error(&e);
            (err.0.as_u16(), Err(err))
        }
    };
    observe::call(id, "email", status, elapsed, "email");
    out
}

// ---------- events ----------

fn customer_tags(mail: &Value) -> Value {
    let mut out = serde_json::Map::new();
    if let Some(t) = mail["tags"].as_object() {
        for (k, v) in t {
            if k.starts_with("ses:") || k.starts_with("tara_") {
                continue;
            }
            if let Some(first) = v.get(0).and_then(Value::as_str) {
                out.insert(k.clone(), json!(first));
            }
        }
    }
    Value::Object(out)
}
fn addresses(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| r.get("emailAddress").and_then(Value::as_str).or_else(|| r.as_str()))
                .filter_map(|s| parse_mailbox(s).ok().map(|m| m.1))
                .collect()
        })
        .unwrap_or_default()
}
async fn suppress(a: &App, user: Uuid, addrs: &[String], reason: &str) -> Result<()> {
    for addr in addrs {
        sqlx::query("INSERT INTO core.akm_email_suppressions(user_id,address_hash,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
            .bind(user)
            .bind(address_hash(addr))
            .bind(reason)
            .execute(&a.db)
            .await?;
    }
    Ok(())
}
/// Why a domain should be suspended, from the last 7 days: 100+ recipients and more than 5% hard bounces
/// or 0.1% complaints (SES reviews accounts at those rates).
pub fn suspend_reason(sent: i64, bounced: i64, complained: i64) -> Option<String> {
    if sent < SUSPEND_MIN_SAMPLE {
        return None;
    }
    if bounced * 100 > sent * 5 {
        return Some(format!("{bounced} of {sent} recipients hard-bounced in the last 7 days (limit 5%)"));
    }
    if complained * 1000 > sent {
        return Some(format!("{complained} of {sent} recipients complained in the last 7 days (limit 0.1%)"));
    }
    None
}
async fn check_reputation(a: &App, domain: Uuid) -> Result<()> {
    let (sent, bounced, complained): (i64, i64, i64) = sqlx::query_as("SELECT coalesce(sum(recipients),0)::bigint, coalesce(sum(bounced),0)::bigint, coalesce(sum(complained),0)::bigint FROM core.akm_emails WHERE domain_id=$1 AND status<>'failed' AND created_at>now()-interval '7 days'")
        .bind(domain)
        .fetch_one(&a.db)
        .await?;
    if let Some(reason) = suspend_reason(sent, bounced, complained) {
        let done = sqlx::query("UPDATE core.akm_email_domains SET status='suspended', suspended_reason=$2 WHERE id=$1 AND status='verified'")
            .bind(domain)
            .bind(&reason)
            .execute(&a.db)
            .await?
            .rows_affected();
        if done == 1 {
            tracing::warn!(%domain, "email domain suspended for bounces or complaints");
        }
    }
    Ok(())
}
fn unwrap_sns(v: Value) -> Value {
    if v["Type"].as_str() == Some("Notification") {
        serde_json::from_str(v["Message"].as_str().unwrap_or("")).unwrap_or(Value::Null)
    } else {
        v
    }
}
/// One SES event from the queue. Errors are database errors: the message stays and is retried.
pub async fn handle_event(a: &App, body: &str) -> Result<()> {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        tracing::warn!("unreadable ses event");
        return Ok(());
    };
    let v = unwrap_sns(v);
    let kind = v["eventType"].as_str().unwrap_or("");
    let mail = &v["mail"];
    let Some(id) = mail["tags"]["tara_email_id"][0].as_str().and_then(|s| Uuid::parse_str(s).ok()) else {
        return Ok(());
    };
    let row: Option<(Uuid, Uuid, String)> = sqlx::query_as("SELECT user_id, domain_id, from_address FROM core.akm_emails WHERE id=$1")
        .bind(id)
        .fetch_optional(&a.db)
        .await?;
    let Some((user, domain, from)) = row else {
        return Ok(());
    };
    let mut data = json!({
        "email_id": id,
        "from": from,
        "to": mail["destination"],
        "subject": mail["commonHeaders"]["subject"],
        "tags": customer_tags(mail),
    });
    let set = |status_sql: &'static str| async move { sqlx::query(status_sql).bind(id).execute(&a.db).await };
    let event = match kind {
        "Send" => "email.sent",
        "Delivery" => {
            let n = v["delivery"]["recipients"].as_array().map_or(1, Vec::len) as i32;
            sqlx::query("UPDATE core.akm_emails SET delivered=delivered+$2, status=CASE WHEN status IN ('queued','sent','delivery_delayed') THEN 'delivered' ELSE status END, last_event_at=now() WHERE id=$1")
                .bind(id).bind(n).execute(&a.db).await?;
            "email.delivered"
        }
        "Bounce" => {
            let b = &v["bounce"];
            let addrs = addresses(&b["bouncedRecipients"]);
            if b["bounceType"].as_str() == Some("Permanent") {
                sqlx::query("UPDATE core.akm_emails SET bounced=bounced+$2, status='bounced', last_event_at=now() WHERE id=$1")
                    .bind(id)
                    .bind(addrs.len().max(1) as i32)
                    .execute(&a.db)
                    .await?;
                suppress(a, user, &addrs, "bounce").await?;
                check_reputation(a, domain).await?;
            }
            data["bounce"] = json!({"type": b["bounceType"], "subtype": b["bounceSubType"], "recipients": addrs});
            "email.bounced"
        }
        "Complaint" => {
            let addrs = addresses(&v["complaint"]["complainedRecipients"]);
            sqlx::query("UPDATE core.akm_emails SET complained=complained+$2, status='complained', last_event_at=now() WHERE id=$1")
                .bind(id)
                .bind(addrs.len().max(1) as i32)
                .execute(&a.db)
                .await?;
            suppress(a, user, &addrs, "complaint").await?;
            check_reputation(a, domain).await?;
            data["complaint"] = json!({"recipients": addrs});
            "email.complained"
        }
        "DeliveryDelay" => {
            set("UPDATE core.akm_emails SET status=CASE WHEN status IN ('queued','sent') THEN 'delivery_delayed' ELSE status END, last_event_at=now() WHERE id=$1").await?;
            "email.delivery_delayed"
        }
        "Reject" | "RenderingFailure" => {
            refund_send(a, id, kind).await?;
            "email.failed"
        }
        _ => return Ok(()),
    };
    notify(a, user, event, data);
    Ok(())
}

// ---------- receiving ----------

/// One inbound notification (`size` from S3). Bills and records the message once per owning account.
pub async fn process_inbound(a: &App, n: &Value, size: i64) -> Result<()> {
    let n = unwrap_sns(n.clone());
    if n["notificationType"].as_str() != Some("Received") {
        return Ok(());
    }
    let receipt = &n["receipt"];
    let mail = &n["mail"];
    let (Some(message_id), Some(key)) = (mail["messageId"].as_str(), receipt["action"]["objectKey"].as_str()) else {
        return Ok(());
    };
    if receipt["action"]["bucketName"].as_str() != Some(INBOUND_BUCKET) {
        return Ok(());
    }
    let virus = receipt["virusVerdict"]["status"].as_str().unwrap_or("");
    if virus == "FAIL" {
        return Ok(());
    }
    let spam = receipt["spamVerdict"]["status"].as_str().unwrap_or("");
    let from = mail["commonHeaders"]["from"][0]
        .as_str()
        .or(mail["source"].as_str())
        .unwrap_or("")
        .chars()
        .take(300)
        .collect::<String>();
    let mut owners: Vec<(Uuid, Uuid, Vec<String>)> = Vec::new();
    for r in receipt["recipients"].as_array().into_iter().flatten() {
        let Some(addr) = r.as_str().map(str::to_ascii_lowercase) else {
            continue;
        };
        let domain = addr.rsplit_once('@').map_or("", |(_, d)| d).to_owned();
        let row: Option<(Uuid, Uuid)> = sqlx::query_as("SELECT user_id, id FROM core.akm_email_domains WHERE status IN ('verified','suspended') AND ($1=name OR $1 LIKE '%.' || name) ORDER BY length(name) DESC LIMIT 1")
            .bind(&domain)
            .fetch_optional(&a.db)
            .await?;
        if let Some((user, dom)) = row {
            match owners.iter_mut().find(|o| o.0 == user) {
                Some(o) => o.2.push(addr),
                None => owners.push((user, dom, vec![addr])),
            }
        }
    }
    let cost = receive_cost_cmc(size);
    for (user, domain, recipients) in owners {
        let role: String = sqlx::query_scalar("SELECT role FROM core.akm_users WHERE id=$1")
            .bind(user)
            .fetch_one(&a.db)
            .await?;
        let mut tx = a.db.begin().await?;
        let id = Uuid::new_v4();
        let fresh = sqlx::query("INSERT INTO core.akm_inbound_emails(id,user_id,domain_id,sns_message_id,object_key,from_address,recipients,size_bytes,spam,virus,cost_cmc) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (sns_message_id,user_id) DO NOTHING")
            .bind(id).bind(user).bind(domain).bind(message_id).bind(key).bind(&from)
            .bind(&recipients).bind(size).bind(spam).bind(virus).bind(cost)
            .execute(&mut *tx).await?.rows_affected() == 1;
        if !fresh || !has_balance(&mut tx, user, &role).await? {
            continue;
        }
        match bill(&mut tx, user, &role, &format!("inbound:{id}"), "email_receive", cost).await {
            Ok(()) => tx.commit().await?,
            Err(e) if e.0 == StatusCode::PAYMENT_REQUIRED => continue,
            Err(e) => return Err(e),
        }
        notify(
            a,
            user,
            "email.received",
            json!({
                "id": id,
                "from": from,
                "to": recipients,
                "subject": mail["commonHeaders"]["subject"],
                "message_id": mail["commonHeaders"]["messageId"],
                "size_bytes": size,
                "spam": spam,
                "raw_url": format!("/v1/emails/inbound/{id}/raw"),
            }),
        );
    }
    Ok(())
}

// ---------- webhooks ----------

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_broadcast()
                || v.is_multicast()
                || v.is_documentation()
                || v.is_unspecified()
                || o[0] == 0
                || (o[0] == 100 && (64..128).contains(&o[1]))
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
                || o[0] >= 240)
        }
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(m));
            }
            let s = v.segments();
            !(v.is_loopback()
                || v.is_unspecified()
                || v.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || s[0] == 0x2001 && s[1] == 0x0db8)
        }
    }
}
pub fn clean_webhook_url(s: &str) -> Result<String> {
    let s = s.trim();
    let u = reqwest::Url::parse(s).map_err(|_| bad("Enter a full https:// URL"))?;
    if u.scheme() != "https" || s.len() > 500 || !u.username().is_empty() || u.password().is_some() {
        return Err(bad("The webhook URL must be https://, without a user name or password"));
    }
    let host = u.host_str().unwrap_or("").trim_matches(['[', ']']);
    let ok = match host.parse::<IpAddr>() {
        Ok(ip) => public_ip(ip),
        Err(_) => host.contains('.') && !host.ends_with(".localhost") && !host.ends_with(".internal") && !host.ends_with(".local"),
    };
    if !ok {
        return Err(bad("The webhook URL must point at a public address"));
    }
    Ok(u.to_string())
}
pub fn signature(secret: &str, ts: u64, body: &str) -> String {
    use hmac::{Hmac, Mac};
    let mut m = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
    m.update(format!("{ts}.{body}").as_bytes());
    m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}
/// One POST, after checking every address the host resolves to is public (and pinning it, so a second
/// lookup cannot point elsewhere). Redirects are not followed.
pub(crate) async fn post_once(url: &str, secret: &str, body: &str) -> std::result::Result<u16, String> {
    let u = reqwest::Url::parse(url).map_err(|_| "bad url".to_string())?;
    let host = u.host_str().ok_or("no host")?.to_owned();
    let port = u.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|_| "could not resolve the webhook host".to_string())?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| !public_ip(a.ip())) {
        return Err("the webhook host resolves to a private address".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .resolve(&host, addrs[0])
        .build()
        .map_err(|_| "client".to_string())?;
    let ts = now_secs();
    let res = client
        .post(u)
        .header("content-type", "application/json")
        .header("user-agent", "Tara-Webhooks/1")
        .header("tara-signature", format!("t={ts},v1={}", signature(secret, ts, body)))
        .body(body.to_owned())
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "timed out".to_string()
            } else {
                "could not connect".to_string()
            }
        })?;
    Ok(res.status().as_u16())
}
pub(crate) fn event_body(kind: &str, data: Value) -> String {
    json!({
        "id": format!("evt_{}", Uuid::new_v4().simple()),
        "type": kind,
        "created_at": iso(now_secs()),
        "data": data,
    })
    .to_string()
}
/// Sends an event to the account's webhook in the background, retrying for about 6 minutes.
fn notify(a: &App, user: Uuid, kind: &str, data: Value) {
    let db = a.db.clone();
    let body = event_body(kind, data);
    tokio::spawn(async move {
        let row: Option<(Option<String>, Option<String>)> = sqlx::query_as("SELECT webhook_url, webhook_secret FROM core.akm_email_accounts WHERE user_id=$1")
            .bind(user)
            .fetch_optional(&db)
            .await
            .ok()
            .flatten();
        let Some((Some(url), Some(secret))) = row else {
            return;
        };
        if !deliver(&url, &secret, &body).await {
            tracing::info!(%user, "email webhook gave up after retries");
        }
    });
}
/// Posts one event, retrying after 10 s, 1 min and 5 min. True once the receiver answers 2xx.
pub(crate) async fn deliver(url: &str, secret: &str, body: &str) -> bool {
    for wait in [0, 10, 60, 300] {
        tokio::time::sleep(Duration::from_secs(wait)).await;
        if let Ok(s) = post_once(url, secret, body).await
            && (200..300).contains(&s)
        {
            return true;
        }
    }
    false
}

// ---------- background ----------

pub fn init(a: &App) {
    let Some(aws) = aws() else {
        tracing::info!("email disabled: EMAIL_AWS_ACCESS_KEY_ID / EMAIL_AWS_SECRET_ACCESS_KEY not set");
        return;
    };
    if let Some(q) = events_queue() {
        let a = a.clone();
        tokio::spawn(async move {
            loop {
                match aws.receive(&a.client, &q).await {
                    Ok(msgs) => {
                        for (handle, body) in msgs {
                            match handle_event(&a, &body).await {
                                Ok(()) => {
                                    let _ = aws.delete_message(&a.client, &q, &handle).await;
                                }
                                Err(e) => tracing::warn!(error=%e.1, "ses event not processed"),
                            }
                        }
                    }
                    Err(e) => {
                        tracing::warn!(code=%e.code, "ses event queue read failed");
                        tokio::time::sleep(Duration::from_secs(30)).await;
                    }
                }
            }
        });
    }
    if let Some(q) = inbound_queue() {
        let a = a.clone();
        tokio::spawn(async move {
            loop {
                match aws.receive(&a.client, &q).await {
                    Ok(msgs) => {
                        for (handle, body) in msgs {
                            let n = serde_json::from_str::<Value>(&body).map(unwrap_sns).unwrap_or(Value::Null);
                            let size = match n["receipt"]["action"]["objectKey"].as_str() {
                                Some(k) => aws.s3_size(&a.client, INBOUND_BUCKET, k).await.unwrap_or(0),
                                None => 0,
                            };
                            match process_inbound(&a, &n, size).await {
                                Ok(()) => {
                                    let _ = aws.delete_message(&a.client, &q, &handle).await;
                                }
                                Err(e) => tracing::warn!(error=%e.1, "inbound email not processed"),
                            }
                        }
                    }
                    Err(e) => {
                        tracing::warn!(code=%e.code, "inbound queue read failed");
                        tokio::time::sleep(Duration::from_secs(30)).await;
                    }
                }
            }
        });
    }
    let a = a.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let due: Vec<(Uuid, String)> = sqlx::query_as("SELECT id,name FROM core.akm_email_domains WHERE (status='pending' AND created_at>now()-interval '80 hours') OR (status IN ('verified','failed') AND (checked_at IS NULL OR checked_at<now()-interval '6 hours')) ORDER BY checked_at NULLS FIRST LIMIT 50")
                .fetch_all(&a.db)
                .await
                .unwrap_or_default();
            for (id, name) in due {
                if let Err(e) = refresh(&a, aws, id, &name).await {
                    tracing::warn!(error=%e.1, "email domain refresh failed");
                }
            }
        }
    });
}

// ---------- handlers (both surfaces: `API` = API key, otherwise session) ----------

static SES_ACCOUNT: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
async fn ses_account(a: &App, aws: &Aws) -> Value {
    if let Some((at, v)) = SES_ACCOUNT.lock().unwrap_or_else(|e| e.into_inner()).clone()
        && at.elapsed() < Duration::from_secs(600)
    {
        return v;
    }
    let v = match aws.ses(&a.client, "GET", "/v2/email/account", None).await {
        Ok(v) => json!({
            "sandbox": !v["ProductionAccessEnabled"].as_bool().unwrap_or(false),
            "max_24h": v["SendQuota"]["Max24HourSend"],
        }),
        Err(_) => return Value::Null,
    };
    *SES_ACCOUNT.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), v.clone()));
    v
}

pub async fn info(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let on = enabled(&a).await;
    let configured = aws().is_some();
    let mut tx = a.db.begin().await?;
    let limit = daily_limit(&mut tx, u.id).await?;
    tx.commit().await?;
    let account = match aws() {
        Some(aws) if u.role == "admin" => ses_account(&a, aws).await,
        _ => Value::Null,
    };
    Ok(Json(json!({
        "configured": configured,
        "enabled": on,
        "available": configured && (on || u.role == "admin"),
        "is_admin": u.role == "admin",
        "region": REGION,
        "region_name": REGION_NAME,
        "price_per_1000_emails": credits_str(SEND_CMC_PER_RECIPIENT * 1000),
        "price_per_attachment_mb": credits_str(ATTACH_CMC_PER_MB),
        "price_per_1000_received": credits_str(RECEIVE_CMC_PER_MESSAGE * 1000),
        "daily_limit": limit,
        "sent_today": sent_today(&a.db, u.id).await?,
        "max_domains": max_domains(),
        "max_recipients": MAX_RECIPIENTS,
        "provider_account": account,
    })))
}

pub async fn domains_list<const API: bool>(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let rows = sqlx::query(&format!(
        "SELECT {DOMAIN_COLUMNS} FROM core.akm_email_domains WHERE user_id=$1 AND status<>'deleted' ORDER BY created_at DESC"
    ))
    .bind(u.id)
    .fetch_all(&a.db)
    .await?;
    Ok(Json(json!({"data": rows.iter().map(domain_json).collect::<Vec<_>>()})))
}
#[derive(Deserialize)]
pub struct DomainBody {
    name: String,
}
pub async fn domains_create<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<DomainBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    create_domain(&a, &u, &b.name).await
}
pub async fn domains_get<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    Ok(Json(domain_json(&owned_domain(&a, &u, parse_id(&id, "Domain")?).await?)))
}
pub async fn domains_verify<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let aws = aws().ok_or_else(unavailable)?;
    let id = parse_id(&id, "Domain")?;
    let r = owned_domain(&a, &u, id).await?;
    refresh(&a, aws, id, &r.get::<String, _>("name")).await?;
    Ok(Json(domain_json(&owned_domain(&a, &u, id).await?)))
}
pub async fn domains_delete<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    delete_domain(&a, &u, parse_id(&id, "Domain")?).await
}

pub async fn emails_send<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<SendBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let key = h.get("idempotency-key").and_then(|v| v.to_str().ok()).map(str::trim);
    send(&a, &u, key, b).await
}
const EMAIL_COLUMNS: &str =
    "id,from_address,recipients,size_bytes,cost_cmc,status,delivered,bounced,complained,error,created_at::text AS created,last_event_at::text AS last_event";
fn email_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<Uuid,_>("id"),
        "from": r.get::<String,_>("from_address"),
        "recipients": r.get::<i32,_>("recipients"),
        "size_bytes": r.get::<i32,_>("size_bytes"),
        "cost_credits": credits_str(r.get::<i64,_>("cost_cmc")),
        "last_event": r.get::<String,_>("status"),
        "delivered": r.get::<i32,_>("delivered"),
        "bounced": r.get::<i32,_>("bounced"),
        "complained": r.get::<i32,_>("complained"),
        "error": r.get::<Option<String>,_>("error"),
        "created_at": r.get::<String,_>("created"),
        "last_event_at": r.get::<Option<String>,_>("last_event"),
    })
}
pub async fn emails_list<const API: bool>(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let rows = sqlx::query(&format!(
        "SELECT {EMAIL_COLUMNS} FROM core.akm_emails WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50"
    ))
    .bind(u.id)
    .fetch_all(&a.db)
    .await?;
    Ok(Json(json!({"data": rows.iter().map(email_json).collect::<Vec<_>>()})))
}
pub async fn emails_get<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let r = sqlx::query(&format!("SELECT {EMAIL_COLUMNS} FROM core.akm_emails WHERE id=$1 AND user_id=$2"))
        .bind(parse_id(&id, "Email")?)
        .bind(u.id)
        .fetch_optional(&a.db)
        .await?
        .ok_or_else(|| not_found("Email"))?;
    Ok(Json(email_json(&r)))
}
pub async fn inbound_list<const API: bool>(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    #[allow(clippy::type_complexity)]
    let rows: Vec<(Uuid, String, Vec<String>, i64, Option<String>, String, bool)> = sqlx::query_as("SELECT id,from_address,recipients,size_bytes,spam,created_at::text,created_at>now()-interval '7 days' FROM core.akm_inbound_emails WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50")
        .bind(u.id)
        .fetch_all(&a.db)
        .await?;
    Ok(Json(json!({"data": rows.into_iter().map(|(id, from, to, size, spam, created, kept)| json!({
        "id": id, "from": from, "to": to, "size_bytes": size, "spam": spam, "created_at": created, "downloadable": kept,
    })).collect::<Vec<_>>()})))
}
/// Not reachable yet: no route or action calls it, though the list above says `downloadable`.
#[allow(dead_code)]
pub async fn inbound_raw<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<axum::response::Response> {
    let u = auth(&a, &h, API).await?;
    let aws = aws().ok_or_else(unavailable)?;
    let id = parse_id(&id, "Message")?;
    let key: String = sqlx::query_scalar("SELECT object_key FROM core.akm_inbound_emails WHERE id=$1 AND user_id=$2")
        .bind(id)
        .bind(u.id)
        .fetch_optional(&a.db)
        .await?
        .ok_or_else(|| not_found("Message"))?;
    let bytes = aws.s3_get(&a.client, INBOUND_BUCKET, &key).await.map_err(|e| {
        if e.code == "NoSuchKey" {
            Error(StatusCode::GONE, "Received messages are kept for 7 days; this one was deleted.".into())
        } else {
            upstream(&e)
        }
    })?;
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, "message/rfc822".to_owned()),
            (axum::http::header::CONTENT_DISPOSITION, format!("attachment; filename=\"{id}.eml\"")),
        ],
        bytes,
    )
        .into_response())
}

// ---------- dashboard-only ----------

pub(crate) fn webhook_secret() -> String {
    format!("whsec_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}
async fn webhook_json(a: &App, user: Uuid) -> Result<Value> {
    let row: Option<(Option<String>, Option<String>)> = sqlx::query_as("SELECT webhook_url, webhook_secret FROM core.akm_email_accounts WHERE user_id=$1")
        .bind(user)
        .fetch_optional(&a.db)
        .await?;
    let (url, secret) = row.unwrap_or((None, None));
    Ok(json!({"url": url, "secret": url.as_ref().and(secret)}))
}
pub async fn webhook_get(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    Ok(Json(webhook_json(&a, u.id).await?))
}
#[derive(Deserialize)]
pub struct WebhookBody {
    url: Option<String>,
}
pub async fn webhook_set(State(a): State<App>, h: HeaderMap, Json(b): Json<WebhookBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let url = match b.url.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => Some(clean_webhook_url(s)?),
        _ => None,
    };
    sqlx::query("INSERT INTO core.akm_email_accounts(user_id,webhook_url,webhook_secret) VALUES($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET webhook_url=EXCLUDED.webhook_url, webhook_secret=coalesce(core.akm_email_accounts.webhook_secret, EXCLUDED.webhook_secret), updated_at=now()")
        .bind(u.id)
        .bind(&url)
        .bind(webhook_secret())
        .execute(&a.db)
        .await?;
    Ok(Json(webhook_json(&a, u.id).await?))
}
pub async fn webhook_rotate(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    sqlx::query("UPDATE core.akm_email_accounts SET webhook_secret=$2, updated_at=now() WHERE user_id=$1")
        .bind(u.id)
        .bind(webhook_secret())
        .execute(&a.db)
        .await?;
    Ok(Json(webhook_json(&a, u.id).await?))
}
pub async fn webhook_test(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let row: Option<(Option<String>, Option<String>)> = sqlx::query_as("SELECT webhook_url, webhook_secret FROM core.akm_email_accounts WHERE user_id=$1")
        .bind(u.id)
        .fetch_optional(&a.db)
        .await?;
    let Some((Some(url), Some(secret))) = row else {
        return Err(bad("Save a webhook URL first"));
    };
    let body = event_body("webhook.test", json!({"message": "Test event from Tara"}));
    Ok(Json(match post_once(&url, &secret, &body).await {
        Ok(s) => json!({"ok": (200..300).contains(&s), "status": s}),
        Err(e) => json!({"ok": false, "error": e}),
    }))
}
#[derive(Deserialize)]
pub struct SuppressionBody {
    email: String,
}
pub async fn suppression_remove(State(a): State<App>, h: HeaderMap, Json(b): Json<SuppressionBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let (_, addr) = parse_mailbox(&b.email)?;
    let n = sqlx::query("DELETE FROM core.akm_email_suppressions WHERE user_id=$1 AND address_hash=$2")
        .bind(u.id)
        .bind(address_hash(&addr))
        .execute(&a.db)
        .await?
        .rows_affected();
    Ok(Json(json!({"removed": n > 0})))
}
#[derive(Deserialize)]
pub struct Toggle {
    enabled: bool,
}
pub async fn toggle(State(a): State<App>, h: HeaderMap, Json(t): Json<Toggle>) -> Result<Json<Value>> {
    let u = admin(&a, &h).await?;
    sqlx::query("INSERT INTO core.akm_feature_flags(name,enabled,updated_by) VALUES('email',$1,$2) ON CONFLICT (name) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()")
        .bind(t.enabled)
        .bind(u.id)
        .execute(&a.db)
        .await?;
    Ok(Json(json!({"enabled": t.enabled})))
}
/// Admin: lift a reputation suspension after talking to the customer.
pub async fn unsuspend(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = admin(&a, &h).await?;
    let id = parse_id(&id, "Domain")?;
    let n = sqlx::query("UPDATE core.akm_email_domains SET status='verified', suspended_reason=NULL WHERE id=$1 AND status='suspended'")
        .bind(id)
        .execute(&a.db)
        .await?
        .rows_affected();
    audit::record(
        &a,
        Some(&u),
        "email.domain.unsuspend",
        "POST",
        "/api/admin/email/domains/unsuspend",
        StatusCode::OK,
        &json!({"domain": id}),
    )
    .await;
    Ok(Json(json!({"unsuspended": n > 0})))
}
/// Admin: suspended domains across all accounts.
pub async fn admin_domains(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    admin(&a, &h).await?;
    let rows: Vec<(Uuid, String, String, Option<String>, String)> = sqlx::query_as("SELECT d.id,d.name,u.email,d.suspended_reason,d.status FROM core.akm_email_domains d JOIN core.akm_users u ON u.id=d.user_id WHERE d.status='suspended' ORDER BY d.created_at DESC LIMIT 100")
        .fetch_all(&a.db)
        .await?;
    Ok(Json(
        json!({"data": rows.into_iter().map(|(id, name, email, reason, status)| json!({"id": id, "name": name, "owner": email, "reason": reason, "status": status})).collect::<Vec<_>>()}),
    ))
}
