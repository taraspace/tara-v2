"use client";

import type { SpaceFile } from "@tara/sdk";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Pointer, type ReactNode } from "react";
import { AudioLines, Blend, ChevronDown, ChevronLeft, CircleDashed, Copy, Gauge, History as Again, ImagePlus, ListRestart, Maximize2, Mic, Music, Palette, Pause, Play, Plus, Proportions, Redo2, RotateCw, Scissors, SplitSquareHorizontal, Timer, Trash2, Type, Undo2, Volume2, ZoomIn, type LucideIcon } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { ExportLog, Making } from "@/components/media/export-log";
import { fontOf, LayerBox, widthOf } from "@/components/media/layers";
import { fitting, Timeline, useNow, usePlaying, type Drop } from "@/components/media/timeline";
import { Tray, type TrayKind } from "@/components/media/tray";
import { VoicePanel } from "@/components/media/voice-panel";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { kindOf, loadAsset, releaseAssets, useAssets, type MediaKind } from "@/lib/media/assets";
import { clock, editedName, LONGEST, type Fit, type Output, type Size } from "@/lib/media/edit";
import { draftOf, draftSaved, forgetDraft, keepDraft, lastSaved } from "@/lib/media/drafts";
import { exportsOf, guess, keepExport, stopwatch, type Took } from "@/lib/media/exports";
import { drawWords, toBase64 } from "@/lib/media/letters";
import { NOTHING, speakAt, type Voice } from "@/lib/media/narrate";
import { appsClient as apps } from "@/lib/orbit/apps-client";
import { begin, change, drop, EMPTY, frameOf, isCaption, LOOKS, MOST, newId, onTop, place, put, redo, request, split, total, undo, type Drawn, type Kind, type Layer, type Look, type Project, type Scene, type Sound, type Turn } from "@/lib/media/project";
import { Stage } from "@/lib/media/stage";

type Props = {
  space: string;
  /** What it starts from; nothing for a new video. */
  file?: SpaceFile;
  /** What the Space holds, to build from. */
  files: readonly SpaceFile[];
  bar: HTMLElement | null;
  onUpload: (file: File) => Promise<SpaceFile>;
  onSaved: (file: { id: string; name: string }) => void;
  /** A new file is in the Space, and the editor stays. */
  onNew: () => void;
  onClose: () => void;
};

type Tool = "size" | "ends" | "volume" | "speed" | "look" | "way" | "fade" | "words";
const SHAPES: readonly (readonly [Size, string, string])[] = [["original", "Original", ""], ["wide", "Wide", "16:9"], ["short", "Short", "9:16"], ["square", "Square", "1:1"]];
const FITS: readonly (readonly [Fit, string])[] = [["blur", "Blur"], ["crop", "Fill"], ["black", "Black"]];
const WAYS: readonly (readonly [Kind, string])[] = [["dissolve", "Dissolve"], ["black", "Dip to black"], ["white", "Flash white"], ["slide", "Slide"], ["rise", "Rise"], ["wipe", "Wipe"], ["circle", "Circle"]];
const LOOK_NAMES: readonly (readonly [Look, string])[] = [["none", "Original"], ["mono", "Mono"], ["warm", "Warm"], ["cool", "Cool"], ["vivid", "Vivid"], ["vintage", "Vintage"]];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4] as const;
const SAVES: readonly (readonly [Output, string])[] = [["mp4", "Video"], ["gif", "GIF"], ["mp3", "Sound only"], ["jpg", "This picture"]];
/** Colours of the letters in the video itself, not of the app. */
const INKS = [["#ffffff", "White"], ["#111111", "Black"], ["#ffd60a", "Yellow"], ["#ff453a", "Red"], ["#0a84ff", "Blue"]] as const;
/** The core takes a small request; the words' pictures are drawn smaller until they fit. */
const MOST_SENT = 180_000;

/**
 * Makes a video, or a sound, from what a Space holds. The picture has the room; under it one row of tools for what is
 * chosen, and a timeline with a lane for words and pictures, one for the scenes and one for sound. Nothing here changes
 * a file: the core builds the result with ffmpeg as a new one.
 */
export function MediaEditor({ space, file, files, bar, onUpload, onSaved, onNew, onClose }: Props) {
  const [stage] = useState(() => new Stage());
  const [history, setHistory] = useState(() => begin(draftOf(space, file?.id, files) ?? EMPTY));
  const project = history.now;
  const assets = useAssets((state) => state.assets);
  const [chosen, setChosen] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [tray, setTray] = useState<TrayKind | "voice" | null>(null);
  /** The one saved last, offered until something is made. */
  const [last, setLast] = useState(() => lastSaved(space, file?.id, files));
  const [script, setScript] = useState(NOTHING);
  const [dragged, setDragged] = useState<SpaceFile | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [wide, setWide] = useState(0);
  const [opening, setOpening] = useState(0);
  /** What is being made: since when, and about how long it should take. */
  const [saving, setSaving] = useState<{ since: number; about: number | null } | null>(null);
  const [log, setLog] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const edit = useCallback((make: (now: Project) => Project, tag?: string) => { setProblem(null); setHistory((now) => change(now, make, tag)); }, []);
  const onPut = (id: string, part: Partial<Scene> | Partial<Layer> | Partial<Sound>, tag?: string) => edit((now) => put(now, id, part), tag);
  const long = total(project);
  const frame = frameOf(project);
  const scene = project.scenes.find((one) => one.id === chosen);
  const sound = project.sounds.find((one) => one.id === chosen);
  const layer = project.layers.find((one) => one.id === chosen);
  const scale = zoom ?? fitting(project, wide);

  const choose = (id: string | null, open: Tool | null = null) => { setChosen(id); setTool(open); };
  const remove = (id: string) => { edit((now) => drop(now, id)); choose(null); };

  // --- opening files
  const open = async (id: string, kind: MediaKind) => {
    setOpening((now) => now + 1);
    try { return await loadAsset(space, id, kind); } finally { setOpening((now) => now - 1); }
  };
  const add = async (from: Pick<SpaceFile, "id" | "name" | "type">, to: { lane?: Drop["lane"]; at?: number; index?: number } = {}) => {
    const kind = kindOf(from);
    if (!kind) { setProblem("That kind of file cannot go in a video. Use MP4, WebM, JPEG, PNG, WebP or a sound."); return; }
    const lane = kind === "sound" ? "sounds" : to.lane ?? "scenes";
    if ((lane === "layers" ? onTop(project) : project[lane].length) >= MOST[lane]) { setProblem(`At most ${MOST[lane]} ${lane === "layers" ? "things on top" : lane}.`); return; }
    try {
      const asset = await open(from.id, kind);
      const id = newId();
      const base = { id, file: from.id, name: from.name };
      if (lane === "sounds") {
        edit((now) => {
          const at = to.at ?? stage.now();
          // Ends with the video where it can, so nothing plays on to a black screen.
          const room = now.scenes.length ? total(now) - at : Infinity;
          return { ...now, sounds: [...now.sounds, { ...base, length: asset.length, at, start: 0, end: room > 0.5 ? Math.min(asset.length, room) : asset.length, volume: 1, fadeIn: 0, fadeOut: 0 }] };
        });
      } else if (lane === "layers") {
        edit((now) => { const at = to.at ?? stage.now(); return { ...now, layers: [...now.layers, { ...base, kind: "picture", ratio: asset.natural[0] / asset.natural[1], x: 0.5, y: 0.5, size: 0.4, from: at, to: Math.max(at + 1, Math.min(at + 4, total(now))) }] }; });
      } else {
        const picture = kind === "picture";
        const made: Scene = { ...base, kind: picture ? "picture" : "video", length: asset.length, natural: asset.natural, start: 0, end: picture ? 4 : asset.length, speed: 1, volume: 1, turn: 0, look: "none", zoom: picture, way: null };
        edit((now) => { const index = to.index ?? now.scenes.length; return { ...now, scenes: [...now.scenes.slice(0, index), made, ...now.scenes.slice(index)] }; });
      }
      choose(id);
    } catch (failure) { setProblem(errorText(failure)); }
  };
  const upload = async (list: File[], to: { lane?: Drop["lane"]; at?: number; index?: number } | null = null) => {
    for (const [i, one] of list.entries()) {
      const made = await onUpload(one);
      if (to) await add(made, { ...to, ...(to.index === undefined ? {} : { index: to.index + i }) });
    }
  };

  // The file it was opened with is where the work begins, not a step of it to undo.
  const addFirst = async (from: SpaceFile) => { await add(from); setHistory((now) => (now.past.length === 1 ? begin(now.now) : now)); };

  const openAll = (project: Project) => {
    const kinds = new Map<string, MediaKind>([...project.scenes.map((one) => [one.file, one.kind] as const), ...project.sounds.map((one) => [one.file, kindOf(files.find(({ id }) => id === one.file) ?? { type: "" }) === "video" ? "video" as const : "sound" as const] as const),
      ...project.layers.flatMap((one) => (one.kind === "picture" ? [[one.file, "picture"] as const] : []))]);
    for (const [id, kind] of kinds) void open(id, kind).catch((failure) => setProblem(errorText(failure)));
  };
  // The file it was opened with, or what the draft needs.
  const start = useEffectEvent(() => {
    if (history.now === EMPTY || !(project.scenes.length || project.sounds.length)) { if (file) void addFirst(file); else if (!last) setTray("media"); return; }
    openAll(project);
  });
  const goOn = () => { if (!last) return; openAll(last); edit(() => last); setLast(null); setTray(null); choose(null); stage.seek(0); };
  useEffect(() => {
    const first = setTimeout(start, 0);
    return () => { clearTimeout(first); releaseAssets(); };
  }, []);
  useEffect(() => { stage.set(project, assets); }, [stage, project, assets]);
  useEffect(() => {
    const later = setTimeout(() => {
      if (history.past.length || project.scenes.length > 1) keepDraft(space, file?.id, project);
    }, 500);
    return () => clearTimeout(later);
  }, [history, project, space, file]);
  const restart = () => { forgetDraft(space, file?.id); setHistory(begin(EMPTY)); choose(null); stage.seek(0); if (file) void addFirst(file); };

  // --- what the buttons do
  const cut = () => {
    const made = split(project, stage.now(), chosen);
    if (!made) { setProblem("Move the white line to where you want to cut, then press Split."); return; }
    edit(() => made.project);
    choose(made.id);
  };
  const copy = () => {
    const id = newId();
    if (scene && project.scenes.length < MOST.scenes) edit((now) => ({ ...now, scenes: now.scenes.flatMap((one) => (one.id === scene.id ? [one, { ...one, id, way: null }] : [one])) }));
    else if (sound && project.sounds.length < MOST.sounds) edit((now) => ({ ...now, sounds: [...now.sounds, { ...sound, id, at: sound.at + sound.end - sound.start }] }));
    else if (layer && onTop(project) < MOST.layers) edit((now) => ({ ...now, layers: [...now.layers, { ...layer, ...(layer.kind === "words" ? { said: undefined } : {}), id, x: Math.min(0.95, layer.x + 0.05), y: Math.min(0.95, layer.y + 0.05) }] }));
    else return;
    setChosen(id);
  };
  const addWords = () => {
    if (!project.scenes.length || onTop(project) >= MOST.layers) return;
    stage.pause();
    const id = newId();
    const from = Math.min(stage.now(), Math.max(0, long - 1));
    edit((now) => ({ ...now, layers: [...now.layers, { id, kind: "words", text: "Your text", colour: INKS[0][0], boxed: false, x: 0.5, y: 0.8, size: frame[1] > frame[0] ? 0.09 : 0.06, from, to: Math.min(long, from + 4) }] }));
    choose(id, "words");
  };
  /** Tara's voice goes where the white line is, with her words on the picture. */
  const speak = async (voice: Voice, captions: boolean) => {
    onNew();
    await open(voice.fileId, "sound");
    const made = speakAt(project, voice, stage.now(), captions && project.layers.length - onTop(project) + voice.captions.length <= MOST.captions);
    edit((now) => { const { sounds, layers } = made.project; return { ...now, sounds: [...now.sounds, ...sounds.filter((one) => one.id === made.id)], layers: [...now.layers, ...layers.filter((one) => isCaption(one) && one.said === made.id)] }; });
    choose(made.id);
    setScript((now) => ({ ...now, text: "", written: "" }));
    setTray(null);
    const over = stage.now() + voice.seconds - long;
    if (project.scenes.length && over > 0.3) setProblem(`Her words go on ${over.toFixed(1)} s after the pictures end. Add a scene, or make one longer.`);
  };
  // Its sound becomes a block of its own, to move, trim and fade. A changed speed would not follow, nor what only WebM holds.
  const own = scene && files.find((one) => one.id === scene.file);
  const mayDetach = !!scene && scene.kind === "video" && scene.speed === 1 && scene.volume > 0 && (own?.type === "video/mp4" || own?.type === "video/quicktime") && project.sounds.length < MOST.sounds;
  const detach = () => {
    const placed = place(project.scenes).find((one) => one.scene.id === chosen);
    if (!placed || !scene) return;
    const id = newId();
    edit((now) => ({ ...put(now, scene.id, { volume: 0 }), sounds: [...now.sounds, { id, file: scene.file, name: scene.name, length: scene.length, at: placed.at, start: scene.start, end: scene.end, volume: scene.volume, fadeIn: 0, fadeOut: 0 }] }));
    choose(id);
  };
  const dropped = async ({ file: from, files: list, ...to }: Drop) => {
    setDragged(null);
    try { if (from) await add(from, to); else if (list) await upload(list, to); } catch (failure) { setProblem(errorText(failure)); }
  };

  // --- keys: anywhere in the editor but in a text box
  const onKey = (event: React.KeyboardEvent) => {
    const on = event.target as HTMLElement;
    if (on.closest("input:not([type=range]), textarea, [role=menu]")) return;
    const held = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (held && key === "z") setHistory(event.shiftKey ? redo : undo);
    else if (held && key === "y") setHistory(redo);
    else if (held) return;
    else if (key === " " && !on.closest("button, [role=slider]:not([aria-label=Time])")) stage.toggle();
    else if (key === "s") cut();
    else if ((key === "delete" || key === "backspace") && chosen) remove(chosen);
    else if (key === "escape" && (tool || chosen || tray)) { if (tool) setTool(null); else if (chosen) choose(null); else setTray(null); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // --- saving. One key for one set of changes: a second press after a lost answer makes nothing twice.
  const once = useRef({ of: "", key: "" });
  const save = async (output: Output) => {
    if (output !== "jpg" && long > LONGEST[output] + 0.05) { setProblem(output === "gif" ? "A GIF can be at most 30 seconds. Cut it shorter first." : `This can be at most ${clock(LONGEST[output])} long. Cut it shorter first.`); return; }
    const pictures = (less: number) => new Map<string, Drawn>(project.layers.filter((one) => !isCaption(one)).map((one) => {
      const letters = Math.max(12, one.size * frame[0] * less);
      const canvas = one.kind === "words" ? drawWords(one, letters, fontOf()) : null;
      const width = canvas ? widthOf(one, canvas, letters) : one.size;
      const ratio = canvas ? canvas.width / canvas.height : one.kind === "picture" ? one.ratio : 1;
      const tall = (width * frame[0]) / ratio / frame[1];
      return [one.id, { ...(canvas ? { image: toBase64(canvas) } : { file: one.kind === "picture" ? one.file : "" }), x: one.x - width / 2, y: one.y - tall / 2, width }];
    }));
    let asked = request(project, output, stage.now(), pictures(1));
    for (let less = 0.7; less > 0.2 && JSON.stringify(asked).length > MOST_SENT; less *= 0.7) asked = request(project, output, stage.now(), pictures(less));
    const named = file?.name ?? project.scenes[0]?.name ?? project.sounds[0]?.name ?? "Video";
    const args = { ...asked, space, saveAs: editedName(named, output, [...files.map((one) => one.name), ...exportsOf(space).filter((one) => !one.problem).map((one) => one.name)]) };
    const of = JSON.stringify(args);
    if (once.current.of !== of) once.current = { of, key: crypto.randomUUID() };
    stage.pause();
    const watch = stopwatch();
    const { since } = watch;
    const length = output === "jpg" ? 0 : long;
    const kept = { name: args.saveAs, output, at: since, length, ...(output === "mp3" ? {} : { frame: [...frame] as [number, number] }) };
    setSaving({ since, about: guess(exportsOf(space), output, length) });
    setProblem(null);
    try {
      const { result } = await apps.run("video", "edit_video", args, { key: once.current.key });
      const made = result as { fileId: string; saved: string; size?: number; took?: Took };
      keepExport(space, { ...kept, file: made.fileId, name: made.saved, bytes: made.size, total: watch.read(), took: made.took });
      // A still is only a picture of it: the video itself is not made yet.
      if (output !== "jpg") draftSaved(space, file?.id, project);
      onSaved({ id: made.fileId, name: made.saved });
    } catch (failure) {
      keepExport(space, { ...kept, total: watch.read(), problem: errorText(failure) });
      setProblem(errorText(failure));
      setSaving(null);
    }
  };

  // --- the row of tools: for what is chosen, or for the whole video
  type Item = { label: string; icon: LucideIcon; run: () => void; on?: boolean; off?: boolean };
  const opens = (id: Tool, label: string, icon: LucideIcon): Item => ({ label, icon, run: () => { setProblem(null); setTool(id); } });
  const splits: Item = { label: "Split", icon: SplitSquareHorizontal, run: cut };
  const ends: Item[] = [{ label: "Copy", icon: Copy, run: copy }, { label: "Delete", icon: Trash2, run: () => { if (chosen) remove(chosen); } }];
  const items: Item[] = scene ? [
    splits,
    ...(scene.kind === "video" ? [opens("volume", "Volume", Volume2), opens("speed", "Speed", Gauge)] : [{ label: "Slow zoom", icon: ZoomIn, on: scene.zoom, run: () => onPut(scene.id, { zoom: !scene.zoom }) }]),
    opens("look", "Look", Palette),
    { label: "Turn", icon: RotateCw, run: () => onPut(scene.id, { turn: ((scene.turn + 90) % 360) as Turn }) },
    ...(project.scenes[0].id === scene.id ? [] : [opens("way", "Transition", Blend)]),
    ...(mayDetach ? [{ label: "Detach sound", icon: AudioLines, run: detach }] : []),
    ...ends,
  ] : sound ? [splits, opens("volume", "Volume", Volume2), opens("fade", "Fade", Blend), ...ends]
    : layer ? [...(layer.kind === "words" ? [opens("words", "Edit text", Type)] : []), splits, ...ends]
    : [
      splits,
      { label: "Media", icon: Plus, on: tray === "media", run: () => setTray(tray === "media" ? null : "media") },
      { label: "Text", icon: Type, off: !project.scenes.length, run: addWords },
      { label: "Picture", icon: ImagePlus, off: !project.scenes.length, on: tray === "pictures", run: () => setTray(tray === "pictures" ? null : "pictures") },
      { label: "Audio", icon: Music, on: tray === "audio", run: () => setTray(tray === "audio" ? null : "audio") },
      { label: "Voice", icon: Mic, on: tray === "voice", run: () => setTray(tray === "voice" ? null : "voice") },
      { ...opens("size", "Size", Proportions), off: !project.scenes.length },
      { ...opens("ends", "Fade", CircleDashed), off: !project.scenes.length },
    ];

  const loudOf = scene ?? sound;
  const options = () => {
    if (tool === "words" && layer?.kind === "words") return <>
      <Input aria-label="Text" autoFocus value={layer.text} maxLength={200} autoComplete="off" onFocus={(event) => event.target.select()} onChange={(event) => onPut(layer.id, { text: event.target.value }, `text:${layer.id}`)} className="h-10 w-48 rounded-pill px-4 @2xl:w-64" />
      <div role="group" aria-label="Colour" className="flex">{INKS.map(([ink, name]) => <button key={ink} type="button" aria-label={name} aria-pressed={layer.colour === ink} onClick={() => onPut(layer.id, { colour: ink })} className="grid size-10 place-items-center rounded-pill outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className={`size-5 rounded-pill border border-foreground/30 ${layer.colour === ink ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : ""}`} style={{ background: ink }} /></button>)}</div>
      <Choice on={layer.boxed} onClick={() => onPut(layer.id, { boxed: !layer.boxed })}>Background</Choice>
    </>;
    if (tool === "size") return <>
      {SHAPES.map(([value, label, ratio]) => <Choice key={value} on={project.size === value} onClick={() => edit((now) => ({ ...now, size: value }))}>{label}{ratio ? <span className="text-muted-foreground">{ratio}</span> : null}</Choice>)}
      <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" />
      {FITS.map(([value, label]) => <Choice key={value} on={project.fit === value} onClick={() => edit((now) => ({ ...now, fit: value }))}>{label}</Choice>)}
    </>;
    if (tool === "ends") return <>
      <Slide label="From black" value={project.fadeIn} max={3} step={0.5} text={project.fadeIn ? `${project.fadeIn} s` : "Off"} onChange={(fadeIn) => edit((now) => ({ ...now, fadeIn }), "fadeIn")} />
      <Slide label="To black" value={project.fadeOut} max={3} step={0.5} text={project.fadeOut ? `${project.fadeOut} s` : "Off"} onChange={(fadeOut) => edit((now) => ({ ...now, fadeOut }), "fadeOut")} />
    </>;
    if (tool === "volume" && loudOf) return <Slide label="Volume" value={loudOf.volume} max={1} text={loudOf.volume ? `${Math.round(loudOf.volume * 100)}%` : "Off"} onChange={(volume) => onPut(loudOf.id, { volume }, `volume:${loudOf.id}`)} />;
    if (tool === "speed" && scene) return SPEEDS.map((speed) => <Choice key={speed} on={scene.speed === speed} onClick={() => onPut(scene.id, { speed })}>{speed}×</Choice>);
    if (tool === "look" && scene) return LOOK_NAMES.map(([value, label]) => <Choice key={value} on={scene.look === value} onClick={() => onPut(scene.id, { look: value })}>{label}</Choice>);
    if (tool === "fade" && sound) return <>
      <Slide label="In" value={sound.fadeIn} max={5} step={0.5} text={sound.fadeIn ? `${sound.fadeIn} s` : "Off"} onChange={(fadeIn) => onPut(sound.id, { fadeIn }, `in:${sound.id}`)} />
      <Slide label="Out" value={sound.fadeOut} max={5} step={0.5} text={sound.fadeOut ? `${sound.fadeOut} s` : "Off"} onChange={(fadeOut) => onPut(sound.id, { fadeOut }, `out:${sound.id}`)} />
    </>;
    if (tool === "way" && scene) {
      // Chosen, it is played, from just before.
      const set = (way: Scene["way"], tag?: string) => {
        onPut(scene.id, { way }, tag);
        const at = place(put(project, scene.id, { way }).scenes).find((one) => one.scene.id === scene.id)?.at ?? 0;
        stage.pause();
        stage.seek(at - 0.6);
        if (way) setTimeout(stage.play, 60);
      };
      return <>
        <Choice on={!scene.way} onClick={() => set(null)}>Cut</Choice>
        {WAYS.map(([kind, label]) => <Choice key={kind} on={scene.way?.kind === kind} onClick={() => set({ kind, seconds: scene.way?.seconds ?? 0.5 })}>{label}</Choice>)}
        {scene.way ? <Slide label="Length" value={scene.way.seconds} max={2} min={0.2} step={0.1} text={`${scene.way.seconds} s`} onChange={(seconds) => onPut(scene.id, { way: { ...scene.way!, seconds } }, `way:${scene.id}`)} /> : null}
      </>;
    }
    return null;
  };
  const shownOptions = tool ? options() : null;

  const ready = long > 0 && !opening && !saving;
  return <section aria-label={file ? `Edit ${file.name}` : "New video"} className="@container relative flex min-h-0 flex-1 flex-col" onKeyDown={onKey}>
    <AppBar slot={bar} crumbs={[{ label: file ? "Edit" : "New video" }]} menu={[...(last ? [{ label: file ? "Continue last edit" : "Continue last video", icon: Again, onSelect: goOn }] : []), { label: "Start over", icon: ListRestart, onSelect: restart }, { label: "Export log", icon: Timer, onSelect: () => setLog(true) }]}>
      <Button type="button" size="xs" variant="ghost" disabled={!!saving} onClick={onClose}>Close</Button>
      {project.scenes.length ? <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" size="xs" variant="accent" disabled={!ready} />}>{saving ? "Saving…" : "Save"}<ChevronDown aria-hidden="true" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">{SAVES.map(([value, label]) => <DropdownMenuItem key={value} onClick={() => void save(value)}>{label}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu> : <Button type="button" size="xs" variant="accent" disabled={!ready} onClick={() => void save("mp3")}>{saving ? "Saving…" : "Save"}</Button>}
    </AppBar>

    {log ? <ExportLog space={space} onClose={() => setLog(false)} /> : null}
    <svg aria-hidden="true" className="absolute size-0">{Object.entries(LOOKS).map(([name, m]) => <filter key={name} id={`look-${name}`} colorInterpolationFilters="sRGB"><feColorMatrix values={`${m.slice(0, 3).join(" ")} 0 0 ${m.slice(3, 6).join(" ")} 0 0 ${m.slice(6).join(" ")} 0 0 0 0 0 1 0`} /></filter>)}</svg>

    <div className="relative flex min-h-0 flex-1">
      {tray === "voice" ? <VoicePanel space={space} script={script} onScript={setScript} full={project.sounds.length >= MOST.sounds} onSpoken={speak} onListen={stage.pause} onClose={() => setTray(null)} />
        : tray ? <Tray kind={tray} files={files} onAdd={(from) => void add(from, tray === "pictures" ? { lane: "layers" } : {})} onDrag={setDragged} onUpload={(list) => upload(list)} onListen={stage.pause} onVoice={() => setTray("voice")} onClose={() => setTray(null)} /> : null}
      <Screen stage={stage} project={project} frame={frame} chosen={chosen} assets={assets} empty={!project.scenes.length} onContinue={!file && last && !project.sounds.length ? goOn : undefined} onChoose={(id) => choose(id, project.layers.find((one) => one.id === id)?.kind === "words" ? "words" : null)} onPut={onPut} onRemove={remove} />
    </div>

    {/* One row, and its height is kept: opening a tool moves nothing. */}
    <div className="flex h-14 shrink-0 items-center px-2">
      {problem ? <p role="alert" className="min-w-0 flex-1 truncate text-center text-sm text-destructive" title={problem}>{problem}</p>
        : saving ? <Making since={saving.since} about={saving.about} />
        : <>
          {shownOptions ? <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label="Back to the tools" title="Back" onClick={() => setTool(null)}><ChevronLeft aria-hidden="true" /></Button> : null}
          <ScrollArea orientation="horizontal" className="flex-1"><div role={shownOptions ? "group" : "toolbar"} aria-label="Tools" className="flex w-max min-w-full items-center justify-center gap-1">
            {shownOptions ?? items.map(({ label, icon: Icon, run, on, off }) => <button key={label} type="button" disabled={off} aria-pressed={on} onClick={run} className={`flex h-12 min-w-15 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-40 ${on ? "text-accent" : "text-muted-foreground hover:text-foreground"}`}><Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />{label}</button>)}
          </div></ScrollArea>
        </>}
    </div>

    <div className="flex h-10 shrink-0 items-center gap-1 px-2">
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-pill" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!history.past.length} onClick={() => setHistory(undo)}><Undo2 aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-pill" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!history.future.length} onClick={() => setHistory(redo)}><Redo2 aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-pill" aria-label="Split at the line" title="Split (S)" disabled={!long} onClick={cut}><Scissors aria-hidden="true" /></Button>
      <span className="flex-1" />
      <PlayButton stage={stage} disabled={!long} />
      <Clock stage={stage} long={long} />
      <span className="flex-1" />
      <input type="range" aria-label="Zoom the timeline" min={0} max={100} value={Math.round((Math.log(scale / 0.5) / Math.log(400)) * 100)} onChange={(event) => setZoom(0.5 * 400 ** (Number(event.target.value) / 100))} style={{ "--played": `${(Math.log(scale / 0.5) / Math.log(400)) * 100}%`, "--loaded": "0%" } as CSSProperties} className="media-range hidden w-28 @xl:block" />
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-pill" aria-label="Fit the timeline" title="Fit" onClick={() => setZoom(null)}><Maximize2 aria-hidden="true" /></Button>
    </div>

    <Measured onWidth={setWide}>
      <Timeline project={project} stage={stage} scale={scale} chosen={chosen} dragged={dragged} onChoose={(id) => { if (id !== chosen) choose(id); }} onChange={edit} onPut={onPut} onRemove={remove}
        onJoint={(id) => choose(id, "way")} onAdd={(what) => { if (what === "words") addWords(); else setTray(what); }} onDrop={(to) => void dropped(to)} />
    </Measured>
  </section>;
}

type ScreenProps = { stage: Stage; project: Project; frame: [number, number]; chosen: string | null; assets: Record<string, { url: string }>; empty: boolean; /** Goes on with the video saved last. */ onContinue?: () => void; onChoose: (id: string | null) => void; onPut: (id: string, part: Partial<Layer>, tag?: string) => void; onRemove: (id: string) => void };

/** The picture, as it will come out, with what lies on top to drag. */
function Screen({ stage, project, frame, chosen, assets, empty, onContinue, onChoose, onPut, onRemove }: ScreenProps) {
  const now = useNow(stage);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLCanvasElement>(null);
  const second = useRef<HTMLCanvasElement>(null);
  const curtain = useRef<HTMLDivElement>(null);
  const gesture = useRef(0);
  const [moving, setMoving] = useState(false);
  useEffect(() => (box.current && first.current && second.current && curtain.current ? stage.attach(box.current, first.current, second.current, curtain.current) : undefined), [stage]);
  const on = project.layers.filter((one) => now >= one.from && now < one.to);
  const picked = on.find((one) => one.id === chosen);
  const press = (event: Pointer) => { if (event.target instanceof HTMLCanvasElement || event.target === event.currentTarget) { if (chosen) onChoose(null); else stage.toggle(); } };
  return <div className="min-w-0 flex-1 p-3 [container-type:size]">
    <div className="relative grid size-full place-items-center">
      <div ref={box} data-frame onPointerDown={press} className={`relative isolate overflow-hidden rounded-lg [container-type:size] ${empty ? "opacity-0" : ""}`} style={{ aspectRatio: `${frame[0]} / ${frame[1]}`, width: `min(100cqw - 1.5rem, (100cqh - 1.5rem) * ${frame[0] / frame[1]})` }}>
        <canvas ref={first} aria-hidden="true" className="absolute inset-0 size-full" />
        <canvas ref={second} aria-hidden="true" className="absolute inset-0 size-full" />
        <div className="absolute inset-0 z-10" style={{ pointerEvents: on.length ? undefined : "none" }} onPointerDown={press}>
          {moving && picked?.x === 0.5 ? <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-white/80" /> : null}
          {moving && picked?.y === 0.5 ? <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px bg-white/80" /> : null}
          {on.map((one) => <LayerBox key={one.id} layer={one} url={one.kind === "picture" ? assets[one.file]?.url : undefined} chosen={one.id === chosen} onChoose={() => { stage.pause(); onChoose(one.id); }} onChange={(part) => onPut(one.id, part, `place:${one.id}:${gesture.current}`)} onRemove={() => onRemove(one.id)} onMoving={(is) => { if (is) gesture.current++; setMoving(is); }} />)}
        </div>
        <div ref={curtain} aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 bg-black opacity-0" />
      </div>
      {empty ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">{project.sounds.length ? <><AudioLines className="size-10" strokeWidth={1.25} aria-hidden="true" />{project.sounds[0].name}</> : <>Add a video, a picture or a sound to begin.{onContinue ? <Button type="button" size="sm" variant="outline" onClick={onContinue}><Again aria-hidden="true" />Continue last video</Button> : null}</>}</div> : null}
    </div>
  </div>;
}

function PlayButton({ stage, disabled }: { stage: Stage; disabled: boolean }) {
  const playing = usePlaying(stage);
  return <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"} disabled={disabled} onClick={stage.toggle}>{playing ? <Pause className="size-5 fill-current" aria-hidden="true" /> : <Play className="size-5 fill-current" aria-hidden="true" />}</Button>;
}
function Clock({ stage, long }: { stage: Stage; long: number }) {
  const now = useNow(stage);
  return <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"><span className="text-foreground">{clock(now, true)}</span> / {clock(long, true)}</span>;
}

function Measured({ onWidth, children }: { onWidth: (width: number) => void; children: ReactNode }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const watch = useMemo(() => (typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([entry]) => onWidth(entry.contentRect.width))), [onWidth]);
  useEffect(() => { if (!box || !watch) return; watch.observe(box); return () => watch.disconnect(); }, [box, watch]);
  return <div ref={setBox} className="shrink-0 px-2 pb-1">{children}</div>;
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={`flex h-10 shrink-0 items-center gap-1.5 rounded-pill px-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${on ? "bg-foreground/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{children}</button>;
}

function Slide({ label, value, min = 0, max, step = 0.05, text, onChange }: { label: string; value: number; min?: number; max: number; step?: number; text: string; onChange: (value: number) => void }) {
  return <label className="flex items-center gap-3 px-2 text-sm whitespace-nowrap"><span className="text-muted-foreground">{label}</span>
    <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={(event) => onChange(Number(event.target.value))} style={{ "--played": `${((value - min) / (max - min)) * 100}%`, "--loaded": "0%" } as CSSProperties} className="media-range w-28 @2xl:w-44" />
    <span className="w-11 tabular-nums">{text}</span></label>;
}
