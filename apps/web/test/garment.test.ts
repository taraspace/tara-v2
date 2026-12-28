import { describe, expect, test } from "bun:test";

import { describe as report, drawPattern, makeBody, outline, readOutfit, readPaper, readSpec, toDrawing, toDxf, toPdf, toSvg } from "../../../scripts/e2b/garment.mjs";
import { DRAPES, SpecError, sizes } from "../../../scripts/e2b/tailor.mjs";
import { modelPage } from "@/lib/spaces/model-page";

const BODY = { height: 170, bust: 92, waist: 74, hip: 98, shoulder: 39 };
const pages = (paper: string, spec = readSpec({ garment: "dress", body: BODY })) => toPdf(drawPattern(spec), spec, readPaper(paper)) as { file: string; pages: number };

describe("sewing patterns", () => {
  test("a wrong spec is refused in words", () => {
    expect(() => readSpec({ garment: "trousers" })).toThrow("dress, top, skirt");
    expect(() => readSpec({ garment: "dress", body: { hip: 980 } })).toThrow("body.hip");
    expect(() => readSpec({ garment: "dress", collar: 20 })).toThrow("spec.collar is not known");
    expect(() => readSpec({ garment: "dress", neck: "polo" })).toThrow("round, v, square");
    expect(() => readSpec({ garment: "dress", fabric: "toString" })).toThrow("cotton");
    expect(() => readSpec({ garment: "skirt", sleeve: 20 })).toThrow("no sleeve");
    expect(() => readSpec({ garment: "dress", neck_width: 40 })).toThrow("shoulder");
    expect(() => drawPattern(readSpec({ garment: "dress", body: BODY, sleeve: 12 }))).toThrow("too short");
    expect(() => readSpec({ garment: "dress", length: 155, body: { height: 150 } })).toThrow("floor");
    expect(() => readPaper("a9")).toThrow("--paper");
  });

  test("measurements nobody gave are named", () => {
    expect(readSpec({ garment: "skirt", body: { waist: 70 } }).assumed).toEqual(["height", "hip"]);
  });

  test("the pieces are as wide as the body and its room", () => {
    const spec = readSpec({ garment: "dress", body: BODY }), drawn = drawPattern(spec);
    // Front and back, two halves each.
    for (const { key, x } of drawn.marks as { key: "hip" | "waist"; x: number }[]) expect(x * 400).toBeCloseTo(spec.body[key] + spec.ease[key], 1);
  });

  test("front and back seams are the same length, so they can be sewn", () => {
    const { front, back } = drawPattern(readSpec({ garment: "top", body: BODY })).pieces as Record<string, Record<string, number[][]>>;
    expect(front.side).toEqual(back.side);
    expect(front.shoulder).toEqual(back.shoulder);
  });

  test("a sleeve fits its armhole and the arm, on every size", () => {
    const line = (points: number[][]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
    for (const body of [BODY, { height: 150, bust: 74, waist: 58, hip: 82, shoulder: 34 }, { height: 185, bust: 145, waist: 135, hip: 155, shoulder: 48 }]) {
      const spec = readSpec({ garment: "dress", body, sleeve: 45 }), { front, sleeve } = drawPattern(spec).pieces as unknown as Record<string, Record<string, number[][]>>;
      expect(line(sleeve.armhole) / line(front.armhole)).toBeCloseTo(1.01, 3);
      expect(sleeve.side.at(-1)![0] * 200).toBeCloseTo(spec.body.arm + 7, 5);
      expect(-sleeve.hem[0][1] * 100).toBeCloseTo(45, 5);
    }
    const spec = readSpec({ garment: "top", body: BODY, sleeve: 24 });
    expect(pages("a4", spec).file).toContain("sleeve: cut 2 on the fold");
    expect(toDxf(drawPattern(spec), spec)).toContain("sleeve cut 2");
    expect(spec.assumed).toEqual(["arm"]);
  });

  test("the neck has the shape and depth asked for", () => {
    const neck = (shape: string) => (drawPattern(readSpec({ garment: "dress", body: BODY, neck: shape, neck_front: 18 })).pieces.front as unknown as Record<string, number[][]>).neck;
    for (const shape of ["round", "v", "square"]) expect((neck(shape)[0][1] - neck(shape).at(-1)![1]) * 100).toBeCloseTo(18, 5);
    expect(neck("square")).toHaveLength(3);
  });

  test("the allowance lies outside the sewing line, by the width asked for", () => {
    const spec = readSpec({ garment: "skirt", body: BODY, seam: 1.5, hem: 4 });
    const { sew, cut } = outline(drawPattern(spec).pieces.front, spec, false) as { sew: number[][]; cut: number[][] };
    const top = (line: number[][]) => Math.max(...line.map((p) => p[1])), low = (line: number[][]) => Math.min(...line.map((p) => p[1]));
    expect((top(cut) - top(sew)) * 100).toBeCloseTo(1.5, 1);
    expect((low(sew) - low(cut)) * 100).toBeCloseTo(4, 1);
  });

  test("every paper prints at real size; smaller paper only means more pages", () => {
    const counts = ["a5", "a4", "a3", "a0"].map((paper) => pages(paper).pages);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    // The square to measure is 50 mm in points on each of them.
    for (const paper of ["a5", "a4", "letter", "60x90", "roll"]) expect(pages(paper).file).toContain("141.73 141.73 re S");
    expect(pages("a3").file).toContain("/MediaBox [0 0 841.89 1190.55]");
    expect(pages("roll").pages).toBe(3);
  });

  test("a page wholly inside the cloth is not left out as empty", () => {
    const large = readSpec({ garment: "dress", body: { height: 185, bust: 145, waist: 135, hip: 155, shoulder: 48 }, flare: 60 });
    const { file } = pages("a5", large);
    // The row at the hip is unbroken from the fold to the side.
    for (const page of ["A2", "B2", "C2", "D2"]) expect(file).toContain(`dress: front ${page})`);
  });

  test("no cut line crosses itself, a deep V least of all", () => {
    const side = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (const neck of ["round", "v", "square"]) for (const half of [true, false]) for (const neck_front of [8, 28]) {
      const spec = readSpec({ garment: "dress", body: BODY, neck, neck_front, seam: 1.5, sleeve: 24 });
      for (const piece of Object.values(drawPattern(spec).pieces)) {
        const { cut } = outline(piece, spec, half) as { cut: number[][] }, n = cut.length;
        let crossings = 0;
        for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
          const [a, b, c, d] = [cut[i], cut[i + 1], cut[j], cut[(j + 1) % n]];
          if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) crossings++;
        }
        expect([neck, half, neck_front, crossings]).toEqual([neck, half, neck_front, 0]);
      }
    }
  });

  test("the technical drawing has every piece on one sheet, with the sewn sizes", () => {
    const spec = readSpec({ garment: "dress", body: BODY, sleeve: 24 }), file = toDrawing(drawPattern(spec), spec) as string;
    expect(file.match(/\/MediaBox/g)).toHaveLength(1);
    // Half the garment's girth, for front and back are a piece each.
    for (const words of ["hip: 52.0 cm", "waist: 41.0 cm", "bust: 49.0 cm", "upper arm: 35.0 cm", "sleeve: cut 2", "(92.1 cm)", "141.73 141.73 re S"]) expect(file).toContain(words);
  });

  test("an outfit is one top and one skirt on one body", () => {
    const top = { garment: "top", length: 38 }, skirt = { garment: "skirt", cut: "circle", length: 36 };
    const both = readOutfit({ name: "Night out", body: BODY, outfit: [skirt, top] });
    expect(both.map((one: { garment: string }) => one.garment)).toEqual(["top", "skirt"]);
    expect(both[0].body).toEqual(both[1].body);
    expect(readOutfit({ garment: "dress" })).toHaveLength(1);
    expect(() => readOutfit({ body: BODY, outfit: [top, top] })).toThrow("one top and one skirt");
    expect(() => readOutfit({ body: BODY, outfit: [{ ...top, body: BODY }, skirt] })).toThrow("body once");
    expect(() => readOutfit({ body: BODY, outfit: [{ ...top, length: 65 }, skirt] })).toThrow("at most");
    expect(() => readOutfit({ body: BODY, outfit: [top, skirt], color: "#000000" })).toThrow("color");
  });

  test("a circle skirt fits the waist and is as long all around", () => {
    for (const [cut, share] of [["circle", 1], ["half-circle", 0.5]] as const) {
      const spec = readSpec({ garment: "skirt", cut, length: 40, body: BODY }), drawn = drawPattern(spec);
      const { hem, waist } = drawn.pieces.front as Record<string, number[][]>;
      const line = (points: number[][]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
      expect(line(waist) * 400).toBeCloseTo(spec.body.waist + spec.ease.waist, 0);
      expect((line(hem) - line(waist)) * 400).toBeCloseTo(share * 2 * Math.PI * 40, 0);
      for (const paper of ["a4", "roll"]) expect(pages(paper, spec).pages).toBeGreaterThan(0);
    }
    expect(() => readSpec({ garment: "dress", cut: "circle" })).toThrow("only a skirt");
    expect(() => readSpec({ garment: "skirt", cut: "bias" })).toThrow("half-circle");
  });

  test("a top can be cropped, but not to nothing", () => {
    const drawn = drawPattern(readSpec({ garment: "top", length: 38, body: BODY }));
    expect(drawn.pieces.front.side.length).toBeGreaterThan(1);
    expect(() => readSpec({ garment: "top", length: 22, body: BODY })).toThrow("too short");
  });

  test("stripes are checked, and the pattern says where they go", () => {
    const spec = readSpec({ garment: "skirt", body: BODY, stripes: { from_hem: 4 } });
    expect(pages("roll", spec).file).toContain("4, 6.5 cm above the finished hem");
    expect(() => readSpec({ garment: "skirt", stripes: { color: "white" } })).toThrow("stripes.color");
    expect(() => readSpec({ garment: "skirt", stripes: { count: 90 } })).toThrow("stripes.count");
  });

  test("a name cannot break out of the files it is written in", () => {
    const spec = readSpec({ garment: "top", name: "a) Tj <b>&", body: BODY }), drawn = drawPattern(spec);
    expect(toSvg(drawn, spec)).toContain("a) Tj &lt;b&gt;&amp;");
    expect(pages("a4", spec).file).toContain("a\\) Tj");
    expect(toDxf(drawn, spec).trimEnd().endsWith("EOF")).toBe(true);
  });

  test("the mannequin has the person's own girths", () => {
    const body = makeBody(BODY), s = body.scale;
    expect(body.girth(0.88 * s) * 100).toBeCloseTo(98, 0);
    expect(body.girth(1.06 * s) * 100).toBeCloseTo(74, 0);
  });

  test("a dress too narrow to pull on says it needs an opening", () => {
    const spec = readSpec({ garment: "dress", body: BODY });
    expect(report(spec, drawPattern(spec), 1).opening).toContain("zip");
  });
});

test("a 3D model's page can load three.js and nothing else", () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(modelPage())?.[1] ?? "";
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("connect-src data: blob:;");
  expect(csp.match(/https:\/\/[^ ;]+/g)).toEqual(["https://cdn.jsdelivr.net/npm/three@0.170.0/"]);
});

describe("sizes for FreeSewing's patterns", () => {
  // Two made-up standard bodies, in millimetres.
  const small = { chest: 880, highBust: 850, underbust: 760, bustFront: 460, highBustFront: 430, bustSpan: 170, biceps: 270, waist: 700, waistBack: 340, seat: 940, seatBack: 480, upperLeg: 560, crossSeam: 680, crossSeamFront: 330, knee: 360, hips: 850, neck: 340, wrist: 160, shoulderToShoulder: 390, shoulderSlope: 13, inseam: 760, waistToFloor: 1050, waistToUpperLeg: 290, waistToKnee: 620 };
  const models = { cisFemaleAdult30: small, cisFemaleAdult40: { ...small, chest: 1000, waist: 820, seat: 1060 }, cisMaleAdult40: { ...small, chest: 1000, waist: 860, seat: 1020 } };
  test("given sizes are used as they are, and the rest follow the nearest standard body", () => {
    const { mm, known } = sizes({ body: { height: 170, bust: 90, waist: 72, hip: 96, shoulder: 38 }, measurements: { inseam: 80 } }, models);
    expect([mm.chest, mm.waist, mm.seat, mm.shoulderToShoulder, mm.inseam]).toEqual([900, 720, 960, 380, 800]);
    expect([known.has("inseam"), known.has("knee")]).toEqual([true, false]);
    expect(mm.knee).toBe(Math.round((360 * 960) / 940));
  });
  test("an inseam sets how long trousers are", () => {
    const legs = (inseam: number) => sizes({ measurements: { inseam } }, models).mm;
    expect(legs(80).waistToFloor - legs(70).waistToFloor).toBe(100);
    expect(legs(80).waistToKnee).toBeGreaterThan(legs(70).waistToKnee);
    expect(sizes({ measurements: { inseam: 80, waistToFloor: 110 } }, models).mm.waistToFloor).toBe(1100);
  });
  test("the skill names every design worn in 3D, and no unknown error", async () => {
    const [skill, program] = await Promise.all(["SKILL.md", "tailor.mjs"].map((name) => Bun.file(new URL(`../../../scripts/e2b/${name}`, import.meta.url)).text()));
    for (const name of Object.keys(DRAPES)) expect(skill).toContain(name);
    for (const said of ["is not known", "FreeSewing could not draw this", "a pattern to print only", "the drape did not settle well"]) expect([skill.includes(said), program.includes(said)]).toEqual([true, true]);
  });
  test("a size nobody can have is refused in words", () => {
    expect(() => sizes({ body: { waist: 720 } }, models)).toThrow(SpecError);
    expect(() => sizes({ measurements: { inseam: 800 } }, models)).toThrow("measurements.inseam");
    expect(() => sizes({ measurements: { tail: 20 } }, models)).toThrow("not known");
    expect(() => sizes({ fit: "cat" }, models)).toThrow("women or men");
  });
  test("every design worn in 3D says what the 3D leaves out", () => {
    for (const recipe of Object.values(DRAPES) as { kind: string; left: string }[]) expect(["top", "shirt", "trousers", "skirt"].includes(recipe.kind) && recipe.left.length > 0).toBe(true);
  });
});
