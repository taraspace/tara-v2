# Deploying on one server

The whole of TaraSpace on one Linux machine with Docker: Caddy (HTTPS), web, API, core, Valkey, and optionally
Postgres and HQ. Stage 0 of `docs/deploy.md`. Only ports 80 and 443 face the internet. Production (taraspace.space) is deployed this
way by GitHub Actions (`docs/deployment-notes.md`); this page is the machine's side, and doing it by hand.

## Shape: blue-green, no downtime

| File | What |
|---|---|
| `compose.yml` | What stays up across deploys, project `tara`: Caddy, Valkey, Postgres (`--profile db`), and the networks `tara-edge` (Caddy to web) and `tara-data` (app to Postgres and Valkey). |
| `app.yml` | The app (web, API, core, migrations), run as two projects: `tara-blue` and `tara-green`. |
| `caddy/Caddyfile` | HTTPS. It sends traffic to the colour named in `caddy/live.caddy`, which `switch.sh` writes. |
| `switch.sh` | Starts the colour that is not live, runs migrations, waits until web, API and core are healthy, points Caddy at it (a reload, which drops no connection), waits 20 seconds for requests on the old colour to finish, and stops the old colour. Nothing serves the new code before it is healthy; a colour that never becomes healthy is stopped and traffic stays where it was. |
| `backup.sh` | Dumps Postgres, checks the dump, keeps the last 7 on the machine and copies each to R2. |

Measured before the move to production: 499 requests during a switch, 499 answered 200.

Because the old code keeps running while the new migrations apply, **every migration must work with the code
before it** (add a column, never rename or drop it in the same release; AGENTS.md, Database).

## Needs

- A Linux server (Ubuntu 24.04 or Debian 12), at least 4 GB RAM and 2 vCPU (two colours run at once for a minute
  during a switch). Building the web needs about 3 GB of memory; with less, add swap first.
- Docker Engine with the Compose plugin (`curl -fsSL https://get.docker.com | sh`).
- A domain whose A record points at the server, so Caddy can get a certificate.

## By hand

Put `compose.yml`, `app.yml`, `switch.sh`, `backup.sh` and `caddy/Caddyfile` in one folder (the server uses
`/opt/tara`), with `.env` and `core.env` from the examples (`chmod 600`). Then, with images in a registry:

```sh
REGISTRY=ghcr.io/<owner>/<repo> TAG=<commit> ./switch.sh   # deploy (needs docker login ghcr.io to pull)
./switch.sh status                                          # which colour is live, and what runs
./switch.sh rollback                                        # back to the colour before, as it was
```

Or build on the machine, from a checkout: `COLOR=blue docker compose -p tara-blue -f deploy/app.yml --env-file
deploy/.env build`, then `REGISTRY=tara TAG=latest ./switch.sh` in the deploy folder.

Set `TARA_PROFILES=""` when `DATABASE_URL` names Neon or RDS (no Postgres on the machine). HQ is in `app.yml`
under `--profile hq`; `switch.sh` runs it with each colour when `.env` names `HQ_ORIGIN`, and gives its host a
Caddy site (`caddy/hq.caddy`).

The core gets 60 seconds to finish its step on SIGTERM; a step it cannot finish is taken again after its lease.
A chat stream open on the old colour ends when that colour stops, and the page reconnects to the new one.

## Look

```sh
./switch.sh status
docker compose -p tara-$(cat live) -f app.yml --env-file .env logs -f core      # or api, web
docker compose -f compose.yml --env-file .env logs -f caddy
```

## Back up (local Postgres)

```sh
./backup.sh            # now: a checked dump in backups/, copied to R2 when backup.env has its key
./backup.sh verify     # restore the newest into a throwaway Postgres and count accounts, chats, ledger rows
./backup.sh install    # every night at 03:00 UTC (the deploy runs this, and a backup before each deploy)
./backup.sh restore backups/tara-….dump   # over the live database: ask first
```

A backup is real only after it has been restored once: run `verify` now and then.
