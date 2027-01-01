# Deployment notes: taraspace.space

What runs where, what was done to set it up, and how the team deploys. The plan behind it is `docs/deploy.md`;
the Docker files are `deploy/` (`deploy/README.md`). Never put a secret's value in this file.

## Where it runs

| | |
|---|---|
| Address | https://taraspace.space, live with real members since 2026-12-12 (v2-beta.taraspace.space and www redirect to it) |
| Machine | <server IP>, `taraspace-compute-e67281`, not AWS |
| Size | 4 vCPU, 7.3 GB RAM, 4 GB swap, 181 GB disk, x86_64 |
| System | Ubuntu 24.04.5 LTS, Docker 29, Compose v5 |
| Login | `ubuntu` with a key (password login is off; root login refused) |
| Firewall | ufw, set up by the owner: 22, 80, 443 |
| App folder | `/opt/tara` (owned by `ubuntu`) |
| Database | Postgres 17 in Docker on the same machine (`--profile db`), volume `tara_db-data`; dumped nightly to R2 |
| DNS | Vercel DNS: `taraspace.space` and `v2-beta.taraspace.space` both point at <server IP> |

On the machine, `/opt/tara` holds:

- `compose.yml`, `app.yml`, `switch.sh`, `backup.sh`, `caddy/Caddyfile`: copied from `deploy/` by every deploy.
- `.env`, `core.env`, `backup.env`: **written by every deploy** from GitHub (below); never edit them on the
  machine, the next deploy overwrites them. Mode 600.
- `live`: the colour serving (`blue` or `green`); `caddy/live.caddy` points Caddy at it. `deployed`: its commit.
- `backups/`: the last 7 database dumps and `backup.log`.

## Settings live in GitHub

Every app setting is a secret or variable of the GitHub environment `beta` (Settings > Environments > beta); the
name is left from before the move and it is production now. Names
Compose fills in (`DOMAIN`, `DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `CORE_API_KEY`,
`CORE_DB_CONNECTIONS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HQ_ORIGIN`, `SERVERS_ENV`, `MCP_CUSTOM`, `BUDDY`) go to `.env`; every
other one goes to `core.env`, which the core reads. So a new core setting is just a new secret, with no change to the
workflow. GitHub never shows a value again, only lets it be replaced, and masks it in logs.

- **Change or add one:** `gh secret set NAME --env beta -R taraspace/tara-v2` (it reads the value from the prompt or
  stdin), or the web page; then run the Deploy workflow. Non-secret ones are variables: `gh variable set ... --env beta`.
- **Turn a feature off:** delete its secret and deploy. Members' own MCP servers are on by default in `deploy/app.yml`:
  `gh variable set MCP_CUSTOM --env beta --body 0 -R taraspace/tara-v2` and a deploy turn them off.
- Designs are drawn inside the core (`crates/pentool`); the image only adds fonts for them.
- `BACKUP_*` secrets go to `backup.env`, which only `backup.sh` reads; the app never holds the backup key.
- A value with a newline or a single quote is refused by the deploy (write it on one line).
- Variables now: `DOMAIN=taraspace.space`, `HQ_ORIGIN=https://hq.taraspace.space`, `SERVERS_ENV=beta` (a name
  in server instance names, kept so existing servers still match), `CORE_DB_CONNECTIONS=20`.
- Secrets now: the four generated for the machine (`DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`,
  `CORE_API_KEY`), `SECRETS_KEY` and `CONNECTORS_KEY` (generated for this machine), the providers (`PROVIDERS`, Meta, Google,
  NVIDIA, Bedrock, Modal), E2B, Spaces R2, Supabase, search and Exa, LiveKit, email (SES), and Google sign-in; the
  last ones copied from the development `.env.local` files, so **production and development share those accounts**:
  spending in development spends the same provider accounts real members use.
- **Renting servers:** on once `LIGHTSAIL_ACCESS_KEY_ID` and `LIGHTSAIL_SECRET_ACCESS_KEY` are in `beta` (the owner decided this
  on 2027-01-01). Members then rent real machines on our AWS account, paid from their credit at twice its price.
- **Left out on purpose:** `NEON_CUSTOMER_*`. With them, real members could buy billed databases on our provider
  account; add them only when that is wanted. Also `CORE_ADMIN_KEY`.

**`SECRETS_KEY` and `CONNECTORS_KEY` exist only in GitHub and on the machine, and GitHub will not show them again.**
To keep a copy, read it on the machine (`grep SECRETS_KEY /opt/tara/core.env`) into a password manager. Losing
`SECRETS_KEY` makes every member's vault unreadable; changing it does too, until values are re-sealed.

Anyone who can change `.github/workflows/` on `main` can make a deploy print the secrets, so protect `main` (pull
requests with a review) and, for more, give the `beta` environment required reviewers.

## How a deploy works

The team's flow, as at most companies: work on a branch, open a pull request, CI runs on it, someone reviews,
merge. Then, without anyone touching the server:

1. CI runs on `main` (`ci.yml`). **If it fails, nothing deploys.** A PR labelled `fast-deploy` whose exact files
   already passed is not checked again here (AGENTS.md, "Fast deploy"). Beside it, `images.yml` already builds the images
   whose code changed since the last deploy (`apps/web/` only: the web image; `crates/`, `services/core/`: core;
   `packages/` or `bun.lock`: web, HQ and API). Building does not deploy: nothing reaches the server yet.
2. When CI passes, `deploy.yml` takes those images (it waits for that build if it is still running, and builds what is
   missing). Unchanged images are the live ones, tagged again in seconds. A change to docs alone deploys nothing.
   Images are in GitHub's registry, private to the repo: `ghcr.io/taraspace/tara-v2/{core,api,web,hq}`, tagged with
   the commit. `core-build` beside them is the core already compiled, made from nothing by `core-build.yml` after every
   change to it, so the next core image compiles only the crates that changed. If it is missing, the core image
   compiles everything and only takes longer.
3. Writes `.env`, `core.env` and `backup.env` from the `beta` environment, and copies them and the deploy files to
   the machine over SSH with a key made only for this (not anyone's own key).
4. Takes a database backup, then runs `switch.sh`: the colour that is not live starts beside the live one with the
   new images, migrations run, and once web, API and core are healthy Caddy moves to it; the old colour stops 20
   seconds later and stays on disk for rollback. **No downtime**: 499 requests during a switch, all 200. A colour
   that does not become healthy is stopped and the site stays on the old one.
5. Waits for the site to answer, else the run fails.

All three containers move to the new colour together, even when only one image changed, so web, API and core are
always a matching set. Only one deploy runs at a time. Actions > Deploy > Run workflow deploys `main` as it is,
building everything, without waiting for CI (for when CI itself is broken). The deploy jobs are not CI: a Rust image
built from nothing takes longer than CI may, so they have their own limits (40 and 15 minutes).

## GitHub settings

In the repo `taraspace/tara-v2`, Settings > Secrets and variables > Actions:

| Name | Kind | What |
|---|---|---|
| `DEPLOY_HOST` | secret | <server IP> |
| `DEPLOY_USER` | secret | ubuntu |
| `DEPLOY_SSH_KEY` | secret | private half of the deploy key (`github-actions-deploy@tara-v2`); the public half is in the machine's `~/.ssh/authorized_keys` |
| `DEPLOY_KNOWN_HOSTS` | secret | the machine's host key, so the job refuses a different machine |
| `SITE_URL` | variable | https://taraspace.space |

And an environment, `beta`, that the deploy job uses: add required reviewers there to make deploys wait for a yes.
The deploy key exists only in GitHub and the machine; to replace it, make a new one, update the secret and
`authorized_keys`, and remove the old line.

## For the team

- **Deploy:** open a pull request, get it reviewed, merge to `main`. That is all.
- **Roll back** (seconds, no downtime): on the machine, `cd /opt/tara && ./switch.sh rollback`. It brings back the
  colour before, exactly as it ran. Or revert the commit on `main`. Migrations only go forward: a rollback runs the
  old code on the new schema, which is why migrations must suit both.
- **What runs:** `./switch.sh status`.
- **SSH in:** your own public key goes in `~ubuntu/.ssh/authorized_keys` (the owner adds it). Never share keys.
- **Logs:** `cd /opt/tara && docker compose -p tara-$(cat live) -f app.yml --env-file .env logs -f core` (or `api`,
  `web`); Caddy: `docker compose -f compose.yml --env-file .env logs -f caddy`.
- **Change a setting:** in GitHub (see Settings live in GitHub), then run Deploy. A feature whose keys are missing stays off.
- **Database shell:** `docker compose -f compose.yml --env-file .env --profile db exec db psql -U tara tara`.
- **Backups:** nightly at 03:00 UTC and before every deploy (`backup.sh`, cron). Each dump is checked, the last 7 stay
  in `/opt/tara/backups`, and each is copied to the R2 bucket `tara-v2-backups` under `beta/`, which deletes copies
  after 30 days. `./backup.sh verify` restores the newest into a throwaway Postgres and counts what came back;
  `./backup.sh restore <file>` puts one back (ask first). `backups/backup.log` says what happened.

## Log of what was done (2026-12-06)

1. Logged in as `ubuntu` with the owner's key; read the machine's size.
2. Vercel DNS: added `A v2-beta.taraspace.space → <server IP>` (the domain's other records untouched).
3. Installed Docker from get.docker.com, put `ubuntu` in the `docker` group, added a 4 GB swap file, made `/opt/tara`.
4. Made the deploy key, added its public half to `authorized_keys`, put the private half in GitHub, then deleted the local copy.
5. Wrote `/opt/tara/.env` and `core.env` on the machine with generated secrets; `SERVERS_ENV=beta`.
6. Added the GitHub secrets, the `SITE_URL` variable and the `beta` environment.
7. Moved every app setting into the `beta` environment (values piped straight from the machine and the development
   `.env.local` files to `gh`, never printed); the deploy now writes the machine's settings files from them.
8. Made `deploy/compose.yml` take `REGISTRY` and `TAG`, so the machine pulls built images instead of building.
9. Blue-green: split the app into `deploy/app.yml` and added `switch.sh`. The first switch from the old single
   stack had about a minute of downtime (one time only); every switch since has had none.
10. Deploys wait for CI on `main` and build only what changed since the last deploy. Fixed CI: Rust formatting,
    two clippy errors, five React lint errors, a test secret gitleaks flagged, and the Rust cache, which never
    saved because the build never finished in 2 minutes.
11. Backups: bucket `tara-v2-backups` (made with wrangler, 30-day expiry), `backup.sh`, nightly cron, first dump
    restored and checked.
12. Granted the owner's account $100 for testing (wallet operation key `staff:2026-12-06:owner-beta-test`,
    kind `hq_grant`), the same writes as `tara_wallet::grant_in`, since HQ was not deployed then. It is in the
    database that is now production.

## Gaps

- One machine: if it dies, the site is down until a new one is set up and the last backup restored (up to a day
  of data lost). Neon or a second machine would remove that.
- Backups reach R2 only once `BACKUP_R2_ACCESS_KEY_ID` and `BACKUP_R2_SECRET_ACCESS_KEY` are set (an R2 key for
  `tara-v2-backups` only); until then they stay on the machine. Dumps are not encrypted beyond R2's own (vault
  values inside are sealed). Nothing alerts anyone when a backup fails: read `backups/backup.log`.
- Google sign-in needs `https://taraspace.space/api/auth/callback/google` as a redirect address on the Google OAuth
  client, or it refuses.
- Production shares development's provider, R2, Supabase, LiveKit and email accounts (and the R2 bucket), and real
  members are on it now: give production its own.
- No contact email for Let's Encrypt, so no expiry warnings (Caddy renews on its own).
- HQ is online at hq.taraspace.space (`HQ_ORIGIN`); `switch.sh` runs it in each colour (`docs/hq.md`).
- A chat stream open during a switch ends when the old colour stops 20 seconds later; the page reconnects.
- No monitoring or alerts beyond the deploy's check.
- Moving to taraspace.space: change `DOMAIN` in `.env`, the `SITE_URL` variable and DNS; the web image is rebuilt
  because its site address is read at build.
