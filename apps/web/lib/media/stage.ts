import type { Asset } from "@/lib/media/assets";
import { listenTurns } from "@/lib/media/deck";
import { letGo } from "@/lib/media/keep-playing";
import { EMPTY, frameOf, place, total, type Kind, type Placed, type Project, type Sound } from "@/lib/media/project";

/** Plays a project as the core will make it: two canvases, one for each of two scenes that may be on at once, and a
 * player for each sound, all led by one clock. Outside React, so a frame costs no render. */

/** The preview's longer edge in pixels. */
const EDGE = 960;
const AHEAD = 1.5;

type Deck = { canvas: HTMLCanvasElement | null; video: HTMLVideoElement; image: HTMLImageElement };
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smooth = (from: number, to: number, value: number) => { const x = clamp((value - from) / (to - from)); return x * x * (3 - 2 * x); };

/** How the two scenes look `p` (0 to 1) of the way through, the same as ffmpeg's xfade. */
export function mixing(kind: Kind, p: number): { before: Partial<CSSStyleDeclaration>; after: Partial<CSSStyleDeclaration>; behind: string } {
  const move = (x: number, y: number) => ({ transform: `translate(${x * 100}%, ${y * 100}%)` });
  const plain = { before: {}, after: {}, behind: "black" };
  switch (kind) {
    case "dissolve": return { ...plain, after: { opacity: `${p}` } };
    case "slide": return { ...plain, before: move(-p, 0), after: move(1 - p, 0) };
    case "rise": return { ...plain, before: move(0, -p), after: move(0, 1 - p) };
    case "wipe": return { ...plain, after: { clipPath: `inset(0 0 0 ${(1 - p) * 100}%)` } };
    case "circle": {
      // Its edge is as soft as half the picture: from 0 to 1 of the way to a corner, moved along by `p`.
      const moved = (p - 0.5) * 300;
      const stops = Array.from({ length: 9 }, (_, i) => `rgb(0 0 0 / ${1 - smooth(0, 1, i / 8)}) ${moved + i * 12.5}%`);
      return { ...plain, after: { maskImage: `radial-gradient(circle farthest-corner, ${stops.join(", ")})` } };
    }
    default: {
      const first = smooth(0.8, 1, 1 - p) * (1 - p);
      const second = (1 - smooth(0.2, 1, 1 - p)) * p;
      return { before: { opacity: `${second < 1 ? first / (1 - second) : 0}` }, after: { opacity: `${second}` }, behind: kind };
    }
  }
}

/** How loud a sound is at a moment, with its fades and held to the end of the video. */
export function loudness(sound: Sound, at: number, long: number) {
  const plays = Math.min(sound.end - sound.start, long - sound.at);
  const now = at - sound.at;
  if (now < 0 || now >= plays) return 0;
  return clamp(sound.volume * Math.min(1, sound.fadeIn ? now / sound.fadeIn : 1, sound.fadeOut ? (plays - now) / sound.fadeOut : 1));
}

/** What is left of a sound while voices speak over it, the same as the core (`UNDER` and `EASE` in `crates/video`). */
const UNDER = 0.3;
const EASE = 0.3;
export function under(sound: Sound, sounds: readonly Sound[], at: number) {
  if (sound.voice) return 1;
  const deep = Math.max(0, ...sounds.filter((one) => one.voice).map((one) => clamp(Math.min((at - one.at + EASE) / EASE, (one.at + one.end - one.start + EASE - at) / EASE))));
  return 1 - (1 - UNDER) * deep;
}

export class Stage {
  private project: Project = EMPTY;
  private assets: Record<string, Asset> = {};
  private placed: Placed[] = [];
  private long = 0;
  private time = 0;
  private running = false;
  private last = 0;
  private frame = 0;
  private decks: Deck[] = [];
  private sounds = new Map<string, HTMLAudioElement>();
  private box: HTMLElement | null = null;
  private curtain: HTMLElement | null = null;
  private heard = new Set<() => void>();
  private quiet: (() => void) | null = null;
  private small: HTMLCanvasElement | null = null;

  /** Takes the elements to draw on; returns what lets everything go. */
  attach = (box: HTMLElement, first: HTMLCanvasElement, second: HTMLCanvasElement, curtain: HTMLElement) => {
    this.box = box;
    this.curtain = curtain;
    this.small = document.createElement("canvas");
    this.decks = [first, second].map((canvas) => {
      const video = document.createElement("video");
      video.playsInline = true;
      video.preload = "auto";
      const image = new Image();
      const again = () => { if (!this.running) this.draw(); };
      for (const name of ["seeked", "loadeddata"]) video.addEventListener(name, again);
      image.addEventListener("load", again);
      return { canvas, video, image };
    });
    this.quiet = listenTurns(this.pause);
    this.draw();
    return () => {
      this.pause();
      this.quiet?.();
      for (const { video } of this.decks) letGo(video);
      for (const audio of this.sounds.values()) letGo(audio);
      this.sounds.clear();
      this.decks = [];
    };
  };

  set = (project: Project, assets: Record<string, Asset>) => {
    this.project = project;
    this.assets = assets;
    this.placed = place(project.scenes);
    this.long = total(project);
    this.time = Math.min(this.time, this.long);
    for (const [id, audio] of this.sounds) if (!project.sounds.some((one) => one.id === id)) { letGo(audio); this.sounds.delete(id); }
    for (const { id, file } of project.sounds) {
      const url = assets[file]?.url;
      if (!url || this.sounds.get(id)?.src === url) continue;
      const audio = this.sounds.get(id) ?? new Audio();
      audio.preload = "auto";
      audio.src = url;
      this.sounds.set(id, audio);
    }
    this.draw();
    this.tell();
  };

  subscribe = (run: () => void) => { this.heard.add(run); return () => { this.heard.delete(run); }; };
  now = () => this.time;
  playing = () => this.running;
  private tell() { for (const run of this.heard) run(); }

  play = () => {
    if (this.running || !this.long) return;
    if (this.time >= this.long - 0.05) this.time = 0;
    this.running = true;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.step);
    this.draw();
    this.tell();
  };
  pause = () => {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.frame);
    for (const audio of this.sounds.values()) audio.pause();
    this.draw();
    this.tell();
  };
  toggle = () => (this.running ? this.pause() : this.play());
  seek = (to: number) => {
    this.time = clamp(to, 0, this.long);
    this.draw();
    this.tell();
  };

  private step = (now: number) => {
    const gone = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    // The clock waits for a video that is not ready, instead of running ahead of the picture.
    const waiting = this.on().some(({ scene }) => scene.kind === "video" && this.deckOf(scene.id).video.readyState < 2);
    if (!waiting) this.time += gone;
    if (this.time >= this.long) { this.time = this.long; this.pause(); return; }
    this.draw(waiting);
    this.tell();
    this.frame = requestAnimationFrame(this.step);
  };

  /** The scenes on now: one, or two during a transition. At the very end the last one stays. */
  private on() {
    const on = this.placed.filter((one) => this.time >= one.at && this.time < one.at + one.lasts).slice(-2);
    return on.length ? on : this.placed.slice(-1);
  }
  private deckOf(id: string) { return this.decks[this.placed.findIndex((one) => one.scene.id === id) % 2]; }

  /** Everything as it is at this moment. */
  private draw(waiting = false) {
    const { box, curtain } = this;
    if (!box || !curtain || !this.decks.length) return;
    const on = this.on();
    const later = on.length === 2 ? on[1] : undefined;
    const p = later ? clamp((this.time - later.at) / Math.max(later.over, 1e-3)) : 0;
    const mix = later?.scene.way ? mixing(later.scene.way.kind, p) : undefined;
    box.style.background = mix?.behind ?? "black";
    const ending = this.placed.length ? clamp(Math.min(this.project.fadeIn ? this.time / this.project.fadeIn : 1, this.project.fadeOut ? (this.long - this.time) / this.project.fadeOut : 1)) : 1;
    curtain.style.opacity = `${1 - ending}`;
    // The one after is made ready before it is needed.
    const next = this.placed[this.placed.indexOf(on[on.length - 1]) + 1];
    const soon = on.length === 1 && next && next.at - this.time < AHEAD ? next : undefined;
    for (const deck of this.decks) {
      const shown = on.find(({ scene }) => this.deckOf(scene.id) === deck);
      const ready = shown ?? (soon && this.deckOf(soon.scene.id) === deck ? soon : undefined);
      if (deck.canvas) deck.canvas.style.visibility = shown ? "visible" : "hidden";
      if (!ready) { deck.video.pause(); continue; }
      const gain = shown ? shown.scene.volume * ending * (mix ? (shown === later ? p : 1 - p) : 1) : 0;
      this.cue(deck, ready, !!shown && this.running, clamp(gain));
      if (shown) this.paint(deck, shown, mix ? (shown === later ? mix.after : mix.before) : {}, shown === later);
    }
    for (const sound of this.project.sounds) {
      const audio = this.sounds.get(sound.id);
      if (!audio) continue;
      const loud = loudness(sound, this.time, this.long) * under(sound, this.project.sounds, this.time);
      const inside = this.time >= sound.at && this.time < Math.min(this.long, sound.at + sound.end - sound.start);
      audio.volume = loud;
      if (!inside || !this.running || waiting) { if (!audio.paused) audio.pause(); continue; }
      const want = sound.start + this.time - sound.at;
      if (audio.paused) { audio.currentTime = want; void audio.play().catch(() => undefined); } else if (Math.abs(audio.currentTime - want) > 0.25) audio.currentTime = want;
    }
  }

  /** Brings a deck's video or picture to where it should be. */
  private cue({ video, image }: Deck, { scene, at }: Placed, run: boolean, gain: number) {
    const url = this.assets[scene.file]?.url;
    if (!url) return;
    if (scene.kind === "picture") {
      video.pause();
      if (image.src !== url) image.src = url;
      return;
    }
    if (video.src !== url) video.src = url;
    const want = clamp(scene.start + (this.time - at) * scene.speed, scene.start, Math.max(scene.start, scene.end - 0.01));
    video.volume = gain;
    video.playbackRate = scene.speed;
    const off = Math.abs(video.currentTime - want);
    if (run) {
      if (off > 0.25 * Math.max(1, scene.speed) && !video.seeking) video.currentTime = want;
      if (video.paused) void video.play().catch(() => undefined);
    } else {
      if (!video.paused) video.pause();
      if (off > 0.02 && !video.seeking) video.currentTime = want;
    }
  }

  private paint({ canvas, video, image }: Deck, { scene, at, lasts }: Placed, style: Partial<CSSStyleDeclaration>, above: boolean) {
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen || !this.small) return;
    const [wide, high] = frameOf(this.project);
    const less = Math.min(1, EDGE / Math.max(wide, high));
    const [w, h] = [Math.round(wide * less), Math.round(high * less)];
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    Object.assign(canvas.style, { opacity: "1", transform: "none", clipPath: "none", maskImage: "none", zIndex: above ? "1" : "0", filter: scene.look === "none" ? "none" : `url(#look-${scene.look})` }, style);
    const picture = scene.kind === "picture" ? image : video;
    const [pw, ph] = picture === image ? [image.naturalWidth, image.naturalHeight] : [video.videoWidth, video.videoHeight];
    // The last frame stays while the next is being found.
    if (!pw || !ph || (picture === video && video.readyState < 2)) return;
    const sideways = scene.turn % 180 !== 0;
    const [tw, th] = sideways ? [ph, pw] : [pw, ph];
    const put = (to: CanvasRenderingContext2D, cw: number, ch: number, cover: boolean) => {
      const scale = cover ? Math.max(cw / tw, ch / th) : Math.min(cw / tw, ch / th);
      to.save();
      to.translate(cw / 2, ch / 2);
      to.rotate((scene.turn * Math.PI) / 180);
      to.drawImage(picture, (-pw * scale) / 2, (-ph * scale) / 2, pw * scale, ph * scale);
      to.restore();
    };
    pen.save();
    pen.fillStyle = "black";
    pen.fillRect(0, 0, w, h);
    if (scene.kind === "picture" && scene.zoom) {
      const near = 1 + 0.1 * clamp((this.time - at) / lasts);
      pen.translate(w / 2, h / 2);
      pen.scale(near, near);
      pen.translate(-w / 2, -h / 2);
    }
    const cover = this.project.fit === "crop" || Math.abs(tw / th - w / h) < 0.01;
    if (!cover && this.project.fit === "blur") {
      // Drawn tiny and stretched: a blur every browser can do, and cheap.
      const [sw, sh] = [Math.max(8, Math.round(w / 40)), Math.max(8, Math.round(h / 40))];
      this.small.width = sw;
      this.small.height = sh;
      const tiny = this.small.getContext("2d");
      if (tiny) put(tiny, sw, sh, true);
      pen.imageSmoothingQuality = "high";
      pen.drawImage(this.small, 0, 0, w, h);
      pen.fillStyle = "rgb(0 0 0 / 14%)";
      pen.fillRect(0, 0, w, h);
    }
    put(pen, w, h, cover);
    pen.restore();
  }
}
