import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/**
 * Vector shapes for the Images editor, kept in the same `.pen` designs Tara draws with (`crates/design`, whose engine is
 * `crates/pentool`). The editor holds shapes as a plain list and draws the simple ones itself, at once. What a browser
 * canvas would draw differently (text, groups, pictures, blends) comes from the core as a small drawing, its `art`, so
 * the screen shows what the export will. Saving sends only what changed, so Tara and the person can both be editing.
 */

/** `art` is anything the editor has no tools for (a group, a picture, a joined path): it can be moved, sized and styled. */
export type Kind = "rect" | "ellipse" | "line" | "text" | "path" | "art";

/** A point on a path with its two curve handles (absolute; equal to the point when the corner is sharp). */
export type PathNode = { x: number; y: number; ax: number; ay: number; bx: number; by: number };
export type PathData = { nodes: PathNode[]; closed: boolean };

export type Shape = {
  id: string;
  kind: Kind;
  /** A line runs from (x, y) to (x + width, y + height); the sizes there can be negative. */
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  radius: number;
  text: string;
  fontSize: number;
  family: string;
  bold: boolean;
  /** Only for `path`. */
  path: PathData | null;
  opacity: number;
  /** Degrees, around the shape's own middle. */
  rotate: number;
  shadow: Shadow | null;
  /** Two colours across the shape, in place of `fill`. */
  gradient: Gradient | null;
  italic: boolean;
  align: "left" | "center" | "right";
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
  /** Has something only the core can draw (a blend, dashes, wrapped text), so its art is shown even while it is out of date. */
  extra: boolean;
  art: Art | null;
  /** The one picture this is, or holds (a photo cut to a frame is a group). Changing `picture` swaps it in place. */
  photo: Photo | null;
};
/** `picture` is `space/file`, as the design names it; `box` is where it is in the shape, in parts of the shape's size. */
export type Photo = { id: string; picture: string; fit: "cover" | "contain" | "fill"; box: [number, number, number, number]; own: boolean; turned: boolean };
export type Shadow = { x: number; y: number; blur: number; color: string };
export type Gradient = { angle: number; from: string; to: string };
/** The core's drawing of a shape: where it goes, the shape's own box, and what the shape was like when it was drawn. */
export type Art = { key: string; x: number; y: number; width: number; height: number; box: Rect; of: string; at: { x: number; y: number } };
type Rect = { x: number; y: number; width: number; height: number };

export type DesignFile = { name: string; bytes: number; updatedAt: string };
export type Opened = { name: string; width: number; height: number; background: string; shapes: Shape[]; revision: number; ground?: HTMLImageElement };
/** A background as the design holds it: a colour, or a gradient written as JSON. `set-canvas` takes what this gives. */
export const asPaint = (background: string): unknown => (background.startsWith("{") ? JSON.parse(background) : background);

export const NAME = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_SHAPES = 500;
const MAX_CANVAS = 4096;

/** Moves every point of a path. */
export const shiftPath = (path: PathData, dx: number, dy: number): PathData => ({
  closed: path.closed,
  nodes: path.nodes.map((q) => ({ x: q.x + dx, y: q.y + dy, ax: q.ax + dx, ay: q.ay + dy, bx: q.bx + dx, by: q.by + dy })),
});

const sharp = (q: PathNode) => q.ax === q.x && q.ay === q.y && q.bx === q.x && q.by === q.y;
/** SVG path data (absolute M, L, C, Z) for a path. */
export function pathD(path: PathData): string {
  const f = (v: number) => Math.round(v * 100) / 100;
  const { nodes, closed } = path;
  if (!nodes.length) return "";
  let d = `M ${f(nodes[0]!.x)} ${f(nodes[0]!.y)}`;
  const segment = (from: PathNode, to: PathNode) => {
    const straight = from.bx === from.x && from.by === from.y && to.ax === to.x && to.ay === to.y;
    d += straight ? ` L ${f(to.x)} ${f(to.y)}` : ` C ${f(from.bx)} ${f(from.by)} ${f(to.ax)} ${f(to.ay)} ${f(to.x)} ${f(to.y)}`;
  };
  for (let i = 1; i < nodes.length; i++) segment(nodes[i - 1]!, nodes[i]!);
  if (closed && nodes.length > 2) { if (!sharp(nodes[0]!) || !sharp(nodes[nodes.length - 1]!)) segment(nodes[nodes.length - 1]!, nodes[0]!); d += " Z"; }
  return d;
}

/** Reads the path data the editor writes (absolute M, L, C, Z); anything else (arcs, relative moves) returns null. */
export function parseD(d: string): PathData | null {
  const tokens = d.match(/[MLCZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  if (!tokens || d.replace(/[MLCZ\s,.\d+\-e]/gi, "") !== "") return null;
  const nodes: PathNode[] = [];
  let closed = false;
  let i = 0;
  const take = (count: number) => {
    const out: number[] = [];
    for (let k = 0; k < count; k++) { const v = Number(tokens[i++]); if (!Number.isFinite(v)) return null; out.push(v); }
    return out;
  };
  while (i < tokens.length) {
    const cmd = tokens[i++]!;
    if (cmd === "M" || cmd === "L") {
      const v = take(2); if (!v || (cmd === "M" && nodes.length)) return null;
      nodes.push({ x: v[0]!, y: v[1]!, ax: v[0]!, ay: v[1]!, bx: v[0]!, by: v[1]! });
    } else if (cmd === "C") {
      const v = take(6); const prev = nodes[nodes.length - 1];
      if (!v || !prev) return null;
      prev.bx = v[0]!; prev.by = v[1]!;
      nodes.push({ x: v[4]!, y: v[5]!, ax: v[2]!, ay: v[3]!, bx: v[4]!, by: v[5]! });
    } else if (cmd === "Z" || cmd === "z") closed = true;
    else return null;
  }
  return nodes.length ? { nodes, closed } : null;
}

export const shapeId = () => `s${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;

export function newShape(kind: Kind, patch: Partial<Shape> = {}): Shape {
  return {
    id: shapeId(), kind, x: 0, y: 0, width: 120, height: 80,
    fill: kind === "line" ? null : "#e5484d", stroke: kind === "line" ? "#111111" : null,
    strokeWidth: kind === "line" ? 4 : 0, radius: 0, text: "Text", fontSize: 32, family: "sans-serif", bold: false, path: null,
    opacity: 1, rotate: 0, shadow: null, gradient: null, italic: false, align: "left", cap: "round", join: "round", extra: false, art: null, photo: null, ...patch,
  };
}

/** The box a shape covers, always with positive sizes (lines and dragged shapes may run backwards). */
export function boundsOf(shape: Shape) {
  if (shape.kind === "path" && shape.path?.nodes.length) {
    const xs = shape.path.nodes.flatMap((q) => [q.x, q.ax, q.bx]);
    const ys = shape.path.nodes.flatMap((q) => [q.y, q.ay, q.by]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  const x = Math.min(shape.x, shape.x + shape.width);
  const y = Math.min(shape.y, shape.y + shape.height);
  return { x, y, width: Math.abs(shape.width), height: Math.abs(shape.height) };
}

/** Where a shape is, in one point that moves with it. */
const anchorOf = (shape: Shape) => (shape.kind === "path" ? boundsOf(shape) : { x: shape.x, y: shape.y });
const looks = new WeakMap<Shape, string>();
/** Everything about a shape but its place: when this is as it was, the core's drawing of it is still right. */
function lookOf(shape: Shape) {
  let look = looks.get(shape);
  if (look === undefined) {
    const { x, y } = anchorOf(shape);
    look = JSON.stringify([{ ...shape, id: 0, art: 0, x: 0, y: 0, path: 0 }, shape.path ? pathD(shiftPath(shape.path, -x, -y)) : null]);
    looks.set(shape, look);
  }
  return look;
}
/** How far the shape moved since the core drew it, or null when that drawing no longer shows it. */
function moved(shape: Shape) {
  if (!shape.art || shape.art.of !== lookOf(shape)) return null;
  const now = anchorOf(shape);
  return { x: now.x - shape.art.at.x, y: now.y - shape.art.at.y };
}

/** Whether the core should draw this one: the canvas here only comes close. */
export const wantsArt = (shape: Shape) =>
  (shape.kind === "text" || shape.kind === "art" || shape.extra || shape.opacity < 1 || shape.rotate !== 0 || Boolean(shape.shadow || shape.gradient)) && moved(shape) === null;

/** Before the first line's baseline, as part of the size (`ASCENT` in `crates/pentool/src/text.rs`). */
const ASCENT = 0.95;
const LINE = 1.2;
const textFont = (shape: Shape) => `${shape.italic ? "italic " : ""}${shape.bold ? "700 " : ""}${shape.fontSize}px ${shape.family}`;

/** The box a text shape takes: the core's when it has drawn this text, else measured on a canvas. */
export function textBox(ctx: CanvasRenderingContext2D, shape: Shape): Rect {
  const by = shape.rotate ? null : moved(shape);
  if (by && shape.art) { const { box } = shape.art; return { ...box, x: box.x + by.x, y: box.y + by.y }; }
  ctx.save();
  ctx.font = textFont(shape);
  const lines = shape.text.split("\n");
  const width = Math.max(4, ...lines.map((line) => ctx.measureText(line).width));
  ctx.restore();
  const left = shape.align === "center" ? width / 2 : shape.align === "right" ? width : 0;
  return { x: shape.x - left, y: shape.y, width, height: shape.fontSize * (1.25 + LINE * (lines.length - 1)) };
}
/** The box to put handles on, before the shape's own turn. */
export const boxOf = (ctx: CanvasRenderingContext2D, shape: Shape): Rect => (shape.kind === "text" ? textBox(ctx, shape) : boundsOf(shape));

// The core's drawings by key: the same drawing is fetched and decoded once.
const drawings = new Map<string, HTMLImageElement>();
const rasters = new Map<string, { scale: number; canvas: HTMLCanvasElement }>();
async function keepDrawing(key: string, svg: string) {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  drawings.set(key, image);
}
/** Forgets drawings no open design shows. */
function dropDrawings(used: ReadonlySet<string>) {
  if (drawings.size < 300) return;
  for (const key of drawings.keys()) if (!used.has(key)) { drawings.delete(key); rasters.delete(key); }
}

/** Draws the core's picture of a shape. A sharp copy is kept for the zoom in use, so moving around costs a copy, not an SVG. */
function paintArt(ctx: CanvasRenderingContext2D, art: Art, x: number, y: number, width: number, height: number) {
  const image = drawings.get(art.key);
  if (!image || width <= 0 || height <= 0) return false;
  const now = ctx.getTransform();
  const real = Math.hypot(now.a, now.b);
  const scale = Math.min(2 ** (Math.ceil(Math.log2(real) * 2) / 2), 4096 / Math.max(art.width, art.height));
  let raster = rasters.get(art.key);
  if (raster?.scale !== scale) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(art.width * scale));
    canvas.height = Math.max(1, Math.round(art.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    raster = { scale, canvas };
    rasters.set(art.key, raster);
  }
  ctx.drawImage(raster.canvas, x, y, width, height);
  return true;
}

/** The fill of a shape on a canvas: its colour, or its gradient across the box (CSS angles, as the engine takes them). */
function inkOf(ctx: CanvasRenderingContext2D, shape: Shape, b: Rect): string | CanvasGradient | null {
  if (!shape.gradient) return shape.fill;
  const turn = (shape.gradient.angle * Math.PI) / 180, dx = Math.sin(turn), dy = -Math.cos(turn);
  const reach = (Math.abs(b.width * dx) + Math.abs(b.height * dy)) / 2, cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const ink = ctx.createLinearGradient(cx - dx * reach, cy - dy * reach, cx + dx * reach, cy + dy * reach);
  ink.addColorStop(0, shape.gradient.from);
  ink.addColorStop(1, shape.gradient.to);
  return ink;
}

/** Draws one shape: the core's drawing while that is up to date, else the closest the canvas can do until the next one comes. */
export function paint(ctx: CanvasRenderingContext2D, shape: Shape) {
  const { art } = shape;
  const by = art ? moved(shape) : null;
  if (art && by && paintArt(ctx, art, art.x + by.x, art.y + by.y, art.width, art.height)) return;
  if (art && (shape.extra || shape.kind === "art")) {
    // Out of date, but nearer than anything drawn here: stretched to the new box.
    const now = boxOf(ctx, shape), sx = now.width / (art.box.width || 1), sy = now.height / (art.box.height || 1);
    ctx.save();
    ctx.globalAlpha *= shape.kind === "art" ? shape.opacity : 1;
    paintArt(ctx, art, now.x + (art.x - art.box.x) * sx, now.y + (art.y - art.box.y) * sy, art.width * sx, art.height * sy);
    ctx.restore();
    return;
  }
  if (shape.kind === "art") return;
  const b = boxOf(ctx, shape);
  ctx.save();
  if (shape.rotate) {
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate((shape.rotate * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.globalAlpha *= shape.opacity;
  if (shape.shadow) {
    // A canvas shadow is measured in screen pixels, whatever the zoom.
    const now = ctx.getTransform(), real = Math.hypot(now.a, now.b);
    ctx.shadowColor = shape.shadow.color;
    ctx.shadowBlur = shape.shadow.blur * real;
    ctx.shadowOffsetX = shape.shadow.x * real;
    ctx.shadowOffsetY = shape.shadow.y * real;
  }
  ctx.lineJoin = shape.join;
  ctx.lineCap = shape.cap;
  const ink = inkOf(ctx, shape, b);
  ctx.beginPath();
  if (shape.kind === "rect") {
    const r = Math.min(shape.radius, b.width / 2, b.height / 2);
    if (r > 0) ctx.roundRect(b.x, b.y, b.width, b.height, r);
    else ctx.rect(b.x, b.y, b.width, b.height);
  } else if (shape.kind === "ellipse") {
    ctx.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2, 0, 0, Math.PI * 2);
  } else if (shape.kind === "line") {
    ctx.moveTo(shape.x, shape.y);
    ctx.lineTo(shape.x + shape.width, shape.y + shape.height);
  } else if (shape.kind === "path") {
    const nodes = shape.path?.nodes ?? [];
    if (nodes.length) ctx.moveTo(nodes[0]!.x, nodes[0]!.y);
    const seg = (from: PathNode, to: PathNode) => ctx.bezierCurveTo(from.bx, from.by, to.ax, to.ay, to.x, to.y);
    for (let i = 1; i < nodes.length; i++) seg(nodes[i - 1]!, nodes[i]!);
    if (shape.path?.closed && nodes.length > 2) { seg(nodes[nodes.length - 1]!, nodes[0]!); ctx.closePath(); }
  } else {
    ctx.font = textFont(shape);
    ctx.textAlign = shape.align;
    if (ink) { ctx.fillStyle = ink; shape.text.split("\n").forEach((line, i) => ctx.fillText(line, shape.x, shape.y + shape.fontSize * (ASCENT + LINE * i))); }
    ctx.restore();
    return;
  }
  const filled = ink && shape.kind !== "line" && (shape.kind !== "path" || shape.path?.closed);
  if (filled) { ctx.fillStyle = ink; ctx.fill(); }
  if (shape.stroke && shape.strokeWidth > 0) {
    if (filled) ctx.shadowColor = "transparent";
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    ctx.stroke();
  }
  ctx.restore();
}

/** The top shape under a point, or null. Lines are hit near the stroke. */
export function hit(ctx: CanvasRenderingContext2D, shapes: Shape[], at: { x: number; y: number }, slop: number): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]!;
    if (s.kind === "line") {
      const dx = s.width, dy = s.height;
      const len = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((at.x - s.x) * dx + (at.y - s.y) * dy) / len));
      if (Math.hypot(at.x - (s.x + t * dx), at.y - (s.y + t * dy)) <= Math.max(slop, s.strokeWidth / 2)) return s;
      continue;
    }
    const b = boxOf(ctx, s);
    if (s.rotate) {
      const turn = (-s.rotate * Math.PI) / 180, cx = b.x + b.width / 2, cy = b.y + b.height / 2, dx = at.x - cx, dy = at.y - cy;
      const x = cx + dx * Math.cos(turn) - dy * Math.sin(turn), y = cy + dx * Math.sin(turn) + dy * Math.cos(turn);
      if (x >= b.x - slop && x <= b.x + b.width + slop && y >= b.y - slop && y <= b.y + b.height + slop) return s;
      continue;
    }
    if (at.x >= b.x - slop && at.x <= b.x + b.width + slop && at.y >= b.y - slop && at.y <= b.y + b.height + slop) return s;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ to and from .pen

/** Colours the editor keeps as they are: hex with or without alpha, and rgb()/rgba()/hsl()/hsla(). Anything else is "none". */
const CSS_COLOUR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\([0-9.,%\s/deg-]+\))$/;
const colour = (value: string | null) => (value && CSS_COLOUR.test(value) ? value : "none");
const n = (value: number) => Math.round(value * 100) / 100;

type Operation = Record<string, unknown>;

/** Where and what a shape is, in the engine's words. */
function geometryOf(shape: Shape): Operation {
  const b = boundsOf(shape);
  switch (shape.kind) {
    case "text": return { content: shape.text || " ", x: n(shape.x), y: n(shape.y + shape.fontSize * ASCENT), font_family: shape.family, font_size: n(shape.fontSize), font_weight: shape.bold ? 700 : 400, italic: shape.italic, align: shape.align };
    case "path": return { d: shape.path ? pathD(shape.path) : "" };
    case "ellipse": return { cx: n(b.x + b.width / 2), cy: n(b.y + b.height / 2), radius_x: n(Math.max(0.5, b.width / 2)), radius_y: n(Math.max(0.5, b.height / 2)) };
    case "line": return { x1: n(shape.x), y1: n(shape.y), x2: n(shape.x + shape.width), y2: n(shape.y + shape.height) };
    case "rect": return { x: n(b.x), y: n(b.y), width: n(Math.max(1, b.width)), height: n(Math.max(1, b.height)), radius: n(shape.radius) };
    default: return {};
  }
}
/** How it looks. */
function styleOf(shape: Shape): Operation {
  const open = shape.kind === "line" || (shape.kind === "path" && !shape.path?.closed);
  const { gradient } = shape;
  return {
    ...(shape.kind === "art" ? {} : {
      ...(shape.kind === "line" ? {} : { fill: open ? "none" : gradient ? { type: "linear", angle: n(gradient.angle), stops: [{ offset: 0, color: gradient.from }, { offset: 1, color: gradient.to }] } : colour(shape.fill) }),
      ...(shape.kind === "text" ? {} : { stroke: colour(shape.stroke), stroke_width: n(shape.strokeWidth), linecap: shape.cap, linejoin: shape.join }),
    }),
    opacity: n(shape.opacity), shadow: shape.shadow, rotate: n(shape.rotate),
  };
}
const TYPES = { rect: "put-shape", ellipse: "put-shape", line: "put-shape", path: "put-path", text: "put-text", art: "" } as const;

/** The operation that writes a new shape. */
export function toOperation(shape: Shape): Operation {
  const { opacity, shadow, rotate, ...look } = styleOf(shape);
  const type = TYPES[shape.kind];
  return {
    type, ...(type === "put-shape" ? { shape: shape.kind } : {}), id: shape.id, ...geometryOf(shape), ...look,
    ...(opacity === 1 ? {} : { opacity }), ...(shadow ? { shadow } : {}), ...(rotate ? { rotate } : {}),
  };
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What turns `before` into `after`, naming only what changed: what the editor does not know about a shape stays. */
function changesOf(before: Shape, after: Shape): Operation[] {
  const out: Operation[] = [];
  const from = anchorOf(before), to = anchorOf(after);
  if (after.kind === "art") {
    if (after.width !== before.width || after.height !== before.height) out.push({ type: "place", id: after.id, x: n(after.x), y: n(after.y), width: n(Math.max(1, after.width)), height: n(Math.max(1, after.height)) });
    else if (from.x !== to.x || from.y !== to.y) out.push({ type: "move", ids: [after.id], dx: n(to.x - from.x), dy: n(to.y - from.y) });
    if (after.photo && before.photo && after.photo.picture !== before.photo.picture) out.push({ type: "set", id: after.photo.id, picture: after.photo.picture });
  }
  const was: Operation = { ...geometryOf(before), ...styleOf(before) };
  const now: Operation = { ...geometryOf(after), ...styleOf(after) };
  const keys = Object.fromEntries(Object.entries(now).filter(([key, value]) => !same(value, was[key])));
  if (Object.keys(keys).length) out.push({ type: "set", id: after.id, ...keys });
  return out;
}

type Node = Record<string, unknown>;
const record = (value: unknown): Node => (value && typeof value === "object" ? (value as Node) : {});
const num = (value: unknown, otherwise = 0) => (typeof value === "number" && Number.isFinite(value) ? value : otherwise);
const style = (node: Node, key: string): unknown => {
  const entry = record(record(node.style)[key]);
  return entry.fallback ?? (typeof record(node.style)[key] === "string" ? record(node.style)[key] : undefined);
};
const paintOf = (value: unknown) => (typeof value === "string" && CSS_COLOUR.test(value) ? value : null);
const one = <const T extends string>(value: unknown, list: readonly T[], otherwise: NoInfer<T>): T => list.find((item) => item === value) ?? otherwise;

/** A gradient this editor can hold: two solid stops, end to end. */
function gradientOf(value: unknown): Gradient | null {
  const paint = record(value), stops = Array.isArray(paint.stops) ? paint.stops.map(record) : [];
  if (paint.type !== "linear" || stops.length !== 2 || num(stops[0]!.offset) !== 0 || num(stops[1]!.offset, 1) !== 1) return null;
  const from = paintOf(stops[0]!.color), to = paintOf(stops[1]!.color);
  return from && to ? { angle: num(paint.angle, 180), from, to } : null;
}
/** The turn in a transform that only turns, else null. */
function turnOf(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (!Array.isArray(value) || value.length < 6) return null;
  const [a, b, c, d] = value.map((v) => num(v)) as [number, number, number, number];
  if (Math.abs(a - d) > 1e-4 || Math.abs(b + c) > 1e-4 || Math.abs(Math.hypot(a, b) - 1) > 1e-4) return null;
  return n((Math.atan2(b, a) * 180) / Math.PI);
}

export type Part = Rect & { id: string; box: [number, number, number, number]; key: string; svg?: string | null };

/** The one picture in an object, or null when it has none or several. */
function photoOf(node: Node, [x, y, width, height]: Part["box"]): Photo | null {
  const found: { node: Node; turned: boolean }[] = [];
  const look = (one: Node, turned: boolean) => {
    const now = turned || Array.isArray(one.transform);
    if (one.kind === "image") found.push({ node: one, turned: now });
    if (Array.isArray(one.children)) for (const child of one.children) look(record(child), now);
  };
  look(node, false);
  const only = found.length === 1 ? found[0]! : null;
  if (!only || typeof only.node.id !== "string" || typeof only.node.picture !== "string" || width <= 0 || height <= 0) return null;
  const part = (value: number) => Math.round(value * 10_000) / 10_000;
  return {
    id: only.node.id, picture: only.node.picture, fit: one(only.node.fit, ["cover", "contain", "fill"], "cover"), own: only.node === node, turned: only.turned,
    box: [part((num(only.node.x) - x) / width), part((num(only.node.y) - y) / height), part(num(only.node.width) / width), part(num(only.node.height) / height)],
  };
}

/** One object of the document as a shape, or null when there is nothing to show or grab. */
function shapeOf(node: Node, part: Part | undefined): Shape | null {
  const id = typeof node.id === "string" ? node.id : null;
  if (!id) return null;
  const fill = style(node, "fill"), stroke = style(node, "stroke"), gradient = gradientOf(fill), rotate = turnOf(node.transform);
  const shadow = node.shadow ? record(node.shadow) : null;
  const dash = record(node.style).dash;
  const base: Partial<Shape> = {
    id, fill: paintOf(fill), gradient, stroke: paintOf(stroke), strokeWidth: num(style(node, "stroke_width")), rotate: rotate ?? 0, opacity: num(node.opacity, 1),
    cap: one(style(node, "stroke_linecap"), ["butt", "round", "square"], "butt"), join: one(style(node, "stroke_linejoin"), ["miter", "round", "bevel"], "miter"),
    shadow: shadow ? { x: num(shadow.x), y: num(shadow.y), blur: num(shadow.blur), color: typeof shadow.color === "string" ? shadow.color : "#000000" } : null,
    extra: Boolean(node.blend) || num(node.blur) > 0 || (Array.isArray(dash) && dash.length > 0) || (Boolean(record(fill).type) && !gradient) || Boolean(record(stroke).type),
  };
  let shape: Shape | null = null;
  if (rotate !== null) switch (node.kind) {
    case "rect":
      if (num(node.radius_x) === num(node.radius_y)) shape = newShape("rect", { ...base, x: num(node.x), y: num(node.y), width: num(node.width), height: num(node.height), radius: num(node.radius_x) });
      break;
    case "ellipse": {
      const rx = num(node.radius_x), ry = num(node.radius_y);
      shape = newShape("ellipse", { ...base, x: num(node.cx) - rx, y: num(node.cy) - ry, width: rx * 2, height: ry * 2 });
      break;
    }
    case "line":
      shape = newShape("line", { ...base, fill: null, gradient: null, x: num(node.x1), y: num(node.y1), width: num(node.x2) - num(node.x1), height: num(node.y2) - num(node.y1) });
      break;
    case "text": {
      const fontSize = num(node.font_size, 24);
      shape = newShape("text", {
        ...base, strokeWidth: 0, x: num(node.x), y: num(node.y) - fontSize * ASCENT, text: typeof node.content === "string" ? node.content : "", fontSize,
        family: typeof node.font_family === "string" ? node.font_family : "sans-serif", bold: num(node.font_weight, 400) >= 600, italic: node.italic === true,
        align: one(node.align, ["left", "center", "right"], "left"),
        extra: base.extra || typeof node.width === "number" || num(node.letter_spacing) !== 0 || num(node.line_height, LINE) !== LINE,
      });
      break;
    }
    case "path": {
      const path = typeof node.d === "string" && !node.even_odd ? parseD(node.d) : null;
      // The pen's open lines have no fill; one drawn with a fill is shown as the core draws it.
      if (path) shape = newShape("path", { ...base, path, extra: base.extra || (!path.closed && Boolean(base.fill || gradient)) });
      break;
    }
  }
  if (!shape) {
    if (!part) return null;
    const [x, y, width, height] = part.box;
    shape = newShape("art", { id, x, y, width, height, opacity: base.opacity, shadow: base.shadow, fill: null, photo: photoOf(node, part.box) });
  }
  if (part) {
    const [x, y, width, height] = part.box;
    shape.art = { key: part.key, x: part.x, y: part.y, width: part.width, height: part.height, box: { x, y, width, height }, of: lookOf(shape), at: { x: anchorOf(shape).x, y: anchorOf(shape).y } };
  }
  return shape;
}

/** Reads a design: its first page's shapes, bottom first, with the core's drawing of those the canvas cannot do itself. */
export function parseDesign(name: string, source: string, parts: Part[] = []): Opened {
  const doc = record(JSON.parse(source));
  const page = record((Array.isArray(doc.pages) ? doc.pages : [])[0]);
  const canvas = record(page.canvas);
  const drawn = new Map(parts.map((part) => [part.id, part]));
  const shapes = (Array.isArray(page.layers) ? page.layers.map(record) : [])
    .filter((layer) => layer.visible !== false)
    .flatMap((layer) => (Array.isArray(layer.nodes) ? layer.nodes.map(record) : []))
    .filter((node) => node.visible !== false)
    .flatMap((node) => shapeOf(node, drawn.get(String(node.id))) ?? []);
  const background = typeof canvas.background === "string" ? canvas.background : canvas.background ? JSON.stringify(canvas.background) : "#ffffff";
  return {
    name, background, shapes, revision: num(doc.revision),
    width: Math.min(MAX_CANVAS, Math.max(1, Math.round(num(canvas.width, 1024)))),
    height: Math.min(MAX_CANVAS, Math.max(1, Math.round(num(canvas.height, 1024)))),
  };
}

// ------------------------------------------------------------------------------------------------ two people at once

type Known = ReadonlyMap<string, Shape>;
export const knownOf = (shapes: Shape[]): Map<string, Shape> => new Map(shapes.map((shape) => [shape.id, shape]));
const equal = (a: Shape, b: Shape) => a === b || (lookOf(a) === lookOf(b) && same(anchorOf(a), anchorOf(b)));

/** Both sides' changes since `base`: each shape keeps what was changed here and takes the rest from there. */
export function mergeShapes(base: Known, here: Shape[], there: Shape[]): Shape[] {
  const mine = knownOf(here), theirs = knownOf(there);
  const one = (remote: Shape): Shape => {
    const local = mine.get(remote.id)!, was = base.get(remote.id);
    if (was && !equal(was, local) && local.kind === remote.kind) {
      const out = { ...remote } as Record<string, unknown>;
      for (const key of Object.keys(local) as (keyof Shape)[]) if (key !== "art" && key !== "extra" && !same(local[key], was[key])) out[key] = local[key];
      return out as Shape;
    }
    return equal(local, remote) && local.art?.key === remote.art?.key ? local : remote;
  };
  // Deleted here since: stays deleted. New there: comes in. New here: stays, on top.
  const out = there.filter((shape) => mine.has(shape.id) || !base.has(shape.id)).map((shape) => (mine.has(shape.id) ? one(shape) : shape));
  // One only the core can draw (after an undo here) cannot be written back.
  out.push(...here.filter((shape) => !theirs.has(shape.id) && !base.has(shape.id) && shape.kind !== "art"));
  // An order changed here wins over the order there.
  const both = (id: string) => base.has(id) && mine.has(id) && theirs.has(id);
  const before = [...base.keys()].filter(both), after = here.map((shape) => shape.id).filter(both);
  if (before.some((id, i) => id !== after[i])) {
    const at = new Map(here.map((shape, i) => [shape.id, i]));
    const sorted = out.filter((shape) => at.has(shape.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
    return out.map((shape) => (at.has(shape.id) ? sorted.shift()! : shape));
  }
  return out;
}

/** The operations that bring the design the core has (`there`) to the shapes here. */
export function designChanges(there: Known, here: Shape[]): Operation[] {
  const ids = new Set(here.map((shape) => shape.id));
  const gone = [...there.keys()].filter((id) => !ids.has(id));
  const out: Operation[] = gone.length ? [{ type: "delete", ids: gone }] : [];
  for (const shape of here) {
    const was = there.get(shape.id);
    if (!was) out.push(...(shape.kind === "art" ? [] : [toOperation(shape)]));
    else if (was !== shape) out.push(...changesOf(was, shape));
  }
  // New shapes land on top; from the first one out of place, each is brought to the front in turn.
  const now = [...[...there.keys()].filter((id) => ids.has(id)), ...here.filter((shape) => !there.has(shape.id)).map((shape) => shape.id)];
  const first = here.findIndex((shape, i) => shape.id !== now[i]);
  if (first >= 0) out.push(...here.slice(first).map((shape) => ({ type: "order", id: shape.id, to: "front" })));
  return out;
}

// ------------------------------------------------------------------------------------------------ the core

export const designApps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

/** One edit takes 200 operations and 100,000 bytes; stay under both. */
export function inRuns<T>(operations: T[], most = 180, bytes = 80_000): T[][] {
  const runs: T[][] = [];
  let size = 0;
  for (const operation of operations) {
    const weight = new TextEncoder().encode(JSON.stringify(operation)).length + 1;
    const last = runs[runs.length - 1];
    if (!last || last.length >= most || size + weight > bytes) { runs.push([operation]); size = weight; }
    else { last.push(operation); size += weight; }
  }
  return runs;
}

const result = async <T>(action: string, input: Record<string, unknown>) => (await designApps.run("design", action, input)).result as T;

export const designClient = {
  list: () => result<{ designs: DesignFile[] }>("list_designs", {}),
  /** The design now, with its drawings ready to paint. Drawings already here are not sent again. */
  open: async (name: string): Promise<Opened> => {
    const read = await result<{ design: string; cut: boolean; parts?: Part[]; ground?: string | null }>("read_design", { name, full: true, has: [...drawings.keys()].slice(-1000) });
    if (read.cut) throw new Error("This design is too large to open here.");
    const parts = read.parts ?? [];
    // One drawing that cannot be read leaves its shape plain, not the whole design shut.
    await Promise.all(parts.map((part) => (part.svg ? keepDrawing(part.key, part.svg).catch(() => undefined) : undefined)));
    dropDrawings(new Set(parts.map((part) => part.key)));
    const opened = parseDesign(name, read.design, parts);
    // A gradient or see-through background comes drawn by the core. Unreadable is an error: white would hide white text.
    if (read.ground) {
      opened.ground = new Image();
      opened.ground.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(read.ground)}`;
      await opened.ground.decode();
    }
    return opened;
  },
  create: (name: string, width: number, height: number, background: string, shapes: Shape[]) => {
    const operations = [...(background === "#ffffff" ? [] : [{ type: "set-canvas", background: asPaint(background) }]), ...shapes.filter((shape) => shape.kind !== "art").map(toOperation)];
    return result<{ revision: number }>("create_design", { name, width, height, ...(operations.length ? { operations } : {}) });
  },
  /** Sends what changed; free. Answers the revision that made. */
  save: async (name: string, operations: Operation[]) => {
    let revision = 0, runs = 0;
    for (const run of inRuns(operations)) { revision = (await result<{ revision: number }>("edit_design", { name, operations: run })).revision; runs++; }
    return { revision, runs };
  },
  /** The design as a file, drawn by the core. */
  export: async (name: string, format: "png" | "svg" | "pdf") => {
    const made = await result<{ data: string; mime: string }>("export_design", { name, format, screen: true });
    return new Blob([Uint8Array.from(atob(made.data), (c) => c.charCodeAt(0))], { type: made.mime });
  },
};

/**
 * Calls `onChange` with the new revision (0 when it is not known) each time anyone writes the design, as the core pushes it over
 * one server-sent stream; reconnects after a drop. Stop it with the signal.
 */
export async function watchDesign(name: string, onChange: (revision: number) => void, signal: AbortSignal) {
  let wait = 1000;
  let again = false;
  while (!signal.aborted) {
    try {
      const { authorization: bearer } = await authorization(undefined, signal);
      const response = await fetch(`/v1/designs/${encodeURIComponent(name)}/events`, { headers: { authorization: bearer }, signal });
      if (!response.ok || !response.body) throw new Error("no stream");
      wait = 1000;
      // What was drawn while the stream was down sent no event here.
      if (again) onChange(0);
      again = true;
      const reader = response.body.getReader();
      const text = new TextDecoder();
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        rest += text.decode(value, { stream: true });
        const parts = rest.split("\n\n");
        rest = parts.pop() ?? "";
        const last = parts.findLast((part) => part.includes("event: changed"));
        if (last) onChange(Number(/^data: ?(\d+)/m.exec(last)?.[1] ?? 0));
      }
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((done) => setTimeout(done, wait));
    wait = Math.min(wait * 2, 15000);
  }
}
