//! What may go to a new machine and its firewall. Pure checks, ported from the gateway Tara had before.
use base64::{Engine, engine::general_purpose};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

/// Checks an OpenSSH public key and returns it re-encoded (no comment) with its SHA256 fingerprint.
pub fn parse_ssh_key(text: &str) -> Result<(String, String), &'static str> {
    const KINDS: [&str; 5] = ["ssh-ed25519", "ssh-rsa", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521"];
    if text.contains("PRIVATE KEY") {
        return Err("That is a private key. Give the public key (the .pub file) and keep the private key secret");
    }
    let mut parts = text.split_whitespace();
    let (Some(kind), Some(data)) = (parts.next(), parts.next()) else {
        return Err("Give a public key like \"ssh-ed25519 AAAA... you@laptop\"");
    };
    if !KINDS.contains(&kind) {
        return Err("Supported key types: ssh-ed25519, ssh-rsa (2048+ bits), ecdsa-sha2-nistp256/384/521");
    }
    let blob = general_purpose::STANDARD.decode(data).map_err(|_| "The key data is not valid base64")?;
    let length = blob
        .get(..4)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize)
        .ok_or("The key is too short")?;
    if blob.get(4..length.saturating_add(4)) != Some(kind.as_bytes()) {
        return Err("The key data does not match its type");
    }
    if kind == "ssh-rsa" && blob.len() < 270 {
        return Err("RSA keys must be at least 2048 bits");
    }
    if kind == "ssh-ed25519" && blob.len() != 51 {
        return Err("The ed25519 key has the wrong length");
    }
    let fingerprint = format!("SHA256:{}", general_purpose::STANDARD_NO_PAD.encode(Sha256::digest(&blob)));
    Ok((format!("{kind} {}", general_purpose::STANDARD.encode(&blob)), fingerprint))
}

/// The most hours a month has. The provider's hourly price is its monthly one divided by this.
pub const MONTH_HOURS: i64 = 744;

/// What the first `hours` of a calendar month cost, in all: by the hour, never more than the month's price.
pub fn month_cost(price: i64, hours: i64) -> i64 {
    (price * hours.clamp(0, MONTH_HOURS) + MONTH_HOURS - 1) / MONTH_HOURS
}

/// First boot: only these keys (the person's, and Tara's when she is let in) may sign in as the image's user, and
/// Docker is set up. Each comes from `parse_ssh_key`, so it holds only a key type and base64 characters.
pub fn user_data(ssh_user: &str, keys: &[String]) -> String {
    let key = keys.join("\n");
    format!(
        r#"#!/bin/bash
set -eu
U={ssh_user}
K='{key}'
if [ -n "$K" ]; then
install -d -m 700 -o "$U" -g "$U" "/home/$U/.ssh"
printf '%s\n' "$K" > "/home/$U/.ssh/authorized_keys"
chown "$U:$U" "/home/$U/.ssh/authorized_keys"
chmod 600 "/home/$U/.ssh/authorized_keys"
fi
for i in 1 2 3 4 5; do curl -fsSL https://get.docker.com -o /tmp/get-docker.sh && break; sleep 10; done
sh /tmp/get-docker.sh
usermod -aG docker "$U"
systemctl enable --now docker
"#
    )
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PortRule {
    pub protocol: String,
    pub from_port: u16,
    pub to_port: u16,
    /// Who may connect. Empty means anyone.
    #[serde(default)]
    pub sources: Vec<String>,
}

fn valid_cidr(text: &str) -> bool {
    let (ip, length) = text.split_once('/').unwrap_or((text, "32"));
    ip.parse::<std::net::Ipv4Addr>().is_ok() && length.parse::<u8>().is_ok_and(|length| length <= 32)
}

/// The rules as Lightsail takes them.
pub fn port_infos(rules: &[PortRule]) -> Result<Vec<Value>, String> {
    if rules.len() > 30 {
        return Err("At most 30 firewall rules".into());
    }
    rules
        .iter()
        .map(|rule| {
            if rule.protocol != "tcp" && rule.protocol != "udp" {
                return Err("protocol must be tcp or udp".to_owned());
            }
            if rule.from_port == 0 || rule.to_port < rule.from_port {
                return Err(format!("Invalid port range {}-{}", rule.from_port, rule.to_port));
            }
            let sources: Vec<String> = if rule.sources.is_empty() {
                vec!["0.0.0.0/0".into()]
            } else {
                rule.sources.iter().map(|source| source.trim().to_owned()).collect()
            };
            if sources.len() > 10 || !sources.iter().all(|source| valid_cidr(source)) {
                return Err(format!("Invalid source address in the rule for port {}", rule.from_port));
            }
            Ok(json!({"protocol": rule.protocol, "fromPort": rule.from_port, "toPort": rule.to_port, "cidrs": sources}))
        })
        .collect()
}

/// A path in the person's own words, safe inside a shell command. `~/` and no slash at all mean the home folder, where a
/// command starts.
pub fn quoted_path(path: &str) -> Result<String, &'static str> {
    let path = path.trim();
    let path = path.strip_prefix("~/").unwrap_or(path);
    if path.is_empty() || path == "~" || path.len() > 1000 || path.ends_with('/') || path.chars().any(char::is_control) {
        return Err("Give the file's path, such as ~/my-files/photo.jpg");
    }
    let from = if path.starts_with('/') { "" } else { "./" };
    Ok(format!("'{from}{}'", path.replace('\'', r"'\''")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_keys_are_checked_and_re_encoded() {
        let key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl me@laptop";
        let (clean, fingerprint) = parse_ssh_key(key).unwrap();
        assert_eq!(clean, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl");
        assert!(fingerprint.starts_with("SHA256:"));
        for bad in [
            "ssh-ed25519 AAAAB3NzaC1yc2EAAAADAQABAAABAQ",
            "ssh-dss AAAA",
            "-----BEGIN OPENSSH PRIVATE KEY-----",
            "ssh-ed25519 '; rm -rf /",
            "ssh-rsa /////w==",
        ] {
            assert!(parse_ssh_key(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn first_boot_installs_only_the_customers_key() {
        let script = user_data("ubuntu", &["ssh-ed25519 AAAA".into()]);
        assert!(script.starts_with("#!/bin/bash"));
        assert!(script.contains("K='ssh-ed25519 AAAA'"));
        assert!(script.contains("printf '%s\\n' \"$K\" > \"/home/$U/.ssh/authorized_keys\""));
        assert!(script.contains("get.docker.com"));
        assert!(user_data("ubuntu", &["ssh-rsa A".into(), "ssh-rsa B".into()]).contains("K='ssh-rsa A\nssh-rsa B'"));
        assert!(user_data("ubuntu", &[]).contains("K=''\nif [ -n \"$K\" ]"));
    }

    #[test]
    fn a_month_is_paid_by_the_hour_and_never_over_its_price() {
        assert_eq!((month_cost(9_100, 0), month_cost(9_100, 1), month_cost(9_100, 24)), (0, 13, 294));
        assert_eq!((month_cost(9_100, 744), month_cost(9_100, 900)), (9_100, 9_100));
        assert!((1..=744).all(|hour| month_cost(57_200, hour) >= month_cost(57_200, hour - 1)));
    }

    #[test]
    fn a_path_cannot_leave_its_quotes() {
        assert_eq!(quoted_path("~/my-files/a b.jpg").unwrap(), "'./my-files/a b.jpg'");
        assert_eq!(quoted_path("/srv/x").unwrap(), "'/srv/x'");
        assert_eq!(quoted_path("-rf").unwrap(), "'./-rf'");
        assert_eq!(quoted_path("x'; rm -rf / #").unwrap(), r"'./x'\''; rm -rf / #'");
        for bad in ["", " ", "~", "~/", "/srv/", "a\nb"] {
            assert!(quoted_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn firewall_rules_are_checked() {
        let ssh = PortRule {
            protocol: "tcp".into(),
            from_port: 22,
            to_port: 22,
            sources: vec![],
        };
        assert_eq!(port_infos(std::slice::from_ref(&ssh)).unwrap()[0]["cidrs"], json!(["0.0.0.0/0"]));
        for bad in [
            PortRule {
                protocol: "icmp".into(),
                ..ssh.clone()
            },
            PortRule { to_port: 21, ..ssh.clone() },
            PortRule {
                sources: vec!["10.0.0.0/40".into()],
                ..ssh.clone()
            },
        ] {
            assert!(port_infos(&[bad]).is_err());
        }
    }
}
