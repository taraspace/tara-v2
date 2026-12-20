# App databases

Some apps keep their own database, apart from Tara's: today LSI and ARGUS. This page is how that works in
production, how to add another one, how to move one in from somewhere else, and what is still open.

## Where they are

Production is one machine (`docs/deployment-notes.md`). It runs two Postgres containers, both from
`deploy/compose.yml` (profile `db`), on the private `tara-data` network. Neither is reachable from outside.

| Container | Version | Databases | Settings |
|---|---|---|---|
| `tara-db-1` (`db`) | Postgres 17 | `tara`: sign-in, booking and every `core.*` table | `DATABASE_URL`, `POSTGRES_PASSWORD` |
| `tara-appdb-1` (`appdb`) | Postgres 19 | `lsi`, `argus` | `APPS_DB_PASSWORD`, then one `*_DATABASE_URL` per app |

Each app's address is a GitHub secret in the `beta` environment, which lands in `core.env`:

```
LSI_DATABASE_URL=postgres://tara:<APPS_DB_PASSWORD>@appdb:5432/lsi
ARGUS_DATABASE_URL=postgres://tara:<APPS_DB_PASSWORD>@appdb:5432/argus
```

- An app with no URL set is off: the app is still listed, and its calls answer 503.
- The two containers are separate on purpose. Tara's database stays on 17 and is never touched by app work.
  Upgrading Tara's own database is a separate, later job, because it needs a dump and restore with a short
  window where nothing can write.
- Locally, the same URLs go in `services/core/.env.local`. ARGUS uses a local Postgres on port 5440. LSI still
  points at its old Neon project.

## Migrations

| Database | Migrations | Run by |
|---|---|---|
| `tara` (sign-in) | `services/api/drizzle/` | `migrate-auth` in `deploy/app.yml` |
| `tara` (`core.*`) | `crates/db/migrations/` | `tara-core migrate` (`migrate` in `app.yml`) |
| `argus` | `crates/argus/migrations/` (schema `argus`) | `tara-core migrate`, when `ARGUS_DATABASE_URL` is set; alone with `tara-core migrate-argus` |
| `lsi` | none: LSI's tables are its own, never migrated from Tara | none |

The rules from `AGENTS.md` (Database) hold for app databases too:

- Every change is a new file; an applied file is never edited.
- Every migration must work with the code before it, because blue-green deploys run the old code on the new
  schema for a while.
- Every new table enables row level security.

**The `migrate` service reads `core.env`** (`env_file` in `deploy/app.yml`). An app's `*_DATABASE_URL` lives
there, so without that line its migrations would never run in production. Keep it.

Deploys run migrations before the new colour starts, never at startup. Locally, `bun run db:migrate` runs all
three. Check which host each URL names before running it.

## Adding another app database

1. **Make the database.** Add its name to the list in `deploy/switch.sh` (`for name in lsi argus`). Each
   deploy creates any database on that list that is missing.
2. **Back it up.** Add `appdb:<name>` to the list in `deploy/backup.sh` (`for target in db:tara appdb:lsi
   appdb:argus`).
3. **Set its address.** Add a GitHub secret
   `<APP>_DATABASE_URL=postgres://tara:<APPS_DB_PASSWORD>@appdb:5432/<name>` in `beta`, with
   `gh secret set <APP>_DATABASE_URL --env beta -R taraspace/tara-v2`. Read the password from somewhere safe
   and never print it. GitHub cannot show it again: if nobody kept it, read it on the server from `.env`.
4. **Write the crate.** The app's crate takes an `Option<PgPool>`, and holds its own migrations with its own
   advisory lock number if it has any. `tara-core migrate` runs them when the URL is set, as `crates/argus`
   does (`services/core/src/main.rs`).
5. **Deploy.** It runs when CI passes. If the Rust test job runs out of build time on a cold cache, run
   `gh workflow run deploy.yml --ref main`.

## Moving a database in from elsewhere

LSI was moved from its own Neon project (Postgres 18) on 2026-12-14. There was no SSH from here at the time,
so the deploy did the copy:

- `switch.sh` has a one-time import. When the `LSI_IMPORT_URL` secret is set and `lsi` has no `questions`
  table yet, it runs `pg_dump` from that URL piped into `pg_restore` inside `appdb`. It leaves Neon's own
  `neon_auth` schema behind and prints the row counts.
- The secret was deleted afterwards. With no secret, or with tables already there, the step does nothing.

For the next move, either repeat that pattern with a new `<APP>_IMPORT_URL` (it must be added to the
`.env` list in `.github/workflows/deploy.yml`), or do it by hand over SSH:

```
pg_dump "$SOURCE" -Fc --no-owner --no-acl > app.dump              # anywhere with pg_dump 19
scp app.dump ubuntu@<host>:/tmp/                                   # the deploy key, or your own key
sudo docker exec -i tara-appdb-1 pg_restore -U tara -d <name> --no-owner --no-acl < /tmp/app.dump
```

- Restoring into 19 works from any older version. A dump made by `pg_dump` 19 cannot be read by Postgres
  17's tools.
- Count the rows on both sides before switching the `*_DATABASE_URL` secret.
- Keep the old database until the app has run from the new one for a while.

A full copy of LSI as it was on Neon is kept off the server, at `D:\tara-backups\lsi-20261214.dump` (custom
format) and `.sql` (plain, without `neon_auth`).

## Backups and restore

- **Nightly.** `deploy/backup.sh` runs at 03:00 UTC and before every deploy. It dumps `tara`, `lsi` and
  `argus`, each as its own file (`backups/<name>-<date>.dump`). It keeps the last 7 of each and copies them to
  R2 when `BACKUP_R2_*` is set. A dump of an app database that fails is logged and skipped. A failed dump of
  `tara` stops the run.
- **Checking a dump.** `./backup.sh verify` restores only Tara's newest dump. Gap: no check restores the app
  databases.
- **Restoring an app database.** No command does this yet. By hand:
  `sudo docker exec -i tara-appdb-1 pg_restore -U tara -d <name> --clean --if-exists --no-owner < backups/<name>-<date>.dump`.
  This writes over live data, so ask first.

## Reaching the server

- **Login.** `ssh ubuntu@<DEPLOY_HOST>` with a key in `~ubuntu/.ssh/authorized_keys`. The app is in
  `/opt/tara`, and `docker` needs `sudo`. Never copy a key into the repo or a chat.
- **Looking at a database.** `sudo docker exec -it tara-appdb-1 psql -U tara -d lsi`, or `tara-db-1` with
  `-d tara`.
- **Seeing what runs.** `./switch.sh status`. A container left over from an app that was removed (as the old
  ARGUS was) keeps running until it is removed with `sudo docker rm -f`, because a deploy stops only the
  services it knows.

## Still to do

- **LSI**
  - Pause or delete the old Neon project once LSI has been used from production.
  - Point local development at a copy too, so it stops waking Neon.
- **Backups**
  - `backup.sh verify` should also restore and count `lsi` and `argus`.
  - Add a restore command for app databases.
  - Nothing alerts anyone when a backup fails.
- **One machine.** Tara, LSI and ARGUS all go down together if the server dies, and come back from the last
  nightly dump (up to a day lost). `docs/deploy.md` has the plan to move.
- **Upgrade Tara's own Postgres to 19.** A separate, planned job, with a short write pause.
- **ARGUS**
  - Only pictures so far: no video, SAM, live sources or exports.
  - The model price is a placeholder, and it has never read a real picture in production.
  - The DB tests are not written.
- **LSI**
  - No CLI or desktop screen.
  - No public page for signed-out visitors.
  - No claims, edits, moderation or LSI's old accounts.
- **Development secrets.** The development Neon password was shown in a session log on 2026-12-14. Reset
  it, then update `services/core/.env.local` and `services/api/.env.local`.
- **Old ARGUS tables.** The tables of the old Next.js ARGUS are still in Tara's own database (schema `argus`
  in `tara`), unused. Dropping them takes a migration.
