# Contributing to Tara

Thanks for wanting to help. Tara is source-available under the [Elastic License 2.0](LICENSE). Read [AGENTS.md](AGENTS.md) and
[docs/plan.md](docs/plan.md) first: they say how the project is laid out and what it is meant to become. [RULE.md](RULE.md)
says how a change travels from branch to live site.

## Before you start

- **Small fixes** (typos, a clear bug): open a pull request.
- **Anything bigger** (a new feature, a new crate, a change to money, keys or the model gateway): open an issue first and wait for a
  reply, so you do not spend days on something we cannot take.
- **Security problems:** do not open an issue. Follow [SECURITY.md](SECURITY.md).
- **Building an Orbit app:** read [docs/building-an-orbit-app.md](docs/building-an-orbit-app.md) for the
  scaffold, checks and review rules, and [docs/orbit-app-contributions.md](docs/orbit-app-contributions.md)
  for the platform direction.
- The public docs under `apps/web/content/docs/` are drafts and may be wrong. The code is the truth.

## The CLA

You must agree to the [Contributor License Agreement](CLA.md) before a pull request can be merged. Write this sentence in a comment on your first
pull request: "I have read the CLA Document and I hereby sign the CLA". A maintainer records it. You sign once. This lets the project keep one clean licence and change it later.

## Run it

```
bun install
bun run dev:web        # screens
bun run dev:core       # the Rust server (needs DATABASE_URL, CORE_API_KEY, REDIS_URL)
```

Before you open a pull request, run all four and fix what they report:

```
bun run lint
bun run test
bun run typecheck
bun run build
```

The Rust money, gateway and chat tests need `TEST_DATABASE_URL` pointing at an empty throwaway Postgres (and `TEST_REDIS_URL` for
chat). Never point them at a database you care about. CI must finish within 5 minutes (10 for the Rust jobs when their cache is cold), so do not add slow steps.

## Making a pull request

1. Fork the repository (teammates with write access skip this) and branch from `main`.
2. Keep the change to one thing. Say what changed and why in the description.
3. Follow the existing style and the rules in `AGENTS.md`. In short: apps show and servers decide, money is whole units and
   append-only, every new route says who may call it and has a test for who may not, and never print or commit secrets.
4. Add or update tests for what you changed.
5. A maintainer reviews it. Workflows from first-time contributors run only after a maintainer approves them.

## Reporting a bug or asking for a feature

Use the issue forms. A good bug report has the steps, what you expected, what happened, and the version or commit. Leave out
passwords, keys and personal data.

## Conduct

Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence of your contribution

Your contribution is accepted under the CLA and is distributed under the licence of the folder it lands in (the Elastic License 2.0
unless that folder carries its own `LICENSE`).
