import { describe, expect, test } from "bun:test";

import { HERO } from "@/components/marketing/landing/forest/forest-demos";
import { openSource, partners, sampleQuestions } from "@/components/marketing/landing/platform-data";
import { EXOTIC_PALETTES, PALETTE_OPTIONS } from "@/lib/appearance";
import { BUDDIES } from "@/lib/one-look";
import { ORBIT_APPS } from "@/lib/orbit/apps";

describe("landing page data", () => {
  test("partners are unique and link out", () => {
    expect(new Set(partners.map((partner) => partner.key)).size).toBe(partners.length);
    for (const partner of partners) {
      expect(partner.href).toStartWith("https://");
      expect(partner.name && partner.logo).toBeTruthy();
    }
  });

  test("the open source facts and sample questions are whole", () => {
    expect(openSource).toHaveLength(4);
    for (const item of openSource) expect(item.title && item.body).toBeTruthy();
    expect(new Set(sampleQuestions.map((item) => item.question)).size).toBe(sampleQuestions.length);
  });

  test("the words on the page match what a workspace has", () => {
    expect(PALETTE_OPTIONS.length + EXOTIC_PALETTES.length + 1).toBe(16);
    expect(BUDDIES).toHaveLength(16);
  });

  test("every app on the vine is one Orbit has, and shows once", () => {
    const names = new Set(Object.keys(ORBIT_APPS));
    expect(new Set(HERO.map((app) => app.name)).size).toBe(HERO.length);
    for (const app of HERO) expect(names).toContain(app.id);
  });
});
