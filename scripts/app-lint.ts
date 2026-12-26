#!/usr/bin/env bun
/**
 * Orbit app lint: the strict, executable rules of `docs/orbit-app-contributions.md`.
 *
 * It checks the app registries the core and the web both keep (APPS, SCREENS, `apps.ts`, the panel's screen
 * switch), every `crates/<id>/app.json` manifest, and that chat tools carry the `area` progressive tool loading
 * searches by. The same command runs for a contributor, in a sandbox and in CI:
 *
 *   bun scripts/app-lint.ts             # the whole repo
 *   bun scripts/app-lint.ts --app <id>  # one app and its wiring
 *   bun scripts/app-lint.ts --json      # machine-readable result
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const GROUPS = ["everyday", "people", "cloud", "tara", "more"] as const;
/** Core apps with no Orbit screen yet. A new app must have a screen (or set `"screen": false` with a reason). */
export const NO_SCREEN_APPS = ["people", "design", "tarafold", "factory"] as const;
/** Screens that live only in the web app and have no core actions app. */
export const WEB_ONLY_APPS = ["artifacts", "bag", "shop", "paint", "pictures", "settings", "noise", "connectors", "models", "editor", "local-ai", "images"] as const;

/** Orbit apps that exist only in a team. Session-only routes (`crates/teams`), so not core actions; drawn by `teams/team-app.tsx`. */
export const TEAM_ONLY_APPS = ["team-people", "team-credit"] as const;

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ICON = /^[A-Z][A-Za-z0-9]*$/;
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export type Manifest = {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  group: string;
  icon: string;
  needs_account?: boolean;
  paid?: boolean;
  keyless?: boolean;
  screen?: boolean;
};

export type LintResult = {
  errors: string[];
  warnings: string[];
  summary: { coreApps: number; screens: number; webApps: number; manifests: number; toolAreas: number };
};

type CoreApps = { ids: string[]; manifests: Map<string, { name: string; description: string; keywords: string[] }>; screens: string[] };
type WebApps = { ids: string[]; orbit: Set<string>; actionApps: string[] };

const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf8");
const exists = (root: string, rel: string) => existsSync(join(root, rel));

export function parseCoreApps(src: string): CoreApps {
  const apss: string[] = [];
  const manifests = new Map<string, { name: string; description: string; keywords: string[] }>();
  const start = src.indexOf("const APPS: &[Manifest] = &[");
  const end = start < 0 ? -1 : src.indexOf("\n];", start);
  if (start >= 0 && end > start) {
    const block = src.slice(start, end);
    const entry = /Manifest\s*\{\s*app:\s*"([^"]+)",\s*name:\s*"((?:[^"\\]|\\.)*)",\s*description:\s*"((?:[^"\\]|\\.)*)",\s*keywords:\s*&\[([\s\S]*?)\],\s*\}/g;
    for (const match of block.matchAll(entry)) {
      const [, app, name, description, keywordsBlock] = match;
      const keywords = [...keywordsBlock.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((item) => item[1]);
      apss.push(app);
      manifests.set(app, { name, description, keywords });
    }
  }
  const screens: string[] = [];
  const screensStart = src.indexOf("pub const SCREENS: &[&str] = &[");
  const screensEnd = screensStart < 0 ? -1 : src.indexOf("\n];", screensStart);
  if (screensStart >= 0 && screensEnd > screensStart) {
    const block = src.slice(screensStart, screensEnd);
    for (const match of block.matchAll(/"([^"]+)"/g)) screens.push(match[1]);
  }
  return { ids: apss, manifests, screens };
}

/** The names in a `pub const NAME: &[&str] = &[...]`, on one line or many. */
export function parseList(src: string, name: string): string[] {
  const list = new RegExp(`pub const ${name}: &\\[&str\\] = &\\[([\\s\\S]*?)\\];`).exec(src)?.[1] ?? "";
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

export function parseWebApps(src: string): WebApps {
  const ids: string[] = [];
  const unionStart = src.indexOf("export type AppId =");
  const unionEnd = unionStart < 0 ? -1 : src.indexOf(";", unionStart);
  if (unionStart >= 0 && unionEnd > unionStart) {
    for (const match of src.slice(unionStart, unionEnd).matchAll(/"([^"]+)"/g)) ids.push(match[1]);
  }
  const orbit = new Set<string>();
  const orbitStart = src.indexOf("export const ORBIT_APPS: Record<AppId, OrbitApp> = {");
  const orbitEnd = orbitStart < 0 ? -1 : src.indexOf("\n};", orbitStart);
  if (orbitStart >= 0 && orbitEnd > orbitStart) {
    const block = src.slice(orbitStart, orbitEnd);
    const entry = /(?:"([a-z0-9-]+)"|([a-z][a-z0-9-]*)):\s*\{\s*name:/g;
    for (const match of block.matchAll(entry)) orbit.add(match[1] ?? match[2]);
  }
  const actionApps: string[] = [];
  const actionStart = src.indexOf("export const ACTION_APPS: readonly AppId[] = [");
  const actionEnd = actionStart < 0 ? -1 : src.indexOf("];", actionStart);
  if (actionStart >= 0 && actionEnd > actionStart) {
    for (const match of src.slice(actionStart, actionEnd).matchAll(/"([^"]+)"/g)) actionApps.push(match[1]);
  }
  return { ids, orbit, actionApps };
}

export function validateManifest(value: unknown): string[] {
  const problems: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["app.json must be a JSON object"];
  const manifest = value as Record<string, unknown>;
  const known = new Set(["id", "name", "description", "keywords", "group", "icon", "needs_account", "paid", "keyless", "screen"]);
  for (const key of Object.keys(manifest)) if (!known.has(key)) problems.push(`unknown field "${key}"`);
  const id = manifest.id;
  if (typeof id !== "string" || id.length < 2 || id.length > 40 || !KEBAB.test(id)) {
    problems.push("id must be 2 to 40 lowercase letters, digits or single hyphens");
  }
  if (typeof manifest.name !== "string" || !manifest.name.trim() || manifest.name.length > 60) problems.push("name must be 1 to 60 characters");
  if (typeof manifest.description !== "string" || !manifest.description.trim() || manifest.description.length > 240) problems.push("description must be 1 to 240 characters");
  if (!Array.isArray(manifest.keywords) || manifest.keywords.length < 1 || manifest.keywords.length > 20) {
    problems.push("keywords must have 1 to 20 entries");
  } else {
    const seen = new Set<string>();
    for (const keyword of manifest.keywords) {
      if (typeof keyword !== "string" || !keyword.trim() || keyword.trim() !== keyword || keyword.length > 40) {
        problems.push(`keyword ${JSON.stringify(keyword)} must be 1 to 40 trimmed characters`);
      } else if (seen.has(keyword.toLowerCase())) {
        problems.push(`keyword "${keyword}" is repeated`);
      } else {
        seen.add(keyword.toLowerCase());
      }
    }
  }
  if (typeof manifest.group !== "string" || !(GROUPS as readonly string[]).includes(manifest.group)) problems.push(`group must be one of ${GROUPS.join(", ")}`);
  if (typeof manifest.icon !== "string" || !ICON.test(manifest.icon)) problems.push("icon must be a PascalCase Lucide icon name");
  for (const flag of ["needs_account", "paid", "keyless", "screen"]) {
    if (manifest[flag] !== undefined && typeof manifest[flag] !== "boolean") problems.push(`${flag} must be true or false`);
  }
  if (manifest.paid === true && manifest.keyless === true) problems.push("an app cannot be both paid and keyless");
  return problems;
}

const snake = (id: string) => id.replace(/-/g, "_");
const pascal = (id: string) => id.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
const typeName = (id: string) => {
  const name = pascal(id);
  return name.endsWith("App") ? name : `${name}App`;
};

/** Finds `ToolSpec { ... }` literals and whether each has a non-empty `area`. */
export function toolSpecAreas(src: string): { total: number; missing: number[] } {
  const missing: number[] = [];
  let total = 0;
  let from = 0;
  while (true) {
    const start = src.indexOf("ToolSpec {", from);
    if (start < 0) break;
    // Ignore the struct definition itself (`pub struct ToolSpec {`).
    if (src.slice(Math.max(0, start - 12), start).includes("struct ")) {
      from = start + 1;
      continue;
    }
    total += 1;
    let depth = 0;
    let end = start + "ToolSpec {".length;
    for (; end < src.length; end += 1) {
      const ch = src[end];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    const block = src.slice(start, end + 1);
    const line = src.slice(0, start).split("\n").length;
    // `ToolSpec { ..spec(...) }` inherits `area` from the base spec; dynamic areas (registry apps) are allowed.
    if (!/area:\s*[^,\n}]+/.test(block) && !/\.\./.test(block)) missing.push(line);
    from = end + 1;
  }
  return { total, missing };
}

export function lint(options: { app?: string; root?: string } = {}): LintResult {
  const root = options.root ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const errors: string[] = [];
  const warnings: string[] = [];
  const summary = { coreApps: 0, screens: 0, webApps: 0, manifests: 0, toolAreas: 0 };

  const coreSrc = read(root, "services/core/src/apps.rs");
  const core = parseCoreApps(coreSrc);
  const webSrc = read(root, "apps/web/lib/orbit/apps.ts");
  const web = parseWebApps(webSrc);
  const panelSrc = read(root, "apps/web/components/panel/orbit-app-view.tsx");
  const teamSrc = existsSync(join(root, "apps/web/components/teams/team-app.tsx")) ? read(root, "apps/web/components/teams/team-app.tsx") : "";
  const chatToolsSrc = read(root, "services/core/src/chat_tools.rs");
  summary.coreApps = core.ids.length;
  summary.screens = core.screens.length;
  summary.webApps = web.ids.length;

  const only = options.app;
  const report = (message: string) => errors.push(only ? `[${only}] ${message}` : message);
  const warn = (message: string) => warnings.push(only ? `[${only}] ${message}` : message);

  // --- Core registry ---
  const duplicate = (items: string[]) => items.filter((item, index) => items.indexOf(item) !== index);
  for (const id of new Set(duplicate(core.ids))) report(`apps.rs: APPS has "${id}" twice`);
  for (const id of new Set(duplicate(core.screens))) report(`apps.rs: SCREENS has "${id}" twice`);
  for (const id of new Set(duplicate(web.ids))) report(`apps.ts: AppId has "${id}" twice`);
  for (const id of core.ids) {
    if (!KEBAB.test(id) || id.length > 40) report(`apps.rs: app id "${id}" must be kebab-case, up to 40 characters`);
    const manifest = core.manifests.get(id);
    if (!manifest || !manifest.name.trim() || !manifest.description.trim() || manifest.keywords.length === 0) {
      report(`apps.rs: app "${id}" needs a name, description and at least one keyword`);
    }
  }
  // --- What may need the person: every app says, and goes through the buddy (docs/areas/buddy.md) ---
  const needs = parseList(coreSrc, "NEEDS_THE_PERSON");
  const nobody = parseList(coreSrc, "NEEDS_NOBODY");
  const sources = exists(root, "crates/buddy/src/lib.rs") ? parseList(read(root, "crates/buddy/src/lib.rs"), "SOURCES") : [];
  for (const id of core.ids) {
    if (needs.includes(id) === nobody.includes(id)) report(`apps.rs: app "${id}" must be in NEEDS_THE_PERSON or in NEEDS_NOBODY, and not both`);
  }
  for (const id of new Set([...needs, ...nobody])) if (!core.ids.includes(id)) report(`apps.rs: "${id}" is said to need the person or nobody, but is not in APPS`);
  for (const id of needs) if (!sources.includes(id)) report(`crates/buddy: app "${id}" may need the person but is not in SOURCES`);
  // Tara's own questions are the one source that is not an app.
  for (const id of sources) if (id !== "chat" && !needs.includes(id)) report(`apps.rs: "${id}" is a buddy source but not in NEEDS_THE_PERSON`);

  const noScreen = new Set<string>(NO_SCREEN_APPS);
  for (const id of core.ids) {
    if (!core.screens.includes(id) && !noScreen.has(id)) {
      report(`apps.rs: app "${id}" has no SCREENS entry; add a screen or add it to the documented no-screen list`);
    }
  }
  const orbitRoutes = exists(root, "apps/web/app/(workspace)/(orbit)")
    ? readdirSync(join(root, "apps/web/app/(workspace)/(orbit)")).filter((name) => statSync(join(root, "apps/web/app/(workspace)/(orbit)", name)).isDirectory())
    : [];
  const hasScreen = (id: string) => web.orbit.has(id) || orbitRoutes.includes(id);
  for (const id of core.screens) {
    if (core.ids.includes(id) && !hasScreen(id)) {
      report(`SCREENS lists "${id}" but the web has no Orbit app or route for it (apps.ts / app/(workspace)/(orbit)/${id})`);
    }
  }
  const webOnly = new Set<string>([...WEB_ONLY_APPS, ...TEAM_ONLY_APPS]);
  for (const id of web.ids) {
    if (!core.ids.includes(id) && !webOnly.has(id)) {
      report(`apps.ts: "${id}" is not in the core APPS manifest and not in the documented web-only list`);
    }
    const dispatched = new RegExp(`app === "${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test((TEAM_ONLY_APPS as readonly string[]).includes(id) ? teamSrc : panelSrc) || web.actionApps.includes(id) || id === "artifacts";
    if (!dispatched) report(`orbit-app-view.tsx: app "${id}" has no screen branch, ActionsApp entry or fallback`);
  }
  for (const id of web.ids) {
    if (!web.orbit.has(id)) report(`apps.ts: "${id}" is in AppId but not in ORBIT_APPS`);
  }
  for (const id of web.orbit) {
    if (!web.ids.includes(id)) report(`apps.ts: "${id}" is in ORBIT_APPS but not in AppId`);
  }

  // --- Chat tool areas (progressive tool loading) ---
  const areas = toolSpecAreas(chatToolsSrc);
  summary.toolAreas = areas.total;
  for (const line of areas.missing) report(`chat_tools.rs:${line}: ToolSpec has no non-empty area (tool discovery searches it)`);

  // --- App manifests under crates/<id>/app.json ---
  const crateDir = join(root, "crates");
  const manifests: Array<{ id: string; manifest: Manifest; folder: string }> = [];
  if (existsSync(crateDir)) {
    for (const folder of readdirSync(crateDir)) {
      const file = join(crateDir, folder, "app.json");
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      let value: unknown;
      try {
        value = JSON.parse(readFileSync(file, "utf8"));
      } catch (failure) {
        report(`crates/${folder}/app.json: not valid JSON (${failure instanceof Error ? failure.message : failure})`);
        continue;
      }
      const manifest = value as Manifest;
      for (const problem of validateManifest(value)) report(`crates/${folder}/app.json: ${problem}`);
      if (typeof manifest.id === "string" && manifest.id !== folder) {
        report(`crates/${folder}/app.json: id "${manifest.id}" must match its crate folder "${folder}"`);
      }
      manifests.push({ id: String(manifest.id ?? folder), manifest, folder });
    }
  }
  summary.manifests = manifests.length;

  for (const { id, manifest, folder } of manifests) {
    if (only && id !== only) continue;
    if (!core.ids.includes(id)) report(`crates/${folder}: app "${id}" is not in apps.rs APPS`);
    if (manifest.screen !== false) {
      if (!core.screens.includes(id)) report(`crates/${folder}: app "${id}" has screen true but is not in apps.rs SCREENS`);
      if (!web.orbit.has(id) || !web.ids.includes(id)) report(`apps.ts: app "${id}" is missing from AppId / ORBIT_APPS`);
      if (!panelSrc.includes(`app === "${id}"`)) report(`orbit-app-view.tsx: no screen branch for app "${id}"`);
      const screenFile = `apps/web/components/panel/${id}-app.tsx`;
      if (!exists(root, screenFile)) {
        report(`${screenFile}: missing screen for app "${id}"`);
      } else {
        const screen = read(root, screenFile);
        if (!screen.includes("AppBar")) report(`${screenFile}: screen must use AppBar (docs/orbit.md, Screens on every size)`);
        if (!screen.includes("ScrollArea")) report(`${screenFile}: screen must scroll with ScrollArea`);
      }
    }
    // The crate itself and its contract tests.
    if (!exists(root, `crates/${folder}/Cargo.toml`)) report(`crates/${folder}/Cargo.toml: missing`);
    else if (!read(root, `crates/${folder}/Cargo.toml`).includes(`name = "tara-${id}"`)) report(`crates/${folder}/Cargo.toml: package name must be "tara-${id}"`);
    if (!exists(root, `crates/${folder}/src/lib.rs`)) report(`crates/${folder}/src/lib.rs: missing`);
    else if (!read(root, `crates/${folder}/src/lib.rs`).includes("OrbitApp")) report(`crates/${folder}/src/lib.rs: must implement OrbitApp`);
    if (!exists(root, `crates/${folder}/tests`)) report(`crates/${folder}/tests: add contract tests for app "${id}"`);
    // Core wiring.
    const snakeId = snake(id);
    const type = typeName(id);
    if (!coreSrc.includes(`"${id}" => (Kind::`)) report(`apps.rs: "${id}" is not wired into actions()`);
    if (!coreSrc.includes(`services.${snakeId}.run(`)) report(`apps.rs: "${id}" is not wired into perform()`);
    if (!coreSrc.includes(`pub ${snakeId}: ${type}`)) report(`apps.rs: Services has no field "${snakeId}: ${type}"`);
    if (!chatToolsSrc.includes(`area: "${id}"`)) report(`chat_tools.rs: app "${id}" is not wired into ChatTools::list() with area "${id}"`);
    if (!chatToolsSrc.includes(`self.${snakeId}.specs()`)) report(`chat_tools.rs: app "${id}" is not dispatched in ChatTools`);
    // Migration: if a migration for the app exists, it must enable row level security.
    const migrations = exists(root, "crates/db/migrations")
      ? readdirSync(join(root, "crates/db/migrations")).filter((name) => name.endsWith(`_${id}.sql`) || name.includes(`_${snakeId}.sql`))
      : [];
    for (const migration of migrations) {
      const sql = read(root, `crates/db/migrations/${migration}`);
      if (/CREATE TABLE/i.test(sql) && !/ENABLE ROW LEVEL SECURITY/i.test(sql)) {
        report(`crates/db/migrations/${migration}: a table without ENABLE ROW LEVEL SECURITY`);
      }
      if (!/^[0-9]{14}_/.test(migration)) warn(`crates/db/migrations/${migration}: new migrations should use a 14-digit timestamp name`);
    }
  }
  if (only && !manifests.some((entry) => entry.id === only)) {
    if (!core.ids.includes(only) && !web.ids.includes(only)) report(`no app "${only}" in apps.rs, apps.ts or crates/*/app.json`);
    else warn(`no crates/${only}/app.json manifest yet; add one so app-lint checks the app's contract`);
  }

  // Warnings for the known chat-tool drift (the crate has specs but ChatTools does not offer them).
  const unwired = ["brain", "audit", "deployments", "live", "distributor", "tarafold"];
  for (const id of unwired) {
    if (!only && core.ids.includes(id) && !chatToolsSrc.includes(`area: "${id}"`)) {
      warn(`chat_tools.rs: "${id}" has tools in its crate but is not wired into ChatTools (see docs/engineering-progressive-tool-loading.md)`);
    }
  }

  return { errors, warnings, summary };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const appIndex = args.indexOf("--app");
  const app = appIndex >= 0 ? args[appIndex + 1] : undefined;
  const json = args.includes("--json");
  const result = lint({ app });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`orbit app lint: ${result.summary.coreApps} core apps, ${result.summary.screens} screens, ${result.summary.webApps} web apps, ${result.summary.manifests} app manifests, ${result.summary.toolAreas} ToolSpec areas`);
    for (const warning of result.warnings) console.log(`warn  ${warning}`);
    for (const error of result.errors) console.log(`ERROR ${error}`);
    console.log(result.errors.length === 0 ? `ok: ${app ? `app "${app}"` : "all checks"} passed` : `FAIL: ${result.errors.length} problem(s)`);
  }
  if (result.errors.length > 0) process.exit(1);
}
