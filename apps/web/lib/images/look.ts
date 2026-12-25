/**
 * The Adjust panel's maths, in this browser: the same steps and the same formulas as the core's picture tool
 * (`crates/pentool/src/photo.rs`), so a picture Tara changes on the server and one changed with the sliders match.
 * No React, no canvas and no network here: it works on plain RGBA bytes.
 */
import { RANGES, type PenStep, type Range } from "@/lib/images/client";

export type Rgb = [number, number, number];
type Change = { each: (channel: number, v: number) => number } | { mix: (c: Rgb) => Rgb };

const clamp = (v: number, low = 0, high = 255) => (v < low ? low : v > high ? high : v);
const smooth = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };
const LUMA: Rgb = [0.213, 0.715, 0.072];
const HUES = [0, 30, 60, 120, 180, 225, 270, 315];

/** Lights or darkens the low end of 0..1 and leaves black, and the bright half, where they are. */
const lift = (v: number, amount: number) => v + Math.abs(amount) * (1 - v) ** 2 * (v ** (amount > 0 ? 1 / 1.8 : 1.8) - v);
const matrix = (rows: number[][]) => (c: Rgb) => rows.map((m) => clamp(m[0]! * c[0] + m[1]! * c[1] + m[2]! * c[2])) as Rgb;

function toHsl([r, g, b]: Rgb): Rgb {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const high = Math.max(x, y, z), low = Math.min(x, y, z), span = high - low, l = (high + low) / 2;
  if (span === 0) return [0, 0, l];
  const h = high === x ? ((y - z) / span) % 6 : high === y ? (z - x) / span + 2 : (x - y) / span + 4;
  return [(h * 60 + 360) % 360, clamp(span / Math.max(1 - Math.abs(2 * l - 1), 1e-4), 0, 1), l];
}
function toRgb([h, s, l]: Rgb): Rgb {
  const a = s * Math.min(l, 1 - l);
  const at = (n: number) => { const k = (((n + h / 30) % 12) + 12) % 12; return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
  return [at(0), at(8), at(4)];
}
/** How much of a colour range a hue belongs to: all at its middle, none at the middle of the next one. */
function holds(range: Range, hue: number) {
  const at = RANGES.indexOf(range), middle = HUES[at]!;
  const away = (((hue - middle + 540) % 360) + 360) % 360 - 180;
  const next = away >= 0 ? HUES[(at + 1) % 8]! - middle : middle - HUES[(at + 7) % 8]!;
  return smooth(2 * (1 - Math.abs(away) / ((next + 360) % 360)));
}

/** A step as a change of colour alone, or null when it is something else (or needs the core). */
function changeOf(step: PenStep): Change | null {
  switch (step.op) {
    case "brightness": {
      const add = (step.brightness ?? 0) * 2.55, c = (step.contrast ?? 0) * 2.55, times = (259 * (c + 255)) / (255 * (259 - c));
      return { each: (_, v) => times * (v + add - 128) + 128 };
    }
    case "exposure": { const times = 2 ** (step.stops / 2.2); return { each: (_, v) => v * times }; }
    case "tone": {
      const [high, low, whites, blacks] = [step.highlights, step.shadows, step.whites, step.blacks].map((v) => (v ?? 0) / 100) as [number, number, number, number];
      return { each: (_, raw) => { const v = 1 - lift(1 - lift(raw / 255, low), -high); return (v + 0.2 * (whites * v ** 4 + blacks * (1 - v) ** 4)) * 255; } };
    }
    case "levels": {
      const black = step.black ?? 0, span = (step.white ?? 255) - black, power = 1 / (step.gamma ?? 1);
      return { each: (_, v) => clamp((v - black) / span, 0, 1) ** power * 255 };
    }
    case "temperature": {
      const warm = ((step.temperature ?? 0) / 100) * 0.3, tint = ((step.tint ?? 0) / 100) * 0.2, times = [1 + warm, 1 - tint, 1 - warm];
      return { each: (channel, v) => v * times[channel]! };
    }
    case "invert": return { each: (_, v) => 255 - v };
    case "grayscale": return { mix: matrix([[0.299, 0.587, 0.114], [0.299, 0.587, 0.114], [0.299, 0.587, 0.114]]) };
    case "sepia": return { mix: matrix([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]]) };
    case "hue": {
      const turn = ((step.hue ?? 0) * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn), s = 1 + (step.saturation ?? 0) / 100;
      const rows = [
        [0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928],
        [0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283],
        [0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072],
      ];
      return { mix: matrix(rows.map((row) => row.map((v, at) => LUMA[at]! * (1 - s) + v * s))) };
    }
    case "vibrance": {
      const amount = step.vibrance / 100;
      return { mix: (c) => {
        const high = Math.max(...c), low = Math.min(...c), grey = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
        const times = 1 + amount * (1 - (high - low) / Math.max(high, 1));
        return c.map((v) => clamp(grey + (v - grey) * times)) as Rgb;
      } };
    }
    case "color": {
      const turn = step.hue ?? 0, more = (step.saturation ?? 0) / 100, light = (step.lightness ?? 0) / 100;
      return { mix: (c) => {
        const [h, s, l] = toHsl(c), part = holds(step.range, h) * smooth(s / 0.15);
        if (part <= 0) return c;
        const room = light > 0 ? 1 - l : l;
        return toRgb([h + turn * part, clamp(s * (1 + more * part), 0, 1), l + light * part * room * 0.6]);
      } };
    }
    default: return null;
  }
}

/** Whether these steps can all be done here, without the core. */
export const doneHere = (steps: PenStep[]) => steps.every((step) => changeOf(step) !== null || step.op === "auto" || step.op === "blur" || step.op === "sharpen" || step.op === "vignette");

const SIDE = 33;
type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/** Runs colour changes over a picture: exact tables while each channel is alone, then one small colour cube for the rest. */
function recolour({ data }: Pixels, changes: Change[]) {
  const alone = changes.findIndex((change) => "mix" in change);
  const first = alone < 0 ? changes : changes.slice(0, alone);
  const rest = alone < 0 ? [] : changes.slice(alone);
  const tables = [0, 1, 2].map((channel) => Float32Array.from({ length: 256 }, (_, v) =>
    first.reduce((now, change) => ("each" in change ? clamp(change.each(channel, now)) : now), v)));
  const [red, green, blue] = tables as [Float32Array, Float32Array, Float32Array];
  if (!rest.length) {
    for (let i = 0; i < data.length; i += 4) { data[i] = red[data[i]!]!; data[i + 1] = green[data[i + 1]!]!; data[i + 2] = blue[data[i + 2]!]!; }
    return;
  }
  const cube = new Float32Array(SIDE ** 3 * 3);
  const step = 255 / (SIDE - 1);
  for (let b = 0, at = 0; b < SIDE; b++) for (let g = 0; g < SIDE; g++) for (let r = 0; r < SIDE; r++, at += 3) {
    let c: Rgb = [r * step, g * step, b * step];
    for (const change of rest) c = "mix" in change ? change.mix(c) : (c.map((v, channel) => clamp(change.each(channel, v))) as Rgb);
    cube[at] = clamp(c[0]); cube[at + 1] = clamp(c[1]); cube[at + 2] = clamp(c[2]);
  }
  const up = SIDE * 3, over = SIDE * SIDE * 3, last = SIDE - 2;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = red[data[i]!]! / step, g = green[data[i + 1]!]! / step, b = blue[data[i + 2]!]! / step;
    const r0 = Math.min(last, r | 0), g0 = Math.min(last, g | 0), b0 = Math.min(last, b | 0);
    const x = r - r0, y = g - g0, z = b - b0, at = r0 * 3 + g0 * up + b0 * over;
    for (let k = 0; k < 3; k++) {
      const q = at + k;
      const near = (cube[q]! * (1 - x) + cube[q + 3]! * x) * (1 - y) + (cube[q + up]! * (1 - x) + cube[q + up + 3]! * x) * y;
      const far = (cube[q + over]! * (1 - x) + cube[q + over + 3]! * x) * (1 - y) + (cube[q + over + up]! * (1 - x) + cube[q + over + up + 3]! * x) * y;
      data[i + k] = near * (1 - z) + far * z;
    }
  }
}

/** Three box blurs look like a Gaussian and cost the same at any radius. */
function blurred({ data, width, height }: Pixels, sigma: number): Uint8ClampedArray {
  const low = Math.max(1, Math.floor((Math.floor(Math.sqrt(4 * sigma * sigma + 1)) - 1) / 2) * 2 + 1);
  const few = Math.round((12 * sigma * sigma - (3 * low * low + 12 * low + 9)) / (-4 * low - 4));
  const boxes = [0, 1, 2].map((at) => ((at < few ? low : low + 2) - 1) / 2);
  const from = Float32Array.from(data);
  // Colour weighted by how solid it is, so see-through pixels do not bleed in.
  for (let i = 0; i < from.length; i += 4) { const a = from[i + 3]! / 255; if (a < 1) { from[i] = from[i]! * a; from[i + 1] = from[i + 1]! * a; from[i + 2] = from[i + 2]! * a; } }
  const line = new Float32Array(Math.max(width, height));
  const pass = (lines: number, length: number, skip: number, stride: number) => {
    for (let l = 0; l < lines; l++) for (let c = 0; c < 4; c++) {
      const base = l * skip + c;
      for (const reach of boxes) {
        for (let i = 0; i < length; i++) line[i] = from[base + i * stride]!;
        let sum = 0;
        for (let i = -reach; i <= reach; i++) sum += line[clamp(i, 0, length - 1)]!;
        const size = reach * 2 + 1;
        for (let i = 0; i < length; i++) {
          from[base + i * stride] = sum / size;
          sum += line[Math.min(length - 1, i + reach + 1)]! - line[Math.max(0, i - reach)]!;
        }
      }
    }
  };
  pass(height, width, width * 4, 4);
  pass(width, height, 4, width * 4);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < out.length; i += 4) {
    const a = from[i + 3]!, back = a > 0 && a < 255 ? 255 / a : 1;
    out[i] = from[i]! * back; out[i + 1] = from[i + 1]! * back; out[i + 2] = from[i + 2]! * back; out[i + 3] = a;
  }
  return out;
}

/** The step that stretches a picture's tones to the full range, or null when there is nothing to stretch. */
export function autoLevels(data: Uint8ClampedArray): PenStep | null {
  const counts = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 0) { counts[(data[i]! * 54 + data[i + 1]! * 183 + data[i + 2]! * 19) >> 8]!++; total++; }
  let low = 0, high = 255;
  for (let sum = 0; low < 255; low++) { sum += counts[low]!; if (sum > total / 200) break; }
  for (let sum = 0; high > 0; high--) { sum += counts[high]!; if (sum > total / 200) break; }
  return total === 0 || high < low + 8 ? null : { op: "levels", black: low, white: high, gamma: 1 };
}

/**
 * Does the steps on the pixels, in place. `scale` is how large these pixels are beside the real picture, so a blur looks
 * the same in a small preview.
 */
export function applySteps(pixels: Pixels, steps: PenStep[], scale = 1) {
  const { data, width, height } = pixels;
  let waiting: Change[] = [];
  const settle = () => { if (waiting.length) recolour(pixels, waiting); waiting = []; };
  for (const step of steps) {
    const change = changeOf(step);
    if (change) { waiting.push(change); continue; }
    settle();
    if (step.op === "auto") { const levels = autoLevels(data); if (levels) waiting.push(changeOf(levels)!); }
    else if (step.op === "blur" && step.radius > 0) data.set(blurred(pixels, step.radius * scale));
    else if (step.op === "sharpen" && step.radius > 0 && step.amount > 0) {
      const soft = blurred(pixels, step.radius * scale), amount = step.amount / 100;
      for (let i = 0; i < data.length; i++) if ((i & 3) !== 3) { const v = data[i]!; data[i] = v + (v - soft[i]!) * amount; }
    } else if (step.op === "vignette") {
      const amount = step.amount / 100;
      for (let y = 0, i = 0; y < height; y++) {
        const dy = (y + 0.5) / (height / 2) - 1;
        for (let x = 0; x < width; x++, i += 4) {
          const dx = (x + 0.5) / (width / 2) - 1, far = Math.min(1, (dx * dx + dy * dy) / 2), keep = 1 - amount * far * Math.sqrt(far);
          data[i] = data[i]! * keep; data[i + 1] = data[i + 1]! * keep; data[i + 2] = data[i + 2]! * keep;
        }
      }
    }
  }
  settle();
}

// ------------------------------------------------------------------------------------------------ the sliders

type OneColour = { hue: number; saturation: number; lightness: number };
export type Look = {
  auto: number;
  exposure: number; brightness: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number;
  temperature: number; tint: number; vibrance: number; saturation: number; hue: number;
  sharpen: number; blur: number; vignette: number; mono: number; sepia: number;
  colours: Partial<Record<Range, OneColour>>;
};
export const NEUTRAL: Look = {
  auto: 0,
  exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0,
  saturation: 0, hue: 0, sharpen: 0, blur: 0, vignette: 0, mono: 0, sepia: 0, colours: {},
};

/** The sliders as steps, in the order a photo is developed. Nothing for a slider that is not moved. */
export function lookSteps(a: Look): PenStep[] {
  const steps: PenStep[] = [];
  if (a.auto) steps.push({ op: "auto" });
  if (a.exposure) steps.push({ op: "exposure", stops: a.exposure });
  if (a.brightness || a.contrast) steps.push({ op: "brightness", brightness: a.brightness, contrast: a.contrast });
  if (a.highlights || a.shadows || a.whites || a.blacks) steps.push({ op: "tone", highlights: a.highlights, shadows: a.shadows, whites: a.whites, blacks: a.blacks });
  if (a.temperature || a.tint) steps.push({ op: "temperature", temperature: a.temperature, tint: a.tint });
  if (a.vibrance) steps.push({ op: "vibrance", vibrance: a.vibrance });
  if (a.hue || a.saturation) steps.push({ op: "hue", hue: a.hue, saturation: a.saturation });
  for (const range of RANGES) {
    const one = a.colours[range];
    if (one && (one.hue || one.saturation || one.lightness)) steps.push({ op: "color", range, ...one });
  }
  if (a.mono) steps.push({ op: "grayscale" });
  if (a.sepia) steps.push({ op: "sepia" });
  if (a.sharpen) steps.push({ op: "sharpen", radius: 1.5, amount: a.sharpen });
  if (a.blur) steps.push({ op: "blur", radius: a.blur });
  if (a.vignette) steps.push({ op: "vignette", amount: a.vignette });
  return steps;
}
export const changed = (look: Look) => lookSteps(look).length > 0;

/** One press each; the sliders move with it, so it can be tuned from there. */
export const PRESETS: { label: string; look: Partial<Look> }[] = [
  { label: "Punchy", look: { contrast: 18, vibrance: 45, shadows: 12, sharpen: 40 } },
  { label: "Warm", look: { temperature: 28, vibrance: 15, highlights: -10 } },
  { label: "Cool", look: { temperature: -28, tint: 4, contrast: 6 } },
  { label: "Faded", look: { contrast: -18, blacks: 55, saturation: -18 } },
  { label: "Black and white", look: { mono: 1, contrast: 12 } },
  { label: "Sepia", look: { sepia: 1, contrast: -4 } },
];

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}`;
/** What some steps did, in a few words for the person watching. */
export function describeSteps(steps: PenStep[]): string {
  const words = steps.flatMap((step): string[] => {
    switch (step.op) {
      case "auto": return ["Auto tone"];
      case "grayscale": return ["Black and white"];
      case "sepia": return ["Sepia"];
      case "invert": return ["Inverted"];
      case "flip": return [step.direction === "horizontal" ? "Flipped sideways" : "Flipped top to bottom"];
      case "crop": return ["Cropped"];
      case "resize": return ["Resized"];
      case "round": return ["Rounded corners"];
      case "curves": return ["Curves"];
      case "levels": return ["Levels"];
      case "text": return ["Text"];
      case "exposure": return [`Exposure ${signed(step.stops)}`];
      case "rotate": return [`Turned ${step.degrees}°`];
      case "color": return [`${step.range[0]!.toUpperCase()}${step.range.slice(1)}s changed`];
      case "opacity": return [`Opacity ${Math.round(step.opacity * 100)}%`];
      case "sharpen": return [`Sharpen ${Math.round(step.amount)}`];
      case "denoise": return [`Denoise ${Math.round(step.strength ?? 100)}`];
      case "despeckle": return ["Dust removed"];
      case "clarity": return [`Clarity ${Math.round(step.amount)}`];
      case "tint": return [`Tint ${step.color}`];
      case "descratch": return ["Scratches repaired"];
      case "clear": return ["Patch made see-through"];
      case "stroke": return [`${step.tool[0]!.toUpperCase()}${step.tool.slice(1)} brush`];
      default: return Object.entries(step).filter(([key, value]) => key !== "op" && typeof value === "number" && value !== 0)
        .map(([key, value]) => `${key === "radius" ? "Blur" : key[0]!.toUpperCase() + key.slice(1)} ${key === "radius" ? value : signed(value as number)}`);
    }
  });
  return words.slice(0, 5).join(" · ") + (words.length > 5 ? ` and ${words.length - 5} more` : "");
}
