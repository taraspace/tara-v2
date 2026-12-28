#!/usr/bin/env node
/**
 * tara-garment: body measurements in, a sewing pattern and its drape out. CPU only. On Node, not Bun: in the medium
 * sandbox the drape took 15 s on Node and 25 to 27 s on Bun (2026-12-29).
 *
 *   tara-garment spec.json out [--paper a4] [--draft] [--pattern-only]
 *
 * --paper: a5, a4, a3, a2, a1, a0, letter, legal, tabloid, a size in centimetres such as 60x90, or "roll" (each piece whole
 * on one sheet, for a print shop or a plotter). Every one is at real size; smaller paper only means more pages to tape.
 *
 * spec.json (centimetres; only `garment` is required, the rest has defaults that are printed in report.json):
 *   { "garment": "dress" | "top" | "skirt", "name": "summer dress", "color": "#e0705a",
 *     "body": { "height": 170, "bust": 92, "waist": 74, "hip": 98, "shoulder": 39 },
 *     "ease": { "bust": 6, "waist": 8, "hip": 6 },
 *     "length": 94, "flare": 30, "neck": "round" | "v" | "square", "neck_front": 13, "neck_back": 5, "neck_width": 15,
 *     "sleeve": 0, "sleeve_hem": 32, "fabric": "cotton", "seam": 1, "hem": 2.5 }
 *
 * An outfit is a top and a skirt on one body: { "name": "...", "body": {...}, "outfit": [{ "garment": "top", ... }, { "garment": "skirt", ... }] }.
 * Its files are named for each: top-pattern.pdf, skirt-pattern.pdf and so on, with one garment.glb wearing both.
 * A skirt's `cut` is "a-line" (from `flare`), "half-circle" or "circle" (a skater skirt). `stripes` go around the hem:
 * { "color": "#ffffff", "count": 2, "width": 1, "gap": 1.5, "from_hem": 3 }.
 *
 * `sleeve` is its length from the tip of the shoulder (0: none) and `sleeve_hem` the way around its end: narrow for a fitted
 * sleeve, wide for a bell. `body.arm` is the girth of the upper arm.
 *
 * Into `out`: pattern.pdf (pages at real size), drawing.pdf (one big technical drawing: every piece whole, with its measurements), pattern.svg, pattern.dxf, report.json and, unless --pattern-only,
 * garment.glb and the scenes wear.js and fit.js for tara-render3d (fit.js colours the cloth by stretch).
 *
 * What it does not know yet: trousers, collars, darts, pleats, gathers, stretch cloth, a piece touching itself, measured fabric
 * values (the fabrics are estimates), and any body that is not this simple mannequin. Say so to people who will cut real cloth: sew a test piece first.
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";

// ---- what is asked for

/** The mannequin's own height in metres; every height below is measured on it and scaled to the person. */
export const TALL = 1.735;
export const AT = { hip: 0.88, waist: 1.06, underarm: 1.23, bust: 1.25, shoulderTip: 1.465, shoulderNeck: 1.49 };
const LIMITS = {
  body: { height: [130, 210], bust: [70, 150], waist: [50, 150], hip: [70, 160], shoulder: [30, 52], arm: [18, 60] },
  ease: { bust: [-10, 60], waist: [-10, 80], hip: [-10, 80] },
  stripes: { count: [1, 5], width: [0.3, 10], gap: [0.3, 10], from_hem: [0, 40] },
  top: { length: [22, 160], flare: [0, 200], neck_front: [4, 30], neck_back: [1, 30], neck_width: [10, 40], sleeve: [0, 75], sleeve_hem: [16, 120], seam: [0, 5], hem: [0, 10] },
};
const GARMENTS = ["dress", "top", "skirt"], NECKS = ["round", "v", "square"];
/** How much of a full circle a skirt is cut from; 0 is the A-line drawn from the hip and `flare`. */
const CUTS = { "a-line": 0, "half-circle": 0.5, circle: 1 };
/** Weight against cotton, how easily it folds (more is softer) and how dull it is. Estimates by feel, not measured cloth. */
export const FABRICS = {
  cotton: { weight: 1, soft: 1, dull: 0.85 }, linen: { weight: 1.2, soft: 0.6, dull: 0.9 }, denim: { weight: 2.4, soft: 0.12, dull: 0.9 }, wool: { weight: 1.8, soft: 0.4, dull: 0.95 },
  satin: { weight: 0.8, soft: 4, dull: 0.35 }, chiffon: { weight: 0.4, soft: 6, dull: 0.7 },
};
/** Room in a sleeve at the upper arm, in cm. */
const ARM_ROOM = 7;

export class SpecError extends Error {}

function numbers(where, given, limits, defaults) {
  if (given !== undefined && (typeof given !== "object" || given === null || Array.isArray(given))) throw new SpecError(`${where} must be an object`);
  for (const key of Object.keys(given ?? {})) if (!(key in limits)) throw new SpecError(`${where}.${key} is not known; use ${Object.keys(limits).join(", ")}`);
  return Object.fromEntries(Object.entries(limits).map(([key, [least, most]]) => {
    const value = given?.[key] ?? defaults[key];
    if (typeof value !== "number" || !(value >= least && value <= most)) throw new SpecError(`${where}.${key} must be a number from ${least} to ${most} cm`);
    return [key, value];
  }));
}

/** Checks a spec and fills in what was left out. `assumed` names the body measurements nobody gave. */
export function readSpec(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new SpecError("the spec must be a JSON object");
  const { garment, name = garment, color = "#e0705a", neck = "round", fabric = "cotton", cut = "a-line", stripes, body, ease, ...rest } = raw;
  if (!GARMENTS.includes(garment)) throw new SpecError(`garment must be one of ${GARMENTS.join(", ")}`);
  if (typeof name !== "string" || !name.trim() || name.length > 60) throw new SpecError("name must be 1 to 60 characters");
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new SpecError("color must look like #e0705a");
  if (!NECKS.includes(neck)) throw new SpecError(`neck must be one of ${NECKS.join(", ")}`);
  if (!Object.hasOwn(FABRICS, fabric)) throw new SpecError(`fabric must be one of ${Object.keys(FABRICS).join(", ")}`);
  if (!Object.hasOwn(CUTS, cut)) throw new SpecError(`cut must be one of ${Object.keys(CUTS).join(", ")}`);
  if (cut !== "a-line" && garment !== "skirt") throw new SpecError("only a skirt can be cut as a circle; for a dress use flare");
  let band;
  if (stripes !== undefined && stripes !== null) {
    const { color: paint = "#ffffff", ...sizes } = typeof stripes === "object" ? stripes : {};
    if (typeof paint !== "string" || !/^#[0-9a-f]{6}$/i.test(paint)) throw new SpecError("stripes.color must look like #ffffff");
    band = { color: paint, ...numbers("stripes", sizes, LIMITS.stripes, { count: 2, width: 1, gap: 1.5, from_hem: 3 }) };
  }
  const person = numbers("body", body, LIMITS.body, { height: 168, bust: 92, waist: 74, hip: 98, shoulder: 39, arm: Math.round((typeof body?.bust === "number" ? Math.min(150, Math.max(70, body.bust)) : 92) * 0.3) });
  if (person.waist > person.hip + 25 || person.waist > person.bust + 25) throw new SpecError("body.waist is much bigger than the bust or hip: check the numbers");
  const s = person.height / 100 / TALL;
  const lengths = { dress: 94 * s, top: 62 * s, skirt: 52 * s };
  const more = numbers("spec", rest, LIMITS.top, { length: lengths[garment], flare: garment === "top" ? 4 : 30, neck_front: 13, neck_back: 5, neck_width: Math.min(15.6 * s, person.shoulder - 13), sleeve: 0, sleeve_hem: Math.max(16, Math.min(120, (rest.sleeve ?? 0) > 40 ? person.arm * 0.85 : person.arm + ARM_ROOM - 2)), seam: 1, hem: 2.5 });
  if (garment === "skirt" && more.sleeve) throw new SpecError("a skirt has no sleeve");
  // The neck may not eat the shoulder: 3 cm of it stay on each side.
  if (garment !== "skirt" && more.neck_width > person.shoulder - 7.4 * s - 6) throw new SpecError(`neck_width is too wide for this shoulder; at most ${Math.floor(person.shoulder - 7.4 * s - 6)} cm`);
  if (more.sleeve > 60 * s) throw new SpecError(`sleeve reaches past the wrist; at most ${Math.floor(60 * s)} cm`);
  const from = garment === "skirt" ? AT.waist : AT.shoulderNeck;
  if (more.length / 100 > from * s - 0.04) throw new SpecError(`length reaches the floor; at most ${Math.floor((from * s - 0.04) * 100)} cm`);
  // A cropped top may end above the waist, but it has to hold on under the arms.
  const least = garment === "dress" ? (from - AT.waist) * s : (from - AT.underarm) * s + 0.05;
  if (garment !== "skirt" && more.length / 100 < least) throw new SpecError(`length is too short for a ${garment}; at least ${Math.ceil(least * 100)} cm`);
  return {
    garment, name: name.trim(), color, neck, fabric, cut, stripes: band, ...more, body: person,
    ease: numbers("ease", ease, LIMITS.ease, garment === "skirt" ? { bust: 0, waist: 1, hip: 6 } : { bust: 6, waist: 8, hip: 6 }),
    assumed: Object.keys(LIMITS.body).filter((key) => body?.[key] === undefined && (garment !== "skirt" || !["bust", "shoulder"].includes(key)) && (key !== "arm" || more.sleeve > 0)),
  };
}

/** One garment, or an outfit's two on one body. A long top would have to lie over the skirt, which this cannot do yet. */
export function readOutfit(raw) {
  if (typeof raw !== "object" || raw === null || raw.outfit === undefined) return [readSpec(raw)];
  const { outfit, body, name = "outfit", ...rest } = raw;
  if (Object.keys(rest).length) throw new SpecError(`beside outfit only name and body are known, not ${Object.keys(rest).join(", ")}`);
  if (!Array.isArray(outfit) || outfit.length !== 2 || outfit.map((one) => one?.garment).sort().join() !== "skirt,top") throw new SpecError("outfit must be one top and one skirt");
  const specs = outfit.map((one) => { if (one.body) throw new SpecError("give body once, beside outfit"); return readSpec({ name: `${name}: ${one.garment}`.slice(0, 60), ...one, body }); });
  const top = specs.find((one) => one.garment === "top"), s = top.body.height / 100 / TALL, most = Math.floor((AT.shoulderNeck - AT.waist) * s * 100 + 6);
  if (top.length > most) throw new SpecError(`with a skirt the top may be at most ${most} cm long; make them as two garments for a longer one`);
  return specs.sort((a, b) => (a.garment < b.garment ? 1 : -1));
}

// ---- the flat pattern, in metres; x = 0 is the middle, y is the height on the body

const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (line) => line.slice(1).reduce((sum, p, i) => sum + gap(p, line[i]), 0);
const curve = (a, c, b, n = 40) => Array.from({ length: n + 1 }, (_, i) => {
  const t = i / n, u = 1 - t;
  return [0, 1].map((k) => u * u * a[k] + 2 * u * t * c[k] + t * t * b[k]);
});

/** Half of each piece (the right side) as named edges, in order around it from the middle of the hem. */
export function drawPattern(spec) {
  if (CUTS[spec.cut]) return circle(spec);
  const s = spec.body.height / 100 / TALL, high = (key) => AT[key] * s;
  const quarter = (key) => (spec.body[key] + spec.ease[key]) / 400;
  const skirt = spec.garment === "skirt", top = skirt ? high("waist") : high("shoulderNeck"), hem = top - spec.length / 100;
  const ease = (t) => t * t * (3 - 2 * t), fall = high("hip") - hem;
  const wide = (y) => {
    if (y <= high("hip")) return quarter("hip") + (fall > 0.02 ? (spec.flare / 400) * ((high("hip") - y) / fall) ** 1.4 : 0);
    if (y <= high("waist")) return quarter("hip") + (quarter("waist") - quarter("hip")) * ease((y - high("hip")) / (high("waist") - high("hip")));
    return quarter("waist") + (quarter("bust") - quarter("waist")) * ease((y - high("waist")) / (high("underarm") - high("waist")));
  };
  // A top that ends above the hip line has no room for the flare below it: its hem takes it.
  const extra = fall > 0.02 || hem > high("waist") - 0.03 ? () => 0 : (y) => (spec.flare / 400) * Math.max(0, 1 - (y - hem) / (high("waist") - hem + 1e-9)) ** 1.4;
  const last = skirt ? high("waist") : high("underarm");
  // The hem curves up to meet the side at a right angle; a straight one would hang in points at the sides.
  const out = (y) => wide(y) + extra(y), lean = Math.max(0, (out(hem) - out(hem + 0.02)) / 0.02), low = hem + Math.min((lean * out(hem)) / 2, 0.08);
  const side = Array.from({ length: 81 }, (_, i) => { const y = low + ((last - low) * i) / 80; return [out(y), y]; });
  const bottom = Array.from({ length: 25 }, (_, i) => { const t = i / 24; return [side[0][0] * t, hem + (low - hem) * t * t]; });
  const tip = [spec.body.shoulder / 200 - 0.037 * s, high("shoulderTip")], point = [Math.min(spec.neck_width / 200, tip[0] - 0.03), high("shoulderNeck")];
  const neckline = (deep, shape) => (shape === "v" ? curve(point, [point[0] * 0.45, (point[1] + deep) / 2 - 0.004], [0, deep]) : shape === "square" ? [point, [point[0] * 0.94, deep], [0, deep]] : curve(point, [point[0] * 0.92, deep], [0, deep]));
  const half = (drop, shape) => {
    const edges = { hem: bottom, side };
    if (skirt) return { ...edges, waist: [side.at(-1), [0, last]] };
    const deep = high("shoulderNeck") - drop / 100, under = side.at(-1);
    return { ...edges, armhole: curve(under, [Math.min(tip[0], under[0]) - 0.012 * s, under[1] + 0.04 * s], tip), shoulder: [tip, point], neck: neckline(deep, shape) };
  };
  const marks = ["hip", "waist"].filter((key) => high(key) > hem + 0.03 && high(key) < last - 0.02).map((key) => ({ key, y: high(key), x: out(high(key)) }));
  const pieces = { front: half(spec.neck_front, spec.neck), back: half(spec.neck_back, "round") };
  if (spec.sleeve) pieces.sleeve = sleeve(spec, length(pieces.front.armhole));
  return { scale: s, hem, top: last, marks, pieces };
}

/** A skirt cut from a ring: its waist is the inner edge, and there is cloth to spare all around the hem. */
function circle(spec) {
  const s = spec.body.height / 100 / TALL, top = AT.waist * s, tall = spec.length / 100, turn = CUTS[spec.cut] * 2 * Math.PI, inner = (spec.body.waist + spec.ease.waist) / 100 / turn;
  const middle = top + inner, arc = (r) => Array.from({ length: 61 }, (_, i) => { const a = ((turn / 4) * i) / 60; return [r * Math.sin(a), middle - r * Math.cos(a)]; });
  const hem = arc(inner + tall), waist = arc(inner).reverse(), side = Array.from({ length: 41 }, (_, i) => [0, 1].map((k) => hem.at(-1)[k] + ((waist[0][k] - hem.at(-1)[k]) * i) / 40));
  const half = () => ({ hem, side, waist });
  return { scale: s, hem: top - tall, top, marks: [], ring: { inner, turn, middle }, pieces: { front: half(), back: half() } };
}

/** Half a sleeve; the middle of its cap is at 0, 0 and meets the shoulder seam. Front and back armholes are alike, so its halves
 * are too. The cap is made as high as it must be for its edge to be 1% longer than the armhole, which rounds it over the arm. */
function sleeve(spec, armhole) {
  const wide = (spec.body.arm + ARM_ROOM) / 200, end = spec.sleeve_hem / 200;
  const cap = (h) => Array.from({ length: 41 }, (_, i) => { const t = i / 40, u = 1 - t; return [wide * (u ** 3 + 3 * u * u * t * 0.62 + 3 * u * t * t * 0.5), -h + h * (3 * u * t * t + t ** 3)]; });
  let low = 0.02, high = 0.4;
  for (let i = 0; i < 40; i++) { const h = (low + high) / 2; if (length(cap(h)) < armhole * 1.01) low = h; else high = h; }
  if (low < 0.05) throw new SpecError("body.arm is too big for this armhole: check it, or give the bust more ease");
  const tall = spec.sleeve / 100;
  if (tall < low + 0.03) throw new SpecError(`sleeve is too short to go around the arm; at least ${Math.ceil((low + 0.03) * 100)} cm, or 0 for none`);
  return { hem: [[0, -tall], [end, -tall]], side: [[end, -tall], [wide, -low]], armhole: cap(low) };
}

/** One closed outline with the allowance outside it. `half`: one side only, to be put on the fold of the cloth. */
export function outline(piece, spec, half) {
  const sew = [], names = [];
  const walk = (label, line) => line.slice(0, -1).forEach((p) => { sew.push(p); names.push(label); });
  for (const [label, line] of Object.entries(piece)) walk(label, line);
  if (half) walk("fold", [piece[Object.keys(piece).at(-1)].at(-1), piece.hem[0]]);
  else for (const [label, line] of Object.entries(piece).reverse()) walk(label, line.map(([x, y]) => [-x, y]).reverse());
  const extra = names.map((label) => (label === "fold" ? 0 : label === "hem" ? spec.hem : spec.seam) / 100);
  const n = sew.length, turn = sew.reduce((sum, p, i) => sum + p[0] * sew[(i + 1) % n][1] - sew[(i + 1) % n][0] * p[1], 0) > 0 ? 1 : -1;
  const out = (i) => { const a = sew[i], b = sew[(i + 1) % n], d = gap(a, b); return [(turn * (b[1] - a[1])) / d, (-turn * (b[0] - a[0])) / d]; };
  const cut = sew.map((p, i) => {
    const h = (i + n - 1) % n, a = out(h), b = out(i), da = extra[h], db = extra[i], cross = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(cross) < 0.03) return [0, 1].map((k) => p[k] + ((a[k] + b[k]) / 2) * ((da + db) / 2));
    const q = [(da * b[1] - db * a[1]) / cross, (db * a[0] - da * b[0]) / cross], far = Math.hypot(...q), most = 3 * Math.max(da, db);
    return [0, 1].map((k) => p[k] + (far > most ? (q[k] * most) / far : q[k]));
  });
  // In the point of a V the allowances of the two sides meet: what lies past the middle belongs to the other side.
  return { sew, cut: cut.filter(([x], i) => names[i] !== "neck" || Math.abs(sew[i][0]) < 1e-9 || x * sew[i][0] > 0) };
}

/** Everything a pattern file draws for one piece, in millimetres with y going up from the lowest cut line. */
function sheet(which, drawn, spec, half) {
  const { sew, cut } = outline(drawn.pieces[which], spec, half);
  const x0 = Math.min(...cut.map((p) => p[0])), y0 = Math.min(...cut.map((p) => p[1])), mm = ([x, y]) => [(x - x0) * 1000, (y - y0) * 1000];
  const arm = which === "sleeve", tall = arm ? spec.sleeve / 100 : 0;
  const sides = half ? [1] : [1, -1], middle = arm ? -tall * 0.55 : (drawn.hem + Math.min(drawn.top, drawn.hem + 0.9)) / 2, gx = half ? (arm ? 0.04 : drawn.marks[0]?.x * 0.4 || 0.06) : 0, reach = arm ? Math.min(0.1, tall * 0.2) : 0.1;
  const box = cut.map(mm);
  return {
    which, sew: sew.map(mm), cut: box, width: Math.max(...box.map((p) => p[0])), height: Math.max(...box.map((p) => p[1])),
    grain: [mm([gx, middle - reach]), mm([gx, middle + reach])], count: arm ? 2 : 1,
    notches: (arm ? [] : drawn.marks).flatMap(({ x, y }) => sides.map((k) => [mm([k * x, y]), mm([k * (x + spec.seam / 100), y])])),
    words: { at: mm([gx + 0.012, middle]), lines: [spec.name, `${which}: cut ${arm ? 2 : 1}${half ? " on the fold" : ""}`, `seams ${spec.seam} cm, hem ${spec.hem} cm included`, ...(spec.stripes && !arm ? [`stripes ${spec.stripes.width} cm wide, ${Array.from({ length: spec.stripes.count }, (_, i) => +(spec.stripes.from_hem + i * (spec.stripes.width + spec.stripes.gap)).toFixed(1)).join(", ")} cm above the finished hem`] : [])] },
  };
}

const f1 = (value) => value.toFixed(1);
const xml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function toSvg(drawn, spec) {
  const pieces = Object.keys(drawn.pieces).map((which) => sheet(which, drawn, spec, false));
  const high = Math.max(...pieces.map((p) => p.height)) + 40, wide = pieces.reduce((sum, p) => sum + p.width + 20, 20);
  let left = 20;
  const drawings = pieces.map((p) => {
    const at = ([x, y]) => `${f1(x + left)},${f1(high - 20 - y)}`, ring = (points) => `M${points.map(at).join(" L")} Z`;
    const line = ([a, b], style) => `<path d="M${at(a)} L${at(b)}" ${style}/>`;
    const words = p.words.lines.map((text, i) => `<text x="${f1(p.words.at[0] + left)}" y="${f1(high - 20 - p.words.at[1] + i * 12)}">${xml(text)}</text>`).join("");
    const drawing = `<g id="${p.which}"><path d="${ring(p.cut)}" fill="#fff" stroke="#222" stroke-width=".7"/><path d="${ring(p.sew)}" fill="#f6efe2" stroke="#666" stroke-width=".5" stroke-dasharray="6 4"/>${line(p.grain, 'stroke="#222" stroke-width=".5"')}${p.notches.map((n) => line(n, 'stroke="#222" stroke-width=".7"')).join("")}${words}</g>`;
    left += p.width + 20;
    return drawing;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f1(wide)}mm" height="${f1(high)}mm" viewBox="0 0 ${f1(wide)} ${f1(high)}" font-family="sans-serif" font-size="9">${drawings.join("")}</svg>`;
}

/** DXF R12, the version cutting programs agree on; 1 unit is 1 mm. Layers: CUT, SEW, GRAIN, NOTCH, TEXT. */
export function toDxf(drawn, spec) {
  const out = [], put = (...pairs) => { for (let i = 0; i < pairs.length; i += 2) out.push(String(pairs[i]), String(pairs[i + 1])); };
  put(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES");
  let left = 0;
  for (const which of Object.keys(drawn.pieces)) {
    const p = sheet(which, drawn, spec, false), x = (value) => (value + left).toFixed(3), y = (value) => value.toFixed(3);
    for (const [layer, points] of [["CUT", p.cut], ["SEW", p.sew]]) {
      put(0, "POLYLINE", 8, layer, 66, 1, 70, 1, 10, 0, 20, 0, 30, 0);
      for (const q of points) put(0, "VERTEX", 8, layer, 10, x(q[0]), 20, y(q[1]), 30, 0);
      put(0, "SEQEND", 8, layer);
    }
    for (const [layer, lines] of [["GRAIN", [p.grain]], ["NOTCH", p.notches]]) for (const [a, b] of lines) put(0, "LINE", 8, layer, 10, x(a[0]), 20, y(a[1]), 30, 0, 11, x(b[0]), 21, y(b[1]), 31, 0);
    put(0, "TEXT", 8, "TEXT", 10, x(p.words.at[0]), 20, y(p.words.at[1]), 30, 0, 40, 8, 1, `${which} cut ${p.count}`);
    left += p.width + 30;
  }
  put(0, "ENDSEC", 0, "EOF");
  return `${out.join("\n")}\n`;
}

const PAPERS = { a5: [148, 210], a4: [210, 297], a3: [297, 420], a2: [420, 594], a1: [594, 841], a0: [841, 1189], letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };

/** The paper's width and height in millimetres, or null for a roll. */
export function readPaper(text) {
  const name = text.toLowerCase(), own = /^(\d{1,3}(?:\.\d+)?)x(\d{1,3}(?:\.\d+)?)$/.exec(name);
  if (name === "roll") return null;
  if (PAPERS[name]) return PAPERS[name];
  if (own && own.slice(1).every((side) => side >= 14 && side <= 500)) return own.slice(1).map((side) => side * 10);
  throw new SpecError(`--paper must be one of ${Object.keys(PAPERS).join(", ")}, roll, or a size in cm from 14x14 to 500x500, such as 60x90`);
}

const pt = (mm) => (mm * (72 / 25.4)).toFixed(2), at = ([x, y]) => `${pt(x)} ${pt(y)}`;
const say = (x, y, size, text) => `BT /F1 ${size} Tf ${pt(x)} ${pt(y)} Td (${text.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, "\\$&")}) Tj ET\n`;
const ring = (points) => `${points.map((p, i) => `${at(p)} ${i ? "l" : "m"}`).join(" ")} h S\n`;

/** One sheet at real size with every piece whole, side by side, and its finished measurements without the allowance. */
export function toDrawing(drawn, spec) {
  const EDGE = 20, HEAD = 60, LOW = 25, pieces = Object.keys(drawn.pieces).map((which) => sheet(which, drawn, spec, false));
  const line = (a, b) => `${at(a)} m ${at(b)} l S\n`, cm = (mm) => `${(mm / 10).toFixed(1)} cm`, SIDE = 30;
  const high = Math.max(...pieces.map((p) => p.height)) + HEAD + LOW + EDGE, wide = Math.max(260, pieces.reduce((sum, p) => sum + p.width + SIDE + EDGE, EDGE));
  let left = EDGE, text = `${say(EDGE, high - 25, 28, spec.name)}${say(EDGE, high - 38, 14, `${spec.garment}, ${spec.fabric}. Real size: print at 100%. Solid: cut. Dashed: sew. Measurements are the sewn size of each piece, without the allowance.`)}`;
  text += `0.8 w ${pt(wide - EDGE - 50)} ${pt(high - 5 - 50)} 141.73 141.73 re S\n${say(wide - EDGE - 46, high - 30, 9, "5 cm x 5 cm")}`;
  for (const p of pieces) {
    const xs = p.sew.map((q) => q[0]), ys = p.sew.map((q) => q[1]), [low, top, a, b] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
    // How wide the sewn piece is at a height: where its outline crosses it.
    const across = (y) => { const hits = p.sew.flatMap((q, i) => { const r = p.sew[(i + 1) % p.sew.length]; return q[1] > y !== r[1] > y ? [q[0] + ((y - q[1]) / (r[1] - q[1])) * (r[0] - q[0])] : []; }); return [Math.min(...hits), Math.max(...hits)]; };
    const arm = p.which === "sleeve", base = arm ? 0 : drawn.hem, height = (y) => low + (y - base) * 1000;
    const levels = arm ? [["upper arm", low + spec.sleeve * 10 + drawn.pieces.sleeve.armhole[0][1] * 1000 - 1], ["end", low + 1]] : [...drawn.marks.map(({ key, y }) => [key, height(y)]), ...(drawn.ring ? [] : drawn.pieces.front.armhole ? [["bust", height(drawn.top) - 1]] : [["waist", height(drawn.top) - 1]])];
    text += `q 1 0 0 1 ${pt(left + SIDE)} ${pt(LOW)} cm\n1.2 w ${ring(p.cut)}0.6 w [6 4] 0 d ${ring(p.sew)}[] 0 d ${[p.grain, ...p.notches].map(([c, d]) => line(c, d)).join("")}`;
    for (const [name, y] of levels) { const [from, to] = across(y); text += `0.5 G 0.4 w [2 3] 0 d ${line([from, y], [to, y])}[] 0 d 0 G\n${say(from + 6, y + 2, 14, `${name}: ${cm(to - from)}`)}`; }
    text += `0.4 w ${line([-10, low], [-10, top])}${line([-14, low], [-6, low])}${line([-14, top], [-6, top])}${line([a, -8], [b, -8])}${line([a, -12], [a, -4])}${line([b, -12], [b, -4])}`;
    text += `BT /F1 14 Tf 0 1 -1 0 ${pt(-14)} ${pt((low + top) / 2 - 20)} Tm (${cm(top - low)}) Tj ET\n${say((a + b) / 2 - 15, -16, 14, cm(b - a))}`;
    text += `${p.words.lines.map((words, i) => say(p.words.at[0], p.words.at[1] - i * 9, 16, words)).join("")}Q\n`;
    left += p.width + SIDE + EDGE;
  }
  return pdfOf([[[wide, high], text]]);
}

/** Pages at real size to print and tape together. Pieces are halves for the fold of the cloth, or whole ones on a roll. */
export function toPdf(drawn, spec, paper = PAPERS.a4) {
  const EDGE = 10, NOTES = paper ?? PAPERS.a4;
  const pieces = Object.keys(drawn.pieces).map((which) => sheet(which, drawn, spec, Boolean(paper)));
  const TILE = paper ? paper.map((side) => side - 2 * EDGE) : [0, 1].map((k) => Math.max(...pieces.map((p) => [p.width, p.height][k])) + 1);
  const SHEET = TILE.map((side) => side + 2 * EDGE);
  const grids = pieces.map((p) => [Math.ceil(p.width / TILE[0]), Math.ceil(p.height / TILE[1])]);
  // The pages each piece takes, as "column,row". One the cloth does not reach is left out; one wholly inside it is kept.
  const used = pieces.map((p, n) => {
    const names = new Set();
    for (let row = 0; row < grids[n][1]; row++) for (let col = 0; col < grids[n][0]; col++) {
      const on = ([x, y]) => x >= col * TILE[0] && x <= (col + 1) * TILE[0] && y >= row * TILE[1] && y <= (row + 1) * TILE[1];
      const [mx, my] = [(col + 0.5) * TILE[0], (row + 0.5) * TILE[1]];
      let inside = false, meets = false;
      p.cut.forEach((a, i) => {
        const b = p.cut[(i + 1) % p.cut.length], steps = Math.ceil(gap(a, b)) + 1;
        if (a[1] > my !== b[1] > my && mx < ((b[0] - a[0]) * (my - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        for (let k = 0; k <= steps && !meets; k++) meets = on([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
      });
      if (inside || meets) names.add(`${col},${row}`);
    }
    return names;
  });
  const pageName = (col, row) => `${col < 26 ? "" : String.fromCharCode(64 + Math.floor(col / 26))}${String.fromCharCode(65 + (col % 26))}${row + 1}`;
  const notes = [
    "Print every page at 100% (\"actual size\"), never \"fit to page\".", "Measure the square below: it must be exactly 5 cm. If it is not, change the print size and try again.",
    ...(paper ? ["Cut or fold each page on its frame and tape the pages as the map shows. Half diamonds with the same number meet."] : ["Each piece is whole on its own sheet."]),
    "Solid line: cut. Dashed line: sew. The arrow follows the long threads of the cloth.", ...(paper ? ["Fold the cloth and put the edge marked FOLD on the fold."] : []),
    ...(drawn.pieces.sleeve ? ["Sleeves: cut 2. The middle of the rounded top meets the shoulder seam; ease the rest in without pleats."] : []),
    ...pieces.map((p, i) => `${p.which}: ${used[i].size} ${used[i].size === 1 ? "page" : "pages"}`),
    `Body (cm): ${Object.entries(spec.body).map(([key, value]) => `${key} ${value}`).join(", ")}`, "This pattern was drawn by a program and has not been sewn. Sew a test piece in cheap cloth first.",
  ];
  const pages = [];
  // Lines are broken to the page's width; Helvetica at 9 points is about 1.75 mm a letter.
  const broken = notes.flatMap((text) => text.split(" ").reduce((lines, word) => { if (`${lines.at(-1)} ${word}`.length * 1.75 > NOTES[0] - 2 * EDGE) lines.push(`  ${word}`); else lines[lines.length - 1] += `${lines.at(-1) ? " " : ""}${word}`; return lines; }, [""]));
  const first = `${say(EDGE, NOTES[1] - 20, 14, spec.name)}${broken.map((text, i) => say(EDGE, NOTES[1] - 30 - i * 5, 9, text)).join("")}0.8 w ${pt(EDGE + 2)} ${pt(EDGE + 2)} ${pt(50)} ${pt(50)} re S\n${say(EDGE + 5, EDGE + 25, 9, "5 cm x 5 cm")}`;
  // The map: each piece small, with the names of its pages.
  const room = [(NOTES[0] - EDGE - 72) / pieces.length, Math.min(110, NOTES[1] - 50 - broken.length * 5)];
  const map = !paper ? "" : pieces.map((p, n) => {
    const by = Math.min((room[0] - 6) / (grids[n][0] * TILE[0]), (room[1] - 8) / (grids[n][1] * TILE[1])), move = ([x, y]) => [68 + n * room[0] + x * by, EDGE + 2 + y * by];
    const boxes = [...used[n]].map((key) => { const [col, row] = key.split(",").map(Number), [x, y] = move([col * TILE[0], row * TILE[1]]), w = TILE[0] * by, h = TILE[1] * by, size = Math.min(8, w * 0.9, h * 1.4); return `0.6 G 0.4 w ${at([x, y])} ${pt(w)} ${pt(h)} re S 0 G\n${say(x + 0.8, y + 0.8, size.toFixed(1), pageName(col, row))}`; }).join("");
    return `${boxes}0.8 w ${ring(p.cut.map(move))}${say(...move([0, grids[n][1] * TILE[1] + 2 / by]), 9, p.which)}`;
  }).join("");
  pages.push([NOTES, first + map]);
  pieces.forEach((p, n) => {
    const marks = `0.8 w [] 0 d ${ring(p.cut)}0.5 w [5 3] 0 d ${ring(p.sew)}[] 0 d ${[p.grain, ...p.notches].map(([a, b]) => `${at(a)} m ${at(b)} l S\n`).join("")}`
      + `${at([p.grain[1][0] - 2, p.grain[1][1] - 5])} m ${at(p.grain[1])} l ${at([p.grain[1][0] + 2, p.grain[1][1] - 5])} l S\n`
      + p.words.lines.map((text, i) => say(p.words.at[0], p.words.at[1] - i * 6, 10, text)).join("");
    // "FOLD" is written on every page that holds a part of the fold.
    const fold = paper ? Array.from({ length: grids[n][1] }, (_, row) => say(3, (row + 0.5) * TILE[1], 9, "FOLD")).join("") : "";
    // Half a diamond on each side of an edge two pages share, with the same number, to line them up.
    let mark = 0, diamonds = "";
    const diamond = ([x, y], other) => { mark++; diamonds += `0.5 w ${at([x - 4, y])} m ${at([x, y - 4])} l ${at([x + 4, y])} l ${at([x, y + 4])} l h S\n${say(...other[0], 8, String(mark))}${say(...other[1], 8, String(mark))}`; };
    for (const key of used[n]) {
      const [col, row] = key.split(",").map(Number), right = (col + 1) * TILE[0], top = (row + 1) * TILE[1], mx = (col + 0.5) * TILE[0], my = (row + 0.5) * TILE[1];
      if (used[n].has(`${col + 1},${row}`)) diamond([right, my], [[right - 9, my - 1], [right + 6, my - 1]]);
      if (used[n].has(`${col},${row + 1}`)) diamond([mx, top], [[mx - 1, top - 8], [mx - 1, top + 6]]);
    }
    for (const key of used[n]) {
      const [col, row] = key.split(",").map(Number), x = EDGE - col * TILE[0], y = EDGE - row * TILE[1];
      pages.push([SHEET, `q ${pt(EDGE)} ${pt(EDGE)} ${pt(TILE[0])} ${pt(TILE[1])} re W n 1 0 0 1 ${pt(x)} ${pt(y)} cm\n${marks}${fold}${diamonds}Q\n0.6 G 0.4 w ${pt(EDGE)} ${pt(EDGE)} ${pt(TILE[0])} ${pt(TILE[1])} re S 0 G\n${say(EDGE + 2, EDGE + 3, 8, `${spec.name}: ${p.which} ${pageName(col, row)}`)}`]);
    }
  });
  return { file: pdfOf(pages), pages: pages.length };
}

function pdfOf(pages) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (const [[wide, high], text] of pages) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(wide)} ${pt(high)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  let file = "%PDF-1.4\n";
  const places = objects.map((object, i) => { const place = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return place; });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return file;
}

// ---- the body: a mannequin as a distance field, made to the person's own bust, waist and hip

const blend = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - (h * h * k) / 4; };
const limb = (x, y, z, a, b, r0, r1) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy, z - a[2] - t * dz) - r0 - t * (r1 - r0);
};

/** `legs` is for trousers: a crotch as high as a real one, and legs a little apart, so that cloth passes between them. */
export function makeBody(person, legs = false) {
  const s = person.height / 100 / TALL, joint = person.shoulder / 200 / s - 0.045, thick = (person.arm ?? 28) / 100 / s / (2 * Math.PI * 0.044);
  const low = legs ? 0.825 : 0.76, thigh = legs ? 0.85 : 0.93, apart = legs ? 0.014 : 0;
  const rings = [[low, legs ? 0.168 : 0.15, legs ? 0.108 : 0.095], [AT.hip, 0.175, 0.115], [AT.waist, 0.125, 0.09], [AT.bust, 0.148, 0.115], [1.36, 0.15, 0.085], [1.43, 0.09, 0.055]];
  const at = (X, y, z) => {
    const x = Math.abs(X);
    let i = 1;
    while (i < rings.length - 1 && rings[i][0] < y) i++;
    const [a, b] = [rings[i - 1], rings[i]];
    let t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0])));
    t = t * t * (3 - 2 * t);
    const rx = a[1] + t * (b[1] - a[1]), rz = a[2] + t * (b[2] - a[2]), over = Math.max(rings[0][0] - y, y - rings.at(-1)[0], 0);
    const e = (Math.sqrt((x / rx) ** 2 + (z / rz) ** 2) - 1) * Math.min(rx, rz), leg = rings[0][1] * (legs ? 0.525 : 0.587) + apart;
    let d = over ? Math.hypot(Math.max(e, 0), over) : e;
    d = blend(d, limb(x, y, z, [0, 1.4, 0], [joint - 0.005, 1.385, 0], 0.05, 0.045), 0.04);
    d = blend(d, limb(x, y, z, [0, 1.4, 0], [0, 1.53, 0.01], 0.055, 0.048), 0.03);
    d = blend(d, Math.hypot(x / 0.075, (y - 1.63) / 0.105, (z - 0.015) / 0.09) * 0.075 - 0.075, 0.02);
    // The arms stand away from the body, further out on a wider one.
    const wide = Math.max(0, rings[3][1] - 0.148) + joint;
    d = blend(d, limb(x, y, z, [joint + 0.005, 1.385, 0], [wide + 0.225, 1.18, 0], 0.044 * thick, 0.036 * thick), 0.03);
    d = blend(d, limb(x, y, z, [wide + 0.225, 1.18, 0], [wide + 0.395, 0.99, 0.03], 0.036 * thick, 0.024 * Math.sqrt(thick)), 0.02);
    d = blend(d, limb(x, y, z, [leg, 0.84, 0], [leg, 0.47, 0], (leg - apart) * thigh, 0.05), legs ? 0.025 : 0.04);
    return blend(d, limb(x, y, z, [leg, 0.47, 0], [leg, 0.07, -0.01], 0.05, 0.034), 0.02);
  };
  const field = (x, y, z) => at(x / s, y / s, z / s) * s;
  const girth = (y) => {
    const line = Array.from({ length: 180 }, (_, i) => {
      const angle = (i * Math.PI) / 90, c = Math.cos(angle), n = Math.sin(angle);
      let r = 0;
      while (r < 0.5 && field(r * c, y, r * n) < 0) r += 0.004;
      let low = r - 0.004;
      for (let k = 0; k < 8; k++) { const m = (low + r) / 2; if (field(m * c, y, m * n) < 0) low = m; else r = m; }
      return [r * c, r * n];
    });
    return length([...line, line[0]]);
  };
  // Each ring is scaled until a tape around the finished body reads the number asked for.
  for (let round = 0; round < 6; round++) for (const [i, key] of [[1, "hip"], [2, "waist"], [3, "bust"]]) {
    const by = person[key] / 100 / girth(rings[i][0] * s);
    rings[i][1] *= by; rings[i][2] *= by;
    if (i === 1) { rings[0][1] *= by; rings[0][2] *= by; }
    if (i === 3) { rings[4][1] *= 1 + (by - 1) * 0.5; rings[4][2] *= 1 + (by - 1) * 0.5; }
  }
  /** The middle of the right arm, from the shoulder to the wrist. */
  const arm = () => { const out = Math.max(0, rings[3][1] - 0.148) + joint; return [[joint + 0.005, 1.385, 0], [out + 0.225, 1.18, 0], [out + 0.395, 0.99, 0.03]].map((p) => p.map((v) => v * s)); };
  return { field, arm, scale: s, girth, wide: (joint + 0.5 + Math.max(0, rings[3][1] - 0.148)) * s, deep: Math.max(...rings.map((r) => r[2])) * s };
}

/** The body's surface for the picture (surface nets), drawn 3 mm inside the real one so that it never shows through the
 * cloth. The cloth itself rests on the real one: any gap there would add to every girth and call a good fit tight. */
export function bodyMesh({ field, scale, wide, deep }) {
  const G = 0.012, o = [-wide, 0.01, -deep - 0.05], [nx, ny, nz] = [2 * wide, TALL * scale + 0.04, 2 * deep + 0.1].map((size) => Math.ceil(size / G) + 1);
  const val = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k), points = [], tris = [], at = new Int32Array(nx * ny * nz).fill(-1);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) val[id(i, j, k)] = field(o[0] + i * G, o[1] + j * G, o[2] + k * G) + 0.003;
  const corners = Array.from({ length: 8 }, (_, c) => [c & 1, (c >> 1) & 1, c >> 2]);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = corners.map(([a, b, c]) => val[id(i + a, j + b, k + c)]), p = [0, 0, 0];
    let n = 0;
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if ([1, 2, 4].includes(a ^ b) && v[a] < 0 !== v[b] < 0) {
      const t = v[a] / (v[a] - v[b]);
      for (let q = 0; q < 3; q++) p[q] += corners[a][q] + t * (corners[b][q] - corners[a][q]);
      n++;
    }
    if (n) { at[id(i, j, k)] = points.length / 3; points.push(o[0] + (i + p[0] / n) * G, o[1] + (j + p[1] / n) * G, o[2] + (k + p[2] / n) * G); }
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = val[id(i, j, k)] < 0;
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((d, x) => {
      if (s === val[id(i + d[0], j + d[1], k + d[2])] < 0) return;
      const u = [0, 0, 0], w = [0, 0, 0];
      u[(x + 1) % 3] = 1; w[(x + 2) % 3] = 1;
      const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => at[id(i - a * u[0] - b * w[0], j - a * u[1] - b * w[1], k - a * u[2] - b * w[2])]);
      if (!s) q.reverse();
      tris.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    });
  }
  return { points: Float32Array.from(points), tris: Uint32Array.from(tris) };
}

// ---- the cloth

/** Evenly spaced points along a line, `n` + 1 of them. */
function spaced(line, n) {
  const d = [0];
  for (let i = 1; i < line.length; i++) d.push(d[i - 1] + gap(line[i], line[i - 1]));
  return Array.from({ length: n + 1 }, (_, k) => {
    const at = (d.at(-1) * k) / n;
    let i = 1;
    while (i < d.length - 1 && d[i] < at) i++;
    const t = (at - d[i - 1]) / (d[i] - d[i - 1]);
    return [0, 1].map((c) => line[i - 1][c] + t * (line[i][c] - line[i - 1][c]));
  });
}

/** Fills both pieces with triangles and says which points are sewn to which. */
function mesh(drawn, H, Delaunator) {
  const flat = [], tris = [], tags = {};
  const cut = Object.entries(drawn.pieces).flatMap(([which, piece]) => (which === "sleeve" ? [["sleeveR", piece], ["sleeveL", piece]] : [[which, piece]]));
  for (const [which, piece] of cut) {
    const base = flat.length, ring = [], tag = (tags[which] = {});
    const add = (label, points) => {
      tag[label] = points.map((q) => {
        const old = [ring.length - 1, 0].find((i) => ring[i] && gap(ring[i], q) < 1e-9);
        if (old !== undefined) return base + old;
        ring.push(q);
        return base + ring.length - 1;
      });
    };
    const edges = Object.entries(piece).map(([label, line]) => [label, spaced(line, Math.max(2, Math.round(length(label === "armhole" ? drawn.pieces.front.armhole : line) / H)))]);
    for (const [label, line] of edges) add(`${label}R`, line);
    for (const [label, line] of [...edges].reverse()) add(`${label}L`, line.map(([x, y]) => [-x, y]).reverse());
    const inside = (x, y) => {
      let yes = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [c, d] = ring[j]; if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) yes = !yes; }
      return yes;
    };
    const points = [...ring], xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]), wide = Math.max(...xs), high = Math.max(...ys);
    let row = 0;
    for (let y = Math.min(...ys); y < high; y += H * 0.866, row++) for (let x = -wide + ((row % 2) * H) / 2; x < wide; x += H)
      if (inside(x, y) && ring.every(([a, b]) => (a - x) ** 2 + (b - y) ** 2 > (H * 0.6) ** 2)) points.push([x, y]);
    const d = Delaunator.from(points).triangles;
    for (let i = 0; i < d.length; i += 3) {
      const [a, b, c] = [d[i], d[i + 1], d[i + 2]], [p, q, r] = [points[a], points[b], points[c]];
      const area = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]));
      if (area > 1e-7 && inside((p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3)) tris.push(which === "front" ? [base + a, base + c, base + b] : [base + a, base + b, base + c]);
    }
    for (const p of points) flat.push([...p, which]);
  }
  const seams = ["sideR", "sideL", "shoulderR", "shoulderL"].filter((key) => tags.front[key]).flatMap((key) => tags.front[key].map((a, i) => [a, tags.back[key][i]]));
  if (tags.sleeveR) {
    const sew = (a, b, turned) => a.forEach((p, i) => seams.push([p, b[turned ? b.length - 1 - i : i]]));
    // A sleeve's own right half is its front, on both arms. The left one is the right one in a mirror.
    sew(tags.front.armholeR, tags.sleeveR.armholeR, false); sew(tags.back.armholeR, tags.sleeveR.armholeL, true);
    sew(tags.front.armholeL, tags.sleeveL.armholeR, true); sew(tags.back.armholeL, tags.sleeveL.armholeL, false);
    for (const which of ["sleeveR", "sleeveL"]) sew(tags[which].sideR, tags[which].sideL, true);
  }
  return { flat, tris, seams, band: [...new Set(["waistR", "waistL"].flatMap((key) => [...(tags.front[key] ?? []), ...(tags.back[key] ?? [])]))] };
}

const FPS = 24, SEWING = 36, FRAMES = 132, GAP = 0.0005, WEIGHT = 5e-5;

/** Puts both flat sleeves around the arms as open tubes, the cap at the shoulder, and turns their triangles to face out. */
function roll(flat, tris, pos, [shoulder, elbow, wrist], piece) {
  const round = Math.max(...piece.hem.concat(piece.side).map((p) => p[0])) / Math.PI, upper = Math.hypot(...elbow.map((v, k) => v - shoulder[k]));
  const place = ([x, y, which]) => {
    const down = -y - 0.02, [from, to] = down < upper ? [shoulder, elbow] : [elbow, wrist], l = Math.hypot(...to.map((v, k) => v - from[k])), t = (down < upper ? down : down - upper) / l;
    const way = to.map((v, k) => (v - from[k]) / l), up = Math.hypot(way[0], way[1]), over = [-way[1] / up, way[0] / up], turn = x / round, side = which === "sleeveR" ? 1 : -1;
    const middle = from.map((v, k) => v + t * (to[k] - v)), out = [over[0] * Math.cos(turn), over[1] * Math.cos(turn), Math.sin(turn)];
    return { at: [side * (middle[0] + round * out[0]), middle[1] + round * out[1], middle[2] + round * out[2]], out: [side * out[0], out[1], out[2]] };
  };
  const outs = new Map();
  flat.forEach((p, i) => { if (p[2].startsWith("sleeve")) { const { at, out } = place(p); pos.set(at, i * 3); outs.set(i, out); } });
  const facing = { sleeveR: 0, sleeveL: 0 };
  for (const [a, b, c] of tris) if (outs.has(a)) {
    const u = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]), v = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]), n = outs.get(a);
    facing[flat[a][2]] += (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2];
  }
  for (const tri of tris) if (facing[flat[tri[0]][2]] < 0) tri.reverse();
}

/** Sews the pieces around the body and lets them fall. Position based, with small steps; time is fixed, never a clock. */
function drape(drawn, body, cloth, { H, steps }, Delaunator, tell) {
  const { flat, tris, seams, band } = mesh(drawn, H, Delaunator), N = flat.length, size = N * 3;
  const pos = new Float64Array(size), old = new Float64Array(size), vel = new Float64Array(size), away = body.deep + 0.08;
  flat.forEach(([x, y, which], i) => pos.set([x, y + (drawn.pieces.front.waist ? 0 : 0.02), which === "front" ? away : -away], i * 3));
  if (drawn.pieces.sleeve) roll(flat, tris, pos, body.arm(), drawn.pieces.sleeve);
  if (drawn.ring) {
    // A ring of cloth starts as a cone around the waist. Flat in front of the body, its corners would close around the arms.
    const { inner, turn, middle } = drawn.ring, lean = Math.min(0.75, turn / (2 * Math.PI));
    flat.forEach(([x, y, which], i) => {
      const r = Math.hypot(x, middle - y), a = (Math.atan2(x, middle - y) / turn) * 2 * Math.PI, R = Math.max(0.12 * body.scale, inner * (turn / (2 * Math.PI))) + (r - inner) * lean;
      pos.set([R * Math.sin(a), drawn.top - (r - inner) * Math.sqrt(1 - lean * lean), (which === "front" ? 1 : -1) * R * Math.cos(a)], i * 3);
    });
  }
  const apart = seams.map(([a, b]) => Math.hypot(...[0, 1, 2].map((k) => pos[a * 3 + k] - pos[b * 3 + k])));
  const heavy = WEIGHT * cloth.weight, edges = new Map(), bends = [], rest = (a, b) => gap(flat[a], flat[b]);
  for (const [a, b, c] of tris) for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
    const key = Math.min(p, q) * N + Math.max(p, q);
    if (edges.has(key)) bends.push([edges.get(key), r]); else edges.set(key, r);
  }
  // A sewn seam bends like the cloth beside it, not like a hinge.
  const across = [];
  for (let i = 1; i < seams.length; i++) {
    const [[a, c], [b, d]] = [seams[i - 1], seams[i]], one = edges.get(Math.min(a, b) * N + Math.max(a, b)), two = edges.get(Math.min(c, d) * N + Math.max(c, d));
    if (one === undefined || two === undefined) continue;
    const from = (p, u, v) => { const l = rest(u, v), x = (flat[v][0] - flat[u][0]) / l, y = (flat[v][1] - flat[u][1]) / l, X = flat[p][0] - flat[u][0], Y = flat[p][1] - flat[u][1]; return [X * x + Y * y, Math.abs(X * y - Y * x)]; };
    const p = from(one, a, b), q = from(two, c, d);
    across.push([one * 3, two * 3, Math.hypot(p[0] - q[0], p[1] + q[1])]);
  }
  const links = [...edges.keys()].map((key) => [Math.floor(key / N), key % N, 2e-8]).concat(bends.map(([a, b]) => [a, b, 4e-4 * cloth.soft]));
  const L = links.length, la = new Int32Array(L), lb = new Int32Array(L), lr = new Float64Array(L), lc = new Float64Array(L), dt = 1 / FPS / steps;
  links.forEach(([a, b, soft], i) => { la[i] = a * 3; lb[i] = b * 3; lr[i] = rest(a, b); lc[i] = ((soft / heavy) * 1e-3) / (dt * dt); });
  const bend = ((4e-4 * cloth.soft / heavy) * 1e-3) / (dt * dt);
  const pull = (a, b, r, c) => {
    const x = pos[a] - pos[b], y = pos[a + 1] - pos[b + 1], z = pos[a + 2] - pos[b + 2], d = Math.sqrt(x * x + y * y + z * z);
    if (d < 1e-9) return;
    const s = (d - r) / (d * (2 + c));
    pos[a] -= x * s; pos[a + 1] -= y * s; pos[a + 2] -= z * s; pos[b] += x * s; pos[b + 1] += y * s; pos[b + 2] += z * s;
  };
  // The body, measured once on an 8 mm grid and read between its points after that.
  const K = 0.008, o = [-body.wide - 0.1, -0.04, -away - 0.1], W = [2 * body.wide + 0.2, TALL * body.scale + 0.1, 2 * away + 0.2].map((v) => Math.ceil(v / K) + 1), Y = W[0], Z = W[0] * W[1];
  const F = new Float32Array(Z * W[2]);
  for (let k = 0, q = 0; k < W[2]; k++) for (let j = 0; j < W[1]; j++) for (let i = 0; i < W[0]; i++) F[q++] = body.field(o[0] + i * K, o[1] + j * K, o[2] + k * K);
  const near = (X, Yy, Zz) => {
    const x = (X - o[0]) / K, y = (Yy - o[1]) / K, z = (Zz - o[2]) / K, i = x | 0, j = y | 0, k = z | 0;
    if (x < 0 || y < 0 || z < 0 || i >= W[0] - 1 || j >= W[1] - 1 || k >= W[2] - 1) return 1;
    const u = x - i, v = y - j, w = z - k, q = i + W[0] * (j + W[1] * k);
    return (1 - w) * ((1 - v) * ((1 - u) * F[q] + u * F[q + 1]) + v * ((1 - u) * F[q + Y] + u * F[q + Y + 1])) + w * ((1 - v) * ((1 - u) * F[q + Z] + u * F[q + Z + 1]) + v * ((1 - u) * F[q + Z + Y] + u * F[q + Z + Y + 1]));
  };
  // Pieces may touch but not pass through each other: points of two of them that come near are pushed apart, except
  // beside a seam, where they belong together. The list of near ones is made again every few steps.
  const THICK = H * 0.6, REACH = THICK + 0.006, bySeam = new Float64Array(N).fill(Infinity), CELL = REACH, touching = [];
  for (const p of new Set(seams.flat())) for (let i = 0; i < N; i++) if (flat[i][2] === flat[p][2]) bySeam[i] = Math.min(bySeam[i], rest(i, p));
  const cell = (x, y, z) => (Math.floor(x / CELL) + 512) * 1048576 + (Math.floor(y / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
  const LAYER = { front: 0, back: 1, sleeveR: 2, sleeveL: 3 }, layer = Uint8Array.from(flat, (p) => LAYER[p[2]]);
  const findClose = () => {
    const boxes = new Map();
    touching.length = 0;
    // Each point meets those of the pieces before its own, so a pair is found once.
    for (let i = 0; i < N; i++) if (layer[i] < 2) { const key = cell(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), box = boxes.get(key); if (box) box.push(i); else boxes.set(key, [i]); }
    for (let i = 0; i < N; i++) if (layer[i]) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const j of boxes.get(cell(pos[i * 3] + a * CELL, pos[i * 3 + 1] + b * CELL, pos[i * 3 + 2] + c * CELL)) ?? [])
      if (layer[j] < layer[i] && bySeam[i] + bySeam[j] > 2 * THICK && Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 1] - pos[j * 3 + 1], pos[i * 3 + 2] - pos[j * 3 + 2]) < REACH) touching.push(i * 3, j * 3);
  };
  const frames = new Int16Array(FRAMES * size); // tenths of a millimetre
  for (let f = 0; f < FRAMES; f++) {
    for (let i = 0; i < size; i++) frames[f * size + i] = Math.round(pos[i] * 1e4);
    if (f % 33 === 0) tell(`draping ${Math.round((f / FRAMES) * 100)}%`);
    for (let s = 0; s < steps; s++) {
      const sewing = f < SEWING, close = Math.max(0, 1 - (f + s / steps) / SEWING), damp = (sewing ? 0.985 : f > 100 ? 0.996 : 0.9985) ** (24 / steps);
      for (let i = 0; i < size; i++) { old[i] = pos[i]; if (i % 3 === 1 && !sewing) vel[i] -= 9.81 * dt; vel[i] *= damp; pos[i] += vel[i] * dt; }
      for (let i = 0; i < L; i++) pull(la[i], lb[i], lr[i], lc[i]);
      for (let i = 0; i < seams.length; i++) pull(seams[i][0] * 3, seams[i][1] * 3, close * apart[i], 0);
      if (!sewing) for (const [a, b, r] of across) pull(a, b, r, bend);
      if (s % 8 === 0) findClose();
      for (let k = 0; k < touching.length; k += 2) { const a = touching[k], b = touching[k + 1]; if (Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]) < THICK) pull(a, b, THICK, 0); }
      for (const i of band) pos[i * 3 + 1] = drawn.ring ? drawn.top : flat[i][1]; // a skirt's waistband stays at the waist instead of sliding to the hip
      for (let i = 0; i < size; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2], d = near(x, y, z) - GAP;
        if (d >= 0) continue;
        const e = 2e-3;
        let nx = near(x + e, y, z) - near(x - e, y, z), ny = near(x, y + e, z) - near(x, y - e, z), nz = near(x, y, z + e) - near(x, y, z - e);
        const n = Math.hypot(nx, ny, nz) || 1;
        nx /= n; ny /= n; nz /= n;
        pos[i] -= d * nx; pos[i + 1] -= d * ny; pos[i + 2] -= d * nz;
        const mx = pos[i] - old[i], my = pos[i + 1] - old[i + 1], mz = pos[i + 2] - old[i + 2], m = mx * nx + my * ny + mz * nz;
        const tx = mx - m * nx, ty = my - m * ny, tz = mz - m * nz, slide = Math.hypot(tx, ty, tz), hold = slide > 1e-12 ? Math.min(1, (0.35 * -d) / slide) : 0;
        pos[i] -= tx * hold; pos[i + 1] -= ty * hold; pos[i + 2] -= tz * hold;
      }
      for (let i = 0; i < size; i++) vel[i] = (pos[i] - old[i]) / dt;
    }
  }
  const strain = new Float32Array(N), count = new Uint16Array(N), stretch = Array.from({ length: edges.size }, (_, i) => Math.hypot(pos[la[i]] - pos[lb[i]], pos[la[i] + 1] - pos[lb[i] + 1], pos[la[i] + 2] - pos[lb[i] + 2]) / lr[i] - 1);
  stretch.forEach((v, i) => { for (const p of [la[i] / 3, lb[i] / 3]) { strain[p] += v; count[p]++; } });
  let inBody = 0, fast = 0, open = 0;
  for (let i = 0; i < N; i++) { strain[i] /= count[i] || 1; if (body.field(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) < -0.002) inBody++; fast = Math.max(fast, Math.hypot(vel[i * 3], vel[i * 3 + 1], vel[i * 3 + 2])); }
  for (const [a, b] of seams) open = Math.max(open, Math.hypot(...[0, 1, 2].map((k) => pos[a * 3 + k] - pos[b * 3 + k])));
  /** Mean stretch of the threads that go around the body near one height of the pattern. */
  const around = (y) => {
    const all = stretch.filter((_, i) => { const a = flat[la[i] / 3], b = flat[lb[i] / 3]; return !a[2].startsWith("sleeve") && Math.abs((a[1] + b[1]) / 2 - y) < 0.02 && Math.abs(a[1] - b[1]) < 0.002; });
    return all.length ? all.reduce((sum, v) => sum + v, 0) / all.length : 0;
  };
  return { flat, tris: Uint32Array.from(tris.flat()), seams, pos, frames, strain, around, check: { points: N, seam_gap_mm: +(open * 1000).toFixed(2), points_in_body: inBody, still_moving_m_per_s: +fast.toFixed(3) } };
}

// ---- files for the eye

export const weldOf = ({ flat, seams }) => { const weld = Int32Array.from({ length: flat.length }, (_, i) => i); const root = (i) => { while (weld[i] !== i) i = weld[i]; return i; }; for (const [a, b] of seams) { const p = root(a), q = root(b); weld[Math.max(p, q)] = Math.min(p, q); } return weld.map((_, i) => root(i)); };
export const heat = (strain) => { const t = Math.max(0, Math.min(1, strain / 0.08)); return [Math.min(1, 2 * t), Math.min(1, 2 - 2 * t) * 0.8, Math.max(0, 1 - 2 * t)]; };

/** Stripes by the distance from the hem: the colour of each half millimetre, and where every point of the cloth is on that scale. */
function trimOf({ flat }, drawn, { color, stripes }) {
  if (!stripes) return undefined;
  const { count, width, gap: between, from_hem: from } = stripes, far = from + count * (width + between) + 3, rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const rows = Array.from({ length: Math.ceil(far * 20) }, (_, i) => { const d = i / 20 - from, n = Math.floor(d / (width + between)); return rgb(d >= 0 && n < count && d - n * (width + between) < width ? stripes.color : color); });
  const hem = drawn.pieces.front.hem, uv = new Float32Array(flat.length * 2);
  const away = (x, y) => { let best = Infinity; for (let i = 1; i < hem.length; i++) { const [a, b] = [hem[i - 1], hem[i]], u = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((x - a[0]) * u[0] + (y - a[1]) * u[1]) / (u[0] ** 2 + u[1] ** 2))); best = Math.min(best, Math.hypot(x - a[0] - t * u[0], y - a[1] - t * u[1])); } return best; };
  flat.forEach(([x, y, which], i) => uv.set([0.5, which.startsWith("sleeve") ? 1 : Math.min(1, (away(Math.abs(x), y) * 100) / far)], i * 2));
  return { uv, rows };
}

/** A picture one pixel wide, a colour a row. */
function png(rows) {
  const crc = (data) => { let c = ~0; for (const byte of data) { c ^= byte; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([size, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(1, 0); head.writeUInt32BE(rows.length, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(Buffer.from(rows.flatMap((row) => [0, ...row])))), part("IEND", Buffer.alloc(0))]);
}

/** glTF binary: the worn garment (its fit as vertex colours) and the body, for Blender and web viewers. In metres.
 * `extras.plain` is the cloth's own colour: the viewer in Spaces (`model-page.ts`) switches between it and the fit. */
export function toGlb(dressed, body) {
  const chunks = [], views = [], accessors = [];
  let at = 0;
  const put = (array, type, extra = {}) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    views.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
    accessors.push({ bufferView: views.length - 1, componentType: array instanceof Uint32Array ? 5125 : 5126, count: array.length / { SCALAR: 1, VEC2: 2, VEC3: 3 }[type], type, ...extra });
    chunks.push(bytes); at += bytes.length;
    return accessors.length - 1;
  };
  const box = (p) => ({ min: [0, 1, 2].map((k) => p.reduce((m, v, i) => (i % 3 === k && v < m ? v : m), Infinity)), max: [0, 1, 2].map((k) => p.reduce((m, v, i) => (i % 3 === k && v > m ? v : m), -Infinity)) });
  const normals = (p, tris) => {
    const n = new Float32Array(p.length);
    for (let i = 0; i < tris.length; i += 3) {
      const [a, b, c] = [tris[i] * 3, tris[i + 1] * 3, tris[i + 2] * 3], u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
      const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const q of [a, b, c]) for (let k = 0; k < 3; k++) n[q + k] += x[k];
    }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]); if (l) { n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } else n[i + 1] = 1; }
    return n;
  };
  const shape = (p, tris, material, colors, uv) => {
    const attributes = { POSITION: put(p, "VEC3", box(p)), NORMAL: put(normals(p, tris), "VEC3") };
    if (colors) attributes.COLOR_0 = put(colors, "VEC3");
    if (uv) attributes.TEXCOORD_0 = put(uv, "VEC2");
    return { primitives: [{ attributes, indices: put(tris, "SCALAR"), material }] };
  };
  const meshes = [
    ...dressed.map(({ worn, spec, trim }, n) => { const weld = weldOf(worn); return { name: dressed.length > 1 ? spec.garment : "garment", ...shape(Float32Array.from(worn.pos), worn.tris.map((i) => weld[i]), n, Float32Array.from([...worn.strain].flatMap(heat)), trim?.uv) }; }),
    { name: "body", ...shape(body.points, body.tris, dressed.length) },
  ];
  // Stripes are a small picture, one pixel wide, laid by the distance from the hem.
  const images = [], textures = [], cloth = dressed.map(({ spec, trim }) => {
    const look = { metallicFactor: 0, roughnessFactor: FABRICS[spec.fabric].dull };
    if (trim) {
      const file = png(trim.rows), room = Buffer.alloc((4 - (file.length % 4)) % 4);
      views.push({ buffer: 0, byteOffset: at, byteLength: file.length }); chunks.push(file, room); at += file.length + room.length;
      images.push({ bufferView: views.length - 1, mimeType: "image/png" }); textures.push({ source: images.length - 1, sampler: 0 });
      look.baseColorTexture = { index: textures.length - 1 };
    }
    return { name: "cloth", doubleSided: true, extras: { plain: trim ? "#ffffff" : spec.color }, pbrMetallicRoughness: look };
  });
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0", generator: "tara-garment" }, scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map(({ name }, mesh) => ({ name, mesh })), meshes,
    ...(images.length ? { images, textures, samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }] } : {}),
    materials: [...cloth, { name: "body", pbrMetallicRoughness: { baseColorFactor: [0.55, 0.45, 0.37, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: at }], bufferViews: views, accessors,
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(at, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, ...chunks]);
}

/** The scene both videos share; `tara-render3d` runs it beside `data.js`. */
export const VIEW = `import data from "./data.js";
const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
export default (fit) => ({ THREE, scene, camera, seconds, width, height }) => {
  scene.background = new THREE.Color("#e9e4dc");
  scene.add(new THREE.HemisphereLight("#ffffff", "#b9a996", 1.3));
  const sun = new THREE.DirectionalLight("#fff4e4", 2.6); sun.position.set(1.4, 3, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 2.2, bottom: -1.5 }); sun.shadow.normalBias = 0.01; scene.add(sun);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: "#e9e4dc", roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const solid = (points, tris, material) => {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(points, 3)); g.setIndex(new THREE.BufferAttribute(tris, 1)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; return m;
  };
  const man = solid(new Float32Array(raw(data.bodyPoints)), new Uint32Array(raw(data.bodyTris)), new THREE.MeshStandardMaterial({ color: "#c9b8a6", roughness: 0.75 }));
  const turn = new THREE.Group(); turn.add(man); scene.add(turn);
  const moves = data.cloths.map((one) => {
    const all = new Int16Array(raw(one.frames)), weld = new Int32Array(raw(one.weld)), n = one.points, p = new Float32Array(n * 3);
    const cloth = solid(p, new Uint32Array(raw(one.tris)), new THREE.MeshStandardMaterial({ color: fit || one.rows ? "#ffffff" : one.color, vertexColors: fit, roughness: fit ? 0.8 : one.dull, side: THREE.DoubleSide }));
    if (fit) cloth.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(raw(one.heat)), 3));
    else if (one.rows) {
      const map = new THREE.DataTexture(Uint8Array.from(one.rows.flatMap((row) => [...row, 255])), 1, one.rows.length); map.colorSpace = THREE.SRGBColorSpace; map.magFilter = map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
      cloth.material.map = map; cloth.geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(raw(one.uv)), 2));
    }
    turn.add(cloth);
    return (a, b, u, sewn) => {
      for (let i = 0; i < n * 3; i++) p[i] = (all[a * n * 3 + i] * (1 - u) + all[b * n * 3 + i] * u) / 1e4;
      const g = cloth.geometry; g.attributes.position.needsUpdate = true; g.computeVertexNormals();
      const N = g.attributes.normal.array;
      if (sewn) for (let i = 0; i < n; i++) { const w = weld[i]; if (w === i) continue; const v = [0, 1, 2].map((q) => N[i * 3 + q] + N[w * 3 + q]), l = Math.hypot(...v) || 1; v.forEach((x, q) => { N[i * 3 + q] = N[w * 3 + q] = x / l; }); }
    };
  });
  camera.fov = 30; camera.updateProjectionMatrix();
  const far = Math.max(data.tall * 2.3, (data.wide * 2.6) / Math.min(1, width / height));
  const fall = Math.min(5.5, seconds * 0.6);
  return (t) => {
    const at = Math.max(0, Math.min(data.total - 1, (t / fall) * (data.total - 1))), a = Math.floor(at), b = Math.min(data.total - 1, a + 1), u = at - a;
    for (const move of moves) move(a, b, u, at > data.sewn);
    turn.rotation.y = -0.5 + (t > fall ? ((t - fall) / Math.max(0.1, seconds - fall)) * Math.PI * 2 : 0);
    camera.position.set(0, data.tall * 0.62, far); camera.lookAt(0, data.tall * 0.5, 0);
  };
};
`;

const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");

/** What a dressmaker would say about each line, from how far the woven threads had to stretch. */
const verdict = (stretch, roomCm) => (roomCm < 0 ? (roomCm < -2 ? "too tight: woven cloth will not reach" : "tight") : stretch > 0.03 ? "too tight: woven cloth will not reach" : stretch > 0.012 ? "tight" : roomCm < 3 ? "close" : roomCm < 14 ? "easy" : "loose");

/** @returns {Record<string, any>} what is printed and kept in report.json */
export function describe(spec, drawn, pages) {
  const report = { garment: spec.garment, name: spec.name, fabric: spec.fabric, units: "cm", body: spec.body, assumed_measurements: spec.assumed, length: +spec.length.toFixed(1), finished: {}, pages };
  const lines = drawn.ring ? ["waist"] : spec.garment === "skirt" ? ["waist", "hip"] : ["bust", "waist", "hip"], s = drawn.scale;
  for (const key of lines) if (AT[key] * s > drawn.hem + 0.02) report.finished[key] = { body: spec.body[key], garment: spec.body[key] + spec.ease[key], room: spec.ease[key] };
  if (drawn.ring) report.around_the_hem = Math.round((drawn.ring.inner + spec.length / 100) * drawn.ring.turn * 100);
  const over = spec.garment === "skirt" ? spec.body.hip : Math.max(spec.body.bust, spec.body.shoulder * 2.4), narrow = Math.min(...Object.values(report.finished).map((line) => line.garment));
  report.opening = narrow < over + 4 ? `needs a zip or buttons in a side seam (front and back are cut on the fold, so there is no centre seam): its narrowest part is ${narrow} cm and must pass over about ${Math.round(over)} cm` : "can be pulled on without a zip";
  if (drawn.pieces.sleeve) report.sleeve = { length: spec.sleeve, upper_arm: { body: spec.body.arm, garment: spec.body.arm + ARM_ROOM, room: ARM_ROOM }, around_the_end: +spec.sleeve_hem.toFixed(1), cap: +(-drawn.pieces.sleeve.armhole[0][1] * 100).toFixed(1) };
  const sheets = Object.keys(drawn.pieces).flatMap((which) => { const one = sheet(which, drawn, spec, false); return Array(one.count).fill(one); }), beside = sheets.reduce((sum, p) => sum + p.width + 20, 0) <= 1400;
  report.cloth = Math.max(...sheets.map((p) => p.width)) > 1400 ? "a piece is wider than cloth of 140 cm: use less flare" : `about ${Math.ceil((beside ? Math.max(...sheets.map((p) => p.height)) : sheets.reduce((sum, p) => sum + p.height, 0)) / 100 + 1) / 10} m of cloth 140 cm wide`;
  return report;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { paper: { type: "string", default: "a4" }, draft: { type: "boolean", default: false }, "pattern-only": { type: "boolean", default: false } } });
  const [specFile, dir] = positionals;
  if (!specFile || !dir) throw new SpecError("use: tara-garment spec.json out [--paper a4] [--draft] [--pattern-only]");
  let raw;
  try { raw = JSON.parse(readFileSync(specFile, "utf8")); } catch (error) { throw new SpecError(`${specFile}: ${error.message}`); }
  const paper = readPaper(values.paper), specs = readOutfit(raw), files = [], dressed = [], reports = [];
  mkdirSync(dir, { recursive: true });
  const save = (name, data) => { writeFileSync(join(dir, name), data); files.push(name); };
  // Everything that can be refused is refused before anything is written.
  const drawings = specs.map((spec) => { const drawn = drawPattern(spec); return { spec, drawn, pdf: toPdf(drawn, spec, paper) }; });
  for (const { spec, drawn, pdf } of drawings) {
    const own = specs.length > 1 ? `${spec.garment}-` : "";
    reports.push(describe(spec, drawn, pdf.pages));
    save(`${own}pattern.pdf`, pdf.file); save(`${own}drawing.pdf`, toDrawing(drawn, spec)); save(`${own}pattern.svg`, toSvg(drawn, spec)); save(`${own}pattern.dxf`, toDxf(drawn, spec));
  }
  if (!values["pattern-only"]) {
    const { default: Delaunator } = await import("delaunator"), body = makeBody(specs[0].body), shape = bodyMesh(body);
    drawings.forEach(({ spec, drawn }, n) => {
      const began = performance.now(), report = reports[n], worn = drape(drawn, body, FABRICS[spec.fabric], values.draft ? { H: 0.022, steps: 48 } : { H: 0.014, steps: 72 }, Delaunator, (text) => console.error(`${spec.garment}: ${text}`));
      for (const [key, line] of Object.entries(report.finished)) {
        const y = Math.min((key === "bust" ? AT.underarm : AT[key]) * drawn.scale, drawn.top - 0.03), stretch = worn.around(y);
        line.stretch_percent = +(stretch * 100).toFixed(1); line.fit = verdict(stretch, line.room);
      }
      const { check } = worn;
      report.drape = { quality: values.draft ? "draft" : "full", seconds: +((performance.now() - began) / 1000).toFixed(1), ...check };
      if (check.seam_gap_mm > 5 || check.points_in_body > check.points * 0.01 || check.still_moving_m_per_s > 1) report.warning = "the drape did not settle well: do not trust the fit colours of this one";
      dressed.push({ spec, worn, trim: trimOf(worn, drawn, spec) });
    });
    const cloths = dressed.map(({ spec, worn, trim }) => ({ points: worn.flat.length, color: spec.color, dull: FABRICS[spec.fabric].dull, frames: b64(worn.frames), tris: b64(worn.tris), weld: b64(weldOf(worn)), heat: b64(Float32Array.from([...worn.strain].flatMap(heat))), ...(trim ? { uv: b64(trim.uv), rows: trim.rows } : {}) }));
    writeFileSync(join(dir, "data.js"), `export default ${JSON.stringify({ total: FRAMES, sewn: SEWING, tall: TALL * body.scale, wide: body.wide, cloths, bodyPoints: b64(shape.points), bodyTris: b64(shape.tris) })};\n`);
    writeFileSync(join(dir, "view.js"), VIEW);
    save("garment.glb", toGlb(dressed, shape)); save("wear.js", 'import view from "./view.js";\nexport default view(false);\n'); save("fit.js", 'import view from "./view.js";\nexport default view(true);\n');
  }
  const report = specs.length > 1 ? { outfit: raw.name ?? "outfit", garments: reports } : reports[0];
  save("report.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, files }, null, 2));
}

// Not `import.meta.main`: the sandbox runs this through a link in /usr/local/bin.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => { console.error(`tara-garment: ${error instanceof SpecError ? error.message : error.stack}`); process.exit(1); });
}
