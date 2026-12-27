import { describe, expect, test } from "bun:test";

import { fontList, inBrand, type Kit } from "@/lib/images/assets";

const kit = (colors: string[]): Kit => ({ kit: "Acme", colors, fonts: [], notes: "", everyTime: true, assets: [] });

describe("a brand kept in Images", () => {
  test("its colours go with the words for a picture, and never past what a model takes", () => {
    expect(inBrand(" a cup ", kit([]))).toBe("a cup");
    expect(inBrand("a cup", kit(["#c8102e", "#ffffff"]))).toContain("#c8102e, #ffffff");
    expect(inBrand("x".repeat(2000), kit(["#c8102e"])).length).toBe(2000);
  });
  test("fonts are typed with commas", () => {
    expect(fontList("Inter, , Noto Sans,Inter")).toEqual(["Inter", "Noto Sans"]);
    expect(fontList("a,b,c,d,e,f,g")).toHaveLength(6);
  });
});
