#!/usr/bin/env bun
/**
 * tara-tailor: sewing patterns from FreeSewing (MIT, https://freesewing.eu), sewn and draped by Blender (GPL-3.0, run as
 * a program, https://www.blender.org). This file only joins them: it fills in the sizes a person did not give, says which edges of a design
 * are sewn together, and writes the files. The patterns and the cloth physics are theirs.
 *
 *   tara-tailor --help                          how to use it, and what to do when it fails (SKILL.md)
 *   tara-tailor list                            every design, and which can be draped
 *   tara-tailor show charlie                    what one design can change, and the sizes it needs
 *   tara-tailor spec.json out --paper a4        draw it, and drape it if it can be
 *
 * spec.json, in centimetres: { "design": "charlie", "name": "Chinos", "color": "#4a5568", "fabric": "cotton", "fit": "women" or "men",
 *   "body": { "height": 170, "bust": 92, "waist": 74, "hip": 98, "shoulder": 39 }, "measurements": { "inseam": 78 }, "options": { "lengthBonus": 5 }, "seam": 1 }
 * `measurements` are FreeSewing's own names, for anything measured; what is missing is estimated and named in the report.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { AT, FABRICS, TALL, VIEW, bodyMesh, heat, makeBody, readPaper, toGlb, weldOf } from "./garment.mjs";

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const BLENDER = process.env.TARA_BLENDER ?? "/opt/blender/bin/python";
export class SpecError extends Error {}

// ---- sizes

const LENGTHS = ["bustPointToUnderbust", "crotchDepth", "hpsToBust", "hpsToWaistBack", "hpsToWaistFront", "inseam", "shoulderToElbow", "shoulderToWrist", "waistToArmpit", "waistToFloor", "waistToHips", "waistToKnee", "waistToSeat", "waistToUnderbust", "waistToUpperLeg"];
const GROUPS = { chest: ["chest", "highBust", "underbust", "bustFront", "highBustFront", "bustSpan", "biceps"], waist: ["waist", "waistBack"], seat: ["seat", "seatBack", "upperLeg", "crossSeam", "crossSeamFront", "knee"] };
/** How much of a person's height is below the waist, the same as the mannequin's. */
const WAIST = AT.waist / TALL;
const RANGE = { height: [120, 215], bust: [60, 170], waist: [45, 160], hip: [60, 180], shoulder: [28, 60], arm: [16, 60] };

/** FreeSewing wants up to forty sizes; people know five. The rest follow FreeSewing's own standard size nearest to them. */
export function sizes({ fit = "women", body = {}, measurements = {} }, models) {
  if (!["women", "men"].includes(fit)) throw new SpecError("fit must be women or men");
  for (const [key, value] of Object.entries(body)) {
    if (!RANGE[key]) throw new SpecError(`body.${key} is not known; use ${Object.keys(RANGE).join(", ")}, or measurements for the others`);
    if (typeof value !== "number" || value < RANGE[key][0] || value > RANGE[key][1]) throw new SpecError(`body.${key} must be ${RANGE[key].join(" to ")} cm`);
  }
  const all = Object.entries(models).filter(([name]) => (fit === "women" ? /^cisFemaleAdult\d+$/ : /^cisMaleAdult\d+$/).test(name)).map(([, m]) => m);
  const usual = fit === "women" ? { height: 170, bust: 92, waist: 74, hip: 98 } : { height: 178, bust: 100, waist: 86, hip: 102 }, person = { ...usual, ...body };
  const off = (m) => Math.abs(m.chest / 10 - person.bust) + Math.abs(m.waist / 10 - person.waist) + Math.abs(m.seat / 10 - person.hip);
  const near = all.reduce((a, b) => (off(b) < off(a) ? b : a)), out = { ...near };
  const by = { chest: (person.bust * 10) / near.chest, waist: (person.waist * 10) / near.waist, seat: (person.hip * 10) / near.seat }, tall = (person.height * 10 * WAIST) / near.waistToFloor;
  for (const key of LENGTHS) out[key] = near[key] * tall;
  for (const [group, keys] of Object.entries(GROUPS)) for (const key of keys) out[key] = near[key] * by[group];
  out.hips = near.hips * (by.waist + by.seat) / 2;
  // The way through the legs is part depth of the body, part height.
  for (const key of ["crossSeam", "crossSeamFront"]) out[key] = near[key] * (by.seat + tall) / 2;
  for (const key of ["neck", "wrist", "shoulderToShoulder"]) out[key] = near[key] * Math.sqrt(by.chest);
  if (body.shoulder) out.shoulderToShoulder = body.shoulder * 10;
  if (body.arm) out.biceps = body.arm * 10;
  const known = new Set(["chest", "waist", "seat", "shoulderToShoulder", "biceps"].filter((_, i) => body[["bust", "waist", "hip", "shoulder", "arm"][i]] !== undefined));
  for (const [key, value] of Object.entries(measurements)) {
    if (!(key in near)) throw new SpecError(`measurements.${key} is not known; use ${Object.keys(near).join(", ")}`);
    const low = near[key] * 0.4, high = near[key] * 2.2, mm = key === "shoulderSlope" ? value : value * 10;
    if (typeof value !== "number" || mm < low || mm > high) throw new SpecError(`measurements.${key} must be ${Math.ceil(low / 10)} to ${Math.floor(high / 10)} cm`);
    out[key] = mm; known.add(key);
  }
  // Trousers are drawn from the waist to the floor, and people know their inseam: the length follows it.
  if (known.has("inseam")) {
    const legs = out.inseam / near.inseam;
    if (!known.has("waistToFloor")) { out.waistToFloor = out.waistToUpperLeg + out.inseam; known.add("waistToFloor"); }
    if (!known.has("waistToKnee")) out.waistToKnee = out.waistToUpperLeg + (near.waistToKnee - near.waistToUpperLeg) * legs;
  }
  for (const key of Object.keys(out)) if (key !== "shoulderSlope") out[key] = Math.round(out[key]);
  return { mm: out, known, person: { height: person.height, bust: out.chest / 10, waist: out.waist / 10, hip: out.seat / 10, shoulder: Math.min(60, Math.max(28, out.shoulderToShoulder / 10)), arm: out.biceps / 10 } };
}

// ---- which edges are sewn together. A design not named here is a pattern to print, without a drape.

const TOP = { kind: "top" }, TROUSERS = { kind: "trousers" };
export const DRAPES = {
  charlie: { ...TROUSERS, left: "waistband, pockets, fly and belt loops" }, titan: { ...TROUSERS, left: "waistband" },
  teagan: { ...TOP, left: "neck binding" }, aaron: { ...TOP, left: "bindings" }, sven: { ...TOP, left: "ribbing" }, brian: { ...TOP, left: "nothing" },
  simon: { kind: "shirt", left: "collar, cuffs, buttons and placket" }, simone: { kind: "shirt", left: "collar, cuffs, buttons and placket" },
  penelope: { kind: "skirt", left: "waistband" },
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const long = (line) => line.slice(1).reduce((sum, p, i) => sum + dist(p, line[i]), 0);
const spaced = (line, n) => {
  const total = long(line), out = [line[0]];
  let i = 1, gone = 0;
  for (let k = 1; k < n; k++) {
    const want = (total * k) / n;
    while (i < line.length - 1 && gone + dist(line[i], line[i - 1]) < want) { gone += dist(line[i], line[i - 1]); i++; }
    const step = dist(line[i], line[i - 1]), t = step ? (want - gone) / step : 0;
    out.push([0, 1].map((q) => line[i - 1][q] + t * (line[i][q] - line[i - 1][q])));
  }
  return [...out, line.at(-1)];
};

/** A FreeSewing path as points, in millimetres. */
function flatten(path) {
  const out = [];
  for (const op of path.ops) {
    if (op.type === "curve") { const a = out.at(-1), [b, c, d] = [op.cp1, op.cp2, op.to].map((p) => [p.x, p.y]); for (let i = 1; i <= 24; i++) { const t = i / 24, u = 1 - t; out.push([0, 1].map((k) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k])); } }
    else if (op.to) out.push([op.to.x, op.to.y]);
  }
  const line = out.filter((p, i) => !i || dist(p, out[i - 1]) > 0.01);
  if (dist(line[0], line.at(-1)) < 0.05) line.pop();
  return line;
}

/**
 * The outline of a part as named edges from corner to corner. Corners are FreeSewing's point names: "a|b" takes the first there is, "?a"
 * may be missing, and "/a" is reached by a straight line, past a pocket mouth or a placket.
 */
function edgesOf(part, corners, closed = true) {
  const line = flatten(part.paths.seam), found = [];
  for (const text of corners) {
    const bridge = text.includes("/"), maybe = text.includes("?"), names = text.replace(/[/?]/g, "").split("|"), there = names.filter((n) => part.points[n]);
    // A design made from another keeps points it no longer uses (a T-shirt has the wrist of a long sleeve): the ones on the outline count.
    const name = there.find((n) => line.some((q) => dist(q, [part.points[n].x, part.points[n].y]) < 1)) ?? there[0];
    if (!name) { if (maybe) continue; throw new Error(`no point ${names.join(" or ")} in ${part.name}`); }
    const p = [part.points[name].x, part.points[name].y], at = line.reduce((best, q, i) => (dist(p, q) < dist(p, line[best]) ? i : best), 0);
    found.push({ key: names[0], p, at, bridge });
  }
  // Which way around the corners are named: the way in which one turn passes them all.
  const turn = (way) => found.reduce((sum, a, i) => sum + ((way * (found[(i + 1) % found.length].at - a.at) + line.length) % line.length), 0), way = turn(1) <= turn(-1) ? 1 : -1;
  return found.slice(0, closed ? undefined : -1).map((a, i) => {
    const b = found[(i + 1) % found.length], points = [a.p];
    if (!b.bridge) for (let k = a.at + way; ; k += way) { const j = (k + line.length * 2) % line.length; if (j === b.at) break; points.push(line[j]); }
    return { from: a.key, to: b.key, line: [...points, b.p] };
  });
}

const flipped = (edges) => edges.map((e) => ({ ...e, line: e.line.map(([x, y]) => [-x, y]) }));
/** Half a piece, cut on the fold, opened: its other half's corners end in "'". */
const opened = (half) => [...half, ...flipped(half).reverse().map((e) => ({ from: `${e.to}'`, to: `${e.from}'`, line: [...e.line].reverse() }))];

/** The pieces of a design, where they start around the body, and what is sewn to what. */
export function assembly(kind, parts, body) {
  const pieces = [], seams = [], part = (end) => parts[Object.keys(parts).find((k) => k.endsWith(`.${end}`) && !parts[k].hidden && parts[k].paths.seam)];
  const add = (name, edges, place, flip) => pieces.push({ name, edges, place, flip });
  const sew = (a, from, b, to) => seams.push([a, from, b, to]);
  const s = body.scale, waist = AT.waist * s, neck = AT.shoulderNeck * s + 0.012, off = body.deep + 0.035;
  if (kind === "trousers") {
    const front = edgesOf(part("front"), ["styleWaistIn", "/styleWaistOut", "?/slantCurveEnd|pocketFlapBottomIn", "floorOut", "floorIn", "fork"]);
    const back = edgesOf(part("back"), ["styleWaistIn", "?backDartLeft", "?pocketCenter", "?backDartRight", "/styleWaistOut", "?/slantCurveEnd|pocketFlapBottomIn", "floorOut", "floorIn", "fork"]);
    const half = { front: Math.abs(part("front").points.cfSeat?.x ?? part("front").points.seatX.x), back: Math.abs(part("back").points.cbSeat?.x ?? part("back").points.seatX.x) };
    // The part of a leg that reaches between the legs is folded in, so front and back nearly meet there.
    for (const side of [1, -1]) for (const [which, edges, z] of [["front", front, 1], ["back", back, -1]]) {
      const place = ([x, y]) => { const over = Math.abs(x) - half[which]; return [side * (over > 0 ? 0.012 : 0.012 - over / 1000), waist - y / 1000, z * (over > 0 ? Math.max(0.012, off - over / 1000) : off)]; };
      add(`${which}${side}`, edges, place, (side > 0) === (which === "front"));
    }
    const pocket = front.some((e) => e.to === "slantCurveEnd");
    for (const side of [1, -1]) {
      const [f, b] = [`front${side}`, `back${side}`];
      if (pocket) { sew(f, ["styleWaistOut", "slantCurveEnd"], b, ["styleWaistOut", "slantCurveEnd"]); sew(f, ["slantCurveEnd", "floorOut"], b, ["slantCurveEnd", "floorOut"]); } else sew(f, ["styleWaistOut", "floorOut"], b, ["styleWaistOut", "floorOut"]);
      sew(f, ["fork", "floorIn"], b, ["fork", "floorIn"]);
      if (back.some((e) => e.to === "pocketCenter")) sew(b, ["pocketCenter", "backDartLeft"], b, ["pocketCenter", "backDartRight"]);
    }
    for (const which of ["front", "back"]) sew(`${which}1`, ["styleWaistIn", "fork"], `${which}-1`, ["styleWaistIn", "fork"]);
    const dart = back.some((e) => e.to === "pocketCenter");
    return { pieces, seams, waist: [1, -1].map((side) => [side, [`front${side}`, ["styleWaistIn", "styleWaistOut"]], ...(dart ? [[`back${side}`, ["styleWaistOut", "backDartRight"]], [`back${side}`, ["backDartLeft", "styleWaistIn"]]] : [[`back${side}`, ["styleWaistOut", "styleWaistIn"]]])]) };
  }
  if (kind === "skirt") {
    const place = (z) => ([x, y]) => [x / 1000, waist - y / 1000, z * off];
    for (const [which, z] of [["front", 1], ["back", -1]]) {
      const half = edgesOf(part(which), ["lWaist", "?dart1Start", "?dart1Middle", "?dart1End", "?dart2Start", "?dart2Middle", "?dart2End", "rWaist", "rHem", "lHem"], false);
      add(which, opened(half), place(z), z < 0);
      for (const n of [1, 2]) if (half.some((e) => e.to === `dart${n}Middle`)) for (const q of ["", "'"]) sew(which, [`dart${n}Middle${q}`, `dart${n}Start${q}`], which, [`dart${n}Middle${q}`, `dart${n}End${q}`]);
    }
    for (const q of ["", "'"]) sew("front", [`rWaist${q}`, `rHem${q}`], "back", [`rWaist${q}`, `rHem${q}`]);
    const top = (which, q) => { const names = pieces.find((p) => p.name === which).edges.map((e) => e.from).filter((n) => !n.endsWith("'") && /Waist$|dart\dStart|dart\dEnd/.test(n)), out = []; for (let i = 0; i + 1 < names.length; i += 2) out.push([which, [`${names[i]}${q}`, `${names[i + 1]}${q}`]]); return out; };
    return { pieces, seams, waist: ["", "'"].map((q) => [q ? -1 : 1, ...top("front", q), ...top("back", q).reverse().map(([w, [a, b]]) => [w, [b, a]])]) };
  }
  const flat = (z, side = 1) => ([x, y]) => [(side * x) / 1000, neck - y / 1000, z * off], shirt = kind === "shirt";
  const NECK = "neck|hps|strapLeft", TIP = "shoulder|strapRight", HEM = "hem|hips";
  if (shirt) {
    const half = edgesOf(part("frontLeft"), ["cfNeck", NECK, TIP, "armhole", HEM, "/cfHem", "/cfNeck"], false);
    add("front1", half, flat(1), false); add("front-1", half, flat(1, -1), true);
    sew("front1", ["cfHem", "cfNeck"], "front-1", ["cfHem", "cfNeck"]);
    add("back", opened(edgesOf(part("back"), ["cbYoke", "armholeYokeSplit", "armhole", HEM, "cbHem"], false)), flat(-1), true);
    add("yoke", opened(edgesOf(part("yoke"), ["cbNeck", NECK, TIP, "armholeYokeSplit", "cbYoke"], false)), flat(-1), true);
    for (const q of ["", "'"]) { const f = q ? "front-1" : "front1"; sew(f, ["neck", "shoulder"], "yoke", [`neck${q}`, `shoulder${q}`]); sew(f, ["armhole", "hem"], "back", [`armhole${q}`, `hem${q}`]); sew("yoke", [`armholeYokeSplit${q}`, `cbYoke${q}`], "back", [`armholeYokeSplit${q}`, `cbYoke${q}`]); }
  } else {
    for (const [which, mid, z] of [["front", "cf", 1], ["back", "cb", -1]]) add(which, opened(edgesOf(part(which), [`${mid}Neck|cNeck`, NECK, TIP, "armhole", HEM, `${mid}Hem|cbHem|cfHem|cxHem|${mid}Hips`], false)), flat(z), z < 0);
    for (const q of ["", "'"]) { sew("front", [`neck${q}`, `shoulder${q}`], "back", [`neck${q}`, `shoulder${q}`]); sew("front", [`armhole${q}`, `hem${q}`], "back", [`armhole${q}`, `hem${q}`]); }
  }
  const sleeve = part("sleeve");
  if (sleeve) {
    const edges = edgesOf(sleeve, ["bicepsRight", "sleeveTip", "bicepsLeft", "wristLeft|hemLeft", "wristRight|hemRight"]), cap = edges.find((e) => e.from === "sleeveTip");
    if (shirt) { // The back of the cap meets two pieces: cut it where the yoke ends.
      const share = (name, a, b) => long(pieces.find((p) => p.name === name).edges.find((e) => e.from === a && e.to === b).line), up = share("yoke", "shoulder", "armholeYokeSplit"), down = share("back", "armholeYokeSplit", "armhole");
      const fine = spaced(cap.line, 200), at = Math.round((200 * up) / (up + down));
      edges.splice(edges.indexOf(cap), 1, { from: "sleeveTip", to: "split", line: fine.slice(0, at + 1) }, { from: "split", to: "bicepsLeft", line: fine.slice(at) });
    }
    const top = Math.min(...edges.flatMap((e) => e.line.map((p) => p[1]))), wide = Math.max(...edges.flatMap((e) => e.line.map((p) => p[0]))) * 2, R = Math.max(wide / 2000 / Math.PI, 0.052), [a, b, c] = body.arm();
    for (const side of [1, -1]) {
      const place = ([x, y]) => {
        // A tube around the arm: the middle of the sleeve is above, its long seam below, its front in front.
        const upper = Math.hypot(b[0] - a[0], b[1] - a[1]); let t = (y - top) / 1000 + 0.03, from = a, to = b;
        if (t > upper) { t -= upper; from = b; to = c; }
        const l = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]), u = from.map((v, k) => (to[k] - v) / l), turn = (x / wide) * 2 * Math.PI * 0.94, out = [-u[1], u[0]], n = Math.hypot(...out);
        return [side * (from[0] + u[0] * t + (R * Math.cos(turn) * out[0]) / n), from[1] + u[1] * t + (R * Math.cos(turn) * out[1]) / n, from[2] + u[2] * t + R * Math.sin(turn)];
      };
      const name = `sleeve${side}`, q = side > 0 ? "" : "'";
      add(name, edges, place, side > 0);
      sew(name, ["bicepsRight", "wristRight"], name, ["bicepsLeft", "wristLeft"]);
      if (shirt) { sew(name, ["bicepsRight", "sleeveTip"], side > 0 ? "front1" : "front-1", ["armhole", "shoulder"]); sew(name, ["split", "sleeveTip"], "yoke", [`armholeYokeSplit${q}`, `shoulder${q}`]); sew(name, ["bicepsLeft", "split"], "back", [`armhole${q}`, `armholeYokeSplit${q}`]); }
      else { sew(name, ["bicepsRight", "sleeveTip"], "front", [`armhole${q}`, `shoulder${q}`]); sew(name, ["bicepsLeft", "sleeveTip"], "back", [`armhole${q}`, `shoulder${q}`]); }
    }
  }
  return { pieces, seams };
}

/** Points on every edge and inside every piece. Two edges that are sewn get as many points as each other. */
export function weave({ pieces, seams, waist = [] }, H, body) {
  const byName = Object.fromEntries(pieces.map((p) => [p.name, { ...p, edges: p.edges.map((e) => ({ ...e, n: Math.max(1, Math.round(long(e.line) / H)) })) }]));
  const edge = (name, [from, to]) => { const e = byName[name].edges, i = e.findIndex((x) => (x.from === from && x.to === to) || (x.from === to && x.to === from)); if (i < 0) throw new Error(`no edge ${from} to ${to} in ${name}`); return [e[i], e[i].from !== from]; };
  // Seams that meet along one edge pass the number on, so go over them until nothing changes.
  for (let again = true; again; ) { again = false; for (const [a, from, b, to] of seams) { const [p] = edge(a, from), [q] = edge(b, to), n = Math.max(p.n, q.n); if (p.n !== n || q.n !== n) { p.n = q.n = n; again = true; } } }
  const rest = [], start = [], laid = [], hold = [];
  let shift = 0;
  for (const p of Object.values(byName)) {
    const base = rest.length, flat = [];
    for (const e of p.edges) { e.first = base + flat.length; flat.push(...spaced(e.line, e.n).slice(0, -1)); }
    const border = flat.length, xs = flat.map((q) => q[0]), ys = flat.map((q) => q[1]);
    p.edges.forEach((e) => { e.ids = Array.from({ length: e.n + 1 }, (_, i) => base + ((e.first - base + i) % border)); });
    const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], row = (H * Math.sqrt(3)) / 2;
    for (let j = 0, y = box[2] + row / 2; y < box[3]; j++, y += row) for (let x = box[0] + (j % 2 ? H / 2 : 0); x < box[1]; x += H) {
      let inside = false, near = Infinity;
      for (let i = 0; i < border; i++) {
        const a = flat[i], b = flat[(i + 1) % border], u = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((x - a[0]) * u[0] + (y - a[1]) * u[1]) / (u[0] ** 2 + u[1] ** 2 || 1)));
        near = Math.min(near, Math.hypot(x - a[0] - t * u[0], y - a[1] - t * u[1]));
        if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      }
      if (inside && near > H * 0.55) flat.push([x, y]);
    }
    laid.push({ base, border, flat: flat.map(([x, y]) => [x / 1000, -y / 1000]), flip: p.flip });
    for (const q of flat) {
      rest.push([q[0] / 1000 + shift, -q[1] / 1000, 0]);
      // Nothing may start inside the body: Blender would push it out on whichever side is nearer.
      const at = p.place(q);
      for (let k = 0; k < 30; k++) {
        const d = body.field(...at); if (d > 0.006) break;
        const e = 2e-3, g = [0, 1, 2].map((i) => { const m = [...at], o = [...at]; m[i] += e; o[i] -= e; return body.field(...m) - body.field(...o); }), l = Math.hypot(...g) || 1;
        g.forEach((v, i) => { at[i] += ((0.008 - d) * v) / l; });
      }
      start.push(at);
    }
    shift += (box[1] - box[0]) / 1000 + 0.2;
  }
  // The waist's edge goes around the body in order, from the middle of the front to the middle of the back.
  for (const [side, ...run] of waist) {
    const line = run.flatMap(([name, ends]) => { const [e, back] = edge(name, ends), ids = back ? [...e.ids].reverse() : e.ids; return ids.map((id, i) => [id, i ? long(e.line) / e.n : 0]); }), whole = line.reduce((sum, [, step]) => sum + step, 0);
    const ring = (y, away) => { const out = []; for (let i = 0; i <= 90; i++) { const t = (i * Math.PI) / 90, u = [Math.sin(t), Math.cos(t)]; let r = 0.03; while (r < 0.5 && body.field(r * u[0], y, r * u[1]) < away) r += 0.001; out.push([r * u[0], r * u[1]]); } return out; };
    let gone = 0;
    for (const [id, step] of line) {
      gone += step;
      const y = start[id][1], tight = ring(y, 0.004), more = Math.max(0, (whole / 1000 - long(tight)) / Math.PI), at = ring(y, 0.004 + more), l = long(at);
      let left = (gone / whole) * l, i = 1;
      while (i < at.length - 1 && dist(at[i], at[i - 1]) < left) { left -= dist(at[i], at[i - 1]); i++; }
      const t = Math.min(1, left / (dist(at[i], at[i - 1]) || 1));
      hold.push([id, [side * (at[i - 1][0] + t * (at[i][0] - at[i - 1][0])), y, at[i - 1][1] + t * (at[i][1] - at[i - 1][1])]]);
    }
  }
  const pairs = seams.flatMap(([a, from, b, to]) => { const [p, x] = edge(a, from), [q, y] = edge(b, to), u = x ? [...p.ids].reverse() : p.ids, w = y ? [...q.ids].reverse() : q.ids; return u.map((i, k) => [i, w[k]]); }).filter(([a, b]) => a !== b);
  const once = new Map(pairs.map(([a, b]) => [a < b ? `${a},${b}` : `${b},${a}`, [a, b]]));
  return { pieces: laid, rest, start, seams: [...once.values()], hold };
}

const CLOTH = { cotton: [0.25, 25, 8, 0.6], linen: [0.28, 28, 8, 1], denim: [0.55, 45, 20, 5], wool: [0.4, 25, 10, 1.5], satin: [0.2, 20, 5, 0.15], chiffon: [0.1, 15, 3, 0.05] };
const FRAMES = 132, SEWN = 40;

function drape(kind, parts, body, shape, fabric, draft) {
  const plan = assembly(kind, parts, body), woven = weave(plan, draft ? 22 : 15, body), [mass, stretch, shear, bend] = CLOTH[fabric], room = mkdtempSync(join(tmpdir(), "tailor-"));
  try {
    const xyz = (a) => Array.from({ length: a.length / 3 }, (_, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]);
    writeFileSync(join(room, "in.json"), JSON.stringify({ ...woven, body: { points: xyz(shape.points), tris: xyz(shape.tris) }, frames: FRAMES, sewn: SEWN, quality: draft ? 6 : 10, pull: 6, friction: 8, fabric: { mass, stretch, shear, bend } }));
    const began = performance.now(), run = spawnSync(BLENDER, [join(HERE, "drape.py"), join(room, "in.json"), join(room, "out.bin")], { stdio: ["ignore", "ignore", "pipe"], timeout: 540_000 });
    if (run.status !== 0) throw new Error(`Blender stopped: ${String(run.stderr).slice(-600)}`);
    const file = readFileSync(join(room, "out.bin")), all = file.buffer.slice(file.byteOffset, file.byteOffset + file.length), [n, t] = new Uint32Array(all, 0, 2);
    const tris = new Uint32Array(all, 8, t * 3), moved = new Float32Array(all, 8 + t * 12), size = n * 3, pos = moved.slice((FRAMES - 1) * size), before = moved.subarray((FRAMES - 2) * size, (FRAMES - 1) * size);
    if (!pos.every(Number.isFinite)) throw new Error("the drape flew apart");
    const strain = new Float32Array(n), count = new Uint16Array(n), { rest, seams } = woven;
    for (let i = 0; i < tris.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]].map(([p, q]) => [tris[i + p], tris[i + q]])) {
      const v = Math.hypot(...[0, 1, 2].map((k) => pos[a * 3 + k] - pos[b * 3 + k])) / Math.hypot(rest[a][0] - rest[b][0], rest[a][1] - rest[b][1]) - 1;
      for (const p of [a, b]) { strain[p] += v; count[p]++; }
    }
    let inside = 0, open = 0, fast = 0;
    for (let i = 0; i < n; i++) { strain[i] /= count[i] || 1; if (body.field(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) < -0.004) inside++; fast = Math.max(fast, 24 * Math.hypot(...[0, 1, 2].map((k) => pos[i * 3 + k] - before[i * 3 + k]))); }
    const gaps = seams.map(([a, b]) => Math.hypot(...[0, 1, 2].map((k) => pos[a * 3 + k] - pos[b * 3 + k]))).sort((a, b) => a - b);
    open = gaps[Math.floor(gaps.length * 0.99)];
    const stretch99 = [...strain].sort((a, b) => a - b)[Math.floor(n * 0.95)];
    // Blender leaves sewn edges a hair apart: the picture and the model join them, once they have met.
    for (let f = SEWN; f < FRAMES; f++) for (const [a, b] of seams) {
      const p = f * size + a * 3, q = f * size + b * 3;
      if (Math.hypot(moved[p] - moved[q], moved[p + 1] - moved[q + 1], moved[p + 2] - moved[q + 2]) < 0.012) for (let k = 0; k < 3; k++) moved[p + k] = moved[q + k] = (moved[p + k] + moved[q + k]) / 2;
    }
    pos.set(moved.subarray((FRAMES - 1) * size));
    const frames = Int16Array.from(moved, (v) => Math.max(-32000, Math.min(32000, Math.round(v * 1e4))));
    return { flat: rest, tris: Uint32Array.from(tris), seams, pos, frames, strain, check: { points: n, seconds: +((performance.now() - began) / 1000).toFixed(1), seam_gap_mm: +(open * 1000).toFixed(1), points_in_body: inside, still_moving_m_per_s: +fast.toFixed(3), stretch_percent: +(stretch99 * 100).toFixed(1) } };
  } finally { rmSync(room, { recursive: true, force: true }); }
}

// ---- the command

const words = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");
export async function open(name) {
  if (!/^[a-z]{2,20}$/.test(name ?? "")) throw new SpecError("design must be a name from: tara-tailor list");
  const { designs } = await import("@freesewing/collection");
  if (!Object.hasOwn(designs, name)) throw new SpecError(`no design ${name}; see: tara-tailor list`);
  const pack = await import(`@freesewing/${name}`);
  return { Design: designs[name], about: pack.about, text: pack.i18n?.en ?? {} };
}
const settings = (config) => Object.entries(config.options).flatMap(([key, o]) => {
  if (typeof o !== "object" || o.hidden) return [];
  if (o.pct !== undefined) return [[key, { usual: o.pct, min: o.min, max: o.max, unit: "%" }]];
  if (o.deg !== undefined) return [[key, { usual: o.deg, min: o.min, max: o.max, unit: "degrees" }]];
  if (o.count !== undefined) return [[key, { usual: o.count, min: o.min, max: o.max }]];
  if (o.bool !== undefined) return [[key, { usual: o.bool, one_of: [true, false] }]];
  return o.list ? [[key, { usual: o.dflt, one_of: o.list }]] : [];
});
const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");

async function main() {
  const { values, positionals: [first, dir = "out"] } = parseArgs({ allowPositionals: true, options: { paper: { type: "string", default: "a4" }, "pattern-only": { type: "boolean" }, draft: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (values.help || first === "help") { console.log(readFileSync(join(HERE, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "")); return; }
  if (!first) throw new SpecError("usage: tara-tailor list | show DESIGN | spec.json out [--paper a4] [--pattern-only]. Everything about it: tara-tailor --help");
  if (first === "list") {
    const { designs } = await import("@freesewing/collection");
    for (const name of Object.keys(designs)) console.log(`${name}${DRAPES[name] ? " (3D)" : ""}: ${((await open(name)).about?.description ?? "").replace(/^A FreeSewing (pattern|design) (for|that) /, "")}`);
    return;
  }
  if (first === "show") {
    const { Design, about, text } = await open(dir), config = new Design().getConfig();
    console.log(JSON.stringify({ design: dir, about: about?.description, drape: DRAPES[dir] ? `yes, without ${DRAPES[dir].left}` : "no: a pattern to print only", measurements: config.measurements, optional: config.optionalMeasurements, options: Object.fromEntries(settings(config).map(([key, o]) => [key, { ...(text.o?.[key]?.d ? { what: text.o[key].d.slice(0, 140) } : {}), ...o }])) }, null, 1));
    return;
  }
  const began = performance.now(), raw = JSON.parse(readFileSync(first, "utf8")), { design, name = design, color = "#4a5568", fabric = "cotton", fit, body: girths, measurements, options = {}, seam = 1, ...rest } = raw;
  if (Object.keys(rest).length) throw new SpecError(`${Object.keys(rest).join(", ")} is not known; design settings go in options`);
  if (typeof name !== "string" || !name.length || name.length > 60) throw new SpecError("name must be 1 to 60 letters");
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new SpecError("color must look like #4a5568");
  if (!Object.hasOwn(CLOTH, fabric)) throw new SpecError(`fabric must be one of ${Object.keys(CLOTH).join(", ")}`);
  if (typeof seam !== "number" || seam < 0 || seam > 3) throw new SpecError("seam must be 0 to 3 cm");
  const paper = readPaper(values.paper), { Design, about, text } = await open(design), models = await import("@freesewing/models"), { mm, known, person } = sizes({ fit, body: girths, measurements }, models);
  const config = new Design().getConfig(), allowed = Object.fromEntries(settings(config)), chosen = {};
  for (const [key, value] of Object.entries(options)) {
    const o = Object.hasOwn(allowed, key) && allowed[key];
    if (!o) throw new SpecError(`options.${key} is not known for ${design}; see: tara-tailor show ${design}`);
    if (o.one_of ? !o.one_of.includes(value) : typeof value !== "number" || value < o.min || value > o.max) throw new SpecError(`options.${key} must be ${o.one_of ? o.one_of.join(", ") : `${o.min} to ${o.max}${o.unit ? ` ${o.unit}` : ""}`}`);
    chosen[key] = o.unit === "%" ? value / 100 : value;
  }
  const { pluginTheme, plugin } = await import("@freesewing/plugin-theme"), tr = (await import("@freesewing/plugin-annotations")).i18n?.en ?? {};
  const make = (more) => new Design({ measurements: mm, options: chosen, sa: seam * 10, complete: true, expand: true, margin: 6, ...more });
  const drawn = make({}).use(pluginTheme ?? plugin); drawn.draft();
  const wrong = drawn.setStores[0].logs?.error ?? [];
  if (wrong.length) throw new SpecError(`FreeSewing could not draw this: ${String(wrong[0]?.message ?? wrong[0]).slice(0, 200)}`);
  // FreeSewing leaves its words as keys, for the program that shows them to fill in.
  const say = (key) => { const k = key.trim(), v = text.p?.[k] ?? text.s?.[k] ?? tr[k] ?? tr[k.replace(/^plugin-annotations:/, "")]; return typeof v === "string" ? v : k.replace(/^plugin-annotations:/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); };
  const svg = drawn.render().replace(/(<(?:tspan|textPath)[^>]*>)([^<]+)/g, (_, tag, keys) => tag + words(keys.split(",").map((k) => (/^plugin-annotations:|^[a-z][A-Za-z]+$/.test(k.trim()) ? k.trim().split(" ").map(say).join(" ") : k)).join(" ")));
  mkdirSync(dir, { recursive: true });
  const files = [], save = (file, data) => { writeFileSync(join(dir, file), data); files.push(file); };
  save("pattern.svg", svg);
  const print = spawnSync("python3", [join(HERE, "tiles.py"), join(dir, "pattern.svg"), dir, JSON.stringify(paper === "roll" ? null : paper), name], { encoding: "utf8", timeout: 120_000 });
  if (print.status !== 0) throw new Error(`the pattern could not be printed: ${print.stderr.slice(-400)}`);
  const pages = JSON.parse(print.stdout); files.push("pattern.pdf", "drawing.pdf");
  const needs = [...config.measurements, ...config.optionalMeasurements];
  const report = {
    design, name, from: `FreeSewing ${about?.version ?? ""}`.trim(), about: about?.description?.replace(/^A FreeSewing /, "A "), pieces: Object.entries(drawn.parts[0]).filter(([, x]) => !x.hidden).map(([key]) => { const cut = drawn.setStores[0].cutlist?.[key]?.materials ?? {}; return `${say(key.replace(/^.*\./, ""))}${Object.entries(cut).map(([m, list]) => `, cut ${list.reduce((sum, c) => sum + c.cut, 0)} ${m}${list[0].onFold ? " on the fold" : ""}`).join("")}`; }),
    sheet_cm: pages.sheet_cm, pages: pages.pages, estimated_cm: Object.fromEntries(needs.filter((k) => !known.has(k)).map((k) => [k, k === "shoulderSlope" ? mm[k] : +(mm[k] / 10).toFixed(1)])), measured: needs.filter((k) => known.has(k)),
    warnings: (drawn.setStores[0].logs?.warn ?? []).map((w) => String(w?.message ?? w).slice(0, 160)).slice(0, 4), seconds: 0,
  };
  const recipe = DRAPES[design];
  if (recipe && !values["pattern-only"]) {
    const plain = make({ sa: 0 }); plain.draft();
    const body = makeBody(person, recipe.kind === "trousers"), shape = bodyMesh(body), look = { garment: design, color, fabric }, worn = drape(recipe.kind, plain.parts[0], body, shape, fabric, values.draft), dressed = [{ spec: look, worn }];
    report.drape = { by: "Blender", left_out: recipe.left, ...worn.check };
    if (worn.check.seam_gap_mm > 8 || worn.check.points_in_body > worn.check.points * 0.02 || worn.check.still_moving_m_per_s > 0.6) report.drape.warning = "the drape did not settle well: show it as a rough look only";
    const cloths = [{ points: worn.flat.length, color, dull: FABRICS[fabric].dull, frames: b64(worn.frames), tris: b64(worn.tris), weld: b64(weldOf(worn)), heat: b64(Float32Array.from([...worn.strain].flatMap(heat))) }];
    writeFileSync(join(dir, "data.js"), `export default ${JSON.stringify({ total: FRAMES, sewn: SEWN, tall: TALL * body.scale, wide: body.wide, cloths, bodyPoints: b64(shape.points), bodyTris: b64(shape.tris) })};\n`);
    writeFileSync(join(dir, "view.js"), VIEW);
    save("garment.glb", toGlb(dressed, shape)); save("wear.js", 'import view from "./view.js";\nexport default view(false);\n'); save("fit.js", 'import view from "./view.js";\nexport default view(true);\n');
  } else if (!recipe) report.drape = "this design is a pattern to print only: no 3D yet";
  report.seconds = +((performance.now() - began) / 1000).toFixed(1);
  save("report.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, files }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => { console.error(`tara-tailor: ${error instanceof SpecError || error.constructor?.name === "SpecError" ? error.message : error.stack}`); process.exit(1); });
}
