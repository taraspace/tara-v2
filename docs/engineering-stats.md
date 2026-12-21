# Tara v2: git stats and engineering system (snapshot 2026-12-20)

Measured from `git log` / `git ls-files` on branch `unslop` (280 commits, all branches). Numbers are counts of what is in git, not quality scores.

## The numbers

| | |
|---|---|
| History | 2026-10-26 to 2026-12-20 (8 weeks), commits on 20 distinct days |
| Commits | 280 (56 merges, 26 are GitHub PR merges); 57 branches, 1 tag |
| Authors | `agkomyint` 216 + `agkomint` 11 (same person, two identities), Claude 11, dependabot 24, blacksmith bot 1 |
| Files tracked | 2,545 |
| Total churn | +808,261 / −162,501 lines over 5,727 file-changes |
| Rust | 393k lines in 845 files |
| TSX / TS | 48k / 25k lines (343 / 257 files) |
| SQL | 4.3k lines in 76 files (63 core migrations) |
| Kotlin / Python / Markdown | 8.6k / 2.7k / 36k |

### Whose code is it?
Of the 393k Rust lines, only **~74.5k** is the product (`crates/` 68.8k + `services/` 5.8k). The rest is engines copied in with history from their own repos: pentool 238k, taraference 29k, taralab 25k, tarafold 21k, ringos 5k. The biggest single commit (+340k lines) is "Bring in pentool and tarafold", so raw churn overstates how much was written in these 8 weeks. Honest size of Tara itself: ~75k Rust + ~73k TypeScript.

### Rhythm
- Commits per day, late phase: Dec 6: 29, Dec 12: 28, Dec 13: 25, Dec 14: 37, Dec 19: 37, Dec 20: 38. **190 of 280 commits (68%) are from the last 9 days.** Oct 26 to Nov 2 had 18, then a month of nothing.
- Time of day (local clock in commit): peak at 21:00 (34 commits), 19:00 to 00:00 has 123 commits (44%). A second bump at 00:00 to 04:00 (60). Almost nothing between 12:00 and 16:00.
- Commit messages are mostly plain sentences ("Add Tara Ads and Unslop, with the chat, gateway and HQ changes they sit on"), not conventional-commit prefixes. Several are just "update", and one of those is +51k lines, which is hard to review or bisect.

## The engineering system

**Shape.** One Rust core (`services/core`) split into 47 single-job crates (`wallet`, `gateway`, `chat`, `sandboxes`, `spaces`, ...), TypeScript only for Better Auth and screens (`apps/web`, `apps/hq`, `apps/cli`, `apps/desktop` in Tauri), one SDK (`packages/sdk`) every client uses. Rules in AGENTS.md: apps show, servers decide; money only through the wallet crate; every new route has a refusal test; every new table has row-level security.

**Quality gate.** `scripts/check.sh` runs what CI will run for what changed against `origin/main`, wired to a pre-push hook. Rule: push only when green locally; Rust toolchain pinned in `rust-toolchain.toml`.

**CI.** 9 workflows (792 lines): main `ci.yml` with parallel jobs for web, builds, core lint/test, secret scan; one workflow per engine, run only when its folder changes, over a shared `rust-engine.yml`. Hard budget: every job `timeout-minutes: 5`, never compile a tool in CI, cache saved by `main`.

**Deploy.** Merge to `main`, CI passes, GitHub Actions builds only changed images and deploys blue-green (`tara-blue`/`tara-green`, `deploy/switch.sh`) to one VPS with Caddy in front. Rule that follows: every migration must work with the code before it. Nightly and pre-deploy Postgres dumps to R2.

**Data.** Migrations are files in git, applied by one command before new code serves; credit ledger append-only, money in whole integer units, idempotent keys. Separate Postgres (`appdb`) for LSI and ARGUS.

## Observations

Strengths
- Strong written constraints (AGENTS.md is long, specific, and lists its own gaps per feature).
- Crate-per-job layout and the refusal-test rule keep the money and auth paths narrow.
- Path-filtered engine CI keeps the main pipeline fast despite 800+ imported files.

Risks (from the data, not opinions about the people)
- **Bus factor 1.** One human account (two identities) wrote ~all human commits. Unify `agkomint` and `agkomyint` in `.mailmap` so stats and blame are honest.
- **Verification debt.** AGENTS.md repeatedly records "never run against a real X" or "lint, test and build not run" for Interpreter, Images, Deployments, Skills, Fellows, Live and others. Feature count is outrunning real-world runs.
- **Burst-heavy history.** 68% of commits in 9 days, with giant "update" commits, makes review and rollback harder. Smaller commits per feature would help.
- **Docs drift.** The public docs site is declared inaccurate in AGENTS.md; AGENTS.md itself is now large enough that it is a maintenance cost.
- 57 branches for 26 PR merges: stale branches probably worth pruning.
- `.tmp-dev/` and `solsign/` are untracked in the working tree; check they should not be ignored or removed.
