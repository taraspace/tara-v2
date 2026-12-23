# How we work

How we ship, who can reach what, and how work is split.
Status: **proposal**. The GitHub organization, branch rules, `CODEOWNERS` and PR template are not set up, and CI
has not run on GitHub yet.

## One repository

TaraSpace v2 stays one repository. We manage it with rules on `main` and an owner for each folder.
Your other projects (taraference and so on) stay in their own repositories.

## Shipping a change

1. Take one piece of work and say so, so two people do not start it.
2. Branch from `main`: `<area>/<short-name>`, such as `wallet/grant-route`.
3. Keep it small: about 300 lines where possible, merged within a day or two.
4. Run `bun run lint`, `bun run typecheck`, `bun run test` and `bun run build`.
5. Open a PR that says what changed, why, how you checked it, and any new migration or environment variable.
6. Get CI green and one approval. Squash merge, then delete the branch.

- No long-running `dev` branch. `main` can always be deployed.
- Unfinished features merge behind an off switch.
- Review requests are answered the same working day.
- A bad change is reverted first and fixed second. Database changes are the exception: add a new migration.

## Rules on `main`

| Rule | Setting |
| --- | --- |
| Changes only through a PR | on, including for leads |
| Checks that must pass | `web`, `core-lint`, `core-test`, `security` |
| Approvals | 1, plus the code owner where one is named |
| New pushes cancel earlier approval | on |
| Force push and delete | off |

For a private repository these rules need a paid GitHub plan.

**CI finishes within 2 minutes.** Do not drop a check to save time without agreeing it first. If a check should
be skipped for some folders, skip the steps inside the job: a required job that never starts blocks the PR.

## Access

The repository lives in a GitHub organization that requires two-factor sign-in. Access is given to teams, not
to single people.

| Who | Git access |
| --- | --- |
| Owner | Organization owner. Add a second one for recovery |
| Lead | Maintain |
| Engineer | Write |
| Support, finance | None. They use [HQ](hq.md) |

- Anyone with access can read the whole repository: GitHub cannot hide a folder. A contractor who must not see
  the money code gets a separate repository that uses `packages/sdk`.
- Joining: add to the team. Leaving: remove from the organization the same day, then rotate any secret they held.
- Git access is not HQ access or server access. Each is given on its own.

## Secrets and data

- Production secrets live only in GitHub's `production` environment and on the servers, never on laptops or in chat.
- Everyone develops against their own local or test database, never production.
- `.env*.local` files are never committed. A leaked key is rotated, not just deleted from git.

## Who owns what

One person takes a whole feature, from database to screen.

| Area | Folders |
| --- | --- |
| Money and models | `crates/wallet`, `crates/gateway`, `config/` |
| Accounts and HQ | `crates/auth`, `services/api`, and later `crates/hq`, `apps/hq` |
| Chat and agent | chat screens in `apps/web`, later the agent service |
| Spaces, reviews, Shop | their crates and screens, as they move |
| Clients | `apps/cli`, `apps/desktop`, `packages/sdk`, later mobile |
| Platform | `.github/`, `crates/db`, root files, hosting |

Each area has an owner and a backup. With a few people, each person holds two or three.

| Area | Owner | Backup |
| --- | --- | --- |
| Money and models | | |
| Accounts and HQ | | |
| Chat and agent | | |
| Spaces, reviews, Shop | | |
| Clients | | |
| Platform | | |

`CODEOWNERS` (to add, with real GitHub names) requires the owner or a lead for money, sign-in, HQ, migrations
and CI. Name teams rather than people.

## Not clashing

- **Shared contracts first.** When two people depend on one route, agree and merge its types in `packages/sdk`
  before building both sides.
- **Migrations.** Never edit an applied one. Move to timestamp names (`20261204153000_name.sql`) before a second
  person starts, so two PRs cannot take the same number. Not done yet, for either migration folder.
- **Routes.** Each crate should register its own routes, so features do not all edit the server's `main.rs`.
  Not done yet.
- **Lock files.** On a conflict, take `main`'s version and run the install or build again.
- Add a library or a new pattern only after the area owner agrees.

## A new person's first week

1. Read `AGENTS.md`, [plan.md](plan.md), [features.md](features.md) and this page.
2. Set up locally with their own database, following `.env.example`, then `bun run db:migrate`.
3. Run the four commands above.
4. Merge a small change on the first or second day.

## Before the first person joins

- [ ] Commit the current work.
- [ ] Create the organization and a private repository, and push.
- [ ] Get CI passing within 2 minutes.
- [ ] Turn on the rules for `main` and secret scanning where the plan allows.
- [ ] Add `CODEOWNERS`, a PR template and the owner table above.
- [ ] Timestamp migration names and split route registration.
