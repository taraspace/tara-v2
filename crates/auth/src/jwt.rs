//! Verifies the ten-minute tokens the auth service signs (from akmrouter's `session.rs`).
use std::{
    collections::HashMap,
    sync::RwLock,
    time::{Duration, Instant},
};

use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, decode_header,
    jwk::{AlgorithmParameters, Jwk},
};
use serde::Deserialize;
use serde_json::Value;

// Must match `JWT_ISSUER` and `JWT_AUDIENCE` in services/api/src/auth.ts.
const ISSUER: &str = "tara";
const AUDIENCE: &str = "tara-core";

#[derive(Deserialize)]
pub struct Claims {
    pub sub: String,
    pub sid: String,
}
/// A token another agent holds for a person, issued by the OAuth side of the auth service.
#[derive(Deserialize)]
pub struct Delegated {
    pub sub: String,
    /// The app it was issued to.
    pub azp: String,
    #[serde(default)]
    pub scope: String,
    /// Set on a token bound to a proof of possession, which is not checked here, so it is refused.
    pub cnf: Option<Value>,
}
pub struct Jwt {
    jwks_url: Option<String>,
    keys: RwLock<HashMap<String, (Algorithm, DecodingKey)>>,
    fetched: tokio::sync::Mutex<Option<Instant>>,
}
impl Jwt {
    /// Verify tokens against the Better Auth JWKS endpoint (keys are cached and re-fetched on rotation).
    pub fn remote(url: String) -> Self {
        Self {
            jwks_url: Some(url),
            keys: RwLock::default(),
            fetched: tokio::sync::Mutex::new(None),
        }
    }
    /// A fixed key, for tests. Nothing is fetched.
    pub fn fixed(kid: &str, algorithm: Algorithm, key: DecodingKey) -> Self {
        Self {
            jwks_url: None,
            keys: RwLock::new(HashMap::from([(kid.to_string(), (algorithm, key))])),
            fetched: tokio::sync::Mutex::new(None),
        }
    }
    fn key(&self, kid: &str) -> Option<(Algorithm, DecodingKey)> {
        self.keys.read().ok()?.get(kid).cloned()
    }
    /// Fetches the keys, at most once in 10 seconds. Look the key up again after it, whoever did the fetch.
    async fn refresh(&self, client: &reqwest::Client) {
        let Some(url) = &self.jwks_url else {
            return;
        };
        let mut last = self.fetched.lock().await;
        if last.is_some_and(|t| t.elapsed() < Duration::from_secs(10)) {
            return;
        }
        *last = Some(Instant::now());
        let Ok(response) = client.get(url).timeout(Duration::from_secs(5)).send().await else {
            tracing::warn!("could not fetch the auth JWKS");
            return;
        };
        let Ok(set) = response.json::<Value>().await else {
            return;
        };
        let mut keys = HashMap::new();
        for raw in set["keys"].as_array().into_iter().flatten() {
            let Ok(jwk) = serde_json::from_value::<Jwk>(raw.clone()) else {
                continue;
            };
            let Some(kid) = jwk.common.key_id.clone() else {
                continue;
            };
            let alg = match &jwk.algorithm {
                AlgorithmParameters::OctetKeyPair(_) => Algorithm::EdDSA,
                AlgorithmParameters::EllipticCurve(_) => Algorithm::ES256,
                AlgorithmParameters::RSA(_) => Algorithm::RS256,
                AlgorithmParameters::OctetKey(_) => continue,
            };
            if let Ok(key) = DecodingKey::from_jwk(&jwk) {
                keys.insert(kid, (alg, key));
            }
        }
        if keys.is_empty() {
            return;
        }
        if let Ok(mut current) = self.keys.write() {
            *current = keys;
        }
    }
    pub async fn verify(&self, client: &reqwest::Client, token: &str) -> Option<Claims> {
        self.decode(client, token, ISSUER, AUDIENCE).await
    }
    /// An access token for one resource. Its `typ` keeps it apart from every other token the same keys sign.
    pub async fn verify_delegated(&self, client: &reqwest::Client, token: &str, issuer: &str, audience: &str) -> Option<Delegated> {
        if decode_header(token).ok()?.typ.as_deref() != Some("at+jwt") {
            return None;
        }
        let claims: Delegated = self.decode(client, token, issuer, audience).await?;
        claims.cnf.is_none().then_some(claims)
    }
    async fn decode<T: serde::de::DeserializeOwned>(&self, client: &reqwest::Client, token: &str, issuer: &str, audience: &str) -> Option<T> {
        let header = decode_header(token).ok()?;
        let kid = header.kid?;
        let mut found = self.key(&kid);
        if found.is_none() {
            self.refresh(client).await;
            found = self.key(&kid);
        }
        let (alg, key) = found?;
        // The key decides the algorithm; never trust the token's own header.
        if header.alg != alg {
            return None;
        }
        let mut validation = Validation::new(alg);
        validation.set_issuer(&[issuer]);
        validation.set_audience(&[audience]);
        validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        decode::<T>(token, &key, &validation).ok().map(|d| d.claims)
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};

    use super::*;

    #[tokio::test]
    async fn requests_that_wait_for_the_first_fetch_find_the_key_too() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 2048]);
            std::thread::sleep(Duration::from_millis(100));
            let body = r#"{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"k","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        let (jwt, client) = (Jwt::remote(url), reqwest::Client::new());
        // The published test pair of RFC 8032, section 7.1, wrapped as PKCS #8.
        let pair = "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
        let der: Vec<u8> = (0..pair.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&pair[at..at + 2], 16).unwrap())
            .collect();
        let mut header = jsonwebtoken::Header::new(Algorithm::EdDSA);
        header.kid = Some("k".into());
        let claims = serde_json::json!({"iss": ISSUER, "aud": AUDIENCE, "sub": uuid::Uuid::nil(), "sid": uuid::Uuid::nil(), "exp": 4_102_444_800_u64});
        let token = jsonwebtoken::encode(&header, &claims, &jsonwebtoken::EncodingKey::from_ed_der(&der)).unwrap();
        let ask = || async { jwt.verify(&client, &token).await.is_some() };
        assert_eq!(tokio::join!(ask(), ask(), ask()), (true, true, true));
    }
}
