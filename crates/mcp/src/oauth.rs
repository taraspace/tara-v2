//! Signing in to a member's own MCP server with OAuth, as the MCP authorization spec describes: find the
//! authorization server from the server's protected-resource metadata, register Tara there (RFC 7591), send the
//! member to sign in with PKCE (S256) and the `resource` parameter, and keep the tokens sealed.
//! Every address that is fetched here (the metadata, the registration, the token endpoint) is held to the same
//! rules as the server itself (`safe.rs`): https, a public name, a pinned connection, no redirects.
use std::time::Duration;

use axum::http::StatusCode;
use base64::Engine;
use reqwest::{Client, Url, redirect::Policy};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tara_db::{Error, Result};

use crate::safe;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;
const MAX_BODY: usize = 200_000;

fn upstream(message: impl Into<String>) -> Error {
    Error(StatusCode::BAD_GATEWAY, message.into())
}

/// Where to sign in, learned from the server.
#[derive(Debug, Clone, PartialEq)]
pub struct Meta {
    pub authorize: String,
    pub token: String,
    pub registration: Option<String>,
    pub resource: String,
    pub scope: Option<String>,
}

pub fn challenge(verifier: &str) -> String {
    B64.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn random() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

/// The addresses the spec says to try for a document, most specific first.
pub fn well_known(base: &Url, kind: &str) -> Vec<String> {
    let origin = base.origin().ascii_serialization();
    let path = base.path().trim_end_matches('/');
    let mut out = vec![];
    if !path.is_empty() {
        out.push(format!("{origin}/.well-known/{kind}{path}"));
    }
    out.push(format!("{origin}/.well-known/{kind}"));
    out
}

async fn client(url: &Url, allow_local: bool) -> Result<Client> {
    let addr = safe::resolve(url, allow_local).await?;
    let mut builder = Client::builder().redirect(Policy::none()).timeout(Duration::from_secs(20)).user_agent("Tara");
    if let Some(host) = url.host_str() {
        builder = builder.resolve(host, addr);
    }
    builder.build().map_err(|_| upstream("Could not start the request"))
}

async fn body_json(response: reqwest::Response) -> Option<Value> {
    if response.content_length().is_some_and(|n| n as usize > MAX_BODY) {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    if bytes.len() > MAX_BODY {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

async fn get_json(url: &str, allow_local: bool) -> Option<Value> {
    let url = safe::parse(url, allow_local).ok()?;
    let response = client(&url, allow_local)
        .await
        .ok()?
        .get(url)
        .header("accept", "application/json")
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    body_json(response).await
}

/// Reads where to sign in. Other people's documents: every endpoint in them is checked before it is kept.
pub async fn discover(mcp_url: &Url, allow_local: bool) -> Result<Meta> {
    let mut resource_doc = None;
    for candidate in well_known(mcp_url, "oauth-protected-resource") {
        if let Some(doc) = get_json(&candidate, allow_local).await {
            resource_doc = Some(doc);
            break;
        }
    }
    let issuer = resource_doc
        .as_ref()
        .and_then(|d| d["authorization_servers"][0].as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| mcp_url.origin().ascii_serialization());
    let issuer = safe::parse(issuer.trim_end_matches('/'), allow_local).map_err(|_| upstream("The server names a sign-in address that is not allowed"))?;
    let resource = resource_doc
        .as_ref()
        .and_then(|d| d["resource"].as_str())
        .unwrap_or(mcp_url.as_str())
        .to_owned();
    let scope = resource_doc
        .as_ref()
        .and_then(|d| d["scopes_supported"].as_array())
        .map(|s| s.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "))
        .filter(|s| !s.is_empty());
    let mut meta = None;
    let mut candidates = well_known(&issuer, "oauth-authorization-server");
    candidates.extend(well_known(&issuer, "openid-configuration"));
    candidates.push(format!("{}/.well-known/openid-configuration", issuer.as_str().trim_end_matches('/')));
    for candidate in candidates {
        if let Some(doc) = get_json(&candidate, allow_local).await {
            meta = Some(doc);
            break;
        }
    }
    let meta = meta.ok_or_else(|| upstream("That server does not say where to sign in (no OAuth metadata)"))?;
    let endpoint = |key: &str| -> Result<Option<String>> {
        match meta[key].as_str() {
            None => Ok(None),
            Some(raw) => safe::parse(raw, allow_local)
                .map(|u| Some(u.to_string()))
                .map_err(|_| upstream(format!("The sign-in server's {key} is not an allowed address"))),
        }
    };
    Ok(Meta {
        authorize: endpoint("authorization_endpoint")?.ok_or_else(|| upstream("No authorization endpoint"))?,
        token: endpoint("token_endpoint")?.ok_or_else(|| upstream("No token endpoint"))?,
        registration: endpoint("registration_endpoint")?,
        resource,
        scope,
    })
}

/// Tara's client id at that server (RFC 7591), asked for once per sign-in.
pub async fn register(endpoint: &str, redirect: &str, allow_local: bool) -> Result<(String, Option<String>)> {
    let url = safe::parse(endpoint, allow_local)?;
    let response = client(&url, allow_local)
        .await?
        .post(url)
        .json(&json!({
            "client_name": "Tara",
            "redirect_uris": [redirect],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        }))
        .send()
        .await
        .map_err(|_| upstream("The server could not be reached to register"))?;
    let status = response.status();
    let body = body_json(response).await.unwrap_or(Value::Null);
    match body["client_id"].as_str().filter(|_| status.is_success()) {
        Some(id) => Ok((id.to_owned(), body["client_secret"].as_str().map(str::to_owned))),
        None => {
            let why = body["error_description"].as_str().or(body["error"].as_str()).unwrap_or("refused");
            Err(upstream(format!(
                "That server would not register Tara ({status}): {}",
                why.chars().take(200).collect::<String>()
            )))
        }
    }
}

pub fn authorize_url(meta: &Meta, client_id: &str, redirect: &str, state: &str, verifier: &str) -> Result<String> {
    let mut url = Url::parse(&meta.authorize).map_err(|_| upstream("Bad authorization address"))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", client_id)
            .append_pair("redirect_uri", redirect)
            .append_pair("state", state)
            .append_pair("code_challenge", &challenge(verifier))
            .append_pair("code_challenge_method", "S256")
            .append_pair("resource", &meta.resource);
        if let Some(scope) = meta.scope.as_deref() {
            q.append_pair("scope", scope);
        }
    }
    Ok(url.to_string())
}

/// What the token endpoint gave, ready to seal.
pub struct Tokens {
    pub access: String,
    pub refresh: Option<String>,
    /// Seconds since 1970; 0 when the server did not say.
    pub expires_at: i64,
}

pub async fn token_call(endpoint: &str, form: &[(&str, &str)], allow_local: bool) -> Result<Tokens> {
    let url = safe::parse(endpoint, allow_local)?;
    let response = client(&url, allow_local)
        .await?
        .post(url)
        .header("accept", "application/json")
        .form(form)
        .send()
        .await
        .map_err(|_| upstream("The sign-in server could not be reached"))?;
    let status = response.status();
    let body = body_json(response).await.unwrap_or(Value::Null);
    let Some(access) = body["access_token"].as_str().filter(|_| status.is_success()) else {
        let why = body["error_description"].as_str().or(body["error"].as_str()).unwrap_or("refused");
        return Err(upstream(format!(
            "The server refused the sign-in: {}",
            why.chars().take(200).collect::<String>()
        )));
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(Tokens {
        access: access.to_owned(),
        refresh: body["refresh_token"].as_str().map(str::to_owned),
        expires_at: body["expires_in"].as_i64().map(|s| now + s).unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_the_rfc_example() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn well_known_tries_the_path_first() {
        let u = Url::parse("https://mcp.example.com/v1/mcp").unwrap();
        assert_eq!(
            well_known(&u, "oauth-protected-resource"),
            [
                "https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp",
                "https://mcp.example.com/.well-known/oauth-protected-resource"
            ]
        );
        let root = Url::parse("https://mcp.example.com/").unwrap();
        assert_eq!(well_known(&root, "x").len(), 1);
    }

    #[test]
    fn the_sign_in_address_carries_pkce_and_the_resource() {
        let meta = Meta {
            authorize: "https://auth.example.com/authorize".into(),
            token: "t".into(),
            registration: None,
            resource: "https://mcp.example.com/mcp".into(),
            scope: Some("a b".into()),
        };
        let url = authorize_url(&meta, "cid", "https://tara.test/cb", "st", "ver").unwrap();
        for part in [
            "response_type=code",
            "client_id=cid",
            "state=st",
            "code_challenge_method=S256",
            "resource=https%3A%2F%2Fmcp.example.com%2Fmcp",
            "scope=a+b",
        ] {
            assert!(url.contains(part), "{url} lacks {part}");
        }
        assert!(url.contains(&format!("code_challenge={}", challenge("ver"))));
    }
}
