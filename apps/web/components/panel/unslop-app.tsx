"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EyeOff, Heart, Play, Plus, RefreshCw, Upload, Volume2, VolumeX } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { MAX_VIDEO, unslopClient, type Clip } from "@/lib/unslop/client";

type Bar = { bar: HTMLElement | null };
type View = "feed" | "mine";

/**
 * Unslop: short vertical videos, rated by a model when they are uploaded and shown in the order the core's feed
 * ranking gives. The screen only plays what the core sends; titles and captions are drawn as text.
 */
export function UnslopApp({ bar }: Bar) {
  const [view, setView] = useState<View>("feed");
  const [clips, setClips] = useState<Clip[]>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    let live = true;
    (view === "feed" ? unslopClient.feed() : unslopClient.mine()).then(
      (list) => { if (live) { setClips(list); setProblem(null); } },
      (failure) => { if (live) setProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [view, again]);

  return <section aria-label="Unslop" className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: uploading ? "Upload" : view === "feed" ? "Unslop" : "My videos" }]}
      menu={[
        { label: "Upload a video", icon: Plus, onSelect: () => setUploading(true) },
        { label: view === "feed" ? "My videos" : "For you", icon: EyeOff, onSelect: () => { setUploading(false); setClips(undefined); setView(view === "feed" ? "mine" : "feed"); } },
        { label: "Reload", icon: RefreshCw, onSelect: () => { setClips(undefined); setAgain((count) => count + 1); } },
      ]}
    />
    {uploading
      ? <Uploader onDone={() => { setUploading(false); setView("mine"); setClips(undefined); setAgain((count) => count + 1); }} onCancel={() => setUploading(false)} />
      : problem ? <p role="alert" className="p-4 text-sm text-destructive">{problem}</p>
      : !clips ? <p className="p-4 text-sm text-muted-foreground">Loading…</p>
      : view === "feed" ? <Feed clips={clips} onUpload={() => setUploading(true)} />
      : <Mine clips={clips} onChange={() => setAgain((count) => count + 1)} />}
  </section>;
}

function Feed({ clips, onUpload }: { clips: Clip[]; onUpload: () => void }) {
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(true);
  if (clips.length === 0) {
    return <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-muted-foreground">Nothing to watch yet. Be the first to upload.</p>
      <Button variant="accent" className="min-h-10" onClick={onUpload}><Upload aria-hidden="true" />Upload a video</Button>
    </div>;
  }
  return <div className="flex min-h-0 flex-1 snap-y snap-mandatory flex-col overflow-y-auto bg-black [scrollbar-width:none]">
    {clips.map((clip, index) => <Player key={clip.id} clip={clip} index={index} active={index === active} near={Math.abs(index - active) <= 1} muted={muted} onMute={setMuted} onActive={setActive} />)}
  </div>;
}

type PlayerProps = { clip: Clip; index: number; active: boolean; near: boolean; muted: boolean; onMute: (muted: boolean) => void; onActive: (index: number) => void };

/**
 * One full-height card. The video tag streams the core's address itself (Range requests), so it starts on the first
 * bytes; the clips next to the one on screen are given their address early so their first seconds are already there.
 */
function Player({ clip, index, active, near, muted, onMute, onActive }: PlayerProps) {
  const card = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [liked, setLiked] = useState(clip.liked);
  const [likes, setLikes] = useState(clip.likes);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [burst, setBurst] = useState(0);
  const lastTap = useRef(0);

  useEffect(() => {
    const element = card.current;
    if (!element) return;
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) onActive(index); }, { threshold: 0.6 });
    watch.observe(element);
    return () => watch.disconnect();
  }, [index, onActive]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (active) { element.currentTime = 0; void element.play().catch(() => {}); } else element.pause();
  }, [active]);

  const counted = () => {
    if (seen) return;
    setSeen(true);
    void unslopClient.watched(clip.id).catch(() => {});
  };
  const like = (to?: boolean) => {
    const next = to ?? !liked;
    if (next === liked) return;
    setLiked(next);
    setLikes((count) => count + (next ? 1 : -1));
    unslopClient.like(clip.id, next).catch(() => { setLiked(!next); setLikes((count) => count + (next ? -1 : 1)); });
  };
  const tap = () => {
    const now = Date.now();
    if (now - lastTap.current < 300) { lastTap.current = 0; setBurst((count) => count + 1); like(true); return; }
    lastTap.current = now;
    const element = video.current;
    window.setTimeout(() => {
      if (lastTap.current !== now || !element) return;
      if (element.paused) { void element.play(); setPaused(false); } else { element.pause(); setPaused(true); }
    }, 300);
  };
  const progress = () => {
    const element = video.current;
    if (element && bar.current && element.duration) bar.current.style.transform = `scaleX(${element.currentTime / element.duration})`;
  };

  return <div ref={card} className="relative flex h-full min-h-full w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden">
    {failed ? <p className="text-sm text-white/80">This video could not be loaded.</p>
      : <video
        ref={video}
        src={near ? clip.videoUrl : undefined}
        poster={clip.posterUrl}
        preload={near ? "auto" : "none"}
        muted={muted}
        loop
        playsInline
        onPlaying={() => { setPaused(false); counted(); }}
        onTimeUpdate={progress}
        onError={() => { if (near) setFailed(true); }}
        onClick={tap}
        className="h-full max-h-full w-auto max-w-full cursor-pointer object-contain"
      />}
    {paused ? <div className="pointer-events-none absolute flex size-16 items-center justify-center rounded-full bg-black/50 text-white"><Play aria-hidden="true" className="size-8 fill-current" /></div> : null}
    {burst > 0 ? <Heart key={burst} aria-hidden="true" className="pointer-events-none absolute size-24 animate-ping fill-red-500 text-red-500 [animation-iteration-count:1]" /> : null}
    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-4 pb-5 pr-16 text-white">
      <p className="text-sm font-semibold">{clip.title}</p>
      {clip.caption ? <p className="mt-1 line-clamp-2 text-xs text-white/85">{clip.caption}</p> : null}
      <p className="mt-1 text-[11px] text-white/60">{clip.origin === "tara" ? "Made by Tara · " : ""}{clip.views} views</p>
    </div>
    <div className="absolute bottom-6 right-2 flex flex-col items-center gap-1 text-white">
      <button type="button" aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} onClick={() => like()} className="flex size-11 items-center justify-center rounded-full bg-black/40 transition-transform active:scale-90">
        <Heart aria-hidden="true" className={liked ? "fill-red-500 text-red-500" : ""} />
      </button>
      <span className="mb-2 text-xs tabular-nums">{likes}</span>
      <button type="button" aria-label={muted ? "Turn sound on" : "Turn sound off"} onClick={() => onMute(!muted)} className="flex size-11 items-center justify-center rounded-full bg-black/40 transition-transform active:scale-90">
        {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      </button>
    </div>
    <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/20"><div ref={bar} className="h-full origin-left bg-white" style={{ transform: "scaleX(0)" }} /></div>
  </div>;
}

const STATUS: Record<Clip["status"], string> = { pending: "Waiting to be rated", live: "Live", rejected: "Not shown", hidden: "Hidden by you" };

function Mine({ clips, onChange }: { clips: Clip[]; onChange: () => void }) {
  const { busy, problem, act } = useAct(onChange);
  if (clips.length === 0) return <p className="p-4 text-sm text-muted-foreground">You have not uploaded anything yet.</p>;
  return <ScrollArea className="min-h-0 flex-1">
    <ul className="flex flex-col gap-3 p-4">
      {problem ? <li role="alert" className="text-sm text-destructive">{problem}</li> : null}
      {clips.map((clip) => <li key={clip.id} className="rounded-lg border p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{clip.title}</p>
            <p className="text-xs text-muted-foreground">{STATUS[clip.status]}{clip.score != null ? ` · score ${clip.score}` : ""} · {clip.views} views · {clip.likes} likes</p>
          </div>
          {clip.status === "pending" ? <Button size="sm" variant="outline" className="min-h-10" disabled={busy} onClick={() => act(() => unslopClient.rate(clip.id))}>Rate now</Button> : null}
          {clip.status === "live" || clip.status === "hidden" ? <Button size="sm" variant="outline" className="min-h-10" disabled={busy} onClick={() => act(() => unslopClient.hide(clip.id, clip.status === "live"))}>{clip.status === "live" ? "Hide" : "Show"}</Button> : null}
        </div>
        {clip.verdict?.reason ? <p className="mt-2 text-xs text-muted-foreground">{clip.verdict.reason}</p> : null}
        {clip.rateError ? <p className="mt-2 text-xs text-destructive">{clip.rateError}</p> : null}
      </li>)}
    </ul>
  </ScrollArea>;
}

function Uploader({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const key = useRef(crypto.randomUUID());
  const { busy, problem, act } = useAct(onDone);
  const tooBig = !!file && file.size > MAX_VIDEO;
  const send = useCallback(() => act(() => unslopClient.upload(file as File, title.trim(), caption.trim(), key.current)), [act, file, title, caption]);
  return <ScrollArea className="min-h-0 flex-1">
    <form className="flex flex-col gap-3 p-4" onSubmit={(event) => { event.preventDefault(); if (file && title.trim() && !tooBig) void send(); }}>
      <p className="text-xs text-muted-foreground">Videos are turned into 9:16, up to 60 seconds, and rated by a model on your credit. Source up to 20 MB.</p>
      <Input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska" aria-label="Video file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      {tooBig ? <p role="alert" className="text-sm text-destructive">That file is over 20 MB.</p> : null}
      <Input value={title} maxLength={80} placeholder="Title" aria-label="Title" onChange={(event) => setTitle(event.target.value)} />
      <Input value={caption} maxLength={300} placeholder="Caption (optional)" aria-label="Caption" onChange={(event) => setCaption(event.target.value)} />
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" variant="accent" className="min-h-10" disabled={busy || !file || !title.trim() || tooBig}>{busy ? "Uploading…" : "Upload"}</Button>
        <Button type="button" variant="outline" className="min-h-10" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  </ScrollArea>;
}
