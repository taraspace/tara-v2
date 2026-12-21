# AstroGuru — a Tara Factory app (end-to-end example)

A person uploads a form (name, birth date, optional time/place). The app looks up their sun sign in its
dataset, stores the profile and reading in their own app-scoped storage, and returns the reading with a
`show` id so the Orbit screen opens on it. It declares only `identity` and `storage`; the action that saves
data is `askFirst: true`. No raw core tables, no keys, no external endpoint.

## What is here

- `app.ts` — the whole app: manifest, actions (`astroguru_submit`, `astroguru_reading`), rules, handlers
- `data/signs.json` — the sample astrology dataset (replace with your own)
- `screen.tsx` — the Tara Factory UI (form + reading), rendered inside Tara's sandboxed app frame
- `demo-server.ts` — a local preview that simulates Tara's signed core→app call with in-memory storage
- `../astroguru.test.ts` — contract + security + end-to-end handler tests

## Run the tests

```sh
bun test examples/tara-factory/astroguru.test.ts
bun run tara:lint examples/tara-factory/astroguru --out app.artifact.json
```

`tara:lint` validates the manifest/actions, scans for unsafe code/secrets, and writes the portable
`tara.orbit.app/v1` artifact the core registry will read.

## Try the product locally

```sh
bun run examples/tara-factory/astroguru/demo-server.ts
# open http://127.0.0.1:8787 and submit the form
```

The demo server acts as the core: the browser posts the form, the server signs the call to
`createAppHandler`, the handler stores the profile through the storage capability and returns the reading
with `show`.

## In Tara Factory (once the Factory runtime is wired)

1. Create a project in **Tara Factory**, paste `app.ts` + `screen.tsx` + `data/signs.json`.
2. `builder_lint` / `builder_compile` → artifact with hash.
3. **Use it yourself** privately: consent to `identity` + `storage`, open the screen in Orbit, submit the form.
4. **Share** it: publish a version (`private` → `unlisted` → `public`), optionally priced.
5. Others find it, consent/install, and use it in Orbit, chat, CLI, SDK and MCP.
