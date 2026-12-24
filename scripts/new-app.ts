#!/usr/bin/env bun
/**
 * Scaffold a new built-in Orbit app from `templates/orbit-app/` and wire it into the core and the web.
 *
 *   bun scripts/new-app.ts bookmarks --name "Bookmarks" --description "Save links and find them again." \
 *     --group more --icon Bookmark --keywords link,save,reading
 *
 * Options: --no-screen (core only, no Orbit screen), --no-migration (no starter SQL), --no-wire (write the
 * files only; print the wiring checklist), --root <dir> (default: this repo).
 *
 * The generated app implements `tara_app_kit::OrbitApp`, validates its manifest and actions, has contract
 * tests, a starter screen using AppBar + ScrollArea, and (unless disabled) a table with row level security.
 * `bun scripts/app-lint.ts --app <id>` verifies the wiring; `scripts/check-app.sh <id>` runs its tests.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const templateDir = resolve(repoRoot, "templates/orbit-app");

const GROUPS = ["everyday", "people", "cloud", "tara", "more"];
const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ICON = /^[A-Z][A-Za-z0-9]*$/;

const usage = `usage: bun scripts/new-app.ts <id> [options]
  --name <name>            Display name (default: Title Case of id)
  --description <text>     One line shown in Orbit and chat discovery
  --group <group>          ${GROUPS.join(" | ")} (default: more)
  --icon <LucideName>      PascalCase Lucide icon name (default: Sparkles)
  --keywords <a,b,c>       Comma-separated search words
  --no-screen              Core app only: no Orbit screen
  --no-migration           Do not write a starter migration
  --no-wire                Write files only; do not edit shared wiring files
  --root <dir>             Repo root to write into (default: this repo)`;

function fail(message: string): never {
  console.error(`new-app: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (!args[0] || args.includes("--help") || args.includes("-h")) {
  console.log(usage);
  process.exit(args[0] ? 0 : 1);
}
const id = args[0];
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const has = (name: string) => args.includes(name);

if (!KEBAB.test(id) || id.length < 2 || id.length > 40) fail(`id must be 2 to 40 lowercase letters, digits or single hyphens (got "${id}")`);
const words = id.split("-");
const pascal = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
const typeName = pascal.endsWith("App") ? pascal : `${pascal}App`;
const snakeId = id.replace(/-/g, "_");
const name = flag("--name") ?? words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
const description = flag("--description") ?? `${name} is a new Orbit app.`;
const group = flag("--group") ?? "more";
const icon = flag("--icon") ?? "Sparkles";
const screen = !has("--no-screen");
const migration = !has("--no-migration");
const wire = !has("--no-wire");
const root = resolve(flag("--root") ?? repoRoot);
const keywords = (flag("--keywords") ?? `${id},${words.join(",")}`)
  .split(",")
  .map((word) => word.trim())
  .filter(Boolean);

if (!name.trim() || name.length > 60) fail("name must be 1 to 60 characters");
if (!description.trim() || description.length > 240) fail("description must be 1 to 240 characters");
if (!GROUPS.includes(group)) fail(`group must be one of ${GROUPS.join(", ")}`);
if (!ICON.test(icon)) fail(`icon must be a PascalCase Lucide icon name (got "${icon}")`);
if (keywords.length === 0 || keywords.length > 20) fail("keywords must have 1 to 20 entries");

if (existsSync(join(root, `crates/${id}`))) fail(`crates/${id} already exists`);
if (existsSync(join(root, `apps/web/components/panel/${id}-app.tsx`))) fail(`apps/web/components/panel/${id}-app.tsx already exists`);
if (existsSync(join(root, "services/core/src/apps.rs")) && readFileSync(join(root, "services/core/src/apps.rs"), "utf8").includes(`app: "${id}"`)) {
  fail(`app "${id}" is already registered in services/core/src/apps.rs`);
}

const readTemplate = (rel: string) => readFileSync(join(templateDir, rel), "utf8");
const escapeRust = (text: string) => text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const escapeTs = (text: string) => text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

function tokens(text: string, displayName = name): string {
  return text
    .replaceAll("tara-example-app", `tara-${id}`)
    .replaceAll("tara_example_app", `tara_${snakeId}`)
    .replaceAll("ExampleApp", typeName)
    .replaceAll("example_list", `${snakeId}_list`)
    .replaceAll("example_save", `${snakeId}_save`)
    .replaceAll("example_item", `${snakeId}_item`)
    .replaceAll("Example", displayName)
    .replaceAll("example", id);
}

function write(rootPath: string, rel: string, content: string) {
  const full = join(rootPath, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

const manifest = {
  id,
  name,
  description,
  keywords,
  group,
  icon,
  needs_account: true,
  paid: false,
  keyless: false,
  screen,
};

const crateCargo = `[package]
name = "tara-${id}"
version.workspace = true
edition.workspace = true
publish.workspace = true

[dependencies]
serde.workspace = true
serde_json.workspace = true
tara-app-kit.workspace = true
uuid.workspace = true

[dev-dependencies]
tokio.workspace = true
`;

// --- Write the app's own files ---
write(root, `crates/${id}/Cargo.toml`, crateCargo);
write(root, `crates/${id}/app.json`, `${JSON.stringify(manifest, null, 2)}\n`);
write(root, `crates/${id}/src/lib.rs`, tokens(readTemplate("src/lib.rs")));
write(root, `crates/${id}/src/rules.rs`, tokens(readTemplate("src/rules.rs")));
write(root, `crates/${id}/tests/app.rs`, tokens(readTemplate("tests/app.rs")));
write(root, `crates/${id}/README.md`, tokens(readTemplate("README.md")));
if (screen) write(root, `apps/web/components/panel/${id}-app.tsx`, tokens(readTemplate("screen.tsx")));
if (migration) {
  const base = Date.now();
  let stamp = "";
  for (let bump = 0; ; bump += 1) {
    stamp = new Date(base + bump * 1000).toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    if (!existsSync(join(root, `crates/db/migrations/${stamp}_${id}.sql`))) break;
  }
  write(root, `crates/db/migrations/${stamp}_${id}.sql`, tokens(readTemplate("migration.sql")));
}

// --- Wire it into shared files (unless --no-wire) ---
function patch(rel: string, edits: Array<{ find: string; replace: string }>) {
  const full = join(root, rel);
  if (!existsSync(full)) fail(`cannot wire ${id}: ${rel} is missing`);
  let source = readFileSync(full, "utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  for (const edit of edits) {
    const find = edit.find.replace(/\n/g, eol);
    const replace = edit.replace.replace(/\n/g, eol);
    if (!source.includes(find)) fail(`cannot wire ${id}: marker not found in ${rel}: ${JSON.stringify(edit.find.slice(0, 80))}`);
    source = source.replace(find, replace);
  }
  writeFileSync(full, source, "utf8");
}

function insertBeforeClose(rel: string, startMarker: string, closeMarker: string, snippet: string) {
  const full = join(root, rel);
  const source = readFileSync(full, "utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const start = source.indexOf(startMarker);
  if (start < 0) fail(`cannot wire ${id}: marker not found in ${rel}: ${startMarker}`);
  const close = source.indexOf(closeMarker, start);
  if (close < 0) fail(`cannot wire ${id}: closing marker not found in ${rel}`);
  const line = snippet.replace(/\n/g, eol);
  writeFileSync(full, source.slice(0, close) + eol + line + source.slice(close), "utf8");
}

if (wire) {
  patch("Cargo.toml", [
    {
      find: `tara-app-kit = { path = "crates/app-kit" }`,
      replace: `tara-app-kit = { path = "crates/app-kit" }\ntara-${id} = { path = "crates/${id}" }`,
    },
  ]);
  patch("services/core/Cargo.toml", [
    {
      find: `tara-artifacts.workspace = true`,
      replace: `tara-app-kit.workspace = true\ntara-${id}.workspace = true\ntara-artifacts.workspace = true`,
    },
  ]);

  // apps.rs
  insertBeforeClose(
    "services/core/src/apps.rs",
    "const APPS: &[Manifest] = &[",
    "\n];",
    `    Manifest {
        app: "${id}",
        name: "${escapeRust(name)}",
        description: "${escapeRust(description)}",
        keywords: &[${keywords.map((word) => `"${escapeRust(word)}"`).join(", ")}],
    },`,
  );
  if (screen) {
    insertBeforeClose("services/core/src/apps.rs", "pub const SCREENS: &[&str] = &[", "\n];", `    "${id}",`);
  }
  insertBeforeClose("services/core/src/apps.rs", "pub(crate) enum Kind {", "\n}", `    ${typeName},`);
  patch("services/core/src/apps.rs", [
    {
      find: `use tara_auth::Auth;`,
      replace: `use tara_app_kit::OrbitApp;\nuse tara_${snakeId}::${typeName};\nuse tara_auth::Auth;`,
    },
    { find: `    pub live: Realtime,`, replace: `    pub ${snakeId}: ${typeName},\n    pub live: Realtime,` },
    {
      find: `            app if tara_platform::actions::APPS.contains(&app) =>`,
      replace: `            "${id}" => (Kind::${typeName}, actions!(services.${snakeId}.specs())),\n            app if tara_platform::actions::APPS.contains(&app) =>`,
    },
    {
      find: `            Kind::Platform => services.platform.run(headers, tool, arguments, once).await,`,
      replace: `            Kind::${typeName} => services.${snakeId}.run(user, tool, arguments, once).await.map_err(|message| tara_db::bad(&message)),\n            Kind::Platform => services.platform.run(headers, tool, arguments, once).await,`,
    },
    {
      find: `                "factory"\n            ]\n        );`,
      replace: `                "factory",\n                "${id}"\n            ]\n        );`,
    },
    ...(screen
      ? [
          {
            find: `        _ => return None,\n    };`,
            replace: `        "${snakeId}_save" => ("${id}", result["id"].as_str()),\n        _ => return None,\n    };`,
          },
        ]
      : []),
  ]);

  // chat_tools.rs
  patch("services/core/src/chat_tools.rs", [
    {
      find: `use tara_auth::{User, Via};`,
      replace: `use tara_app_kit::OrbitApp;\nuse tara_auth::{User, Via};`,
    },
    {
      find: `    /// For the person's API keys.\n    pub auth: tara_auth::Auth,`,
      replace: `    pub ${snakeId}: tara_${snakeId}::${typeName},\n    /// For the person's API keys.\n    pub auth: tara_auth::Auth,`,
    },
    {
      find: `            if self.secrets.specs().iter().any(|tool| tool.name == name) {`,
      replace: `            if self.${snakeId}.specs().iter().any(|tool| tool.name == name) {
                let result = self.${snakeId}.run(account, name, arguments, once).await;
                record(name, result.is_ok());
                return result;
            }
            if self.secrets.specs().iter().any(|tool| tool.name == name) {`,
    },
    {
      find: `            // Not repeatable: a search is paid for each time it runs.\n            .chain(self.gateway.search_provider().map(|_| ToolSpec {`,
      replace: `            .chain(self.${snakeId}.specs().into_iter().map(|tool| ToolSpec {
                name: tool.name.into(),
                description: tool.description.into(),
                input_schema: tool.input_schema,
                repeatable: !tool.ask_first,
                ask_first: tool.ask_first,
                area: "${id}".into(),
            }))
            // Not repeatable: a search is paid for each time it runs.
            .chain(self.gateway.search_provider().map(|_| ToolSpec {`,
    },
  ]);

  // main.rs
  patch("services/core/src/main.rs", [
    { find: `use tara_auth::{Auth, Jwt};`, replace: `use tara_${snakeId}::${typeName};\nuse tara_auth::{Auth, Jwt};` },
    {
      find: `    let notes = Notes::new(db.clone());`,
      replace: `    let notes = Notes::new(db.clone());\n    let ${snakeId} = ${typeName}::new();`,
    },
    { find: `            notes: notes.clone(),`, replace: `            notes: notes.clone(),\n            ${snakeId}: ${snakeId}.clone(),` },
    { find: `                notes,\n                fellows,`, replace: `                notes,\n                ${snakeId},\n                fellows,` },
  ]);

  // tests: construct the service and keep a refusal route in the shared refusal test
  patch("services/core/tests/apps.rs", [
    {
      find: `    apps::router(\n        app,`,
      replace: `    let ${snakeId} = tara_${snakeId}::${typeName}::new();\n    apps::router(\n        app,`,
    },
    { find: `            notes,\n            fellows,`, replace: `            notes,\n            ${snakeId},\n            fellows,` },
    {
      find: `        ("POST", "/v1/apps/notes/write"),`,
      replace: `        ("POST", "/v1/apps/notes/write"),\n        ("POST", "/v1/apps/${id}/list"),`,
    },
  ]);
  patch("services/core/tests/mcp.rs", [
    {
      find: `        notes: tara_notes::Notes::new(db.clone()),`,
      replace: `        notes: tara_notes::Notes::new(db.clone()),\n        ${snakeId}: tara_${snakeId}::${typeName}::new(),`,
    },
  ]);

  // web: apps.ts + orbit-app-view.tsx
  if (screen) {
    const appsPath = join(root, "apps/web/lib/orbit/apps.ts");
    let appsSrc = readFileSync(appsPath, "utf8");
    const eol = appsSrc.includes("\r\n") ? "\r\n" : "\n";
    // AppId union
    const unionStart = appsSrc.indexOf("export type AppId =");
    const unionEnd = unionStart < 0 ? -1 : appsSrc.indexOf(";", unionStart);
    if (unionStart < 0 || unionEnd < 0) fail("cannot wire web apps.ts: AppId union not found");
    appsSrc = `${appsSrc.slice(0, unionEnd)} | "${id}"${appsSrc.slice(unionEnd)}`;
    // Lucide icon import
    const importStart = appsSrc.indexOf("import {");
    const importEnd = importStart < 0 ? -1 : appsSrc.indexOf(`} from "lucide-react";`, importStart);
    if (importStart < 0 || importEnd < 0) fail("cannot wire web apps.ts: lucide import not found");
    const importBlock = appsSrc.slice(importStart, importEnd);
    if (!new RegExp(`\\b${icon}\\b`).test(importBlock)) {
      const nextBlock = `${importBlock.trimEnd()}, ${icon} `;
      appsSrc = `${appsSrc.slice(0, importStart)}${nextBlock}${appsSrc.slice(importEnd)}`;
    }
    // ORBIT_APPS entry
    const orbitStart = appsSrc.indexOf("export const ORBIT_APPS: Record<AppId, OrbitApp> = {");
    const orbitEnd = orbitStart < 0 ? -1 : appsSrc.indexOf(`${eol}};`, orbitStart);
    if (orbitStart < 0 || orbitEnd < 0) fail("cannot wire web apps.ts: ORBIT_APPS not found");
    const entry = `${eol}  "${id}": { name: "${escapeTs(name)}", note: "${escapeTs(description)}", icon: ${icon}, needsAccount: true, group: "${group}" },`;
    appsSrc = appsSrc.slice(0, orbitEnd) + entry + appsSrc.slice(orbitEnd);
    writeFileSync(appsPath, appsSrc, "utf8");

    patch("apps/web/components/panel/orbit-app-view.tsx", [
      {
        find: `const ActionsApp = lazyApp("actions", () => import("@/components/panel/actions-app").then((module) => module.ActionsApp));`,
        replace: `const ActionsApp = lazyApp("actions", () => import("@/components/panel/actions-app").then((module) => module.ActionsApp));\nconst ${typeName} = lazyApp("${id}", () => import("@/components/panel/${id}-app").then((module) => module.${typeName}));`,
      },
      {
        find: `        : ACTION_APPS.includes(app) ? <ActionsApp app={app} />`,
        replace: `        : app === "${id}" ? <${typeName} bar={bar} onText={onText} />\n        : ACTION_APPS.includes(app) ? <ActionsApp app={app} />`,
      },
    ]);
  }
}

console.log(`Created Orbit app "${id}"${wire ? " and wired it into the core and web" : " (files only)"}:`);
console.log(`  crates/${id}/ (manifest, actions, rules, contract tests${migration ? ", migration" : ""})`);
if (screen) console.log(`  apps/web/components/panel/${id}-app.tsx`);
if (!wire) console.log(`  not wired yet: run again without --no-wire or follow docs/building-an-orbit-app.md`);
console.log("");
console.log("Next:");
console.log(`  bun scripts/app-lint.ts --app ${id}`);
console.log(`  bash scripts/check-app.sh ${id}`);
console.log("  bun run lint && bun run typecheck && bun run test (before pushing)");
