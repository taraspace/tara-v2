import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";

import type { PenStep } from "@/lib/images/client";
import { applySteps, changed, describeSteps, doneHere, lookSteps, NEUTRAL } from "@/lib/images/look";

type Values = { width: number; height: number; source: number[]; cases: { steps: PenStep[]; pixels: number[] }[] };
const values = JSON.parse(readFileSync(`${import.meta.dir}/../../../crates/pentool/tests/look-values.json`, "utf8")) as Values;

for (const { steps, pixels } of values.cases) {
  test(`the browser matches the engine: ${JSON.stringify(steps)}`, () => {
    expect(doneHere(steps)).toBe(true);
    const data = Uint8ClampedArray.from(values.source);
    applySteps({ data, width: values.width, height: values.height }, steps);
    let most = 0;
    data.forEach((v, i) => { most = Math.max(most, Math.abs(v - pixels[i]!)); });
    // The colour cube between its points, and rounding, are a hair off; more than this would be seen.
    expect(most).toBeLessThanOrEqual(5);
  });
}

test("sliders become steps, and a slider that is not moved says nothing", () => {
  expect(lookSteps(NEUTRAL)).toEqual([]);
  expect(changed(NEUTRAL)).toBe(false);
  expect(lookSteps({ ...NEUTRAL, exposure: 0.5, shadows: 25 }).map((step) => step.op)).toEqual(["exposure", "tone"]);
  expect(describeSteps([{ op: "exposure", stops: 0.5 }, { op: "tone", shadows: 25 }])).toBe("Exposure +0.5 · Shadows +25");
});
test("what the browser cannot do goes to the core", () => {
  expect(doneHere([{ op: "exposure", stops: 1 }, { op: "crop", x: 0, y: 0, width: 0.5, height: 1 }])).toBe(false);
});
