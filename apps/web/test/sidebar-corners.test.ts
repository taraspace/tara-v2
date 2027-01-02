import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Settings, Appearance, Corners sets `--radius`. A radius written out as a number stays as it is under every choice.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const SIDEBAR = [
  ...["workspace-sidebar", "session-list", "command-box", "fold-heading", "fellow-list", "fellow-icon", "fellow-may-act"].map((name) => `../components/workspace/${name}.tsx`),
  "../components/teams/team-switcher.tsx",
  ...["sidebar", "dropdown-menu", "dialog", "button", "scroll-area", "avatar", "user-avatar", "input"].map((name) => `../../../packages/ui/src/ui/${name}.tsx`),
];

test("the sidebar and what it opens take their corners from the person's setting", () => {
  for (const file of SIDEBAR) {
    // `rounded-[min(var(--radius-md),10px)]` follows the setting; `rounded-[6px]` and Tailwind's bare `rounded` (0.25rem) do not.
    expect({ file, fixed: read(file).match(/rounded(-[a-z]{1,2})?-\[[\d.]+[^\]]*\]|(?<=[\s"`:])rounded(?=[\s"`])|borderRadius/g) }).toEqual({ file, fixed: null });
    // A circle is only for dots and the scrollbar.
    const circles = read(file).split("\n").filter((line) => line.includes("rounded-full") && !/size-(1|2)\b|Primitive\.Thumb/.test(line));
    expect({ file, circles }).toEqual({ file, circles: [] });
  }
});

test("app and fellow icons go sharp with the setting too", () => {
  const css = read("../app/globals.css");
  for (const shape of ["squircle", "square"]) expect(css).toMatch(new RegExp(`\\[data-orbit-shape="${shape}"\\] \\{ --orbit-radius: min\\(\\d+%, calc\\(var\\(--radius\\)`));
});
