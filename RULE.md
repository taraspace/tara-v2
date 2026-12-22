# How we change Tara

For everyone who changes this repo, people and agents. This file says **how a change travels**. [AGENTS.md](AGENTS.md)
says **how Tara is built**: read both before your first change.

## The picture

| Word | What it is |
|---|---|
| `main` | The live site. A merge here deploys to taraspace.space, with real members on it. |
| branch | A short-lived draft of one change. |
| pull request (PR) | The only door into `main`. |
| fork | Your own copy of the repo, for people who cannot push to ours. |
| worktree | A second folder on the same repo. Optional. |

There is one long-lived branch, `main`. There is no staging branch and no staging site; we add them when Tara passes
10,000 users.

## The rules

1. `main` is always safe to deploy. Nobody pushes to it directly.
2. One PR carries 10 solved issues. Checks are expensive, so nothing small travels: fixes collect on a local batch
   branch, one commit each, and only when it closes 10 is it checked in full, pushed and opened as a PR. Until then run
   only the quick check for what you changed. A broken live site does not wait (rule 7).
3. A batch branch lasts until it holds 10. Bring `main` into it often, and keep anything unfinished behind a switch.
4. Green before push ([AGENTS.md](AGENTS.md#green-before-push)).
5. A second person looks, always for money, keys, sign-in and database migrations.
6. A migration works with the code before it, because old and new run side by side during a deploy.
7. If the live site breaks, revert first (the Revert button on the PR), then fix.
8. Never commit a secret or a `.env` file. The repo is public.
9. Done means deleted: merged or abandoned, the branch goes.
10. A branch nobody has added to for two weeks is archived or dropped.

GitHub does not enforce these yet: `main` is not protected. They hold because we follow them.

## The loop

Every feature, update and fix takes the same path: onto the open batch branch, or a new one from `main` if there is
none. Name it `feat/...`, `fix/...`, `chore/...` or `docs/...`.

1. Start from a fresh `main`:
   ```
   git switch main
   git pull
   git switch -c feat/short-name
   ```
2. Build, and commit small. Add files by name, not everything at once.
3. When the batch closes 10 issues, catch up and check on your machine, until it ends with "all green":
   ```
   git fetch
   git merge origin/main
   bun run check
   ```
4. Read its whole diff, then push and open the PR (one `Closes #N` line each):
   ```
   git push -u origin HEAD
   gh pr create --web
   ```
5. When the checks are green and it has been looked at, squash merge, delete the branch, and check the live site:
   ```
   gh pr merge --squash --delete-branch
   git switch main
   git pull
   ```

## Changing a part of Tara

| You want to | Start here |
|---|---|
| Find where something lives | [AGENTS.md, Layout](AGENTS.md#layout), then that area's section |
| Add or change a product feature | Its own crate in `crates/`. Apps are screens; the core decides. |
| Build an Orbit app | [docs/building-an-orbit-app.md](docs/building-an-orbit-app.md) |
| Add a model or provider | [docs/adding-a-provider.md](docs/adding-a-provider.md) |
| Change the database | A new migration, never an edit to an applied one ([AGENTS.md, Database](AGENTS.md#database)) |
| Add a route | Say who may call it, and test who may not |
| Change money, keys or the model gateway | It belongs to the core. Talk to a maintainer first. |
| Work on an engine (`pentool/`, `tarafold/`, ...) | It has its own workspace and checks (`scripts/check-engines.sh`) |
| Change how it deploys | [docs/deploy.md](docs/deploy.md) and `deploy/` |

A change is finished when it works on web, CLI and desktop, or the gap is written into its AGENTS.md section.

## Worktrees and forks

**Worktree.** Keep one folder and switch branches inside it. Use a worktree only when a fix cannot wait and your
current work is half done, and remove it the same day (`git worktree remove <folder>`). Committing the half-done work
on its branch and switching is usually simpler.

**Fork.** Teammates with write access branch in this repo. Everyone else forks, follows the same loop and opens the PR
from the fork ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Parking work

To keep commits without keeping a branch, tag them, then delete the branch:

```
git tag archive/feat/short-name feat/short-name
git push origin archive/feat/short-name
git branch -D feat/short-name
git push origin --delete feat/short-name
```

Skip the last line if the branch was never pushed. Do not push a tag for work that should stay private.
Bring it back with `git switch -c feat/short-name archive/feat/short-name`.

## For agents

Follow the rules above, and help the person follow them.

- **Before editing**, look at the branch you are on. On `main`, switch to the batch branch, or make one.
- **Do not run the full check, push, or suggest a PR** until the batch closes 10 issues. Say how many it holds.
- **Say what comes next** in the loop when you finish a step: what is uncommitted, unchecked, unpushed or unmerged.
- **Suggest, do not do**: commit, push, open a PR, merge and delete only when the person asks. A merge deploys, so
  say that when you suggest one.
- **When asked for something that breaks a rule**, say which rule and what could happen, then offer the way that
  keeps it. The person decides.
- **Never delete unmerged work** without showing what it holds and getting a yes.
- **Do not add a worktree** unless the person asks or the rule above calls for one.
