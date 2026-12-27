"use client";

import type { SpaceFile } from "@tara/sdk";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Blend, Image as Picture, Music, Plus, Type } from "lucide-react";

import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { kindOf, useAssets } from "@/lib/media/assets";
import { clock, SHORTEST } from "@/lib/media/edit";
import { LONGEST_PICTURE, place, reorder, rows, SHORTEST_PICTURE, total, type Layer, type Placed, type Project, type Scene, type Sound } from "@/lib/media/project";
import type { Stage } from "@/lib/media/stage";

/** Where the first second begins, so the first handle has room. */
const LEFT = 16;
const SNAP = 8;
const ROW = { layer: 28, scene: 52, sound: 36 } as const;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export type Drop = { file?: SpaceFile; files?: File[]; lane: "layers" | "scenes" | "sounds"; at: number; index: number };
type Props = {
  project: Project;
  stage: Stage;
  /** Pixels a second. */
  scale: number;
  chosen: string | null;
  dragged: SpaceFile | null;
  onChoose: (id: string | null) => void;
  onChange: (make: (now: Project) => Project, tag?: string) => void;
  onPut: (id: string, part: Partial<Scene> | Partial<Layer> | Partial<Sound>, tag?: string) => void;
  onRemove: (id: string) => void;
  onJoint: (id: string) => void;
  onAdd: (what: "media" | "words" | "audio") => void;
  onDrop: (drop: Drop) => void;
};

export const useNow = (stage: Stage) => useSyncExternalStore(stage.subscribe, stage.now, () => 0);
export const usePlaying = (stage: Stage) => useSyncExternalStore(stage.subscribe, stage.playing, () => false);

/** Three lanes under one ruler: what lies on top, the scenes, and the sound. Everything is dragged, and its ends too. */
export function Timeline({ project, stage, scale, chosen, dragged, onChoose, onChange, onPut, onRemove, onJoint, onAdd, onDrop }: Props) {
  const inside = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const gesture = useRef(0);
  const [lifted, setLifted] = useState<{ id: string; by: number; to: number } | null>(null);
  const [drop, setDrop] = useState<Omit<Drop, "file" | "files"> | null>(null);
  const [snapped, setSnapped] = useState<number | null>(null);
  const placed = place(project.scenes);
  const long = total(project);
  const x = (seconds: number) => LEFT + seconds * scale;
  const wide = Math.max(x(long) + 160, 0);
  const layerRows = rows(project.layers);
  const soundRows = rows(project.sounds.map((one) => ({ id: one.id, from: one.at, to: one.at + one.end - one.start })));
  const high = (found: Map<string, number>, row: number) => (Math.max(0, ...found.values()) + 1) * (row + 4) - 4;

  // The playhead stays in view while it plays.
  useEffect(() => stage.subscribe(() => {
    const box = view.current;
    if (!box || !stage.playing()) return;
    const at = LEFT + stage.now() * scale;
    if (at < box.scrollLeft || at > box.scrollLeft + box.clientWidth - 24) box.scrollLeft = Math.max(0, at - 48);
  }), [stage, scale]);

  const timeAt = (clientX: number) => Math.max(0, (clientX - (inside.current?.getBoundingClientRect().left ?? 0) - LEFT) / scale);
  /** The nearest edge or the playhead, when close. `ends` are the moments of the thing that may meet it. */
  const snap = (ends: number[], but: string) => {
    const marks = [0, stage.now(), ...placed.flatMap((one) => [one.at, one.at + one.lasts]),
      ...project.sounds.filter((one) => one.id !== but).flatMap((one) => [one.at, one.at + one.end - one.start]),
      ...project.layers.filter((one) => one.id !== but).flatMap((one) => [one.from, one.to])];
    let best = { by: 0, off: SNAP / scale, mark: null as number | null };
    for (const end of ends) for (const mark of marks) { const off = Math.abs(mark - end); if (off < best.off) best = { by: mark - end, off, mark }; }
    setSnapped(best.mark);
    return best.by;
  };
  const tag = (id: string) => `drag:${id}:${gesture.current}`;
  const begin = (id: string) => { gesture.current++; stage.pause(); onChoose(id); };
  const end = () => { setSnapped(null); setLifted(null); };

  /** Which place among the others a scene, or a file, would take at a moment. */
  const indexAt = (at: number, but?: string) => placed.filter((one) => one.scene.id !== but && one.at + one.lasts / 2 < at).length;

  // --- files dragged in, from the tray or the computer
  const laneOf = (event: DragEvent): Drop["lane"] => {
    const kind = dragged && kindOf(dragged);
    if (kind === "sound") return "sounds";
    if (kind === "video") return "scenes";
    return (event.target as HTMLElement).closest("[data-lane=layers]") && kind === "picture" && project.scenes.length ? "layers" : "scenes";
  };
  const over = (event: DragEvent) => {
    if (!dragged && !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const at = timeAt(event.clientX);
    setDrop({ lane: laneOf(event), at, index: indexAt(at) });
  };
  const dropped = (event: DragEvent) => {
    event.preventDefault();
    const at = timeAt(event.clientX);
    const files = [...event.dataTransfer.files];
    setDrop(null);
    if (dragged) onDrop({ file: dragged, lane: laneOf(event), at, index: indexAt(at) });
    else if (files.length) onDrop({ files, lane: laneOf(event), at, index: indexAt(at) });
  };

  // --- moving and trimming
  const trimScene = (one: Placed, side: "start" | "end", to: number, mark: string) => {
    const { scene } = one;
    const least = scene.kind === "picture" ? SHORTEST_PICTURE : SHORTEST;
    if (side === "end") {
      const next = clamp(scene.start + (to - one.at) * scene.speed, scene.start + least, scene.kind === "picture" ? scene.start + LONGEST_PICTURE : scene.length);
      onPut(scene.id, { end: next }, mark);
      stage.seek(one.at + (next - scene.start) / scene.speed - 0.05);
    } else if (scene.kind === "picture") onPut(scene.id, { end: clamp(scene.end - (to - one.at), scene.start + least, scene.start + LONGEST_PICTURE) }, mark);
    else {
      onPut(scene.id, { start: clamp(to, 0, scene.end - least) }, mark);
      stage.seek(one.at);
    }
  };
  const trimSound = (one: Sound, side: "start" | "end", to: number, mark: string) => {
    if (side === "end") { onPut(one.id, { end: clamp(one.start + to - one.at, one.start + SHORTEST, one.length) }, mark); return; }
    const at = clamp(to, Math.max(0, one.at - one.start), one.at + one.end - one.start - SHORTEST);
    onPut(one.id, { at, start: one.start + at - one.at }, mark);
  };
  const trimLayer = (one: Layer, side: "start" | "end", to: number, mark: string) =>
    onPut(one.id, side === "end" ? { to: Math.max(one.from + SHORTEST, to) } : { from: clamp(to, 0, one.to - SHORTEST) }, mark);

  const lane = (name: Drop["lane"], label: string, height: number, children: ReactNode) =>
    <div data-lane={name} role="group" aria-label={label} style={{ height, width: wide, minWidth: "100%" }} className={`relative rounded-lg bg-foreground/5 ${drop?.lane === name ? "ring-1 ring-accent" : ""}`}>{children}</div>;
  const nudge = (event: KeyboardEvent) => ({ ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0) * (event.shiftKey ? 1 : 0.1);

  return <div className="relative" onDragOver={over} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null); }} onDrop={dropped}>
    <ScrollArea orientation="both" viewportRef={view} className="max-h-60">
      <div ref={inside} className="relative space-y-1 pb-2 select-none" style={{ width: wide, minWidth: "100%" }} onPointerDown={() => onChoose(null)}>
        <Ruler stage={stage} scale={scale} wide={wide} long={long} timeAt={timeAt} />

        {lane("layers", "On top", high(layerRows, ROW.layer), <>
          {project.layers.length ? null : <Empty icon={<Type className="size-4" aria-hidden="true" />} disabled={!project.scenes.length} onClick={() => onAdd("words")}>Add text</Empty>}
          {project.layers.map((one) => <Block key={one.id} label={one.kind === "words" ? `Text: ${one.text}` : `Picture: ${one.name}`} chosen={chosen === one.id} left={x(one.from)} width={(one.to - one.from) * scale} top={(layerRows.get(one.id) ?? 0) * (ROW.layer + 4)} height={ROW.layer} tone="bg-secondary text-secondary-foreground"
            onBegin={() => { begin(one.id); const now = stage.now(); if (now < one.from || now >= one.to) stage.seek(one.from); }}
            onMove={(was, by) => { const to = Math.max(0, was.from + by); const long = was.to - was.from; const from = Math.max(0, to + snap([to, to + long], one.id)); onPut(one.id, { from, to: from + long }, tag(one.id)); }}
            scale={scale} start={one} onEnd={end}
            onTrim={(side, clientX) => { const to = timeAt(clientX); trimLayer(one, side, to + snap([to], one.id), tag(one.id)); }}
            onTrimKey={(side, by) => trimLayer(one, side, (side === "start" ? one.from : one.to) + by, `key:${one.id}:${side}`)}
            onKey={(event) => { const by = nudge(event); if (!by) return false; const from = Math.max(0, one.from + by); onPut(one.id, { from, to: from + one.to - one.from }, `key:${one.id}`); return true; }}
            onRemove={() => onRemove(one.id)}>
            <span className="flex min-w-0 items-center gap-1.5 px-3 text-xs">{one.kind === "words" ? <Type className="size-3.5 shrink-0" aria-hidden="true" /> : <Picture className="size-3.5 shrink-0" aria-hidden="true" />}<span className="truncate">{one.kind === "words" ? one.text : one.name}</span></span>
          </Block>)}
        </>)}

        {lane("scenes", "Scenes", ROW.scene, <>
          {placed.length ? null : <Empty icon={<span className="grid size-8 place-items-center rounded-lg bg-foreground/10"><Plus className="size-4" aria-hidden="true" /></span>} onClick={() => onAdd("media")}>Add or drop videos and pictures</Empty>}
          {placed.map((one, i) => {
            const { scene } = one;
            const moving = lifted?.id === scene.id;
            return <Block key={scene.id} label={`Scene ${i + 1}: ${scene.name}, ${clock(one.lasts, true)}`} chosen={chosen === scene.id} left={x(one.at)} width={one.lasts * scale} shift={moving ? lifted.by * scale : 0} top={0} height={ROW.scene} tone="bg-muted"
              onBegin={() => { begin(scene.id); const now = stage.now(); if (now < one.at || now >= one.at + one.lasts) stage.seek(one.at + one.over); }}
              onMove={(_, by) => setLifted({ id: scene.id, by, to: indexAt(by > 0 ? one.at + one.lasts + by : one.at + by, scene.id) })}
              scale={scale} start={scene} onEnd={() => { if (lifted?.id === scene.id && lifted.to !== i) onChange((now) => reorder(now, scene.id, lifted.to)); end(); }}
              onTrim={(side, clientX, was, by) => {
                // It stays where it begins and what comes after follows, so its start is counted from where the drag began.
                if (side === "end") { const to = timeAt(clientX); trimScene(one, side, to + snap([to], scene.id), tag(scene.id)); }
                else trimScene({ ...one, scene: was }, side, scene.kind === "picture" ? one.at + by : was.start + by * was.speed, tag(scene.id));
              }}
              onTrimKey={(side, by) => trimScene(one, side, side === "end" ? one.at + one.lasts + by : scene.kind === "picture" ? one.at + by : scene.start + by, `key:${scene.id}:${side}`)}
              onKey={(event) => { const by = Math.sign(nudge(event)); if (!by) return false; onChange((now) => reorder(now, scene.id, clamp(i + by, 0, placed.length - 1))); return true; }}
              onRemove={() => onRemove(scene.id)}>
              <Film scene={scene} width={one.lasts * scale} />
              {one.lasts * scale > 56 ? <span className="absolute bottom-1 left-4 rounded bg-black/60 px-1 text-[11px] leading-4 text-white tabular-nums">{clock(one.lasts, true)}</span> : null}
            </Block>;
          })}
          {placed.slice(1).map((one) => <button key={one.scene.id} type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => onJoint(one.scene.id)} aria-label={one.scene.way ? `Transition: ${one.scene.way.kind}` : "Add a transition"} title="Transition" style={{ left: x(one.at + one.over / 2) }} className="group absolute top-1/2 z-20 grid size-8 -translate-1/2 place-items-center outline-none">
            <span className={`grid place-items-center rounded-md shadow group-focus-visible:ring-2 group-focus-visible:ring-ring ${one.scene.way ? "size-6 bg-accent text-accent-foreground" : "size-4 bg-white text-black group-hover:size-6"}`}>{one.scene.way ? <Blend className="size-3.5" aria-hidden="true" /> : <Plus className="size-3" aria-hidden="true" />}</span>
          </button>)}
          {placed.length ? <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => onAdd("media")} aria-label="Add a video or picture" title="Add a video or picture" style={{ left: x(long) + 12 }} className="absolute inset-y-1.5 grid w-10 place-items-center rounded-lg bg-foreground/10 outline-none hover:bg-foreground/15 focus-visible:ring-2 focus-visible:ring-ring"><Plus className="size-4" aria-hidden="true" /></button> : null}
          {lifted ? <Mark left={x(edgeOf(placed, lifted.id, lifted.to))} /> : drop?.lane === "scenes" ? <Mark left={x(edgeOf(placed, undefined, drop.index))} /> : null}
        </>)}

        {lane("sounds", "Audio", high(soundRows, ROW.sound), <>
          {project.sounds.length ? null : <Empty icon={<Music className="size-4" aria-hidden="true" />} onClick={() => onAdd("audio")}>Add audio</Empty>}
          {project.sounds.map((one) => <Block key={one.id} label={`Sound: ${one.name}`} chosen={chosen === one.id} left={x(one.at)} width={(one.end - one.start) * scale} top={(soundRows.get(one.id) ?? 0) * (ROW.sound + 4)} height={ROW.sound} tone="bg-accent/25 text-foreground" faded={project.scenes.length ? Math.max(0, one.at + one.end - one.start - long) * scale : 0}
            onBegin={() => begin(one.id)}
            onMove={(was, by) => { const to = Math.max(0, was.at + by); onPut(one.id, { at: Math.max(0, to + snap([to, to + was.end - was.start], one.id)) }, tag(one.id)); }}
            scale={scale} start={one} onEnd={end}
            onTrim={(side, clientX) => { const to = timeAt(clientX); trimSound(one, side, to + snap([to], one.id), tag(one.id)); }}
            onTrimKey={(side, by) => trimSound(one, side, side === "start" ? one.at + by : one.at + one.end - one.start + by, `key:${one.id}:${side}`)}
            onKey={(event) => { const by = nudge(event); if (!by) return false; onPut(one.id, { at: Math.max(0, one.at + by) }, `key:${one.id}`); return true; }}
            onRemove={() => onRemove(one.id)}>
            <Wave sound={one} />
            <span className="relative flex min-w-0 self-start truncate px-4 pt-0.5 text-[11px] leading-4">{one.name.replace(/\.[^.]+$/, "")}</span>
          </Block>)}
          {drop?.lane === "sounds" ? <Mark left={x(drop.at)} /> : null}
        </>)}
        {drop?.lane === "layers" ? <Mark left={x(drop.at)} /> : null}
        {snapped !== null ? <span aria-hidden="true" className="absolute inset-y-0 w-px bg-accent" style={{ left: x(snapped) }} /> : null}
        <Playhead stage={stage} scale={scale} />
      </div>
    </ScrollArea>
  </div>;
}

/** The moment where a scene would be put in, counted without the one that moves. */
function edgeOf(placed: Placed[], but: string | undefined, index: number) {
  const rest = placed.filter((one) => one.scene.id !== but);
  const next = rest[index];
  const last = rest.at(-1);
  return next ? next.at : last ? last.at + last.lasts : 0;
}

const Mark = ({ left }: { left: number }) => <span aria-hidden="true" className="pointer-events-none absolute -inset-y-0.5 z-30 w-1 -translate-x-1/2 rounded-pill bg-accent" style={{ left }} />;

function Empty({ icon, disabled, onClick, children }: { icon: ReactNode; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" disabled={disabled} onClick={onClick} className="sticky left-0 flex h-full items-center gap-2 rounded-lg pr-3 pl-7 text-xs whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60">{icon}{children}</button>;
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120];
function Ruler({ stage, scale, wide, long, timeAt }: { stage: Stage; scale: number; wide: number; long: number; timeAt: (clientX: number) => number }) {
  const step = STEPS.find((one) => one * scale >= 64) ?? 300;
  const marks = Array.from({ length: Math.min(600, Math.ceil(Math.max(wide, 1200) / (step * scale)) + 1) }, (_, i) => i * step);
  const go = (event: PointerEvent<HTMLDivElement>) => stage.seek(timeAt(event.clientX));
  return <div role="slider" tabIndex={0} aria-label="Time" aria-valuemin={0} aria-valuemax={Math.round(long * 10) / 10} aria-valuenow={0}
    onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); stage.pause(); go(event); }}
    onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) go(event); }}
    onKeyDown={(event) => {
      const by = event.shiftKey ? 1 : 0.1;
      const to = { ArrowLeft: stage.now() - by, ArrowRight: stage.now() + by, Home: 0, End: long }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      stage.seek(to);
    }}
    className="relative h-6 cursor-pointer touch-none overflow-hidden rounded outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
    {marks.map((at) => <span key={at} aria-hidden="true" style={{ left: LEFT + at * scale }} className="absolute bottom-0 h-full border-l border-foreground/20 pl-1 text-[11px] leading-5 text-muted-foreground tabular-nums">{at < 60 ? `${at}s` : clock(at)}</span>)}
  </div>;
}

function Playhead({ stage, scale }: { stage: Stage; scale: number }) {
  const now = useNow(stage);
  return <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-30 w-0.5 bg-foreground shadow" style={{ transform: `translateX(${LEFT + now * scale - 1}px)` }}><span className="absolute top-0 left-1/2 size-3 -translate-x-1/2 rounded-b-full rounded-t-sm bg-foreground" /></span>;
}

/** A video's pictures along its block, each from its own moment. */
function Film({ scene, width }: { scene: Scene; width: number }) {
  const frames = useAssets((state) => state.assets[scene.file]?.frames);
  if (!frames?.length) return null;
  const each = 72;
  const count = Math.max(1, Math.min(60, Math.ceil(width / each)));
  return <span aria-hidden="true" style={{ filter: scene.look === "none" ? undefined : `url(#look-${scene.look})` }} className="absolute inset-0 flex overflow-hidden">{Array.from({ length: count }, (_, i) => {
    const moment = scene.start + ((i + 0.5) / count) * (scene.end - scene.start);
    const at = scene.kind === "picture" ? 0 : clamp(Math.floor((moment / scene.length) * 16), 0, frames.length - 1);
    // Pictures made in this page, which `next/image` cannot load.
    // eslint-disable-next-line @next/next/no-img-element
    return <img key={i} src={frames[at]} alt="" draggable={false} className="h-full min-w-0 flex-1 object-cover" />;
  })}</span>;
}

/** The part of the sound's shape that is played, with its fades drawn in. */
function Wave({ sound }: { sound: Sound }) {
  const wave = useAssets((state) => state.assets[sound.file]?.wave);
  if (!wave?.length) return null;
  const plays = sound.end - sound.start;
  const from = Math.floor((sound.start / sound.length) * wave.length);
  const kept = wave.slice(from, Math.max(from + 1, Math.ceil((sound.end / sound.length) * wave.length)));
  return <svg aria-hidden="true" viewBox={`0 0 ${kept.length} 100`} preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-3/5 w-full text-accent">
    <path fill="currentColor" d={kept.map((level, i) => {
      const now = ((i + 0.5) / kept.length) * plays;
      const loud = sound.volume * Math.min(1, sound.fadeIn ? now / sound.fadeIn : 1, sound.fadeOut ? (plays - now) / sound.fadeOut : 1);
      const high = Math.max(3, level * loud * 100);
      return `M${i + 0.15} ${100 - high}h.7v${high}h-.7z`;
    }).join("")} />
  </svg>;
}

type BlockProps<T> = {
  label: string; chosen: boolean; left: number; width: number; top: number; height: number; tone: string; children: ReactNode;
  /** Moved with the pointer, before it is let go. */
  shift?: number;
  /** Pixels at its end that will not be heard. */
  faded?: number;
  /** What it is when a drag starts. */
  start: T;
  onBegin: () => void;
  /** Pixels a second. */
  scale: number;
  /** How it was when the drag began, and how many seconds the pointer went. */
  onMove: (was: T, by: number) => void;
  onEnd: () => void;
  onTrim: (side: "start" | "end", clientX: number, was: T, by: number) => void;
  onTrimKey: (side: "start" | "end", by: number) => void;
  onKey: (event: KeyboardEvent) => boolean;
  onRemove: () => void;
};

/** One thing on a lane. Press to choose, drag to move, drag its ends to trim; the keyboard does the same. */
function Block<T>({ label, chosen, left, width, top, height, tone, children, shift = 0, faded = 0, scale, start, onBegin, onMove, onEnd, onTrim, onTrimKey, onKey, onRemove }: BlockProps<T>) {
  const held = useRef<{ x: number; start: T; moved: boolean } | null>(null);
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { x: event.clientX, start, moved: false };
    onBegin();
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const now = held.current;
    if (!now) return;
    const by = event.clientX - now.x;
    if (!now.moved && Math.abs(by) < 4) return;
    now.moved = true;
    onMove(now.start, by / scale);
  };
  const up = () => { if (held.current) { held.current = null; onEnd(); } };
  const handle = (side: "start" | "end") => <span role="slider" tabIndex={0} aria-label={side === "start" ? "Trim the start" : "Trim the end"} aria-valuenow={0}
    onPointerDown={(event) => { if (event.button) return; event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); held.current = { x: event.clientX, start, moved: false }; onBegin(); }}
    onPointerMove={(event) => { const now = held.current; if (now && event.currentTarget.hasPointerCapture(event.pointerId)) onTrim(side, event.clientX, now.start, (event.clientX - now.x) / scale); }}
    onPointerUp={up} onPointerCancel={up}
    onKeyDown={(event) => {
      const by = ({ ArrowLeft: -0.1, ArrowRight: 0.1 }[event.key] ?? 0) * (event.shiftKey ? 10 : 1);
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      onTrimKey(side, by);
    }}
    className={`absolute inset-y-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center bg-accent outline-none focus-visible:ring-2 focus-visible:ring-foreground ${side === "start" ? "left-0 rounded-l-lg" : "right-0 rounded-r-lg"}`}><span className="h-4 w-0.5 rounded-pill bg-accent-foreground/70" /></span>;
  return <div style={{ left, width: Math.max(6, width), top, height, transform: shift ? `translateX(${shift}px)` : undefined }} className={`absolute ${shift ? "z-30 opacity-80" : chosen ? "z-10" : ""}`}>
    <button type="button" aria-label={label} aria-pressed={chosen} title={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onKeyDown={(event) => {
        if (event.key === "Enter") onBegin();
        else if (event.key === "Delete" || event.key === "Backspace") onRemove();
        else if (!onKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      className={`relative flex size-full cursor-grab touch-none items-center overflow-hidden rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground active:cursor-grabbing ${tone} ${chosen ? "ring-2 ring-accent" : "ring-1 ring-background/60"}`}>
      {children}
      {faded ? <span aria-hidden="true" className="absolute inset-y-0 right-0 bg-background/70" style={{ width: faded }} /> : null}
    </button>
    {chosen ? <>{handle("start")}{handle("end")}</> : null}
  </div>;
}

/** Fits the whole project in the width there is. */
export const fitting = (project: Project, width: number) => clamp((width - LEFT - 72) / Math.max(5, total(project)), 0.5, 200);
