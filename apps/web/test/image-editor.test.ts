import { describe, expect, test } from "bun:test";

import { designChanges, inRuns, knownOf, mergeShapes, newShape, type Shape } from "@/lib/images/design";
import { fileNameOf, HISTORY, History, pdfOf } from "@/lib/images/editor";

const canvas = (name: string) => ({ name }) as unknown as HTMLCanvasElement;
const shape = (id: string, patch: Partial<Shape> = {}) => newShape("rect", { id, ...patch });
const later = () => new Promise((done) => setTimeout(done, 0));

/** Packs a canvas into a blob that only this pair can read back. */
const history = (fail = false) => {
  const packed = new Map<Blob, HTMLCanvasElement>();
  return new History<string>(
    async (picture) => { await later(); if (fail) throw new Error("no memory"); const blob = new Blob(["x"]); packed.set(blob, picture); return blob; },
    async (blob) => { await later(); return packed.get(blob)!; },
  );
};

describe("undo and redo", () => {
  test("an undo right after an edit finds the step before it", async () => {
    const steps = history();
    const [a, b] = [canvas("a"), canvas("b")];
    steps.push(a, "");
    steps.push(b, "");
    expect(steps.canUndo).toBe(true);
    expect((await steps.move(-1))?.canvas).toBe(a);
    expect((await steps.move(1))?.canvas).toBe(b);
    expect(await steps.move(1)).toBeNull();
  });
  test("merged layers come back with the picture they were on", async () => {
    const steps = history();
    const a = canvas("a");
    steps.push(a, "none");
    steps.layer("shape");
    steps.push(canvas("merged"), "none");
    await later();
    expect(await steps.move(-1)).toEqual({ canvas: a, layers: "shape" });
    expect(await steps.move(-1)).toEqual({ canvas: null, layers: "none" });
  });
  test("a new edit drops what could be redone, and a slow undo does not land over it", async () => {
    const steps = history();
    steps.push(canvas("a"), "");
    steps.push(canvas("b"), "");
    await later();
    await later();
    const undo = steps.move(-1);
    steps.push(canvas("c"), "");
    expect(await undo).toBeNull();
    expect(steps.canRedo).toBe(false);
    expect(steps.steps).toBe(2);
  });
  test("old steps are dropped but still counted", () => {
    const steps = history();
    for (let i = 0; i < HISTORY + 5; i++) steps.push(canvas(String(i)), "");
    expect(steps.length).toBe(HISTORY);
    expect(steps.steps).toBe(HISTORY + 4);
  });
  test("a picture that cannot be packed is still there to undo to", async () => {
    const steps = history(true);
    const a = canvas("a");
    steps.push(a, "");
    steps.push(canvas("b"), "");
    await later();
    await later();
    expect((await steps.move(-1))?.canvas).toBe(a);
  });
});

describe("keeping a design in step", () => {
  const [a, b, c] = [shape("a"), shape("b", { x: 10 }), shape("c")];
  const there = knownOf([a, b]);
  /** Which shapes a run of operations touches, and how. */
  const said = (here: Shape[]) => designChanges(there, here).map((op) => [op.type, op.id ?? op.ids]);
  test("sends only what changed", () => {
    expect(said([a, b])).toEqual([]);
    expect(said([{ ...a }, b])).toEqual([]);
    expect(said([b])).toEqual([["delete", ["a"]]]);
    expect(said([a, b, c]).at(0)).toEqual(["put-shape", "c"]);
    expect(said([a, { ...b, fill: "#00ff00" }]).every(([, id]) => id === "b")).toBe(true);
    expect(said([a, { ...b, fill: "#00ff00" }]).length).toBeGreaterThan(0);
  });
  test("a new order is sent as an order, not as new shapes", () => {
    const types = said([b, a]).map(([type]) => type);
    expect(types.length).toBeGreaterThan(0);
    expect(types.every((type) => type === "order")).toBe(true);
  });
  test("two sides changing different things both keep their change", () => {
    const mine = [{ ...a, fill: "#00ff00" }, b, c];
    const theirs = [a, { ...b, x: 99 }, shape("tara")];
    const both = new Map(mergeShapes(there, mine, theirs).map((item) => [item.id, item]));
    expect([...both.keys()].sort()).toEqual(["a", "b", "c", "tara"]);
    expect(both.get("a")!.fill).toBe("#00ff00");
    expect(both.get("b")!.x).toBe(99);
  });
  test("one shape changed on both sides keeps both", () => {
    const [one] = mergeShapes(knownOf([a]), [{ ...a, x: 50 }], [{ ...a, fill: "#0000ff" }]);
    expect([one!.x, one!.fill]).toEqual([50, "#0000ff"]);
  });
  test("what was removed on either side stays removed", () => {
    expect(mergeShapes(there, [b], [a, b]).map((item) => item.id)).toEqual(["b"]);
    expect(mergeShapes(there, [a, b], [a]).map((item) => item.id)).toEqual(["a"]);
  });
  test("splits a large write by count and by bytes, keeping the order", () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ i }));
    const runs = inRuns(many);
    expect(runs.map((run) => run.length)).toEqual([180, 180, 40]);
    expect(runs.flat()).toEqual(many);
    expect(inRuns(["x".repeat(50_000), "y".repeat(50_000)]).length).toBe(2);
    expect(inRuns([])).toEqual([]);
  });
});

test("an exported file is named after the words, safely", () => {
  expect(fileNameOf("A red fox / in *snow*", "png")).toBe("A-red-fox-in-snow.png");
  expect(fileNameOf("မြန်မာ စာ", "jpg")).toBe("မြန်မာ-စာ.jpg");
  expect(fileNameOf("///", "png")).toBe("tara-picture.png");
});

test("a PDF's table points at its objects", async () => {
  const text = new TextDecoder("latin1").decode(await pdfOf(new Uint8Array([255, 216, 10, 255, 217]), 400, 200).arrayBuffer());
  const start = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(start, start + 4)).toBe("xref");
  [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].forEach(([, at], i) => expect(text.slice(Number(at)).startsWith(`${i + 1} 0 obj`)).toBe(true));
  expect(text).toContain("/MediaBox[0 0 300 150]");
});
