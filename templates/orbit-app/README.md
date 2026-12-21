# Orbit app template

A minimal built-in Orbit app: `app.json` (manifest), `src/lib.rs` (actions + `OrbitApp`), `src/rules.rs` (pure
rules and tests), `tests/app.rs` (contract tests), `screen.tsx` (the Orbit screen) and `migration.sql` (a table
with row level security).

Copy it with:

```sh
bun scripts/new-app.ts my-app --name "My app" --description "What it does." --group more --icon Sparkles
```

Then read `docs/building-an-orbit-app.md` and run `bun scripts/app-lint.ts --app my-app`.

The template is not a workspace member; `cargo test --manifest-path templates/orbit-app/Cargo.toml` checks it on
its own. A generated app lives in `crates/<id>` and is part of the main workspace.
