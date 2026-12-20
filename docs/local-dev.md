# Local development: one folder, short branches

Status: **rule for everyone, people and agents.** Written 2026-12-20 after D: filled up (8.7 GB free of 172 GB).
Maintainable comes first; fast comes from not fighting the setup.

## Why this exists

Tara v2 is a monorepo with about eight Rust workspaces (core, `pentool`, `tarafold`, `taraference`, `ringos`, `taralab`,
`apps/desktop/src-tauri`, `doorway/agent`) plus Bun and Next.js. Each Rust workspace keeps its own `target/` and a debug
build is large; Bun adds `node_modules` and `.next`. One **git worktree** (a second checkout in a sibling folder such as
`D:\tara-v2-nexteditor`) repeats all of it: one such folder held 8.1 GB. Ten of them are what filled the disk, and ten
checkouts are also ten things to remember, update and clean.

## The rules

1. **One checkout: `D:\tara-v2`.** No `D:\tara-v2-*` worktrees, no extra clones, no separate `target` folders. A person
   or an agent starts a branch in this folder with `git switch -c name`, never with `git worktree add`.
2. **One branch at a time.** Finish or stash before switching: `git stash -u`, or commit to the branch. Never leave work
   uncommitted on a branch you are leaving.
3. **Short branches.** One PR, one purpose, merged within a day or two. A branch that waits a week is a branch nobody
   can hold in their head. Split big work so each part merges alone.
4. **After a merge, delete the branch** (`git switch main && git pull && git branch -d name`; the remote branch goes
   when the PR is merged, if GitHub's "delete branch on merge" is on). Check once a week: `git branch` should show
   `main` and the one thing you are doing.
5. **Agents follow the same rules.** An agent session works in `D:\tara-v2` on a branch. It does not make a worktree
   unless the person asks for one by name. Two agents at the same time means two branches in one folder, which does not
   work: run them one after the other, or ask first.
6. **Push only when asked, and production is live** (see `AGENTS.md`): branch, test, merge only on request.

## Where the build output goes

- One `target/` per Rust workspace inside its own folder, all under `D:\tara-v2`. They are build output: deleting them
  is always safe, the next build recreates them.
- Cargo, rustup and the Bun cache live on D: (`D:\.cargo`, `D:\.rustup`, `D:\.bun-cache`) so C: stays free.
- To keep the size down, `[profile.dev] debug = "line-tables-only"` (smaller `target/`, readable crash traces) is the
  setting to use in a workspace that has grown too big; add it per workspace, not by hand per machine.

## Cleaning up (monthly, or when D: is under 30 GB free)

```powershell
# Merged branches, local
git switch main; git pull
git branch --merged main | Select-String -NotMatch 'main|\*' | ForEach-Object { git branch -d $_.ToString().Trim() }

# Build output of a workspace you are not touching (safe, regenerated on the next build)
cargo clean --manifest-path taralab/Cargo.toml
```

`git worktree list` should show exactly one line. If it shows more, remove them (`git worktree remove <path>`) once
their branches are merged or you have checked they hold nothing unsaved (`git -C <path> status`).

## What this does not solve

Two long jobs that must run at the same time on different branches (for example a slow test run while you edit another
branch) cannot share one checkout. Run the slow job on the branch, wait, then switch. If this proves too slow, the
answer is faster builds (`docs/rust-build-speed.md`), not more checkouts.
