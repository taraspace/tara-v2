import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { accentVariables, appearanceBootScript, BUDDY_NAME_MAX, buddyOf, DEFAULT_APPEARANCE, EXOTIC_PALETTES, foregroundFor, freshLook, PALETTE_OPTIONS, parseAppearance } from "@/lib/appearance";
import { ACTS } from "@/components/chat/buddy-drawing";
import { BUDDIES, FAMILY, LOOKS, newSeed, oneLook, SHAPE, validLook } from "@/lib/one-look";

type Rgb = number[];
const rgb = (value: string): Rgb => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16) / 255);
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** `top` laid over `under`, as a browser does it. */
const over = (top: Rgb, under: Rgb, amount: number) => top.map((v, i) => v * amount + under[i] * (1 - amount));

const css = readFileSync(new URL("../../../packages/ui/src/tokens.css", import.meta.url), "utf8");
const look = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const block = (selector: string) => Object.fromEntries([...(css.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "").matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
/** The page's own colours in a palette, laid over each other the way the stylesheet does. */
const page = (palette: string, theme: "light" | "dark") => ({ ...block(`.${theme}`), ...(palette === "mono" ? {} : { ...block(`html[data-palette].${theme}`), ...block(`html[data-palette="${palette}"].${theme}`) }) }) as Record<string, string>;
const glass = (surface: string) => Number(new RegExp(`data-chat-backdrop="one"\\]\\[data-chat-surface${surface}\\] \\{ --chat-glass: (\\d+)%`).exec(look)![1]) / 100;

test("text and buttons keep their contrast on every look, in every palette, light and dark", () => {
  const faint = Number(/data-slot="sidebar-wrapper"\] \{ background: var\(--one-backdrop\); --muted-foreground: color-mix\(in oklab, var\(--foreground\) (\d+)%/.exec(look)![1]) / 100;
  const looks = Array.from({ length: 1500 }, (_, i) => oneLook(Math.floor((i / 1500) * LOOKS) + i * 7919));
  const worst: Record<string, number> = {};
  const note = (what: string, value: number) => { worst[what] = Math.min(worst[what] ?? 99, value); };
  for (const palette of ["mono", ...PALETTE_OPTIONS.map((p) => p.id), ...EXOTIC_PALETTES.map((p) => p.id)]) for (const theme of ["light", "dark"] as const) {
    const own = page(palette, theme);
    const ink = rgb(own["--foreground"]);
    // Floating leaves Orbit with no glass at all in the dark; a light page always keeps some.
    const amounts = [glass(""), glass('="clear"'), ...(theme === "dark" ? [0] : [])];
    for (const base of new Set([own["--background"], own["--sidebar"]])) {
      const paper = rgb(base);
      const soft = over(ink, paper, faint);
      for (const one of looks) {
        const accent = rgb(one.accent[theme]);
        const shape = rgb(/color%3D%22(%23[0-9a-f]{6})/.exec(one.shapes)![1].replace("%23", "#"));
        for (const amount of amounts) for (const colour of one.colours) {
          const bare = over(paper, rgb(colour[theme]), amount);
          const shaped = over(shape, bare, SHAPE.most);
          for (const behind of [bare, shaped]) { note(`${theme} text`, contrast(ink, behind)); note(`${theme} faint text`, contrast(soft, behind)); note(`${theme} accent`, contrast(accent, behind)); }
        }
      }
    }
  }
  for (const one of looks) {
    for (const theme of ["light", "dark"] as const) note(`${theme} button words`, contrast(rgb(foregroundFor(one.accent[theme])), rgb(one.accent[theme])));
  }
  console.log(Object.entries(worst).map(([what, value]) => `${what} ${value.toFixed(2)}`).join(", "));
  // WCAG AA for anything read. The accent is held to it too: it colours words as well as buttons.
  for (const [what, value] of Object.entries(worst)) expect([what, value >= 4.5]).toEqual([what, true]);
}, 30_000);

test("a look is one family of colours, so the sidebar, the chat and Orbit match", () => {
  const hue = (value: string) => {
    const [r, g, b] = rgb(value).map(linear);
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
    return Math.atan2(0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) * 180 / Math.PI;
  };
  let widest = 0;
  for (let i = 0; i < 2000; i++) for (const theme of ["light", "dark"] as const) {
    const all = oneLook(Math.floor((i / 2000) * LOOKS)).colours.map((colour) => hue(colour[theme]));
    for (const a of all) for (const b of all) widest = Math.max(widest, Math.abs(((a - b + 540) % 360) - 180));
  }
  // Twice FAMILY, and a few degrees for rounding to #rrggbb.
  expect(widest).toBeLessThan(2 * FAMILY + 6);
});

test("the same number is always the same look, and presses do not repeat", () => {
  expect(oneLook(12345)).toEqual(oneLook(12345));
  const many = Array.from({ length: 2000 }, () => oneLook(newSeed()));
  expect(new Set(many.map((one) => one.backdrop + one.shapes)).size).toBe(2000);
});

test("a new look keeps the rest of what the person chose, and a broken one is dropped", () => {
  const fresh = freshLook({ ...DEFAULT_APPEARANCE, palette: "ocean", radius: "round" }, 7);
  expect(fresh).toMatchObject({ look: 7, backdrop: "one", accent: "one", surface: "glass", palette: "ocean", radius: "round" });
  expect(parseAppearance(JSON.parse(JSON.stringify(fresh)))).toEqual(fresh);
  expect(parseAppearance({ ...fresh, look: "url(evil)" })).toMatchObject({ look: null, backdrop: DEFAULT_APPEARANCE.backdrop, accent: DEFAULT_APPEARANCE.accent });
  expect([validLook(-1), validLook(1.5), validLook(LOOKS), validLook(0)]).toEqual([false, false, false, true]);
  expect(accentVariables("one", 7)["--accent"]).toContain(oneLook(7).accent.dark);
  expect(() => new Function(appearanceBootScript())).not.toThrow();
});

test("the buddy: comes with a one of a kind look, stays when chosen, and can be sent away", () => {
  const own = freshLook(DEFAULT_APPEARANCE, 12345);
  expect(buddyOf(DEFAULT_APPEARANCE)).toBeNull();
  expect(buddyOf(own)).toEqual(oneLook(12345).buddy);
  expect(buddyOf({ ...DEFAULT_APPEARANCE, buddy: "dino" })).toEqual({ kind: "dino", name: "Dino" });
  expect(buddyOf(freshLook({ ...own, buddy: "dino", buddyName: " Rex " }, 99))).toEqual({ kind: "dino", name: "Rex" });
  expect(buddyOf({ ...own, buddy: "off" })).toBeNull();
  // Kept across a reload; rubbish becomes the default.
  expect(parseAppearance({ buddy: "owl", buddyName: "Hoot", buddyThrows: "stars" })).toMatchObject({ buddy: "owl", buddyName: "Hoot", buddyThrows: "stars" });
  expect([parseAppearance({ buddyHidden: true }).buddyHidden, parseAppearance({ buddyHidden: "yes" }).buddyHidden]).toEqual([true, false]);
  expect(parseAppearance({ buddy: "dragon", buddyName: 7, buddyThrows: "bricks" })).toEqual(DEFAULT_APPEARANCE);
  expect(parseAppearance({ buddyName: "x".repeat(500) }).buddyName).toHaveLength(BUDDY_NAME_MAX);
});

test("no two buddies answer a poke the same way, and every move is drawn", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const acts = BUDDIES.map((kind) => ACTS[kind]);
  expect(new Set(acts.map((act) => act.move)).size).toBe(BUDDIES.length);
  expect(new Set(acts.map((act) => act.throws)).size).toBe(BUDDIES.length);
  for (const act of acts) expect(css).toContain(`@keyframes look-${act.move} {`);
});
