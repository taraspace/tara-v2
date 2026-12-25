import { describe, expect, test } from "bun:test";

import { DEFAULT_PREFS, parsePrefs } from "@/lib/orbit/prefs";
import { orbitBootScript } from "@/lib/orbit/boot";

describe("Orbit looks", () => {
  test("nothing saved, or rubbish, gives the defaults", () => {
    for (const saved of [null, "", "nonsense", "null", "7", "{}"]) expect(parsePrefs(saved)).toEqual(DEFAULT_PREFS);
  });

  test("keeps known choices and drops unknown ones", () => {
    expect(parsePrefs(JSON.stringify({ wallpaper: "ocean", icons: "plain", shape: "hexagon" }))).toEqual({ ...DEFAULT_PREFS, wallpaper: "ocean", icons: "plain" });
  });

  test("the Dock keeps known apps once each, and an empty Dock stays empty", () => {
    expect(parsePrefs(JSON.stringify({ dock: ["notes", "nope", "notes", "servers"] })).dock).toEqual(["notes", "servers"]);
    expect(parsePrefs(JSON.stringify({ dock: [] })).dock).toEqual([]);
    expect(parsePrefs(JSON.stringify({ dock: "notes" })).dock).toEqual(DEFAULT_PREFS.dock);
  });

  test("a photo is only ever one held here", () => {
    expect(parsePrefs(JSON.stringify({ wallpaper: "photo", photo: "https://example.com/a.jpg" }))).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ wallpaper: "photo", photo: "data:image/jpeg;base64,AA==" })).wallpaper).toBe("photo");
  });

  test("the rail defaults to horizontal tabs, and unknown values fall back to tabs", () => {
    expect(DEFAULT_PREFS.railLayout).toBe("tabs");
    expect(parsePrefs(JSON.stringify({ railLayout: "rail" })).railLayout).toBe("rail");
    expect(parsePrefs(JSON.stringify({ railLayout: "grid" })).railLayout).toBe("tabs");
  });

  test("home starts search-first, and the For you layout stays available", () => {
    expect(DEFAULT_PREFS.homeLayout).toBe("search");
    expect(parsePrefs(JSON.stringify({ homeLayout: "for-you" })).homeLayout).toBe("for-you");
    expect(parsePrefs(JSON.stringify({ homeLayout: "wall" })).homeLayout).toBe("search");
  });

  test("tabs default to the bottom, and unknown values fall back to bottom", () => {
    expect(DEFAULT_PREFS.tabPosition).toBe("bottom");
    expect(parsePrefs(JSON.stringify({ tabPosition: "top" })).tabPosition).toBe("top");
    expect(parsePrefs(JSON.stringify({ tabPosition: "side" })).tabPosition).toBe("bottom");
  });

  test("icons start black and white, and someone who chose colour keeps it", () => {
    expect(DEFAULT_PREFS.icons).toBe("plain");
    expect(parsePrefs(JSON.stringify({ icons: "colour" })).icons).toBe("colour");
  });

  test("the fun icon styles and accents are kept", () => {
    expect(parsePrefs(JSON.stringify({ icons: "holo", accent: "aqua" }))).toMatchObject({ icons: "holo", accent: "aqua" });
    expect(parsePrefs(JSON.stringify({ icons: "sticker", accent: "lime" }))).toMatchObject({ icons: "sticker", accent: "lime" });
  });
});

describe("holding Orbit's place before the page is ready", () => {
  const run = (saved: Record<string, string>) => {
    const seen: Record<string, string> = {};
    const document = { documentElement: { setAttribute: (name: string, value: string) => { seen[name] = value; }, style: { setProperty: (name: string, value: string) => { seen[name] = value; } } } };
    new Function("localStorage", "document", orbitBootScript())({ getItem: (key: string) => saved[key] ?? null }, document);
    return seen;
  };

  test("follows what was left: open or shut, its side and width", () => {
    expect(run({})).toEqual({ "data-orbit-side": "right", "data-orbit-boot": "right" });
    expect(run({ "tara:v2:panel": "shut" })).toEqual({ "data-orbit-side": "right" });
    expect(run({ "tara:v2:panel-layout": JSON.stringify({ side: "left", width: 60 }) })).toEqual({ "data-orbit-side": "left", "data-orbit-boot": "left", "--orbit-boot-w": "60%" });
    expect(run({ "tara:v2:panel-layout": "nonsense" })).toEqual({ "data-orbit-side": "right", "data-orbit-boot": "right" });
  });
});
