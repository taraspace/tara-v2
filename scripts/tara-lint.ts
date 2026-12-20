#!/usr/bin/env bun
/**
 * Tara lint for user-built Orbit apps.
 *
 *   bun run tara:lint <app-dir> [--out <artifact.json>] [--json]
 *
 * Reads `<app-dir>/app.ts` (default export from `defineApp`) or `<app-dir>/app.json`, validates the Orbit
 * app contract with `@tara/app-sdk`, scans the source for unsafe patterns, and prints the compiled artifact
 * summary (or writes the artifact for the core registry). The same checks run in CI and in the Builder.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { compileApp, parseArtifact, type AppArtifact, type AppDefinition } from "../packages/app-sdk/src/index";

const MAX_SOURCE_BYTES = 200_000;
const FORBIDDEN_IMPORT = /(?:from\s+|require\s*\(\s*|import\s*\(\s*)["'](?:node:)?(child_process|fs|fs\/promises|os|net|tls|dns|vm|worker_threads|http|https|http2|cluster|inspector)["']/g;
const FORBIDDEN_CODE: Array<[RegExp, string]> = [
  [/\beval\s*\(/, "eval() is not allowed"],
  [/\bnew\s+Function\s*\(/, "new Function() is not allowed"],
  [/\bprocess\.env\b/, "process.env is not allowed; use declared capabilities"],
  [/\bXMLHttpRequest\b|\bXMLHttpRequest\b|\bWebSocket\b/, "raw network clients are not allowed; use a declared capability"],
];
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/tara_(?:gw|sp)_[A-Za-z0-9]{8,}/, "a Tara key is in the source"],
  [/\bsk-[A-Za-z0-9_-]{16,}/, "an API key-like secret is in the source"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS key-like secret is in the source"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key is in the source"],
];

export type LintReport = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  artifact?: AppArtifact;
  files: string[];
};

function walk(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 4) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === ".git" || name.startsWith(".")) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, out, depth + 1);
    else if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(extname(name))) out.push(full);
  }
  return out;
}

/** Static security scan of every source file in the app folder. */
export function scanSource(dir: string): { errors: string[]; warnings: string[]; files: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const files = walk(dir);
  for (const file of files) {
    const rel = file.slice(dir.length + 1).replaceAll("\\", "/");
    const source = readFileSync(file, "utf8");
    if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) errors.push(`${rel}: source is larger than ${MAX_SOURCE_BYTES} bytes`);
    for (const match of source.matchAll(FORBIDDEN_IMPORT)) {
      errors.push(`${rel}: import of "${match[1]}" is not allowed; the hosted runtime has no filesystem, process or raw network`);
    }
    for (const [pattern, why] of FORBIDDEN_CODE) if (pattern.test(source)) errors.push(`${rel}: ${why}`);
    for (const [pattern, why] of SECRET_PATTERNS) if (pattern.test(source)) errors.push(`${rel}: ${why}`);
    if (/\bfetch\s*\(/.test(source)) warnings.push(`${rel}: raw fetch() found; prefer a declared core capability so billing and consent apply`);
  }
  return { errors, warnings, files };
}

/** Validates and compiles `<dir>/app.ts` or `<dir>/app.json`. Does not write anything. */
export async function lintAppDir(dir: string, options: { loadTs?: boolean } = {}): Promise<LintReport> {
  const root = resolve(dir);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!existsSync(root) || !statSync(root).isDirectory()) return { ok: false, errors: [`${dir} is not a directory`], warnings, files: [] };
  const scanned = scanSource(root);
  errors.push(...scanned.errors);
  warnings.push(...scanned.warnings);
  let artifact: AppArtifact | undefined;

  const tsPath = join(root, "app.ts");
  const jsonPath = join(root, "app.json");
  try {
    if (existsSync(tsPath)) {
      if (options.loadTs === false) throw new Error("app.ts is present but loading it is disabled");
      const imported = (await import(`${pathToFileURL(tsPath).href}?t=${Date.now()}`)) as { default?: unknown; app?: unknown };
      const definition = (imported.default ?? imported.app) as AppDefinition | undefined;
      if (!definition || typeof definition !== "object") throw new Error("app.ts must export default defineApp(...)");
      artifact = compileApp(definition);
    } else if (existsSync(jsonPath)) {
      const raw = JSON.parse(readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
      if (typeof raw.format === "string") artifact = parseArtifact(raw);
      else if (raw.manifest && Array.isArray(raw.actions)) artifact = compileApp(raw as unknown as AppDefinition);
      else if (Array.isArray(raw.actions)) {
        const { actions, ...manifest } = raw;
        artifact = compileApp({ manifest: manifest as AppDefinition["manifest"], actions: actions as AppDefinition["actions"] });
      } else throw new Error("app.json must be a compiled artifact or hold manifest fields and an actions array");
    } else {
      throw new Error("no app.ts or app.json found");
    }
  } catch (failure) {
    errors.push(failure instanceof Error ? failure.message : String(failure));
  }

  if (artifact) {
    const sensitive = artifact.capabilities.filter((capability) => capability === "wallet" || capability === "gateway" || capability === "core.actions");
    if (sensitive.length > 0 && !artifact.actions.some((action) => action.ask_first)) {
      errors.push(`capabilities ${sensitive.join(", ")} need at least one askFirst: true action`);
    }
    if (artifact.actions.length > 24) warnings.push(`app has ${artifact.actions.length} actions; consider merging overlapping ones so search_tools finds them`);
    if (artifact.manifest.description.length < 20) warnings.push("description is short; chat discovery searches it");
  }
  return { ok: errors.length === 0, errors, warnings, artifact, files: scanned.files.map((file) => file.slice(root.length + 1).replaceAll("\\", "/")) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dir = args.find((arg) => !arg.startsWith("--"));
  if (!dir) {
    console.error("usage: bun scripts/tara-lint.ts <app-dir> [--out <artifact.json>] [--json]");
    process.exit(2);
  }
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : undefined;
  const json = args.includes("--json");
  const report = await lintAppDir(dir);
  if (report.ok && out && report.artifact) {
    const target = isAbsolute(out) ? out : join(dir, out);
    writeFileSync(target, `${JSON.stringify(report.artifact, null, 2)}\n`, "utf8");
  }
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const warning of report.warnings) console.log(`warn  ${warning}`);
    for (const error of report.errors) console.log(`ERROR ${error}`);
    if (report.ok && report.artifact) {
      console.log(`tara lint: ${report.artifact.manifest.id} ok (${report.artifact.actions.length} actions, ${report.artifact.capabilities.length} capabilities, ${report.artifact.hash.slice(0, 19)}…)`);
      console.log(`  actions: ${report.artifact.actions.map((action) => action.name).join(", ")}`);
      if (out) console.log(`  artifact written to ${out}`);
    } else {
      console.log(`tara lint: FAIL (${report.errors.length} problem${report.errors.length === 1 ? "" : "s"})`);
    }
  }
  if (!report.ok) process.exit(1);
}
