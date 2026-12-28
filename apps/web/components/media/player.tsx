"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AudioLines, Maximize, Minimize, Music, PictureInPicture2, Play, Repeat1 } from "lucide-react";

import { MediaControls } from "@/components/media/controls";
import { Visualizer } from "@/components/media/visualizer";
import { Button } from "@tara/ui/ui/button";
import { adjust, takeTurns, neighbour, next, play, previous, skip, toggle, useDeck, type Track } from "@/lib/media/deck";
import { keepPlaying } from "@/lib/media/keep-playing";

/** The keys people know from other players. A control that has the keyboard keeps its own keys. */
function keys(event: KeyboardEvent<HTMLElement>, media: HTMLMediaElement | null, full?: () => void) {
  if (!media || event.altKey || event.ctrlKey || event.metaKey) return;
  const on = event.target as HTMLElement;
  if (on.closest("input, textarea, select, [role=menu]")) return;
  const key = event.key.toLowerCase();
  if (key === " " && on.closest("button")) return;
  if (key === " " || key === "k") toggle(media);
  else if (key === "arrowleft") skip(media, -5);
  else if (key === "arrowright") skip(media, 5);
  else if (key === "m") adjust(media, { muted: !media.muted });
  else if (key === "f" && full) full();
  else return;
  event.preventDefault();
}

const STILL = "tara:v2:visualizer-off";
const round = "size-10 rounded-pill";

/** A sound's page. The sound itself is the deck's, so it goes on when this is closed. */
export function SoundPlayer({ track, list, url, onFollow, broken }: { track: Track; list: Track[]; url: string; onFollow: (track: Track) => void; broken: (why: string) => ReactNode }) {
  const audio = useDeck((state) => state.audio);
  const mine = useDeck((state) => state.track?.id === track.id);
  const problem = useDeck((state) => state.problem);
  const [still, setStill] = useState(() => { try { return localStorage.getItem(STILL) === "1"; } catch { return false; } });
  const [repeat, setRepeat] = useState(() => !!audio?.loop);
  useEffect(() => {
    useDeck.setState({ page: track.id });
    return () => { if (useDeck.getState().page === track.id) useDeck.setState({ page: null }); };
  }, [track.id]);
  // "Next", or the end of this one: the page goes along with the music.
  const follow = useRef(onFollow);
  useEffect(() => { follow.current = onFollow; }, [onFollow]);
  useEffect(() => {
    if (!mine) return;
    return useDeck.subscribe(({ track: now }) => { if (now && now.id !== track.id && now.space === track.space) follow.current(now); });
  }, [mine, track.id, track.space]);
  if (mine && problem) return broken(problem);
  const media = mine ? audio : null;
  const flip = () => { setStill(!still); try { localStorage.setItem(STILL, still ? "0" : "1"); } catch { /* only this visit */ } };
  return <section aria-label={track.name} tabIndex={-1} onKeyDown={(event) => keys(event, media)} className="mx-auto flex w-full max-w-2xl flex-col gap-4 rounded-2xl border border-border bg-card p-4 text-card-foreground outline-none">
    <div className="relative grid h-56 place-items-center overflow-hidden rounded-xl bg-muted/50 [@media(max-height:480px)]:h-32">
      {still ? <Music className="size-12 text-muted-foreground" aria-hidden="true" /> : <Visualizer audio={media} className="absolute inset-0 size-full text-accent" />}
      {mine ? null : <Button type="button" variant="accent" className="relative h-12 rounded-pill px-6" onClick={() => void play(track, list, url)}><Play className="fill-current" aria-hidden="true" />Play</Button>}
    </div>
    <h3 className="text-center text-base font-medium break-words">{track.name}</h3>
    {mine ? <MediaControls media={media} onPrevious={previous} onNext={neighbour(1) ? next : undefined}
      before={<Button type="button" variant="ghost" size="icon" className={`${round} ${repeat ? "text-foreground" : "text-muted-foreground"}`} aria-pressed={repeat} aria-label="Repeat this sound" title={repeat ? "Repeat is on" : "Repeat this sound"} onClick={() => { adjust(media, { loop: !repeat }); setRepeat(!repeat); }}><Repeat1 aria-hidden="true" /></Button>}
      after={<Button type="button" variant="ghost" size="icon" className={`${round} ${still ? "text-muted-foreground" : "text-foreground"}`} aria-pressed={!still} aria-label="Moving picture" title={still ? "Show the moving picture" : "Hide the moving picture"} onClick={flip}><AudioLines aria-hidden="true" /></Button>} /> : null}
  </section>;
}

/** A video with the same controls. In full screen they step aside while it plays. */
export function VideoPlayer({ name, url, fresh, broken }: { name: string; url: string; fresh: (direct: boolean) => Promise<string>; broken: (why: string) => ReactNode }) {
  const [media, setMedia] = useState<HTMLVideoElement | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const renew = useRef(fresh);
  useEffect(() => { renew.current = fresh; }, [fresh]);

  useEffect(() => {
    if (!media) return;
    const stop = keepPlaying(media, url, (direct) => renew.current(direct), setProblem);
    const leave = takeTurns(media);
    return () => { leave(); stop(); };
  }, [media, url]);

  useEffect(() => {
    const changed = () => { setFull(!!frame.current && document.fullscreenElement === frame.current); setIdle(false); };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const moved = () => {
    if (!full) return;
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (media && !media.paused) setIdle(true); }, 3000);
  };

  const fill = () => {
    if (document.fullscreenElement) { void document.exitFullscreen(); return; }
    if (frame.current?.requestFullscreen) void frame.current.requestFullscreen().catch(() => undefined);
    // An iPhone fills the screen only with the video itself.
    else (media as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
  };
  const float = () => {
    if (!media) return;
    void (document.pictureInPictureElement ? document.exitPictureInPicture() : media.requestPictureInPicture()).catch(() => undefined);
  };
  if (problem) return broken(problem);
  const hidden = full && idle;
  return <section ref={frame} aria-label={name} tabIndex={-1} onPointerMove={moved} onKeyDown={(event) => { moved(); keys(event, media, fill); }}
    className={`relative mx-auto flex w-full flex-col outline-none ${full ? "h-full justify-center bg-black" : "max-w-4xl overflow-hidden rounded-2xl border border-border bg-card"} ${hidden ? "cursor-none" : ""}`}>
    <video ref={setMedia} playsInline preload="metadata" aria-label={name} onClick={() => media && toggle(media)} onDoubleClick={fill} className={`w-full bg-black ${full ? "h-full object-contain" : "max-h-[58dvh]"}`} />
    <div className={full ? `absolute inset-x-4 bottom-4 rounded-2xl bg-card/90 p-3 text-card-foreground ${hidden ? "pointer-events-none opacity-0 focus-within:opacity-100" : ""}` : "p-3 text-card-foreground"}>
      <MediaControls media={media} after={<>
        {typeof document !== "undefined" && document.pictureInPictureEnabled ? <Button type="button" variant="ghost" size="icon" className={round} aria-label="Small window" title="Keep watching in a small window" onClick={float}><PictureInPicture2 aria-hidden="true" /></Button> : null}
        <Button type="button" variant="ghost" size="icon" className={round} aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen" : "Full screen"} onClick={fill}>{full ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}</Button>
      </>} />
    </div>
  </section>;
}
