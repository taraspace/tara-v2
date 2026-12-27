import type { Output } from "@/lib/media/edit";

/** Where the core's time went, in milliseconds. */
export type Took = { read: number; wait: number; make: number; save: number };
export type Export = {
  /** The file that was made; nothing when it failed. */
  file?: string;
  name: string;
  output: Output;
  /** When it was started. */
  at: number;
  /** Seconds of video or sound; 0 for one picture. */
  length: number;
  frame?: [number, number];
  bytes?: number;
  /** Milliseconds from the press to the answer, as the person waited them. */
  total: number;
  took?: Took;
  problem?: string;
};

/** Kept in this browser, the newest first. */
const KEPT = 50;
const keyOf = (space: string) => `tara-exports:${space}`;

export function exportsOf(space: string): Export[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(keyOf(space)) ?? "[]");
    return Array.isArray(kept) ? kept as Export[] : [];
  } catch { return []; }
}
export function keepExport(space: string, one: Export) {
  try { localStorage.setItem(keyOf(space), JSON.stringify([one, ...exportsOf(space)].slice(0, KEPT))); } catch { /* full or not allowed: it goes unlogged */ }
}

/** Started at the press, read when the answer comes. */
export function stopwatch() {
  const since = Date.now();
  return { since, read: () => Date.now() - since };
}

/** About how many milliseconds the next one takes, from the last five of its kind; nothing before the first. */
export function guess(list: readonly Export[], output: Output, length: number): number | null {
  const like = list.filter((one) => one.output === output && !one.problem && (output === "jpg" || one.length > 0)).slice(0, 5);
  if (!like.length) return null;
  const each = like.map((one) => (output === "jpg" ? one.total : (one.total / one.length) * length)).sort((a, b) => a - b);
  return each[Math.floor(each.length / 2)];
}

/** 14832 → "14.8 s"; 95000 → "1 min 35 s". */
export const spent = (ms: number) => (ms < 59_950 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(Math.round(ms / 1000) / 60)} min ${Math.round(ms / 1000) % 60} s`);

/** Its parts in words. What the core did not count is the way there and back. */
export function parts({ took, total }: Export): [string, number][] {
  if (!took) return [];
  const rest = Math.max(0, total - took.read - took.wait - took.make - took.save);
  return ([["Opening files", took.read], ["Waiting in line", took.wait], ["Making", took.make], ["Saving", took.save], ["Sending", rest]] as [string, number][]).filter(([, ms]) => ms >= 50);
}
