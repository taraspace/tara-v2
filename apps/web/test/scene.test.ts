import { describe, expect, test } from "bun:test";

import { DEFAULT_APPEARANCE, SCENES, appearanceBootScript, applyAppearance, freshLook, parseAppearance, surprise, type Appearance } from "@/lib/appearance";

const css = await Bun.file(new URL("../app/scene.css", import.meta.url)).text();
/** The brightest and darkest patch of each picture, measured from the files. The chat lies over it unblurred. */
const PATCHES = { morning: [[255, 245, 187], [15, 21, 1]], autumn: [[248, 239, 227], [28, 11, 8]], rain: [[191, 214, 207], [12, 26, 21]], night: [[251, 251, 250], [1, 0, 5]] };

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const over = (top: number[], amount: number, below: number[]) => below.map((value, index) => value * (1 - amount) + top[index] * amount);
const light = (colour: number[]) => colour.map((value) => value / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a: number[], b: number[]) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };

describe("the forest look", () => {
  for (const { id } of SCENES) {
    const wood = Object.fromEntries([...css.matchAll(new RegExp(`html\\[data-scene="${id}"\\] \\{([^}]+)\\}`, "g"))][0][1].matchAll(/--wood-(\w+): (#\w{6})/g).map(([, name, value]) => [name, rgb(value)]));
    for (const [theme, page, texts] of [["dark", "soil", ["text", "soft", "accent"]], ["light", "page", ["ink", "faint", "deep"]]] as const) {
      test(`${id}, ${theme}: words can be read over every part of the picture`, () => {
        const block = css.match(theme === "dark" ? /\[data-scene\]\.dark \{([^}]+)\}/ : /\[data-scene\]:not\(\.dark\) \{([^}]+)\}/)![1];
        const glass = Number(block.match(/--chat-glass: (\d+)%/)![1]) / 100;
        const layer = (name: string) => { const [r, g, b, a] = block.match(new RegExp(`--scene-${name}: rgb\\(([\\d.]+) ([\\d.]+) ([\\d.]+) / ([\\d.]+)\\)`))!.slice(1).map(Number); return { colour: [r, g, b], amount: a }; };
        const sun = layer("sun");
        for (const patch of PATCHES[id]) {
          const pane = over(wood[page], glass, patch);
          for (const ground of [pane, over(sun.colour, sun.amount, pane)]) for (const text of texts) expect(contrast(wood[text], ground)).toBeGreaterThanOrEqual(4.5);
          // Orbit's bar: its own glass over the pane, with the light pooled on it.
          const glow = css.match(new RegExp(`data-scene="${id}"\\] \\{ --wood-glow: (\\d+) (\\d+) (\\d+)`))!.slice(1).map(Number);
          const pool = Number(block.match(/--scene-pool: ([\d.]+)/)![1]);
          const bar = over(wood[theme === "dark" ? "glass" : "page"], 0.86, pane);
          for (const ground of [bar, over(glow, pool, bar)]) for (const text of texts.slice(0, 2)) expect(contrast(wood[text], ground)).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }

  const root = () => {
    const kept = new Map<string, string>();
    return { kept, element: { style: { setProperty() {}, removeProperty() {} }, setAttribute: (name: string, value: string) => void kept.set(name, value), removeAttribute: (name: string) => void kept.delete(name) } as unknown as HTMLElement };
  };

  test("it is off until chosen, and off gives back the person's own look", () => {
    expect(DEFAULT_APPEARANCE.scene).toBe("off");
    expect(parseAppearance({ scene: "jungle" }).scene).toBe("off");
    const own: Appearance = { ...DEFAULT_APPEARANCE, palette: "ocean", surface: "clear", backdrop: "dusk", layout: "flat" };
    const { kept, element } = root();
    applyAppearance(own, element);
    const before = new Map(kept);
    applyAppearance(parseAppearance({ ...own, scene: "night" }), element);
    expect(kept.get("data-scene")).toBe("night");
    expect(kept.get("data-chat-surface")).toBe("glass");
    expect(kept.get("data-chat-layout")).toBe("flat");
    applyAppearance({ ...own, layout: "floating", scene: "night" }, element);
    expect(kept.get("data-chat-layout")).toBe("floating");
    applyAppearance({ ...own, scene: "off" }, element);
    expect(kept).toEqual(before);
  });

  test("a new look takes its place", () => {
    const on: Appearance = { ...DEFAULT_APPEARANCE, scene: "rain" };
    expect(freshLook(on, 5).scene).toBe("off");
    expect(surprise(on).scene).toBe("off");
  });

  test("it is there before the first paint", () => {
    const { kept, element } = root();
    const run = new Function("localStorage", "document", appearanceBootScript());
    run({ getItem: () => JSON.stringify({ ...DEFAULT_APPEARANCE, scene: "autumn", surface: "solid", layout: "floating" }) }, { documentElement: element });
    expect(kept.get("data-scene")).toBe("autumn");
    expect(kept.get("data-chat-surface")).toBe("glass");
    expect(kept.get("data-chat-layout")).toBe("floating");
  });
});
