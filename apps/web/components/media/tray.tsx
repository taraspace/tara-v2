"use client";

import type { SpaceFile } from "@tara/sdk";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { AudioLines, Film, ImageIcon, Pause, Play, Plus, Upload, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { kindOf, useAssets, wantThumb } from "@/lib/media/assets";
import { clock } from "@/lib/media/edit";
import { letGo } from "@/lib/media/keep-playing";
import { fileSize } from "@/lib/spaces/client";

export type TrayKind = "media" | "pictures" | "audio";
const WORDS: Record<TrayKind, { title: string; none: string; accept: string }> = {
  media: { title: "Media", none: "Videos and pictures in this Space show up here.", accept: "video/*,image/png,image/jpeg,image/webp" },
  pictures: { title: "Pictures", none: "Pictures in this Space show up here.", accept: "image/png,image/jpeg,image/webp" },
  audio: { title: "Audio", none: "Songs, voices and effects in this Space show up here.", accept: "audio/*" },
};

type Props = {
  kind: TrayKind;
  files: readonly SpaceFile[];
  onAdd: (file: SpaceFile) => void;
  onDrag: (file: SpaceFile | null) => void;
  onUpload: (files: File[]) => Promise<void>;
  /** Something here starts to sound: the video stops. */
  onListen: () => void;
  /** Opens Tara's voice, from the sounds. */
  onVoice: () => void;
  onClose: () => void;
};

/** What the Space holds, to press or to drag onto the timeline. A sound can be heard first. */
export function Tray({ kind, files, onAdd, onDrag, onUpload, onListen, onVoice, onClose }: Props) {
  const { title, none, accept } = WORDS[kind];
  const chooser = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = files.filter((file) => {
    const is = kindOf(file);
    return file.state !== "removed" && (kind === "audio" ? is === "sound" : kind === "pictures" ? is === "picture" : is === "video" || is === "picture");
  });
  useEffect(() => { for (const file of shown) if (kindOf(file) === "video") wantThumb(file); }, [shown]);
  const upload = async (chosen: File[]) => {
    if (!chosen.length) return;
    setBusy(true);
    setProblem(null);
    try { await onUpload(chosen); } catch (failure) { setProblem(errorText(failure)); }
    setBusy(false);
  };
  const drag = (file: SpaceFile) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => { event.dataTransfer.effectAllowed = "copy"; event.dataTransfer.setData("text/plain", file.name); onDrag(file); },
    onDragEnd: () => onDrag(null),
  });

  return <aside aria-label={title} className="absolute inset-0 z-20 flex flex-col bg-background @3xl:static @3xl:w-64 @3xl:shrink-0 @3xl:bg-transparent"
    onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <div className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-3">
      <h2 className="flex-1 text-sm font-medium">{title}</h2>
      <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />{busy ? "Adding…" : "Upload"}</Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Close ${title}`} title="Close" onClick={onClose}><X aria-hidden="true" /></Button>
      <input ref={chooser} type="file" multiple accept={accept} className="hidden" aria-hidden="true" tabIndex={-1} onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ""; void upload(chosen); }} />
    </div>
    {problem ? <p role="alert" className="px-3 pb-2 text-xs text-destructive">{problem}</p> : null}
    <ScrollArea className="min-h-0 flex-1">
      {kind === "audio" ? <button type="button" onClick={onVoice} className="mx-3 mb-2 flex h-12 w-[calc(100%-1.5rem)] items-center gap-3 rounded-xl bg-accent/15 px-3 text-left text-sm font-medium outline-none hover:bg-accent/25 focus-visible:ring-2 focus-visible:ring-ring"><AudioLines className="size-5 shrink-0 text-accent" aria-hidden="true" />Tara&apos;s voice</button> : null}
      {shown.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">{none}</p>
        : kind === "audio" ? <SoundList sounds={shown} onAdd={onAdd} onListen={onListen} drag={drag} />
        : <ul className="grid grid-cols-3 gap-2 p-3 pt-1 @3xl:grid-cols-2">{shown.map((file) => <li key={file.id}>
          <button type="button" {...drag(file)} onClick={() => onAdd(file)} title={file.name} aria-label={`Add ${file.name}`} className="group relative block aspect-video w-full cursor-grab overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Thumb file={file} />
            <span className="absolute inset-0 grid place-items-center bg-black/40 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"><Plus className="size-5" aria-hidden="true" /></span>
          </button>
          <p className="truncate pt-1 text-xs text-muted-foreground">{file.name}</p>
        </li>)}</ul>}
    </ScrollArea>
  </aside>;
}

function Thumb({ file }: { file: SpaceFile }) {
  const video = kindOf(file) === "video";
  const thumb = useAssets((state) => state.thumbs[file.id]);
  const url = video ? thumb : `${file.url}&small=1`;
  const Icon = video ? Film : ImageIcon;
  // Drawn in this page, or a short-lived address of the core: nothing `next/image` can load.
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" draggable={false} loading="lazy" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-muted-foreground"><Icon className="size-5" aria-hidden="true" /></span>;
}

type SoundsProps = { sounds: SpaceFile[]; onAdd: (file: SpaceFile) => void; onListen: () => void; drag: (file: SpaceFile) => object };

function SoundList({ sounds, onAdd, onListen, drag }: SoundsProps) {
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [heard, setHeard] = useState<SpaceFile | null>(null);
  const [at, setAt] = useState({ now: 0, length: 0, playing: false });
  useEffect(() => {
    if (!audio) return;
    const tell = () => setAt({ now: audio.currentTime, length: Number.isFinite(audio.duration) ? audio.duration : 0, playing: !audio.paused });
    const names = ["timeupdate", "play", "pause", "loadedmetadata"];
    for (const name of names) audio.addEventListener(name, tell);
    return () => { for (const name of names) audio.removeEventListener(name, tell); letGo(audio); };
  }, [audio]);
  const listen = (file: SpaceFile) => {
    if (!audio) return;
    if (heard?.id === file.id && !audio.paused) { audio.pause(); return; }
    onListen();
    if (heard?.id !== file.id) { setHeard(file); audio.setAttribute("src", file.url); }
    void audio.play().catch(() => undefined);
  };
  return <><audio ref={setAudio} preload="none" /><ul className="px-2 pb-3">{sounds.map((file) => {
    const on = heard?.id === file.id;
    const playing = on && at.playing;
    return <li key={file.id} {...drag(file)} className="relative flex cursor-grab items-center gap-1 overflow-hidden rounded-lg pr-1 hover:bg-foreground/5">
      {on ? <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-accent" style={{ transform: `scaleX(${at.length ? at.now / at.length : 0})` }} /> : null}
      <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label={`${playing ? "Stop" : "Listen to"} ${file.name}`} title={playing ? "Stop" : "Listen"} onClick={() => listen(file)}>{playing ? <Pause className="fill-current" aria-hidden="true" /> : <Play className="fill-current" aria-hidden="true" />}</Button>
      <span className="min-w-0 flex-1 py-1.5"><span className="block truncate text-sm">{file.name.replace(/\.[^.]+$/, "")}</span><span className="block text-xs text-muted-foreground tabular-nums">{on && at.length ? `${clock(at.now)} / ${clock(at.length)}` : fileSize(file.size)}</span></span>
      <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label={`Add ${file.name}`} title="Add to the timeline" onClick={() => { audio?.pause(); onAdd(file); }}><Plus aria-hidden="true" /></Button>
    </li>;
  })}</ul></>;
}
