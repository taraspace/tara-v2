import { describe, expect, test } from "bun:test";

import { parseCoreApps, parseWebApps, toolSpecAreas, validateManifest } from "./app-lint";

describe("Orbit app lint", () => {
  test("a valid manifest passes and bad fields are named", () => {
    const good = {
      id: "bookmarks",
      name: "Bookmarks",
      description: "Save links and find them again.",
      keywords: ["link", "save"],
      group: "more",
      icon: "Bookmark",
      needs_account: true,
    };
    expect(validateManifest(good)).toEqual([]);
    const bad = validateManifest({ ...good, id: "Bad_ID", group: "nowhere", icon: "bookmark", keywords: [], paid: true, keyless: true });
    expect(bad.join("\n")).toContain("id must be");
    expect(bad.join("\n")).toContain("group must be");
    expect(bad.join("\n")).toContain("icon must be");
    expect(bad.join("\n")).toContain("keywords must have");
    expect(bad.join("\n")).toContain("both paid and keyless");
  });

  test("core and web registries parse", () => {
    const core = parseCoreApps(
      'const APPS: &[Manifest] = &[\n    Manifest {\n        app: "notes",\n        name: "Notes",\n        description: "Your own notes",\n        keywords: &["note", "write"],\n    },\n];\npub const SCREENS: &[&str] = &[\n    "notes",\n];',
    );
    expect(core.ids).toEqual(["notes"]);
    expect(core.screens).toEqual(["notes"]);
    expect(core.manifests.get("notes")?.keywords).toEqual(["note", "write"]);

    const web = parseWebApps(
      'export type AppId = "notes" | "local-ai";\nexport const ACTION_APPS: readonly AppId[] = ["notes"];\nexport const ORBIT_APPS: Record<AppId, OrbitApp> = {\n  notes: { name: "Notes", note: "x", icon: X, needsAccount: false, group: "everyday" },\n  "local-ai": { name: "AI", note: "y", icon: Y, needsAccount: false, group: "more" },\n};',
    );
    expect(web.ids).toEqual(["notes", "local-ai"]);
    expect([...web.orbit].sort()).toEqual(["local-ai", "notes"]);
    expect(web.actionApps).toEqual(["notes"]);
  });

  test("ToolSpec literals need an area unless they inherit one", () => {
    const source = `fn a() -> ToolSpec { ToolSpec { name: "a", area: "notes".into() } }
fn b() -> ToolSpec { ToolSpec { name: "b", description: "no area" } }
fn c() -> ToolSpec { ToolSpec { repeatable: true, ..spec("c") } }
pub struct ToolSpec { pub name: String }`;
    const found = toolSpecAreas(source);
    expect(found.total).toBe(3);
    expect(found.missing).toHaveLength(1);
  });
});
