"use client";

import { Music, Pause, Play, SkipForward, X } from "lucide-react";

import { Seek } from "@/components/media/controls";
import { Button } from "@tara/ui/ui/button";
import { closeDeck, neighbour, next, play, toggle, useDeck } from "@/lib/media/deck";
import { clock } from "@/lib/media/edit";
import { useMedia } from "@/lib/media/use-media";
import { usePanelStore } from "@/stores/panel-store";

/** The sound that is on, inside Orbit under whichever app is open. It takes its own row, so it covers nothing. */
export function MiniPlayer() {
  const track = useDeck((state) => state.track);
  const audio = useDeck((state) => state.audio);
  const problem = useDeck((state) => state.problem);
  const { playing, at, length } = useMedia(audio);
  // Its page stays in Orbit behind other apps, so it counts only while Spaces is the app in front.
  const inFront = usePanelStore((state) => state.open && state.active === "spaces");
  const onPage = useDeck((state) => !!state.track && state.page === state.track.id);
  if (!track || (onPage && inFront)) return null;
  const open = () => {
    const panel = usePanelStore.getState();
    panel.setSpace(track.space);
    panel.launch("spaces");
  };
  return <section data-slot="now-playing" aria-label="Now playing" className="@container m-1.5 shrink-0 rounded-xl border border-foreground/15 bg-background/40 text-foreground"><div className="flex h-12 items-center gap-1 px-1.5">
    <Button type="button" variant="accent" size="icon" className="rounded-pill" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => { if (problem) void play(track); else if (audio) toggle(audio); }}>
      {playing ? <Pause className="fill-current" aria-hidden="true" /> : <Play className="fill-current" aria-hidden="true" />}
    </Button>
    {neighbour(1) ? <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label="Next" title="Next" onClick={next}><SkipForward aria-hidden="true" /></Button> : null}
    <button type="button" onClick={open} title="Open its Space" className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring @lg:max-w-56">
      <Music className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{problem ?? track.name}</span>
    </button>
    <Seek media={audio} className="hidden flex-1 @lg:block" />
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{clock(at)}{length ? <span className="hidden @lg:inline"> / {clock(length)}</span> : null}</span>
    <Button type="button" variant="ghost" size="icon" className="rounded-pill" aria-label="Stop and close" title="Stop and close" onClick={closeDeck}><X aria-hidden="true" /></Button>
  </div></section>;
}
