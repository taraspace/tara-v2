import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { lintAppDir } from "./tara-lint";

const sdk = pathToFileURL(join(import.meta.dir, "..", "packages", "app-sdk", "src", "index.ts")).href;

function tempApp(appTs: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tara-app-"));
  writeFileSync(join(dir, "app.ts"), appTs, "utf8");
  return dir;
}

describe("tara lint", () => {
  test("a clean app compiles and reports its native tool names", async () => {
    const dir = tempApp(`
      import { defineApp } from ${JSON.stringify(sdk)};
      export default defineApp({
        manifest: { id: "hello", name: "Hello", description: "Say hello to the person in a friendly way.", keywords: ["hello", "greet"], group: "more", icon: "Sparkles", capabilities: ["identity"] },
        actions: [{ action: "greet", description: "Say hello to the person.", inputSchema: { type: "object", properties: {} }, askFirst: false, run: () => ({ message: "hi" }) }],
      });
    `);
    try {
      const report = await lintAppDir(dir);
      expect(report.errors).toEqual([]);
      expect(report.artifact?.actions[0].name).toBe("hello_greet");
      expect(report.artifact?.hash).toMatch(/^sha256:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("unsafe imports, process.env and secrets are refused", async () => {
    const dir = tempApp(`
      import fs from "node:fs";
      const key = "tara_gw_abcdefghijklmnop";
      export const value = process.env.HOME;
      export default { manifest: { id: "x" }, actions: [] };
    `);
    try {
      const report = await lintAppDir(dir, { loadTs: false });
      const text = report.errors.join("\n");
      expect(text).toContain('import of "fs"');
      expect(text).toContain("process.env");
      expect(text).toContain("Tara key");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("sensitive capabilities need an ask-first action", async () => {
    const dir = tempApp(`
      import { defineApp } from ${JSON.stringify(sdk)};
      export default defineApp({
        manifest: { id: "spender", name: "Spender", description: "Spends the person's credit on things.", keywords: ["spend"], group: "more", icon: "Sparkles", capabilities: ["wallet"] },
        actions: [{ action: "spend", description: "Spend the person's credit now.", inputSchema: { type: "object", properties: {} }, askFirst: false, run: () => ({}) }],
      });
    `);
    try {
      const report = await lintAppDir(dir);
      expect(report.ok).toBe(false);
      expect(report.errors.join("\n")).toContain("askFirst: true");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
