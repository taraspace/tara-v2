import { useCallback, useSyncExternalStore } from "react";

const EVENTS = ["play", "pause", "ended", "timeupdate", "seeking", "durationchange", "progress", "volumechange", "ratechange", "waiting", "playing", "emptied"];

export type MediaNow = { playing: boolean; at: number; length: number; buffered: number; volume: number; rate: number; waiting: boolean };
const NOTHING = JSON.stringify({ playing: false, at: 0, length: 0, buffered: 0, volume: 1, rate: 1, waiting: false } satisfies MediaNow);

function read(media: HTMLMediaElement | null): string {
  if (!media) return NOTHING;
  const { currentTime: at, buffered } = media;
  let until = at;
  for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= at + 0.5) until = Math.max(until, buffered.end(i));
  return JSON.stringify({
    playing: !media.paused && !media.ended,
    at: Math.round(at * 10) / 10,
    // A recording may not say how long it is.
    length: Number.isFinite(media.duration) ? media.duration : 0,
    buffered: Math.round(until),
    volume: media.muted ? 0 : media.volume,
    rate: media.playbackRate,
    waiting: !media.paused && media.readyState < 3,
  } satisfies MediaNow);
}

/** What a sound or video is doing now. */
export function useMedia(media: HTMLMediaElement | null): MediaNow {
  const subscribe = useCallback((changed: () => void) => {
    for (const name of EVENTS) media?.addEventListener(name, changed);
    return () => { for (const name of EVENTS) media?.removeEventListener(name, changed); };
  }, [media]);
  return JSON.parse(useSyncExternalStore(subscribe, () => read(media), () => NOTHING)) as MediaNow;
}
