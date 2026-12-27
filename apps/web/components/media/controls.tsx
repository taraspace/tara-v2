"use client";

import type { CSSProperties, ReactNode } from "react";
import { Loader, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { adjust, skip, toggle } from "@/lib/media/deck";
import { clock } from "@/lib/media/edit";
import { useMedia } from "@/lib/media/use-media";

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const round = "size-10 rounded-pill";

/** How far it is, and where to jump to. */
export function Seek({ media, className = "" }: { media: HTMLMediaElement | null; className?: string }) {
  const { at, length, buffered } = useMedia(media);
  const part = (value: number) => `${length ? Math.min(100, (value / length) * 100) : 0}%`;
  return <input type="range" aria-label="Position" aria-valuetext={`${clock(at)} of ${clock(length)}`} min={0} max={length || 1} step={0.1} value={Math.min(at, length || 0)} disabled={!media || !length}
    onChange={(event) => { adjust(media, { currentTime: Number(event.target.value) }); }}
    style={{ "--played": part(at), "--loaded": part(buffered) } as CSSProperties} className={`media-range w-full ${className}`} />;
}

type Props = {
  media: HTMLMediaElement | null;
  /** Left out where there is nothing to go through. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** More buttons: at the start, and at the end after the speed. */
  before?: ReactNode;
  after?: ReactNode;
};

/** Tara's own controls, the same for sound and video. */
export function MediaControls({ media, onPrevious, onNext, before, after }: Props) {
  const { playing, at, length, volume, rate, waiting } = useMedia(media);
  return <div role="group" aria-label="Player" className="@container w-full">
    <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
      <span className="min-w-9 text-right">{clock(at)}</span>
      <Seek media={media} />
      <span className="min-w-9">{length ? clock(length) : ""}</span>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-1 @md:justify-between">
      <div className="flex items-center gap-1 @md:w-40">
        {before}
        <Button type="button" variant="ghost" size="icon" className={`${round} pointer-coarse:hidden`} aria-label={volume ? "Mute" : "Unmute"} title={volume ? "Mute" : "Unmute"} disabled={!media}
          onClick={() => { adjust(media, volume ? { muted: true } : { muted: false, volume: media?.volume || 1 }); }}>
          {volume ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
        </Button>
        {/* A phone's own buttons do this, and some phones do not let a page do it. */}
        <input type="range" aria-label="Volume" min={0} max={1} step={0.05} value={volume} disabled={!media}
          onChange={(event) => { adjust(media, { muted: false, volume: Number(event.target.value) }); }}
          style={{ "--played": `${volume * 100}%`, "--loaded": "0%" } as CSSProperties} className="media-range hidden w-16 @md:block pointer-coarse:hidden" />
      </div>
      <div className="flex items-center gap-1">
        {onPrevious ? <Button type="button" variant="ghost" size="icon" className={round} aria-label="Previous" title="Previous" onClick={onPrevious}><SkipBack aria-hidden="true" /></Button> : null}
        <Button type="button" variant="ghost" size="icon" className={round} aria-label="Back 10 seconds" title="Back 10 seconds" disabled={!media} onClick={() => media && skip(media, -10)}><RotateCcw aria-hidden="true" /></Button>
        <Button type="button" variant="accent" size="icon" className="size-12 rounded-pill" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} aria-busy={waiting} disabled={!media} onClick={() => media && toggle(media)}>
          {waiting ? <Loader className="size-5" aria-hidden="true" /> : playing ? <Pause className="size-5 fill-current" aria-hidden="true" /> : <Play className="size-5 fill-current" aria-hidden="true" />}
        </Button>
        <Button type="button" variant="ghost" size="icon" className={round} aria-label="Forward 10 seconds" title="Forward 10 seconds" disabled={!media} onClick={() => media && skip(media, 10)}><RotateCw aria-hidden="true" /></Button>
        {onNext ? <Button type="button" variant="ghost" size="icon" className={round} aria-label="Next" title="Next" onClick={onNext}><SkipForward aria-hidden="true" /></Button> : null}
      </div>
      <div className="flex items-center justify-end gap-1 @md:w-40">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="ghost" className="min-w-12 rounded-pill px-2 text-xs tabular-nums" aria-label={`Speed, ${rate}×`} title="Speed" disabled={!media} />}>{rate}×</DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {SPEEDS.map((speed) => <DropdownMenuItem key={speed} aria-current={speed === rate ? "true" : undefined} className={speed === rate ? "font-semibold" : ""} onClick={() => { adjust(media, { playbackRate: speed }); }}>{speed === 1 ? "Normal" : `${speed}×`}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        {after}
      </div>
    </div>
  </div>;
}
