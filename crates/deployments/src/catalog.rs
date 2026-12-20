//! The apps that can be deployed. Each is a Docker Compose file written by us, never taken from a caller.
//! `@SLUG@` and `@PORT@` are filled in by the core; `${NAME}` comes from the deployment's `.env`, which holds
//! the app's secrets (from the vault) and two computed values, `APP_HOST` and `APP_URL`.
//! The image tags were written from memory of each project's own docs and have NOT been pulled yet.

pub struct Var {
    pub name: &'static str,
    pub label: &'static str,
    /// `generate`: a random secret made at the first deploy. `ask`: the person supplies it.
    pub kind: &'static str,
    pub optional: bool,
}

pub struct App {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub site: &'static str,
    pub port: u16,
    pub min_ram_mb: u32,
    pub vars: &'static [Var],
    pub compose: &'static str,
}

const fn secret(name: &'static str, label: &'static str) -> Var {
    Var {
        name,
        label,
        kind: "generate",
        optional: false,
    }
}

pub fn find(id: &str) -> Option<&'static App> {
    APPS.iter().find(|app| app.id == id)
}

pub static APPS: &[App] = &[
    App {
        id: "uptime-kuma",
        name: "Uptime Kuma",
        category: "Monitoring",
        description: "Watch your sites and services and get told when one goes down.",
        site: "https://github.com/louislam/uptime-kuma",
        port: 3001,
        min_ram_mb: 512,
        vars: &[],
        compose: r#"services:
  app:
    image: louislam/uptime-kuma:1
    container_name: @SLUG@-app
    restart: unless-stopped
    volumes:
      - data:/app/data
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "n8n",
        name: "n8n",
        category: "Automation",
        description: "Connect your apps and build workflows with a visual editor.",
        site: "https://n8n.io",
        port: 5678,
        min_ram_mb: 1024,
        vars: &[secret("N8N_ENCRYPTION_KEY", "Key that seals saved credentials")],
        compose: r#"services:
  app:
    image: n8nio/n8n:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    env_file: [.env]
    environment:
      N8N_HOST: ${APP_HOST}
      N8N_PROTOCOL: https
      N8N_PORT: "5678"
      WEBHOOK_URL: ${APP_URL}/
    volumes:
      - data:/home/node/.n8n
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "ghost",
        name: "Ghost",
        category: "Publishing",
        description: "A blog and newsletter platform.",
        site: "https://ghost.org",
        port: 2368,
        min_ram_mb: 1024,
        vars: &[],
        compose: r#"services:
  app:
    image: ghost:5
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      url: ${APP_URL}
      database__client: sqlite3
      database__connection__filename: /var/lib/ghost/content/data/ghost.db
    volumes:
      - data:/var/lib/ghost/content
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "wordpress",
        name: "WordPress",
        category: "Publishing",
        description: "The most used website builder, with its own MariaDB database.",
        site: "https://wordpress.org",
        port: 80,
        min_ram_mb: 1024,
        vars: &[secret("DB_PASSWORD", "Database password"), secret("DB_ROOT_PASSWORD", "Database root password")],
        compose: r#"services:
  app:
    image: wordpress:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    depends_on: [db]
    environment:
      WORDPRESS_DB_HOST: db
      WORDPRESS_DB_USER: wordpress
      WORDPRESS_DB_PASSWORD: ${DB_PASSWORD}
      WORDPRESS_DB_NAME: wordpress
      WORDPRESS_CONFIG_EXTRA: |
        if (isset($$_SERVER['HTTP_X_FORWARDED_PROTO']) && $$_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https') { $$_SERVER['HTTPS'] = 'on'; }
    volumes:
      - site:/var/www/html
    networks: [default, web]
  db:
    image: mariadb:11
    restart: unless-stopped
    environment:
      MARIADB_DATABASE: wordpress
      MARIADB_USER: wordpress
      MARIADB_PASSWORD: ${DB_PASSWORD}
      MARIADB_ROOT_PASSWORD: ${DB_ROOT_PASSWORD}
    volumes:
      - db:/var/lib/mysql
volumes:
  site:
  db:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "nextcloud",
        name: "Nextcloud",
        category: "Files",
        description: "Your own file sync and sharing, calendar and contacts.",
        site: "https://nextcloud.com",
        port: 80,
        min_ram_mb: 1024,
        vars: &[secret("ADMIN_PASSWORD", "Admin password (user: admin)")],
        compose: r#"services:
  app:
    image: nextcloud:stable
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      NEXTCLOUD_ADMIN_USER: admin
      NEXTCLOUD_ADMIN_PASSWORD: ${ADMIN_PASSWORD}
      NEXTCLOUD_TRUSTED_DOMAINS: ${APP_HOST}
      OVERWRITEPROTOCOL: https
      OVERWRITEHOST: ${APP_HOST}
      TRUSTED_PROXIES: 172.16.0.0/12
    volumes:
      - data:/var/www/html
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "vaultwarden",
        name: "Vaultwarden",
        category: "Security",
        description: "A password manager that works with the Bitwarden apps.",
        site: "https://github.com/dani-garcia/vaultwarden",
        port: 80,
        min_ram_mb: 512,
        vars: &[],
        compose: r#"services:
  app:
    image: vaultwarden/server:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      DOMAIN: ${APP_URL}
      SIGNUPS_ALLOWED: "true"
    volumes:
      - data:/data
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "gitea",
        name: "Gitea",
        category: "Developer",
        description: "A light Git server with issues and pull requests.",
        site: "https://about.gitea.com",
        port: 3000,
        min_ram_mb: 512,
        vars: &[],
        compose: r#"services:
  app:
    image: gitea/gitea:1
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      GITEA__server__ROOT_URL: ${APP_URL}/
      GITEA__server__DOMAIN: ${APP_HOST}
    volumes:
      - data:/data
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "grafana",
        name: "Grafana",
        category: "Monitoring",
        description: "Dashboards for your metrics and logs.",
        site: "https://grafana.com",
        port: 3000,
        min_ram_mb: 512,
        vars: &[secret("ADMIN_PASSWORD", "Admin password (user: admin)")],
        compose: r#"services:
  app:
    image: grafana/grafana:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      GF_SECURITY_ADMIN_PASSWORD: ${ADMIN_PASSWORD}
      GF_SERVER_ROOT_URL: ${APP_URL}/
    volumes:
      - data:/var/lib/grafana
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "umami",
        name: "Umami",
        category: "Analytics",
        description: "Simple website analytics that does not track people.",
        site: "https://umami.is",
        port: 3000,
        min_ram_mb: 1024,
        vars: &[secret("DB_PASSWORD", "Database password"), secret("APP_SECRET", "Secret for sessions")],
        compose: r#"services:
  app:
    image: ghcr.io/umami-software/umami:postgresql-latest
    container_name: @SLUG@-app
    restart: unless-stopped
    depends_on: [db]
    environment:
      DATABASE_URL: postgresql://umami:${DB_PASSWORD}@db:5432/umami
      APP_SECRET: ${APP_SECRET}
    networks: [default, web]
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: umami
      POSTGRES_USER: umami
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - db:/var/lib/postgresql/data
volumes:
  db:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "memos",
        name: "Memos",
        category: "Notes",
        description: "A private place for quick notes and thoughts.",
        site: "https://usememos.com",
        port: 5230,
        min_ram_mb: 512,
        vars: &[],
        compose: r#"services:
  app:
    image: neosmemo/memos:stable
    container_name: @SLUG@-app
    restart: unless-stopped
    volumes:
      - data:/var/opt/memos
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "linkding",
        name: "Linkding",
        category: "Notes",
        description: "A bookmark manager you host yourself.",
        site: "https://github.com/sissbruecker/linkding",
        port: 9090,
        min_ram_mb: 512,
        vars: &[secret("SUPERUSER_PASSWORD", "Admin password (user: admin)")],
        compose: r#"services:
  app:
    image: sissbruecker/linkding:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    environment:
      LD_SUPERUSER_NAME: admin
      LD_SUPERUSER_PASSWORD: ${SUPERUSER_PASSWORD}
      LD_CSRF_TRUSTED_ORIGINS: ${APP_URL}
    volumes:
      - data:/etc/linkding/data
    networks: [default, web]
volumes:
  data:
networks:
  web:
    name: tara-web
    external: true
"#,
    },
    App {
        id: "excalidraw",
        name: "Excalidraw",
        category: "Design",
        description: "A whiteboard for sketching diagrams by hand.",
        site: "https://excalidraw.com",
        port: 80,
        min_ram_mb: 512,
        vars: &[],
        compose: r#"services:
  app:
    image: excalidraw/excalidraw:latest
    container_name: @SLUG@-app
    restart: unless-stopped
    networks: [default, web]
networks:
  web:
    name: tara-web
    external: true
"#,
    },
];
