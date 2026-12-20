import { describe, expect, test } from "bun:test";

import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE,
  PALETTE_OPTIONS,
  appearanceBootScript,
  accentVariables,
  foregroundFor,
  parseAppearance,
} from "@/lib/appearance";

describe("appearance", () => {
  test("stored values fall back to defaults when missing or unknown", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance({ accent: "nope", radius: "soft", font: "default" })).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance({ accent: "blue", palette: "ocean", radius: "round", font: "serif" })).toEqual({
      ...DEFAULT_APPEARANCE,
      accent: "blue",
      palette: "ocean",
      radius: "round",
      font: "serif",
    });
    expect(parseAppearance({ accent: "blue", palette: "nope", radius: "round", font: "serif" })).toEqual({
      ...DEFAULT_APPEARANCE,
      accent: "blue",
      radius: "round",
      font: "serif",
    });
  });

  test("dark text on light accents, white on dark ones", () => {
    expect(foregroundFor("#F0A272")).toBe("#2A140B");
    expect(foregroundFor("#3457D5")).toBe("#FFFFFF");
    expect(foregroundFor("oops")).toBe("#FFFFFF");
  });

  test("the default accent overrides nothing, a pick overrides the theme tokens", () => {
    expect(accentVariables("default")).toEqual({});
    const picked = accentVariables("blue");
    expect(picked["--accent"]).toBe("#3457D5");
    expect(picked["--accent-foreground"]).toBe(foregroundFor("#3457D5"));
    expect(picked["--ring"]).toBe("#3457D5");
  });

  test("every preset is a valid swatch the boot script can apply", () => {
    const script = appearanceBootScript();
    for (const preset of ACCENT_PRESETS) {
      expect(preset.swatch).toMatch(/^#[0-9a-f]{6}$/i);
      expect(script).toContain(preset.swatch);
    }
    for (const preset of PALETTE_OPTIONS) {
      expect(script).toContain(preset.id);
    }
    expect(script).toContain("tara:v2:appearance");
    expect(script).toContain("data-palette");
  });
});
