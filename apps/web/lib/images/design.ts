import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/**
 * Vector shapes for the Images editor, kept in the same `.pen` designs Tara draws with (`crates/design`, pentool).
 * The editor holds shapes as a plain list and draws them itself on its canvas, so looking at a design costs the server
 * nothing; only Open and Save call the core (one short pentool run per save, no credit). A shape is written with the
 * exact operation keys pentool takes (checked against pentool 0.30) and read back from the document's nodes.
 */

export type Kind = "rect" | "ellipse" | "line" | "text" | "path";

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
};

export type DesignFile = { name: string; bytes: number; updatedAt: string };
export type Opened = { name: string; width: number; height: number; background: string; shapes: Shape[]; foreign: number };

export const NAME = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_SHAPES = 150;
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
    strokeWidth: kind === "line" ? 4 : 0, radius: 0, text: "Text", fontSize: 32, family: "sans-serif", bold: false, path: null, ...patch,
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

/** The box a text shape takes, measured on a canvas. */
export function textBox(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.save();
  ctx.font = textFont(shape);
  const width = Math.max(4, ctx.measureText(shape.text).width);
  ctx.restore();
  return { x: shape.x, y: shape.y, width, height: shape.fontSize * 1.2 };
}
const textFont = (shape: Shape) => `${shape.bold ? "700 " : ""}${shape.fontSize}px ${shape.family}`;

/** Draws one shape. Text sits with its top at `y`, the way pentool places it. */
export function paint(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const b = boundsOf(shape);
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
  } else if (shape.kind === "path" && shape.path) {
    const { nodes, closed } = shape.path;
    if (!nodes.length) { ctx.restore(); return; }
    ctx.moveTo(nodes[0]!.x, nodes[0]!.y);
    const seg = (from: PathNode, to: PathNode) => ctx.bezierCurveTo(from.bx, from.by, to.ax, to.ay, to.x, to.y);
    for (let i = 1; i < nodes.length; i++) seg(nodes[i - 1]!, nodes[i]!);
    if (closed && nodes.length > 2) { seg(nodes[nodes.length - 1]!, nodes[0]!); ctx.closePath(); }
  } else {
    ctx.font = textFont(shape);
    ctx.textBaseline = "top";
    if (shape.fill) { ctx.fillStyle = shape.fill; ctx.fillText(shape.text, shape.x, shape.y); }
    ctx.restore();
    return;
  }
  if (shape.fill && shape.kind !== "line" && (shape.kind !== "path" || shape.path?.closed)) { ctx.fillStyle = shape.fill; ctx.fill(); }
  if (shape.stroke && shape.strokeWidth > 0) { ctx.strokeStyle = shape.stroke; ctx.lineWidth = shape.strokeWidth; ctx.stroke(); }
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
    const b = s.kind === "text" ? textBox(ctx, s) : boundsOf(s);
    if (at.x >= b.x - slop && at.x <= b.x + b.width + slop && at.y >= b.y - slop && at.y <= b.y + b.height + slop) return s;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ to and from .pen

/** Colours the editor keeps as they are: hex with or without alpha, and rgb()/rgba()/hsl()/hsla(). Anything else is "none". */
const CSS_COLOUR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\([0-9.,%\s/deg-]+\))$/;
const colour = (value: string | null) => (value && CSS_COLOUR.test(value) ? value : "none");
const n = (value: number) => Math.round(value * 100) / 100;

/** The pentool operation that writes this shape (replacing it if it is already in the document). */
export function toOperation(shape: Shape): Record<string, unknown> {
  const base = { id: shape.id, layer: "layer-1", mode: "replace" };
  const b = boundsOf(shape);
  if (shape.kind === "text") {
    return { type: "put-text", ...base, content: shape.text || " ", x: n(shape.x), y: n(shape.y), font_family: shape.family, font_size: n(shape.fontSize), font_weight: shape.bold ? 700 : 400, fill: colour(shape.fill) };
  }
  if (shape.kind === "path" && shape.path) {
    return { type: "put-path", ...base, d: pathD(shape.path), fill: shape.path.closed ? colour(shape.fill) : "none", stroke: colour(shape.stroke), stroke_width: n(shape.strokeWidth) };
  }
  const paintKeys = { fill: shape.kind === "line" ? "none" : colour(shape.fill), stroke: colour(shape.stroke), stroke_width: n(shape.strokeWidth) };
  if (shape.kind === "ellipse") {
    return { type: "put-shape", shape: "ellipse", ...base, cx: n(b.x + b.width / 2), cy: n(b.y + b.height / 2), radius_x: n(Math.max(0.5, b.width / 2)), radius_y: n(Math.max(0.5, b.height / 2)), ...paintKeys };
  }
  if (shape.kind === "line") {
    return { type: "put-shape", shape: "line", ...base, x1: n(shape.x), y1: n(shape.y), x2: n(shape.x + shape.width), y2: n(shape.y + shape.height), ...paintKeys };
  }
  return { type: "put-shape", shape: shape.radius > 0 ? "rrect" : "rect", ...base, x: n(b.x), y: n(b.y), width: n(Math.max(1, b.width)), height: n(Math.max(1, b.height)), ...(shape.radius > 0 ? { radius: n(shape.radius) } : {}), ...paintKeys };
}

/** Hide a shape the person deleted (the design tools cannot remove a node, so it is taken out of view). */
export const hideOperation = (id: string) => ({ type: "set-property", id, property: "visible", value: false });

type Node = Record<string, unknown>;
const record = (value: unknown): Node => (value && typeof value === "object" ? (value as Node) : {});
const num = (value: unknown, otherwise = 0) => (typeof value === "number" && Number.isFinite(value) ? value : otherwise);
const style = (node: Node, key: string): unknown => {
  const entry = record(record(node.style)[key]);
  return entry.fallback ?? (typeof record(node.style)[key] === "string" ? record(node.style)[key] : undefined);
};
const paintOf = (value: unknown) => (typeof value === "string" && CSS_COLOUR.test(value) ? value : null);

/** Reads a `.pen` document: the shapes the editor understands, and how many other things it leaves alone. */
export function parseDesign(name: string, source: string): Opened {
  const doc = record(JSON.parse(source));
  const page = record((Array.isArray(doc.pages) ? doc.pages : [])[0]);
  const canvas = record(page.canvas);
  const shapes: Shape[] = [];
  let foreign = 0;
  for (const layer of Array.isArray(page.layers) ? page.layers : []) {
    for (const raw of Array.isArray(record(layer).nodes) ? (record(layer).nodes as unknown[]) : []) {
      const node = record(raw);
      if (node.visible === false) continue;
      const id = typeof node.id === "string" ? node.id : shapeId();
      const fill = paintOf(style(node, "fill"));
      const stroke = paintOf(style(node, "stroke"));
      const strokeWidth = num(style(node, "stroke_width"));
      const base = { id, fill, stroke, strokeWidth };
      switch (node.kind) {
        case "rect":
          shapes.push(newShape("rect", { ...base, x: num(node.x), y: num(node.y), width: num(node.width), height: num(node.height), radius: num(node.radius_x) }));
          break;
        case "ellipse": {
          const rx = num(node.radius_x), ry = num(node.radius_y);
          shapes.push(newShape("ellipse", { ...base, x: num(node.cx) - rx, y: num(node.cy) - ry, width: rx * 2, height: ry * 2 }));
          break;
        }
        case "line":
          shapes.push(newShape("line", { ...base, fill: null, x: num(node.x1), y: num(node.y1), width: num(node.x2) - num(node.x1), height: num(node.y2) - num(node.y1) }));
          break;
        case "text":
          shapes.push(newShape("text", {
            ...base, strokeWidth: 0, x: num(node.x), y: num(node.y), text: typeof node.content === "string" ? node.content : "",
            fontSize: num(node.font_size, 24), family: typeof node.font_family === "string" ? node.font_family : "sans-serif", bold: num(node.font_weight, 400) >= 600,
          }));
          break;
        case "path": {
          const path = typeof node.d === "string" ? parseD(node.d) : null;
          if (path) shapes.push(newShape("path", { ...base, path }));
          else foreign += 1;
          break;
        }
        default:
          // Groups, other path data and anything else stay in the file untouched and are not drawn here.
          foreign += 1;
      }
    }
  }
  const background = typeof canvas.background === "string" && /^#[0-9a-fA-F]{6}$/.test(canvas.background) ? canvas.background : "#ffffff";
  return {
    name, background, shapes, foreign,
    width: Math.min(MAX_CANVAS, Math.max(1, Math.round(num(canvas.width, 1024)))),
    height: Math.min(MAX_CANVAS, Math.max(1, Math.round(num(canvas.height, 1024)))),
  };
}

// ------------------------------------------------------------------------------------------------ the core

const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export const designClient = {
  list: async () => ((await apps.run("design", "list_designs", {})).result as { designs: DesignFile[]; available: boolean }),
  open: async (name: string) => {
    const read = (await apps.run("design", "read_design", { name, full: true })).result as { design: string; cut: boolean };
    if (read.cut) throw new Error("This design is too large to open here.");
    return parseDesign(name, read.design);
  },
  create: async (name: string, width: number, height: number, shapes: Shape[]) => {
    await apps.run("design", "create_design", { name, width, height, ...(shapes.length ? { operations: shapes.map(toOperation) } : {}) });
  },
  /** Writes the shapes, and hides those that were taken away. One pentool run, no credit. */
  save: async (name: string, shapes: Shape[], removed: string[]) => {
    await apps.run("design", "edit_design", { name, operations: [...shapes.map(toOperation), ...removed.map(hideOperation)] });
  },
};

/**
 * Calls `onChange` each time the design is written by anyone (Tara or this editor), as the core pushes it over
 * one server-sent stream; reconnects after a drop. Stop it with the signal.
 */
export async function watchDesign(name: string, onChange: () => void, signal: AbortSignal) {
  let wait = 1000;
  while (!signal.aborted) {
    try {
      const { authorization: bearer } = await authorization(undefined, signal);
      const response = await fetch(`/v1/designs/${encodeURIComponent(name)}/events`, { headers: { authorization: bearer }, signal });
      if (!response.ok || !response.body) throw new Error("no stream");
      wait = 1000;
      const reader = response.body.getReader();
      const text = new TextDecoder();
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        rest += text.decode(value, { stream: true });
        const parts = rest.split("\n\n");
        rest = parts.pop() ?? "";
        if (parts.some((part) => part.includes("event: changed"))) onChange();
      }
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((done) => setTimeout(done, wait));
    wait = Math.min(wait * 2, 15000);
  }
}
