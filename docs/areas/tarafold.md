# Tarafold

**How members use it: Tara runs it in their sandbox.** Its steps are in the sandbox kit's
guide (`services/core/src/guides.rs`), told once that kit is in the chat. One `start_sandbox` call (asks first) does it all: it
downloads the pinned Linux release of `agkomyint/tarafold`, checks its SHA-256, runs it on the pasted or attached CSV and stops
the machine; she then explains the equation and its grade. Several files go in together: she stacks or joins them (CSV, Excel) in the same command. A summary is saved to Spaces only when asked. The word "tarafold"
puts the kit in place. Nothing runs on our server; the person pays for the sandbox seconds and the model. To move the version,
change the version and the checksum together. Tried for real on 2026-12-28
with `nexus-auto` and E2B on 60 rows, pasted and as an attached CSV: 2 steps, about 20 seconds (it was 12 steps). Gaps: Spaces takes no HTML, so the interactive `report.html` is not kept;
the program is downloaded each time, not in the
template.

**The older app, off in production.** Without `TARAFOLD_BIN` it is not listed at `/v1/apps`, its actions are a 404 and
MCP does not offer it. It was never wired into chat. Known bug to fix before turning it on: `run.rs` treats exit codes 4
(low grade) and 5 (goal not reached) as failures and drops the report the engine wrote.


`/v1/apps/tarafold` (`crates/tarafold`); signed in, or a Gateway key naming `orbits.apps.tarafold` (`PAID_APPS`). A person keeps a CSV as a
dataset (`add_dataset`, in `tara-files` under their own account id as `data/<name>.csv`) and `analyze_dataset` (asks
first) queues a run (`core.analysis`, `0043_analysis.sql`). The `tarafold` program (`TARAFOLD_BIN`, the open-source
engine in its own repo) runs as one process per run in a temp folder, niced, 2 threads, empty environment, 300 s at
most (`run.rs`); `AT_ONCE` (2) runs per core copy, 2 open and 50 a day per account. Credit: the most (300 s) is held
when queued, then settled on the seconds used (1 unit a second, 30 at least); a failure of ours is refunded in full, a
timeout costs the most. All rates are placeholders until real runs are timed. Column names are checked against the
CSV's first line and passed as `--flag=value`. Data and reports are never logged. 
Gaps: no Orbit screen or CLI/desktop screen, the report page is stored but not yet shown (it must go in a frame like
artifacts: `allow-scripts`, no `allow-same-origin`), datasets are limited by the 1 MB file limit, the deploy image does
not hold the binary yet, free credit and API keys are not yet refused for runs, no artifact export, and the DB tests need
`TEST_DATABASE_URL` (without it they return early).
