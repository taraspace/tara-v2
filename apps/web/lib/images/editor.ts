/**
 * The Images editor's engine: plain canvas work with no React and no network. Every edit here happens in the
 * person's browser, so a brush stroke, a crop or a colour change never reaches a server; only the AI tools do.
 * The brush dabs come from pentool Studio's paint overlay (`pentool/web-ui/src/workspaces/PaintOverlay.tsx`).
 */

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
export type View = { zoom: number; x: number; y: number };

/** Largest side the editor keeps; a result bigger than this is shrunk so the browser stays quick. */
export const LARGEST = 4096;
export const HISTORY = 40;

export const canvasOf = (width: number, height: number): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

export const context = (canvas: HTMLCanvasElement) => canvas.getContext("2d", { willReadFrequently: false })!;

export async function canvasFromBlob(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
  context(canvas).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

export const blobOf = (canvas: HTMLCanvasElement, type = "image/png", quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be saved."))), type, quality));

export async function canvasFromBase64(picture: string, format: string): Promise<HTMLCanvasElement> {
  const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
  return canvasFromBlob(new Blob([bytes], { type: format === "jpg" ? "image/jpeg" : `image/${format}` }));
}

/** The picture as base64 for the core: PNG, or a JPEG on white when that would be over the 5 MB limit. */
export async function base64Of(canvas: HTMLCanvasElement): Promise<{ picture: string; format: string }> {
  let blob = await blobOf(canvas);
  let format = "png";
  if (blob.size > 4_500_000) {
    const flat = canvasOf(canvas.width, canvas.height);
    const draw = context(flat);
    draw.fillStyle = "#fff";
    draw.fillRect(0, 0, flat.width, flat.height);
    draw.drawImage(canvas, 0, 0);
    blob = await blobOf(flat, "image/jpeg", 0.92);
    format = "jpg";
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { picture: btoa(text), format };
}

/** Undo and redo as compressed PNGs, so forty steps of a large picture stay small. */
export class History {
  private stack: Blob[] = [];
  private at = -1;
  private chain: Promise<unknown> = Promise.resolve();

  get length() { return this.stack.length; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.stack.length - 1; }
  /** Edits made since the picture was opened or last saved (for the "not saved" note). */
  get steps() { return this.at; }

  push(canvas: HTMLCanvasElement): Promise<void> {
    const job = this.chain.then(async () => {
      const blob = await blobOf(canvas);
      this.stack = this.stack.slice(0, this.at + 1);
      this.stack.push(blob);
      if (this.stack.length > HISTORY) this.stack.shift();
      this.at = this.stack.length - 1;
    });
    this.chain = job.catch(() => undefined);
    return job;
  }

  async move(by: -1 | 1): Promise<HTMLCanvasElement | null> {
    await this.chain;
    const next = this.at + by;
    if (next < 0 || next >= this.stack.length) return null;
    this.at = next;
    return canvasFromBlob(this.stack[next]!);
  }

  async jump(to: number): Promise<HTMLCanvasElement | null> {
    await this.chain;
    if (to < 0 || to >= this.stack.length) return null;
    this.at = to;
    return canvasFromBlob(this.stack[to]!);
  }
}

// ---------------------------------------------------------------------------------------------- view

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 16;

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** Centre the picture in the window with a margin, never larger than it really is. */
export function fitView(picture: { width: number; height: number }, window: { width: number; height: number }, margin = 24): View {
  const zoom = clampZoom(Math.min(1, (window.width - margin * 2) / picture.width, (window.height - margin * 2) / picture.height));
  return { zoom, x: (window.width - picture.width * zoom) / 2, y: (window.height - picture.height * zoom) / 2 };
}

/** Zoom keeping the picture point under `at` (window pixels) where it is. */
export function zoomAt(view: View, at: Pt, zoom: number): View {
  const next = clampZoom(zoom);
  const wx = (at.x - view.x) / view.zoom;
  const wy = (at.y - view.y) / view.zoom;
  return { zoom: next, x: at.x - wx * next, y: at.y - wy * next };
}

export const toPicture = (view: View, at: Pt): Pt => ({ x: (at.x - view.x) / view.zoom, y: (at.y - view.y) / view.zoom });

// ---------------------------------------------------------------------------------------------- brush

export type Brush = { size: number; softness: number; opacity: number; color: string };

const rgbOf = (color: string) =>
  color.startsWith("#") && color.length >= 7 ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(",") : "0,0,0";

/**
 * Soft-edged dabs along a path, spaced a tenth of the brush apart. `softness` is 0 (hard edge) to 1 (all fade).
 * Dabs of one stroke are drawn onto a scratch layer first so overlapping dabs do not build up past `opacity`.
 */
export function dabs(draw: CanvasRenderingContext2D, points: Pt[], brush: Brush, colour = true) {
  const r = Math.max(0.5, brush.size / 2);
  const step = Math.max(0.5, brush.size * 0.1);
  const rgb = colour ? rgbOf(brush.color) : "0,0,0";
  const hard = Math.min(0.98, Math.max(0, 1 - brush.softness));
  const stamp = (x: number, y: number) => {
    const g = draw.createRadialGradient(x, y, r * hard, x, y, r);
    g.addColorStop(0, `rgba(${rgb},1)`);
    g.addColorStop(1, `rgba(${rgb},${brush.softness > 0 ? 0 : 1})`);
    draw.fillStyle = g;
    draw.beginPath();
    draw.arc(x, y, r, 0, Math.PI * 2);
    draw.fill();
  };
  if (!points.length) return;
  let carry = 0;
  stamp(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    for (let d = step - carry; d <= length; d += step) stamp(a.x + ((b.x - a.x) * d) / (length || 1), a.y + ((b.y - a.y) * d) / (length || 1));
    carry = (carry + length) % step;
  }
}

/** One stroke being drawn: dabs go to a scratch layer, and the layer is laid on the picture at the stroke's opacity. */
export class Stroke {
  readonly layer: HTMLCanvasElement;
  readonly points: Pt[] = [];
  private from = 0;
  constructor(private target: HTMLCanvasElement, private brush: Brush, private erase: boolean, private clip: Box | null) {
    this.layer = canvasOf(target.width, target.height);
  }

  add(point: Pt) {
    this.points.push(point);
    const draw = context(this.layer);
    dabs(draw, this.points.slice(Math.max(0, this.from - 1)), this.brush, true);
    this.from = this.points.length;
  }

  /** The picture with the stroke laid over it, for showing while the pointer is down. */
  paintOnto(draw: CanvasRenderingContext2D) {
    draw.save();
    if (this.clip) {
      draw.beginPath();
      draw.rect(this.clip.x, this.clip.y, this.clip.width, this.clip.height);
      draw.clip();
    }
    draw.globalAlpha = this.brush.opacity;
    draw.globalCompositeOperation = this.erase ? "destination-out" : "source-over";
    draw.drawImage(this.layer, 0, 0);
    draw.restore();
  }

  commit() {
    this.paintOnto(context(this.target));
  }
}

// ---------------------------------------------------------------------------------------------- adjust

export type Adjust = { brightness: number; contrast: number; saturation: number; hue: number; blur: number; grayscale: number; sepia: number };
export const NEUTRAL: Adjust = { brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 };
export const changed = (a: Adjust) => (Object.keys(NEUTRAL) as (keyof Adjust)[]).some((key) => a[key] !== NEUTRAL[key]);

/** `ctx.filter` text for the sliders (each -100..100 around neutral, blur in pixels, grayscale and sepia 0..100). */
export function filterOf(a: Adjust): string {
  return [
    `brightness(${1 + a.brightness / 100})`,
    `contrast(${1 + a.contrast / 100})`,
    `saturate(${1 + a.saturation / 100})`,
    `hue-rotate(${a.hue}deg)`,
    a.blur ? `blur(${a.blur}px)` : "",
    a.grayscale ? `grayscale(${a.grayscale / 100})` : "",
    a.sepia ? `sepia(${a.sepia / 100})` : "",
  ].filter(Boolean).join(" ");
}

/** Whether this browser's canvas can filter (Safari before 18 cannot, so the sliders would show nothing). */
export const filters = () => typeof document !== "undefined" && "filter" in CanvasRenderingContext2D.prototype;

export function adjusted(source: HTMLCanvasElement, a: Adjust): HTMLCanvasElement {
  const out = canvasOf(source.width, source.height);
  const draw = context(out);
  draw.filter = filterOf(a);
  draw.drawImage(source, 0, 0);
  return out;
}

/** A 3x3 sharpening pass; `amount` 0..1. Edges copy their neighbours so the border does not darken. */
export function sharpened(source: HTMLCanvasElement, amount: number): HTMLCanvasElement {
  const { width, height } = source;
  const out = canvasOf(width, height);
  const from = context(source).getImageData(0, 0, width, height);
  const to = context(out).createImageData(width, height);
  const a = from.data;
  const b = to.data;
  const k = amount;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const n = a[(Math.max(0, y - 1) * width + x) * 4 + c]!;
        const s = a[(Math.min(height - 1, y + 1) * width + x) * 4 + c]!;
        const w = a[(y * width + Math.max(0, x - 1)) * 4 + c]!;
        const e = a[(y * width + Math.min(width - 1, x + 1)) * 4 + c]!;
        const v = a[at + c]! * (1 + 4 * k) - (n + s + w + e) * k;
        b[at + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      b[at + 3] = a[at + 3]!;
    }
  }
  context(out).putImageData(to, 0, 0);
  return out;
}

/** The same picture drawn at `scale` (1 or less keeps it sharp; smoothing is high quality). Never smaller than 1 px. */
export function scaled(source: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const out = canvasOf(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const draw = context(out);
  draw.imageSmoothingEnabled = true;
  draw.imageSmoothingQuality = "high";
  draw.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

/** The scale that brings a picture down to `pixels` in all (Stability's fast upscaler takes about one million). */
export function scaleFor(width: number, height: number, pixels: number): number {
  return Math.min(1, Math.sqrt(pixels / Math.max(1, width * height)));
}

export function rotated(source: HTMLCanvasElement, quarter: 1 | 3): HTMLCanvasElement {
  const out = canvasOf(source.height, source.width);
  const draw = context(out);
  draw.translate(out.width / 2, out.height / 2);
  draw.rotate((quarter * Math.PI) / 2);
  draw.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

export function flipped(source: HTMLCanvasElement, across: "x" | "y"): HTMLCanvasElement {
  const out = canvasOf(source.width, source.height);
  const draw = context(out);
  if (across === "x") draw.setTransform(-1, 0, 0, 1, out.width, 0);
  else draw.setTransform(1, 0, 0, -1, 0, out.height);
  draw.drawImage(source, 0, 0);
  return out;
}

export function cropped(source: HTMLCanvasElement, box: Box): HTMLCanvasElement {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const width = Math.max(1, Math.min(source.width - x, Math.round(box.width)));
  const height = Math.max(1, Math.min(source.height - y, Math.round(box.height)));
  const out = canvasOf(width, height);
  context(out).drawImage(source, x, y, width, height, 0, 0, width, height);
  return out;
}

export type Sides = { left: number; right: number; up: number; down: number };

/** A bigger canvas with the picture kept where it was and new space empty (clear) or filled. */
export function extended(source: HTMLCanvasElement, sides: Sides, fill: string | null): HTMLCanvasElement {
  const out = canvasOf(source.width + sides.left + sides.right, source.height + sides.up + sides.down);
  const draw = context(out);
  if (fill) {
    draw.fillStyle = fill;
    draw.fillRect(0, 0, out.width, out.height);
  }
  draw.drawImage(source, sides.left, sides.up);
  return out;
}

/** Sides that make the picture fit a shape around its centre (new space only, nothing is cut). */
export function sidesFor(width: number, height: number, ratio: number): Sides {
  const wide = width / height < ratio;
  const toWidth = wide ? Math.round(height * ratio) : width;
  const toHeight = wide ? height : Math.round(width / ratio);
  const dx = toWidth - width;
  const dy = toHeight - height;
  return { left: Math.floor(dx / 2), right: dx - Math.floor(dx / 2), up: Math.floor(dy / 2), down: dy - Math.floor(dy / 2) };
}

export function filled(source: HTMLCanvasElement, box: Box | null, color: string): HTMLCanvasElement {
  const out = canvasOf(source.width, source.height);
  const draw = context(out);
  draw.drawImage(source, 0, 0);
  draw.fillStyle = color;
  const b = box ?? { x: 0, y: 0, width: out.width, height: out.height };
  draw.fillRect(b.x, b.y, b.width, b.height);
  return out;
}

export function cleared(source: HTMLCanvasElement, box: Box): HTMLCanvasElement {
  const out = canvasOf(source.width, source.height);
  const draw = context(out);
  draw.drawImage(source, 0, 0);
  draw.clearRect(box.x, box.y, box.width, box.height);
  return out;
}

export type Lettering = { text: string; size: number; color: string; bold: boolean; italic: boolean; font: string };
export const FONTS = ["system-ui, sans-serif", "Georgia, serif", "'Courier New', monospace", "Impact, 'Arial Black', sans-serif"] as const;

export function fontOf(l: Lettering, scale = 1) {
  return `${l.italic ? "italic " : ""}${l.bold ? "700" : "400"} ${Math.max(4, l.size * scale)}px ${l.font}`;
}

/** Text with its top-left corner at `at`, lines split on new lines. */
export function lettered(draw: CanvasRenderingContext2D, l: Lettering, at: Pt) {
  draw.save();
  draw.font = fontOf(l);
  draw.fillStyle = l.color;
  draw.textBaseline = "top";
  l.text.split("\n").forEach((line, i) => draw.fillText(line, at.x, at.y + i * l.size * 1.2));
  draw.restore();
}

export function letterBox(measure: CanvasRenderingContext2D, l: Lettering, at: Pt): Box {
  measure.save();
  measure.font = fontOf(l);
  const lines = l.text.split("\n");
  const width = Math.max(8, ...lines.map((line) => measure.measureText(line).width));
  measure.restore();
  return { x: at.x, y: at.y, width, height: lines.length * l.size * 1.2 };
}

// ---------------------------------------------------------------------------------------------- shapes

export const normalised = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const handleAt = (box: Box, handle: Handle): Pt => ({
  x: handle.includes("w") ? box.x : handle.includes("e") ? box.x + box.width : box.x + box.width / 2,
  y: handle.includes("n") ? box.y : handle.includes("s") ? box.y + box.height : box.y + box.height / 2,
});

/** Move one handle of a box to `to`, keeping the opposite side, within `limit` and at least `least` big; `ratio` locks the shape. */
export function dragHandle(box: Box, handle: Handle, to: Pt, limit: Box | null, ratio: number | null, least = 8): Box {
  let left = box.x;
  let top = box.y;
  let right = box.x + box.width;
  let bottom = box.y + box.height;
  const x = limit ? Math.min(limit.x + limit.width, Math.max(limit.x, to.x)) : to.x;
  const y = limit ? Math.min(limit.y + limit.height, Math.max(limit.y, to.y)) : to.y;
  if (handle.includes("w")) left = Math.min(x, right - least);
  if (handle.includes("e")) right = Math.max(x, left + least);
  if (handle.includes("n")) top = Math.min(y, bottom - least);
  if (handle.includes("s")) bottom = Math.max(y, top + least);
  if (ratio) {
    const width = right - left;
    const height = bottom - top;
    if (handle === "n" || handle === "s") {
      const w = height * ratio;
      left = (left + right) / 2 - w / 2;
      right = left + w;
    } else if (width / height > ratio) {
      const h = width / ratio;
      if (handle.includes("n")) top = bottom - h;
      else bottom = top + h;
    } else {
      const w = height * ratio;
      if (handle.includes("w")) left = right - w;
      else right = left + w;
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const inside = (box: Box, at: Pt) => at.x >= box.x && at.y >= box.y && at.x <= box.x + box.width && at.y <= box.y + box.height;

/** The box inside `limit`, moved (never resized) so it stays inside. */
export function kept(box: Box, limit: Box): Box {
  return {
    ...box,
    x: Math.min(limit.x + limit.width - box.width, Math.max(limit.x, box.x)),
    y: Math.min(limit.y + limit.height - box.height, Math.max(limit.y, box.y)),
  };
}

export const RATIOS: { label: string; value: number | null }[] = [
  { label: "Free", value: null },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
  { label: "3:2", value: 3 / 2 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];

/** The biggest box of this shape that fits inside the picture, centred. */
export function boxOfRatio(width: number, height: number, ratio: number): Box {
  const w = Math.min(width, height * ratio);
  const h = w / ratio;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}
