---
name: for-faster-perf-local
description: Run the full pre-push check (scripts/check.sh) on a throwaway rented build server instead of the dev laptop, when cargo freezes the machine or a check takes too long. Use when asked to "run the check on a VPS", to make local builds faster, or before a push when the laptop is busy. Covers creating the server, sending the branch, running the check, reading the result and deleting the server.
---

# for-faster-perf-local

Cargo on the dev laptop (i9-11900H, 8 cores / 16 threads, Windows) freezes it for 20 minutes or more on a full
check. This skill runs `scripts/check.sh` on a **rented Linux machine that exists only for the run** and is deleted
the moment the result is read. The person uses it only now and then, so **never leave one running** (see
"Build server is throwaway" in `AGENTS.md`).

## Rules

- **Ask first, and name the cost.** Creating a server bills by the hour (`s-8vcpu-16gb-amd` is about $0.167 an
  hour, so a run is a few cents; a forgotten one is about $4 a day). Do not create one without the person's yes.
- **No AWS.** The person said not to use it. DigitalOcean (`doctl`) only.
- **Delete it when done**, pass or fail, and confirm `doctl compute droplet list` is empty. A powered-off droplet
  still bills; only deleting stops it.
- **No secrets leave the laptop.** Never copy `.env*` files, `services/core/.env.local` or any real key. The
  database tests use a Postgres and Redis installed on the server itself, never Neon or production.
- **Never wait on it.** Start the check in the background and report when the result arrives (`AGENTS.md`, "Never
  wait on a deploy").
- **Untrusted code.** The build runs the repo's code with a shell on that machine. Use it for the person's own
  branches, not for someone else's PR.

## What was verified

Done once on 2026-12-23, branch `feat/mono-default`: the full check passed on the laptop, and again on a fresh
`s-8vcpu-16gb-amd` server in **447 seconds (7.5 minutes) from a cold start**, including a cold Rust build, 145 Rust
test groups against the server's own Postgres and Redis, and the web build. The laptop's cold time was not timed
(its runs were warm and it was frozen throughout), so "faster than the laptop" is **not** shown; what is shown is that
a full run costs about 5 cents and leaves the laptop free. `s-8vcpu-16gb-amd` is 8 shared vCPUs (about 4 cores).

DigitalOcean showed this account no normal CPU size above 8 vCPUs (`doctl compute size list -o json`; the larger
sizes are GPU only, or locked until DigitalOcean raises the account's limit). Spot pricing exists only on GPU
sizes, so it does not help here.

## Steps

1. **Check `doctl` is logged in:** `doctl account get`. If not, the person runs `! doctl auth init` themselves
   (token from the DigitalOcean dashboard, API, Tokens; it must never be pasted into the chat).
2. **Make a throwaway key** (the person's own key may have a passphrase, which a script cannot use):
   `ssh-keygen -q -t ed25519 -N "" -C "tara-build throwaway" -f ~/.ssh/tara_build`, then
   `doctl compute ssh-key import tara-build --public-key-file ~/.ssh/tara_build.pub`. Reuse it if it exists.
3. **Create the server** (Singapore, where the database and Lightsail servers are):
   `doctl compute droplet create tara-build --size s-8vcpu-16gb-amd --image ubuntu-24-04-x64 --region sgp1
   --ssh-keys <key id> --tag-name tara-build --wait`. Wait a few seconds for SSH, then
   `ssh -i ~/.ssh/tara_build -o IdentitiesOnly=yes root@<ip>`.
4. **Send the branch without pushing:** `git bundle create tara.bundle <branch> main` (about 80 MB), `scp` it
   over. CI does not run on a branch push, so pushing is not needed for this; the bundle just keeps the work off
   GitHub until the check is green.
5. **Install what CI has** (about 2 minutes): `build-essential pkg-config libssl-dev git curl unzip clang lld
   postgresql redis-server python3 cmake ffmpeg`; Postgres with `trust` auth on localhost; Bun
   (`curl -fsSL https://bun.sh/install | bash`); Rust through `rustup` (the toolchain in `rust-toolchain.toml` is
   picked up when `cargo` first runs in the repo).
6. **Clone the bundle** to `/work/tara-v2`, check out the branch, and make sure `origin/main` exists
   (`git fetch origin refs/heads/main:refs/remotes/origin/main`): `scripts/check.sh` compares against it.
7. **Run the check in the background**, with the throwaway database:
   `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres TEST_REDIS_URL=redis://127.0.0.1:6379
   bash scripts/check.sh > /root/check.log 2>&1; echo exit $?`. Read `/root/check.log`: it ends in
   `all green: safe to push` and `exit 0` when it passes.
8. **Delete the server and the key:** `doctl compute droplet delete tara-build --force`,
   `doctl compute ssh-key delete <id> --force`, then confirm the list is empty.

## Pushing after a green run

- **CI does not start on a branch push.** `ci.yml` runs on pushes to `main`, on pull requests and weekly. CI starts
  when the PR is opened, so a push alone triggers nothing and costs nothing.
- **The pre-push hook (`.githooks/pre-push`) reruns the whole check on the laptop.** The same commit already passed
  on the server, but the hook does not know that. Either run the push at below-normal priority so the laptop stays
  usable, or use `git push --no-verify`, which only the person may say to use.
- **Merging to `main` deploys to production** (taraspace.space, live with real members). Merge only after the PR's
  checks are green, check the deploy in the background, and do not say it worked before it has.

## Faster without a server

These cut the work itself, on any machine:
- `CARGO_BUILD_JOBS=6` and below-normal priority (`Start-Process -Priority BelowNormal`) so cargo stops freezing the
  laptop.
- `CARGO_PROFILE_DEV_DEBUG=0` (CI already sets it) and a faster linker (`lld`).
- A shared compile cache, [sccache](https://github.com/mozilla/sccache), pointed at an R2 bucket
  (`RUSTC_WRAPPER=sccache`). Most crates then come from the cache. It changes `.cargo/config.toml`, which CI and
  every developer share, so it needs its own PR and a green CI first. Not set up yet.
- Splitting one build across several machines (`sccache-dist`, `shardc`) is possible but heavy and young; not
  recommended for one repo.

## Known gaps

- Everything above is done by hand. A `scripts/remote-check.sh` that creates the server, runs the check, copies the
  log back and deletes the server (with a `trap`, so Ctrl+C still deletes it, and an `at now + 90 min` backstop on
  the server) has not been written.
- Only one run was timed (447 s). A laptop run on a cold cache was not timed, so the two are not compared.
