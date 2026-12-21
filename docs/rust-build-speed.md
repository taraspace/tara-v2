# Faster Rust builds and deploys: proposal

Status: **proposal** — no code changes in this PR. If agreed, the rollout in
"Recommended path" is the work to schedule.

Date: 2026-12-09. Author: the team member who watched `core` compile while
`api` and `web` were already done.

## Problem

The `core` image is the long pole of every deploy that touches Rust:

- Observed Dec 2026: on a cold cache, `cargo test --locked --no-run` alone
  blew past the 60 s budget inside CI's `core-test` job (exit 124), and the
  `image (core)` deploy step was still compiling after `api` and `web` had
  finished. This is compile time, not a bug in the code.
- The repo's CI rule ("finishes within 2 minutes, never raise a timeout")
  turns a slow build into red runs: cold-cache runs fail, warm the cache a
  little (`if: always()` saves on `main`), and only later runs fit. During
  the Dec 7–8 red streak this also defeated the deploy's `changes` job —
  with no recent successful deploy to diff against, it fell back to
  "building everything".
- Nothing here blocks releases today (CI is green again), but every Rust
  change pays the full wait, and every `Cargo.lock` bump (including
  security fixes like the `serde_json` RUSTSEC round) invalidates the shared
  cache and restarts the warming loop.

What already exists (keep all of it):

- `deploy.yml` `changes` job: images whose files didn't change since the
  last successful deploy are retagged, not rebuilt.
- GHA layer cache (`cache-from/to: type=gha`) plus `target/` and registry
  cache mounts in `deploy/core.Dockerfile`.
- `-p tara-core` (only the binary, not `--all-targets`) in the image build.
- The 2-minute CI rule itself: it forces the cache to stay warm instead of
  letting builds sprawl.

## Options

| # | Change | Expected effect* | Risk | Cost / effort |
|---|---|---|---|---|
| 1 | `mold` linker in `core.Dockerfile` | Linking a release binary this size from minutes to seconds | Low: one `apt-get` line + `RUSTFLAGS="-C link-arg=-fuse-ld=mold"`; same codegen, only the link step changes | Free; < 1 hour |
| 2 | `sccache` with GHA cache backend | Unchanged crates hit cache even across lockfile bumps; smaller cold-build penalty | Medium-low: new tool in the build, cache key discipline; misconfig silently helps nothing | Free; half a day incl. verification |
| 3 | `cargo-chef` dependency layer | Pure `.rs` changes skip recompiling third-party deps | Medium: restructures the Dockerfile (`prepare`/`cook`/`build` stages); overlaps with the target-cache mounts we already have, so the marginal gain needs measuring | Free; half a day |
| 4 | Bigger / remote builders (larger GitHub runners, Depot, Namespace) | Roughly linear with cores for much of the build | Low technical risk; process risk (new vendor, secrets) | Paid; ~1 hour to try |
| 5 | Do nothing | Deploys stay as-is; every Rust+lockfile change risks a red-then-warming cycle | Zero change risk; continued slow path | — |

\* Ranges on purpose: not measured in our pipeline yet. The verification
step in "Recommended path" is what turns them into numbers.

Deliberately **not** proposed: lowering release optimization (ships slower
code to save build minutes), or splitting the `core` binary (architecture
change far out of proportion to the problem).

## Recommended path

1. **This PR: words only.** Agree (or amend) the direction here.
2. **Mold first** (option 1): one Dockerfile change, goes through the
   normal pipeline — PR CI, merge to `main`, deploy. Compare the
   `image (core)` step duration against the current baseline before/after.
   Rollback is reverting one commit.
3. **Then sccache** (option 2) only if step 2 leaves builds annoying:
   same verification, watching cold-cache runs specifically (e.g. right
   after a `Cargo.lock` bump).
4. **Stop** when deploys feel boring. Options 3–4 stay on the shelf with
   this doc as the record of why.

## How we verify

- The `image (core)` step duration in the Deploy workflow, before vs
  after, on comparable changes (prefer `.rs`-only changes for the
  chef/sccache question, lockfile bumps for the cold-cache question).
- CI stays green throughout; no timeout, cache, or workflow change is
  part of this proposal.
- If a step shows no measurable improvement, it gets reverted rather
  than kept "just in case".

## Open questions

- Do we have a baseline number for the `image (core)` step on a warm
  cache today? Worth recording one before changing anything.
- Is there appetite for paid builders if mold+sccache aren't enough, or
  is the current wait acceptable once the cache stays warm?
