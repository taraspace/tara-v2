import { SHORTEST, SIZES, type Fit, type Output, type Size } from "@/lib/media/edit";

/** A video being made: what the timeline shows and what the core's `edit_video` is asked for. Times are seconds. */

export type Kind = "dissolve" | "black" | "white" | "slide" | "rise" | "wipe" | "circle";
export type Look = "none" | "mono" | "warm" | "cool" | "vivid" | "vintage";
export type Turn = 0 | 90 | 180 | 270;

/** A piece of a video, or a picture shown for a while. Scenes play one after the other. */
export type Scene = {
  id: string; file: string; name: string; kind: "video" | "picture";
  /** How long the file itself is; a picture may be shown for up to `LONGEST_PICTURE`. */
  length: number;
  natural: readonly [number, number];
  /** The piece of the file that is kept. */
  start: number; end: number;
  speed: number; volume: number; turn: Turn; look: Look; zoom: boolean;
  /** How it comes in over the scene before it. Null is a plain cut. */
  way: { kind: Kind; seconds: number } | null;
};
/** Words or a picture on top, from one moment to another. `x` and `y` are its middle against the frame; `size` is the
 * height of the letters, or the picture's width, against the frame's width. */
export type Layer = { id: string; x: number; y: number; size: number; from: number; to: number } & (
  | { kind: "words"; text: string; colour: string; boxed: boolean; /** The voice that says it: a caption. */ said?: string }
  | { kind: "picture"; file: string; name: string; ratio: number }
);
/** A piece of a sound, placed at a moment. */
export type Sound = { id: string; file: string; name: string; length: number; at: number; start: number; end: number; volume: number; fadeIn: number; fadeOut: number; /** Someone speaking: the other sounds go quieter under it. */ voice?: boolean };

export type Project = { scenes: Scene[]; layers: Layer[]; sounds: Sound[]; size: Size; fit: Fit; fadeIn: number; fadeOut: number };
export const EMPTY: Project = { scenes: [], layers: [], sounds: [], size: "original", fit: "blur", fadeIn: 0, fadeOut: 0 };

/** The core's limits (`crates/video`). */
export const MOST = { scenes: 20, layers: 12, sounds: 8, captions: 200 } as const;
/** A line of what a voice says. The core draws these itself, so there may be many. */
export const isCaption = (one: Layer): one is Layer & { kind: "words"; said: string } => one.kind === "words" && !!one.said;
/** What counts against `MOST.layers`. */
export const onTop = ({ layers }: Pick<Project, "layers">) => layers.filter((one) => !isCaption(one)).length;
export const LONGEST_PICTURE = 30;
export const SHORTEST_PICTURE = 0.5;

/** Each look is how much red, green and blue go into each of the three. The core has the same numbers (`Look`). */
export const LOOKS: Record<Exclude<Look, "none">, readonly number[]> = {
  mono: [0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114],
  warm: [1.08, 0.04, 0, 0.02, 1, 0, 0, 0.02, 0.84],
  cool: [0.86, 0.02, 0, 0, 1, 0.02, 0, 0.05, 1.08],
  vivid: [1.28, -0.235, -0.045, -0.12, 1.165, -0.045, -0.12, -0.235, 1.355],
  vintage: [0.63, 0.3, 0.09, 0.2, 0.72, 0.08, 0.16, 0.3, 0.44],
};

const FRAMES = 30;
const round = (value: number) => Math.round(value * 1000) / 1000;

/** How long a scene plays: whole frames, as the core makes it. */
export const lasts = ({ start, end, speed }: Pick<Scene, "start" | "end" | "speed">) => Math.max(1, Math.round(((end - start) / speed) * FRAMES)) / FRAMES;

export type Placed = { scene: Scene; at: number; lasts: number; over: number };
/** Where every scene is. Two with a transition between them overlap: never for more than half of either. */
export function place(scenes: readonly Scene[]): Placed[] {
  const list: Placed[] = [];
  for (const scene of scenes) {
    const before = list.at(-1);
    const long = lasts(scene);
    const over = before && scene.way ? Math.max(1, Math.floor(Math.min(scene.way.seconds, before.lasts / 2, long / 2) * FRAMES + 1e-6)) / FRAMES : 0;
    list.push({ scene, at: before ? before.at + before.lasts - over : 0, lasts: long, over });
  }
  return list;
}

/** How long the result is: its scenes, or with none of them its sounds. */
export function total({ scenes, sounds }: Pick<Project, "scenes" | "sounds">) {
  const last = place(scenes).at(-1);
  return last ? last.at + last.lasts : sounds.reduce((most, one) => Math.max(most, one.at + one.end - one.start), 0);
}

/** The finished picture's size in pixels. Without a chosen shape it is the first scene's own. */
export function frameOf({ size, scenes }: Pick<Project, "size" | "scenes">): [number, number] {
  if (size !== "original") return [...SIZES[size]];
  const first = scenes[0];
  if (!first) return [...SIZES.wide];
  const [width, height] = first.turn % 180 ? [first.natural[1], first.natural[0]] : first.natural;
  const less = Math.min(1, SIZES.wide[0] / Math.max(width, height, 1));
  const even = (edge: number) => Math.max(64, Math.round((edge * less) / 2) * 2);
  return [even(width), even(height)];
}

export const newId = () => crypto.randomUUID();
const swap = <T extends { id: string }>(list: readonly T[], id: string, make: (one: T) => T[]) => list.flatMap((one) => (one.id === id ? make(one) : [one]));

/** What every caption of a voice shares: changing one changes them all. */
const SHARED = ["x", "y", "size", "colour", "boxed"] as const;

/** Changes one scene, layer or sound. The captions of a voice move with it. */
export function put(project: Project, id: string, part: Partial<Scene> | Partial<Layer> | Partial<Sound>): Project {
  const with_ = <T extends { id: string }>(list: T[]) => (list.some((one) => one.id === id) ? swap(list, id, (one) => [{ ...one, ...part } as T]) : list);
  const next = { ...project, scenes: with_(project.scenes), layers: with_(project.layers), sounds: with_(project.sounds) };
  const [was, is] = [project, next].map(({ sounds }) => sounds.find((one) => one.id === id));
  const by = was && is ? is.at - is.start - (was.at - was.start) : 0;
  if (Math.abs(by) > 1e-6) next.layers = next.layers.map((one) => (isCaption(one) && one.said === id ? { ...one, from: one.from + by, to: one.to + by } : one));
  const line = project.layers.find((one) => one.id === id);
  if (line && isCaption(line)) {
    const look = Object.fromEntries(Object.entries(part).filter(([name]) => (SHARED as readonly string[]).includes(name)));
    if (Object.keys(look).length) next.layers = next.layers.map((one) => (isCaption(one) && one.said === line.said ? { ...one, ...look } : one));
  }
  return next;
}
export function drop(project: Project, id: string): Project {
  const without = <T extends { id: string }>(list: T[]) => list.filter((one) => one.id !== id);
  // A voice takes its captions along.
  const layers = without(project.layers).filter((one) => !isCaption(one) || one.said !== id);
  return { ...project, scenes: without(project.scenes), layers, sounds: without(project.sounds) };
}

/** Cuts in two at a moment: the chosen thing if the moment is in it, else the scene there. Null when there is nothing to
 * cut, or a piece would be too short to keep. */
export function split(project: Project, at: number, id?: string | null): { project: Project; id: string } | null {
  const fresh = newId();
  const inside = (from: number, to: number, least: number = SHORTEST) => at - from >= least - 1e-6 && to - at >= least - 1e-6;
  const sound = project.sounds.find((one) => one.id === id);
  if (sound) {
    if (!inside(sound.at, sound.at + sound.end - sound.start) || project.sounds.length >= MOST.sounds) return null;
    const cut = sound.start + at - sound.at;
    // What is said after the cut belongs to the second piece.
    const layers = project.layers.map((one) => (isCaption(one) && one.said === sound.id && one.from >= at - 0.05 ? { ...one, said: fresh } : one));
    return { id: fresh, project: { ...project, layers, sounds: swap(project.sounds, sound.id, (one) => [{ ...one, end: cut, fadeOut: 0 }, { ...one, id: fresh, at, start: cut, fadeIn: 0 }]) } };
  }
  const layer = project.layers.find((one) => one.id === id);
  if (layer) {
    if (!inside(layer.from, layer.to) || (isCaption(layer) ? project.layers.length - onTop(project) >= MOST.captions : onTop(project) >= MOST.layers)) return null;
    return { id: fresh, project: { ...project, layers: swap(project.layers, layer.id, (one) => [{ ...one, to: at }, { ...one, id: fresh, from: at }]) } };
  }
  const placed = place(project.scenes).findLast((one) => at > one.at && at < one.at + one.lasts);
  if (!placed || project.scenes.length >= MOST.scenes) return null;
  const { scene } = placed;
  if (!inside(placed.at, placed.at + placed.lasts, scene.kind === "picture" ? SHORTEST_PICTURE : SHORTEST)) return null;
  const cut = scene.start + (at - placed.at) * scene.speed;
  return { id: fresh, project: { ...project, scenes: swap(project.scenes, scene.id, (one) => [{ ...one, end: cut }, { ...one, id: fresh, start: cut, way: null }]) } };
}

/** Puts a scene before the one now at `to` (counted without it). */
export function reorder(project: Project, id: string, to: number): Project {
  const scene = project.scenes.find((one) => one.id === id);
  if (!scene) return project;
  const rest = project.scenes.filter((one) => one.id !== id);
  return { ...project, scenes: [...rest.slice(0, to), scene, ...rest.slice(to)] };
}

/** The first row each thing fits in without covering another. */
export function rows(items: readonly { id: string; from: number; to: number }[]): Map<string, number> {
  const ends: number[] = [];
  const found = new Map<string, number>();
  for (const one of [...items].sort((a, b) => a.from - b.from)) {
    let row = ends.findIndex((end) => one.from >= end - 1e-3);
    if (row < 0) row = ends.length;
    ends[row] = one.to;
    found.set(one.id, row);
  }
  return found;
}

/** A layer as the core takes it: its picture, and its left, top and width. */
export type Drawn = { file?: string; image?: string; x: number; y: number; width: number };

/** What `edit_video` is asked for. `drawn` gives each layer its picture; a still is the moment `at`. */
export function request(project: Project, output: Output, at: number, drawn: ReadonlyMap<string, Drawn>): Record<string, unknown> {
  const placed = place(project.scenes);
  const long = total(project);
  const [width, height] = frameOf(project);
  const now = output === "jpg" ? placed.findLast((one) => at >= one.at) : undefined;
  const clip = ({ scene }: Placed, i: number, from = scene.start) => ({
    file: scene.file,
    ...(scene.kind === "picture" ? { seconds: round(lasts(scene)), ...(scene.zoom && !now ? { zoom: true } : {}) } : {
      ...(from > 0 ? { start: round(from) } : {}),
      // For one picture a moment is enough: the rest would be made for nothing.
      ...(now ? { end: round(Math.min(from + 0.5, scene.length)) } : scene.end < scene.length - 0.01 ? { end: round(scene.end) } : {}),
      ...(scene.speed !== 1 && !now ? { speed: scene.speed } : {}),
      ...(scene.volume !== 1 ? { volume: round(scene.volume) } : {}),
    }),
    ...(scene.turn ? { turn: scene.turn } : {}),
    ...(scene.look !== "none" ? { look: scene.look } : {}),
    ...(i > 0 && scene.way && !now ? { transition: { kind: scene.way.kind, seconds: round(scene.way.seconds) } } : {}),
  });
  const steps: Record<string, unknown>[] = [];
  if (output !== "mp3") steps.push({ op: "frame", width, height, fit: project.size === "original" && placed.length === 1 ? "crop" : project.fit });
  if (!now && placed.length) {
    if (project.fadeIn) steps.push({ op: "fade", direction: "in", start: 0, duration: round(Math.min(project.fadeIn, long)) });
    if (project.fadeOut) steps.push({ op: "fade", direction: "out", start: round(Math.max(0, long - project.fadeOut)), duration: round(Math.min(project.fadeOut, long)) });
  }
  const seen = output === "mp3" ? [] : project.layers.filter((one) => (now ? one.from <= at && at < one.to : one.from < long && one.to > 0));
  const captions = seen.filter(isCaption).filter((one) => one.text.trim()).map((one) => ({
    text: one.text, x: round(one.x), y: round(one.y), size: round(one.size), colour: one.colour, ...(one.boxed ? { boxed: true } : {}),
    ...(now ? { start: 0, end: 1 } : { start: round(Math.max(0, one.from)), end: round(Math.min(one.to, long)) }),
  }));
  const layers = seen.filter((one) => !isCaption(one)).flatMap((one) => {
    const made = drawn.get(one.id);
    return made ? [{ ...made, x: round(made.x), y: round(made.y), width: round(made.width), ...(now ? {} : { start: round(one.from), end: round(Math.min(one.to, long)) }) }] : [];
  });
  const sounds = output === "mp3" || output === "mp4" ? project.sounds.filter((one) => one.at < long).map((one) => {
    // What sticks out past the last scene is not heard, so its fade out is brought forward.
    const end = Math.min(one.end, one.start + long - one.at);
    return { file: one.file, at: round(one.at), start: round(one.start), end: round(end), ...(one.volume !== 1 ? { volume: round(one.volume) } : {}), ...(one.fadeIn ? { fadeIn: one.fadeIn } : {}), ...(one.fadeOut ? { fadeOut: one.fadeOut } : {}), ...(one.voice ? { voice: true } : {}) };
  }) : [];
  return {
    output, steps,
    ...(now ? { clips: [clip(now, 0, Math.min(now.scene.start + (at - now.at) * now.scene.speed, Math.max(0, now.scene.end - 0.1)))] } : placed.length ? { clips: placed.map((one, i) => clip(one, i)) } : {}),
    ...(layers.length ? { layers } : {}),
    ...(captions.length ? { captions } : {}),
    ...(sounds.length ? { sounds } : {}),
  };
}

/** What can be undone. Changes with the same `tag` in a row (one drag, one slider) are undone together. */
export type History = { past: Project[]; now: Project; future: Project[]; tag?: string };
export const begin = (now: Project): History => ({ past: [], now, future: [] });
export function change(history: History, make: (now: Project) => Project, tag?: string): History {
  const now = make(history.now);
  if (now === history.now) return history;
  return { past: tag && tag === history.tag ? history.past : [...history.past.slice(-99), history.now], now, future: [], tag };
}
export const undo = ({ past, now, future }: History): History => (past.length ? { past: past.slice(0, -1), now: past.at(-1)!, future: [now, ...future] } : { past, now, future });
export const redo = ({ past, now, future }: History): History => (future.length ? { past: [...past, now], now: future[0], future: future.slice(1) } : { past, now, future });
