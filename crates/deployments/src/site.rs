//! A project's own code on a server: its files go over, an image is built there, and it takes the old one's place only
//! once it answers. It shares the apps' Caddy, so it has a certificate and a free address too.
use bytes::Bytes;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{CADDY, Deployments, b64, rules};

/// For a project with a `package.json` and no Dockerfile. The environment is there while it builds, and in no layer.
const NODE: &str = r#"FROM node:24-slim
WORKDIR /app
RUN npm install -g bun@1 serve@14 >/dev/null && chown node:node /app
USER node
COPY --chown=node:node . .
RUN if [ -f bun.lock ] || [ -f bun.lockb ]; then bun install --frozen-lockfile; elif [ -f package-lock.json ]; then npm ci; else npm install; fi
RUN --mount=type=secret,id=env,target=/app/.env,uid=1000 npm run build --if-present
ENV NODE_ENV=production
CMD ["sh", "-c", "if grep -q '\"start\"' package.json; then exec npm start; else exec serve -s dist -l ${PORT:-3000}; fi"]
"#;
/// For plain pages.
const PAGES: &str = "FROM caddy:2\nCOPY . /srv\nCMD [\"sh\", \"-c\", \"exec caddy file-server --root /srv --listen :${PORT:-3000}\"]\n";

pub struct Site<'a> {
    /// Names its folder, containers and free address. Lower-case letters, digits and dashes.
    pub slug: &'a str,
    /// A gzipped tar with one folder in it.
    pub files: Bytes,
    pub env: &'a [(String, String)],
    pub port: u16,
    pub domain: Option<&'a str>,
}

fn script(site: &Site<'_>, hosts: &str, free: &str) -> String {
    let env: String = site.env.iter().map(|(name, value)| format!("{name}={value}\n")).collect();
    let caddy = format!("{hosts} {{\n\tencode zstd gzip\n\treverse_proxy {}-app:{}\n}}\n", site.slug, site.port);
    format!(
        r#"set -eu
umask 022
S={slug}
P={port}
command -v docker >/dev/null || {{ echo "Docker is not on this server yet. A new one from Tara has it in a minute; on their own, install it with: curl -fsSL https://get.docker.com | sudo sh"; exit 1; }}
{CADDY}
mkdir -p /opt/tara/sites/$S
cd /opt/tara/sites/$S
rm -rf next && mkdir next
tar xzf /tmp/tara-$S.tgz -C next --strip-components=1 --no-same-owner
rm -f /tmp/tara-$S.tgz
(umask 077; echo {env} | base64 -d > env)
# A build needs more memory than the smallest servers have.
if [ "$(awk '/^MemTotal/{{print $2}}' /proc/meminfo)" -lt 3500000 ] && [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
if [ ! -f next/Dockerfile ]; then
  if [ -f next/package.json ]; then echo {node} | base64 -d > next/Dockerfile
  elif [ -f next/index.html ]; then echo {pages} | base64 -d > next/Dockerfile
  else echo "There is no Dockerfile, package.json or index.html, so how to run this is not known. Add a Dockerfile"; exit 1; fi
fi
[ -f next/.dockerignore ] || printf 'node_modules\n.next\n.git\n.env*\n' > next/.dockerignore
docker build --quiet --secret id=env,src=env -t tara-site-$S:new next > build.log 2>&1 || {{ tail -n 60 build.log; echo "The build failed"; exit 1; }}
docker rm -f $S-new >/dev/null 2>&1 || true
docker run -d --name $S-new --restart unless-stopped --network tara-web --env-file env -e PORT=$P -e HOSTNAME=0.0.0.0 tara-site-$S:new >/dev/null
ok=
for i in $(seq 1 45); do docker exec tara-caddy nc -z -w 1 $S-new $P 2>/dev/null && ok=1 && break; sleep 1; done
if [ -z "$ok" ]; then
  docker logs --tail 40 $S-new 2>&1; docker rm -f $S-new >/dev/null
  echo "It was built but does not answer on port $P. What ran before still runs"; exit 1
fi
docker rm -f $S-app >/dev/null 2>&1 || true
docker rename $S-new $S-app
docker tag tara-site-$S:new tara-site-$S:live
rm -rf live && mv next live
echo {caddy} | base64 -d > /opt/tara/caddy/sites/$S.caddy
docker exec tara-caddy caddy reload --config /etc/caddy/Caddyfile 2>/dev/null
docker image prune -f >/dev/null
for i in $(seq 1 30); do curl -s -o /dev/null -m 5 --resolve {free}:443:127.0.0.1 https://{free}/ && echo TARA-HTTPS && break; sleep 2; done
true
"#,
        slug = site.slug,
        port = site.port,
        env = b64(&env),
        node = b64(NODE),
        pages = b64(PAGES),
        caddy = b64(&caddy),
    )
}

impl Deployments {
    /// Builds and runs a project on one of the person's servers. What ran before stays when the new one fails.
    pub async fn put_site(&self, account: Uuid, server: Uuid, site: Site<'_>) -> Result<Value> {
        if site.slug.is_empty() || !site.slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            return Err(bad("That name cannot be an address"));
        }
        let ip = self.address(account, server).await?;
        let domain = site.domain.map(rules::domain).transpose()?;
        let free = Self::free_host(site.slug, &ip);
        let hosts = domain.as_ref().map_or_else(|| free.clone(), |own| format!("{own}, {free}"));
        self.open_web_ports(account, server).await?;
        self.servers
            .send_file(account, server, &format!("/tmp/tara-{}.tgz", site.slug), site.files.clone())
            .await?;
        let out = match self.run_on(account, server, &script(&site, &hosts, &free), 900).await {
            Ok(out) => out,
            Err((why, log)) => {
                let log: String = log.chars().skip(log.chars().count().saturating_sub(4000)).collect();
                return Err(Error(StatusCode::BAD_GATEWAY, self.hide(account, &format!("{why}\n{log}")).await));
            }
        };
        let secure = out.contains("TARA-HTTPS");
        Ok(
            json!({"url": format!("https://{}", domain.as_ref().unwrap_or(&free)), "freeAddress": format!("https://{free}"), "serverAddress": ip,
            "answers": secure, "note": if secure { "Live. Anyone can open the url." } else { "It runs, but its certificate is not there yet. Open the url again in a minute." },
            "domain": domain}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_of_the_persons_is_written_into_the_script_as_it_is() {
        let env = [("KEY".to_owned(), "$(reboot)'\"".to_owned())];
        let site = Site {
            slug: "shop-1a2b3c",
            files: Bytes::new(),
            env: &env,
            port: 3000,
            domain: None,
        };
        let script = script(&site, "shop.example.com", "shop-1a2b3c.1-2-3-4.sslip.io");
        assert!(!script.contains("reboot") && script.contains(&b64("KEY=$(reboot)'\"\n")));
        // What ran before goes only after the new one answered.
        assert!(script.find("does not answer").unwrap() < script.find("docker rename").unwrap());
        assert!(!script.contains("{{") || script.contains("{{.Names}}"));
    }
}
