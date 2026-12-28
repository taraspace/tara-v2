import { create } from "zustand";

import { keepPlaying, letGo } from "@/lib/media/keep-playing";
import { spacesClient } from "@/lib/spaces/client";

/** A sound in a Space. */
export type Track = { space: string; id: string; name: string };

type Deck = {
  track: Track | null;
  /** What "next" and "previous" go through: the sounds of the Space it was started from. */
  list: Track[];
  problem: string | null;
  /** The page's one sound player. It is in no screen, so moving around the app does not stop it. */
  audio: HTMLAudioElement | null;
  /** The sound whose own page is open: that page has the controls, so the bar at the bottom steps aside. */
  page: string | null;
};

export const useDeck = create<Deck>(() => ({ track: null, list: [], problem: null, audio: null, page: null }));

let stop: (() => void) | null = null;
let turn = 0;
let context: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let other: HTMLMediaElement | null = null;

const urlOf = async (track: Track, direct = true) => {
  const file = await spacesClient.about(track.space, track.id);
  return (direct && file.direct) || file.url;
};

/** An iPhone stops sound that goes through Web Audio when its screen locks, so there the picture stays still. */
const mayListen = () => !/iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);

/** What the visualizer reads. The player asks for every sound with `crossOrigin`, so one straight from storage is heard too. */
export const listening = () => analyser;
function listen(audio: HTMLAudioElement) {
  if (!context && mayListen()) {
    try {
      context = new AudioContext();
      const from = context.createMediaElementSource(audio);
      analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
      from.connect(analyser).connect(context.destination);
    } catch { analyser = null; }
  }
  if (context && context.state !== "running") void context.resume().catch(() => undefined);
}

function player(): HTMLAudioElement {
  const { audio } = useDeck.getState();
  if (audio) return audio;
  const made = new Audio();
  made.preload = "auto";
  // Sound from another address that was not asked for this way would come out of Web Audio silent.
  made.crossOrigin = "anonymous";
  made.addEventListener("play", () => {
    other?.pause();
    if (context && context.state !== "running") void context.resume().catch(() => undefined);
  });
  made.addEventListener("ended", () => { if (neighbour(1)) next(); });
  if ("mediaSession" in navigator) {
    // The keyboard's media keys, a headset's buttons and the lock screen.
    const on = (action: MediaSessionAction, run: (details: MediaSessionActionDetails) => void) => { try { navigator.mediaSession.setActionHandler(action, run); } catch { /* not in this browser */ } };
    on("play", () => void made.play().catch(() => undefined));
    on("pause", () => made.pause());
    on("nexttrack", next);
    on("previoustrack", previous);
    on("seekbackward", () => skip(made, -10));
    on("seekforward", () => skip(made, 10));
    on("seekto", ({ seekTime }) => { if (seekTime !== undefined) made.currentTime = seekTime; });
  }
  useDeck.setState({ audio: made });
  return made;
}

/** Starts a sound. `url` is an address already known, so it begins inside the tap, as phones demand. */
export async function play(track: Track, list: Track[] = useDeck.getState().list, url?: string) {
  const audio = player();
  const mine = ++turn;
  const { playbackRate } = audio;
  stop?.();
  stop = null;
  useDeck.setState({ track, list, problem: null });
  try {
    const address = url ?? await urlOf(track);
    if (mine !== turn) return;
    listen(audio);
    stop = keepPlaying(audio, address, (direct) => urlOf(track, direct), (problem) => { if (mine === turn) useDeck.setState({ problem }); });
    // A new file starts at normal speed otherwise.
    audio.defaultPlaybackRate = playbackRate;
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: track.name.replace(/\.[^.]+$/, ""), artist: "Tara" });
    await audio.play();
  } catch (failure) {
    // The browser's own errors (a tap is needed, or a newer choice took over) are not the person's problem.
    if (mine === turn && !(failure instanceof DOMException)) useDeck.setState({ problem: "That sound could not be opened." });
  }
}

export function neighbour(step: 1 | -1): Track | undefined {
  const { track, list } = useDeck.getState();
  const at = list.findIndex((one) => one.id === track?.id);
  return at < 0 ? undefined : list[at + step];
}

export function next() {
  const track = neighbour(1);
  if (track) void play(track);
}

/** Back to the start, or in the first seconds to the sound before. */
export function previous() {
  const { audio } = useDeck.getState();
  const track = neighbour(-1);
  if (!track || (audio && audio.currentTime > 3)) { if (audio) audio.currentTime = 0; } else void play(track);
}

export function closeDeck() {
  turn++;
  stop?.();
  stop = null;
  const { audio } = useDeck.getState();
  if (audio) letGo(audio);
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
  useDeck.setState({ track: null, list: [], problem: null });
}

/** One thing sounds at a time: a video, or a piece in the editor, that starts pauses the music, and music pauses it. */
export function takeTurns(shown: HTMLMediaElement) {
  other = shown;
  const quiet = () => useDeck.getState().audio?.pause();
  shown.addEventListener("play", quiet);
  return () => { shown.removeEventListener("play", quiet); if (other === shown) other = null; };
}

/** The same for what is not one player, such as the editor's stage: `quiet` stops it when the music starts. */
export function listenTurns(quiet: () => void) {
  const audio = player();
  audio.pause();
  audio.addEventListener("play", quiet);
  return () => audio.removeEventListener("play", quiet);
}

/** Changes a player: where it is, how loud, how fast. */
export const adjust = (media: HTMLMediaElement | null, to: Partial<Pick<HTMLMediaElement, "currentTime" | "loop" | "muted" | "volume" | "playbackRate">>) => { if (media) Object.assign(media, to); };
export const toggle = (media: HTMLMediaElement) => { if (media.paused) void media.play().catch(() => undefined); else media.pause(); };
export const skip = (media: HTMLMediaElement, seconds: number) => {
  const end = Number.isFinite(media.duration) ? media.duration : Infinity;
  media.currentTime = Math.min(end, Math.max(0, media.currentTime + seconds));
};
