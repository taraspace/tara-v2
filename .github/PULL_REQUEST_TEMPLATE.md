## What and why

<!-- What does this change, and why? Link the issue it closes: "Closes #123". -->

## How I checked it

CI must be green on its first run: every red run costs money and time. See "Green before push" in AGENTS.md.

- [ ] `scripts/check.sh` (or `bun run check`) ends with "all green" on this branch, right before the push (or: the owner said "fast deploy", and the PR has that label)
- [ ] Core change: `TEST_DATABASE_URL` and `TEST_REDIS_URL` were set, so the DB tests ran here too
- [ ] I read my own diff once more as a reviewer: no stray files, debug output, or unrelated changes
- [ ] I added or updated tests (a new route has a test for who may not call it)
- [ ] A migration works with the code before it (deploys are blue-green)
- [ ] No secrets, keys or personal data in the change

## Orbit app changes

<!-- Skip this section unless this PR adds or changes an Orbit app. -->

- [ ] `bun scripts/app-lint.ts --app <id>` passes (or `bun scripts/app-lint.ts` for registry changes)
- [ ] Manifest and actions validate; every action has a schema, description and explicit `ask_first`
- [ ] Chat wiring has `area: "<id>"`; sample searches find the app's tools
- [ ] New routes have a refusal test; new tables enable RLS; migration is timestamped and blue-green compatible
- [ ] Screen follows "Screens on every size" (`AppBar`, `ScrollArea`, container queries, 40px touch targets)

## Notes for the reviewer

<!-- Anything risky, anything you are unsure about, screenshots for screens. -->

I have read [CONTRIBUTING.md](../CONTRIBUTING.md) and agree to the [CLA](../CLA.md).
