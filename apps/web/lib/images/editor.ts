/**
 * The Images editor's engine: plain canvas work with no React and no network. Every edit here happens in the
 * person's browser, so a brush stroke, a crop or a colour change never reaches a server; only the AI tools do.
 */
import type { PenStep } from "@/lib/images/client";
import { applySteps } from "@/lib/images/look";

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

/** A picture file as a canvas; an SVG (a logo, often) is drawn large and sharp first. */
export async function canvasFromFile(file: Blob): Promise<HTMLCanvasElement> {
  if (file.type !== "image/svg+xml") return canvasFromBlob(file);
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const wide = image.naturalWidth || 1024, high = image.naturalHeight || 1024, scale = 1600 / Math.max(wide, high);
    const canvas = canvasOf(wide * scale, high * scale);
    context(canvas).drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

export const blobOf = (canvas: HTMLCanvasElement, type = "image/png", quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be saved."))), type, quality));

export async function canvasFromBase64(picture: string, format: string): Promise<HTMLCanvasElement> {
  const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
  return canvasFromBlob(new Blob([bytes], { type: format === "jpg" ? "image/jpeg" : `image/${format}` }));
}

/** The picture on white, for JPEG, which has no transparency. */
const onWhite = (canvas: HTMLCanvasElement) => {
  const flat = canvasOf(canvas.width, canvas.height);
  const draw = context(flat);
  draw.fillStyle = "#fff";
  draw.fillRect(0, 0, flat.width, flat.height);
  draw.drawImage(canvas, 0, 0);
  return flat;
};

/** `svg` and `vector` (a PDF) come from the core; the others are made here. */
export type ExportFormat = "png" | "jpg" | "pdf" | "svg" | "vector";
export const exportBlob = (canvas: HTMLCanvasElement, format: "png" | "jpg") =>
  format === "png" ? blobOf(canvas) : blobOf(onWhite(canvas), "image/jpeg", 0.92);

/** What Save sends: a PNG, or the best JPEG that fits when the PNG is over the core's 8 MB. */
export const KEEP_LIMIT = 8 * 1024 * 1024;
export async function keepBlob(canvas: HTMLCanvasElement, limit = KEEP_LIMIT): Promise<Blob> {
  const png = await blobOf(canvas);
  if (png.size <= limit) return png;
  const flat = onWhite(canvas);
  for (const quality of [0.92, 0.85, 0.75, 0.6]) {
    const jpeg = await blobOf(flat, "image/jpeg", quality);
    if (jpeg.size <= limit) return jpeg;
  }
  throw new Error("This picture is too large to save. Make it smaller first, or export it to your computer.");
}

/** A PNG that fits what the core keeps, made smaller if it must be: what is see-through stays so. */
export async function pngBlob(canvas: HTMLCanvasElement, limit = KEEP_LIMIT): Promise<Blob> {
  for (let now = canvas, tries = 0; tries < 6; tries++, now = scaled(now, 0.75)) {
    const png = await blobOf(now);
    if (png.size <= limit) return png;
  }
  throw new Error("This picture is too large to keep.");
}

/** The picture with no side over `edge`. */
export const within = (canvas: HTMLCanvasElement, edge: number) => {
  const scale = edge / Math.max(canvas.width, canvas.height);
  return scale < 1 ? scaled(canvas, scale) : canvas;
};

/** `made` in the shape of `like` (models round their sizes): the same picture when it has that shape, else cut around its middle. */
export function shapedLike(made: HTMLCanvasElement, like: { width: number; height: number }, exact = false): HTMLCanvasElement {
  if (exact ? made.width === like.width && made.height === like.height : Math.abs(made.width / made.height / (like.width / like.height) - 1) < 0.01) return made;
  const part = exact ? 1 : Math.min(made.width / like.width, made.height / like.height);
  const out = canvasOf(like.width * part, like.height * part);
  const scale = Math.max(out.width / made.width, out.height / made.height);
  const draw = context(out);
  draw.imageSmoothingQuality = "high";
  draw.drawImage(made, (out.width - made.width * scale) / 2, (out.height - made.height * scale) / 2, made.width * scale, made.height * scale);
  return out;
}

/** A file name from what the person wrote, safe on every system. Letters of any language are kept. */
export const fileNameOf = (words: string, format: ExportFormat) => {
  const name = words.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").slice(0, 48).replace(/^-+|-+$/g, "");
  return `${name || "tara-picture"}.${format}`;
};

/** Hands a file to the browser's downloads. */
export function downloadBlob(blob: Blob, name: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // A large file on a slow disk is still being read for a while after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The picture as base64 for the core: PNG, or a JPEG on white when that would be over the 5 MB limit. */
export async function base64Of(canvas: HTMLCanvasElement): Promise<{ picture: string; format: string }> {
  let blob = await blobOf(canvas);
  let format = "png";
  if (blob.size > 4_500_000) {
    blob = await exportBlob(canvas, "jpg");
    format = "jpg";
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { picture: btoa(text), format };
}

/** One picture in the history: its canvas until the PNG is ready, then only the PNG. */
type Kept = { canvas: HTMLCanvasElement | null; blob: Blob | null };

/**
 * Undo and redo. Pictures are kept as compressed PNGs, so forty steps of a large picture stay small; `L` is what lies
 * above the picture (shapes, layers), kept as it is. Steps are recorded at once and packed in the background, so an
 * undo right after an edit finds it.
 */
export class History<L> {
  private stack: { picture: Kept; layers: L }[] = [];
  private at = -1;
  private dropped = 0;

  constructor(private readonly pack: (canvas: HTMLCanvasElement) => Promise<Blob> = blobOf, private readonly unpack: (blob: Blob) => Promise<HTMLCanvasElement> = canvasFromBlob) {}

  get length() { return this.stack.length; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.stack.length - 1; }
  /** Edits made since the picture was opened. */
  get steps() { return this.at + this.dropped; }
  get layers(): L | null { return this.stack[this.at]?.layers ?? null; }

  private add(picture: Kept, layers: L) {
    this.stack = this.stack.slice(0, this.at + 1);
    this.stack.push({ picture, layers });
    if (this.stack.length > HISTORY) { this.stack.shift(); this.dropped++; }
    this.at = this.stack.length - 1;
  }

  /** A new picture. The canvas must not be drawn on afterwards. */
  push(canvas: HTMLCanvasElement, layers: L): void {
    const picture: Kept = { canvas, blob: null };
    this.add(picture, layers);
    // If it cannot be packed (out of memory), the canvas itself stays, so the step is not lost.
    this.pack(canvas).then((blob) => { picture.blob = blob; picture.canvas = null; }, () => undefined);
  }

  /** The same picture with other things above it. */
  layer(layers: L): void {
    const now = this.stack[this.at];
    if (now) this.add(now.picture, layers);
  }

  /** Steps back or forward. `canvas` is null when only the layers differ; the whole answer is null when there is nothing to do, or a newer step came first. */
  async move(by: -1 | 1): Promise<{ canvas: HTMLCanvasElement | null; layers: L } | null> {
    const from = this.stack[this.at];
    const next = this.stack[this.at + by];
    if (!from || !next) return null;
    const canvas = from.picture === next.picture ? null : next.picture.canvas ?? await this.unpack(next.picture.blob!);
    if (this.stack[this.at] !== from || this.stack[this.at + by] !== next) return null;
    this.at += by;
    return { canvas, layers: next.layers };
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

/** The smallest of 1, 1/2, 1/4 and 1/8 that still has at least one pixel for each one on screen. */
export function shrinkFor(scale: number): number {
  let part = 1;
  while (part > 0.125 && part / 2 >= scale) part /= 2;
  return part;
}

const smaller = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
/** The picture at about the size it is shown, halved step by step and kept. Pictures are replaced, never painted on, so a copy stays right. */
export function forScreen(canvas: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  if (shrinkFor(scale) === 1 || Math.min(canvas.width, canvas.height) < 2) return canvas;
  let half = smaller.get(canvas);
  if (!half) {
    half = canvasOf(canvas.width / 2, canvas.height / 2);
    const draw = context(half);
    draw.imageSmoothingQuality = "high";
    draw.drawImage(canvas, 0, 0, half.width, half.height);
    smaller.set(canvas, half);
  }
  return shrinkFor(scale) === 0.5 ? half : forScreen(half, Math.max(scale * 2, 0.25));
}

/** One stroke being drawn: dabs go to a scratch layer, and the layer is laid on the picture at the stroke's opacity. */
export class Stroke {
  readonly layer: HTMLCanvasElement;
  readonly points: Pt[] = [];
  private from = 0;
  /** The part of full size at which the stroke is shown while it is drawn. */
  readonly shown: number;
  private small: HTMLCanvasElement | null = null;
  constructor(target: HTMLCanvasElement, private brush: Brush, private erase: boolean, private clip: Box | null, onScreen = 1) {
    this.layer = canvasOf(target.width, target.height);
    this.shown = shrinkFor(onScreen);
    if (this.shown < 1) {
      this.small = canvasOf(target.width * this.shown, target.height * this.shown);
      context(this.small).scale(this.small.width / target.width, this.small.height / target.height);
    }
  }

  add(point: Pt) {
    this.points.push(point);
    const fresh = this.points.slice(Math.max(0, this.from - 1));
    dabs(context(this.layer), fresh, this.brush, true);
    if (this.small) dabs(context(this.small), fresh, this.brush, true);
    this.from = this.points.length;
  }

  /** Lays the stroke over a canvas that is `shown` of the picture's size, while the pointer is down. */
  show(draw: CanvasRenderingContext2D) {
    draw.save();
    draw.scale(draw.canvas.width / this.layer.width, draw.canvas.height / this.layer.height);
    this.paintOnto(draw, this.small ?? this.layer);
    draw.restore();
  }

  /** Lays the stroke over the picture at full size. */
  paintOnto(draw: CanvasRenderingContext2D, layer = this.layer) {
    draw.save();
    if (this.clip) {
      draw.beginPath();
      draw.rect(this.clip.x, this.clip.y, this.clip.width, this.clip.height);
      draw.clip();
    }
    draw.globalAlpha = this.brush.opacity;
    draw.globalCompositeOperation = this.erase ? "destination-out" : "source-over";
    draw.drawImage(layer, 0, 0, this.layer.width, this.layer.height);
    draw.restore();
  }
}

// ---------------------------------------------------------------------------------------------- adjust

/** A copy with the steps done on it. `scale` is its size beside the real picture (1 unless it is a preview). */
export function withSteps(source: HTMLCanvasElement, steps: PenStep[], scale = 1): HTMLCanvasElement {
  const out = canvasOf(source.width, source.height);
  const draw = out.getContext("2d", { willReadFrequently: true })!;
  draw.drawImage(source, 0, 0);
  const pixels = draw.getImageData(0, 0, out.width, out.height);
  applySteps(pixels, steps, scale);
  draw.putImageData(pixels, 0, 0);
  return out;
}

/** The picture's colour when it is all one solid colour, as #rrggbb, else null. */
export function plainColour(canvas: HTMLCanvasElement): string | null {
  // A small copy settles most photos without reading every pixel.
  for (const one of [scaled(canvas, Math.min(1, 64 / Math.max(canvas.width, canvas.height))), canvas]) {
    const { data } = context(one).getImageData(0, 0, one.width, one.height);
    const all = new Uint32Array(data.buffer);
    if (data[3] !== 255 || all.some((pixel) => pixel !== all[0])) return null;
    if (one === canvas) return `#${[data[0]!, data[1]!, data[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }
  return null;
}

/** A one-page PDF that holds one JPEG, at 96 pixels to the inch. */
export function pdfOf(jpeg: Uint8Array<ArrayBuffer>, width: number, height: number): Blob {
  const w = +(width * 0.75).toFixed(2), h = +(height * 0.75).toFixed(2);
  const draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents 4 0 R/Resources<</XObject<</P 5 0 R>>>>>>`,
    `<</Length ${draw.length}>>stream\n${draw}\nendstream`,
  ];
  let head = "%PDF-1.4\n";
  const at: number[] = [];
  objects.forEach((object, i) => { at.push(head.length); head += `${i + 1} 0 obj${object}\nendobj\n`; });
  at.push(head.length);
  head += `5 0 obj<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>stream\n`;
  const tail = "\nendstream\nendobj\n";
  const table = head.length + jpeg.length + tail.length;
  const end = `xref\n0 6\n0000000000 65535 f \n${at.map((v) => `${String(v).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
  return new Blob([head, jpeg, tail + end], { type: "application/pdf" });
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

/** Black or white, whichever shows on this part of the picture. See-through counts as white, as in a JPEG. */
export function readableOn(canvas: HTMLCanvasElement, box: Box): string {
  const small = canvasOf(8, 8);
  const draw = context(small);
  draw.fillStyle = "#ffffff";
  draw.fillRect(0, 0, 8, 8);
  draw.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, 8, 8);
  const { data } = draw.getImageData(0, 0, 8, 8);
  let light = 0;
  for (let i = 0; i < data.length; i += 4) light += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  return light / 64 > 140 ? "#111111" : "#ffffff";
}
