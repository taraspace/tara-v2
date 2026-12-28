import type { SpaceFile } from "@tara/sdk";
import { create } from "zustand";

import { peaks } from "@/lib/media/edit";
import { letGo } from "@/lib/media/keep-playing";
import { spacesClient } from "@/lib/spaces/client";

/** A file in the editor, held whole (20 MB at most) so every jump is instant and no address runs out. */
export type Asset = { url: string; length: number; natural: readonly [number, number]; frames: string[]; wave: number[] };
export type MediaKind = "video" | "picture" | "sound";
export const kindOf = ({ type }: Pick<SpaceFile, "type">): MediaKind | null =>
  type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "sound" : /^image\/(png|jpeg|webp)$/.test(type) ? "picture" : null;

/** Pictures along a video, and bars in a sound's shape, for the timeline. */
const FRAMES = 16;
const BARS = 600;

export const useAssets = create<{ assets: Record<string, Asset>; thumbs: Record<string, string> }>(() => ({ assets: {}, thumbs: {} }));
const loading = new Map<string, Promise<Asset>>();
let round = 0;

const heard = (media: HTMLElement, name: string) => new Promise<void>((done, fail) => {
  media.addEventListener(name, () => done(), { once: true });
  media.addEventListener("error", () => fail(new Error("That file could not be opened.")), { once: true });
});

async function videoAt(url: string) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const ready = heard(video, "loadeddata");
  video.src = url;
  await ready;
  if (!Number.isFinite(video.duration)) {
    // What a browser recorded says how long it is only once its end was looked for.
    const known = heard(video, "durationchange");
    video.currentTime = 1e7;
    await known;
  }
  return video;
}

function shot(video: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  canvas.height = 96;
  canvas.width = Math.max(1, Math.round((96 * video.videoWidth) / Math.max(1, video.videoHeight)));
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.6);
}
async function jump(video: HTMLVideoElement, to: number) {
  const moved = heard(video, "seeked");
  video.currentTime = to;
  await moved;
}

/** The sound's shape, read at a low rate so a long song does not fill the memory. */
async function waveOf(bytes: ArrayBuffer) {
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  return peaks(sound.getChannelData(0), BARS);
}

/** Opens a file once. Its pictures or wave are filled in after; without them it can still be edited. */
export function loadAsset(space: string, id: string, kind: MediaKind): Promise<Asset> {
  const known = loading.get(id);
  if (known) return known;
  const mine = round;
  const fill = (part: Partial<Asset>) => { if (mine === round) useAssets.setState(({ assets }) => ({ assets: { ...assets, [id]: { ...assets[id], ...part } } })); };
  const open = async () => {
    // Not through the browser's cache: a player that read half of the same address can hold it for a long time.
    const file = await spacesClient.about(space, id);
    const direct = file.direct ? await fetch(file.direct, { cache: "no-store" }).catch(() => null) : null;
    const answer = direct?.ok ? direct : await fetch(file.url, { cache: "no-store" });
    if (!answer.ok) throw new Error("That file could not be opened.");
    const whole = await answer.blob();
    const url = URL.createObjectURL(whole);
    const asset: Asset = { url, length: 0, natural: [16, 9], frames: [], wave: [] };
    if (mine !== round) { URL.revokeObjectURL(url); throw new Error("closed"); }
    if (kind === "picture") {
      const image = new Image();
      image.src = url;
      await image.decode();
      Object.assign(asset, { natural: [image.naturalWidth, image.naturalHeight], frames: [url], length: 30 });
    } else if (kind === "video") {
      const video = await videoAt(url);
      Object.assign(asset, { natural: [video.videoWidth || 16, video.videoHeight || 9], length: video.duration });
      void (async () => {
        const frames: string[] = [];
        for (let at = 0; at < FRAMES && mine === round; at++) {
          await jump(video, (video.duration * (at + 0.5)) / FRAMES);
          frames.push(shot(video));
          if (at % 4 === 3) fill({ frames: [...frames] });
        }
        letGo(video);
        // For when its sound is taken off and shown by itself.
        fill({ wave: await waveOf(await whole.arrayBuffer()) });
      })().catch(() => undefined);
    } else {
      const audio = new Audio();
      const ready = heard(audio, "loadedmetadata");
      audio.src = url;
      await ready;
      asset.length = Number.isFinite(audio.duration) ? audio.duration : 0;
      letGo(audio);
      void whole.arrayBuffer().then(waveOf).then((wave) => fill({ wave })).catch(() => undefined);
      if (!asset.length) throw new Error("That sound does not say how long it is.");
    }
    fill(asset);
    return asset;
  };
  const made = open();
  loading.set(id, made);
  made.catch(() => loading.delete(id));
  return made;
}

let queue: Promise<unknown> = Promise.resolve();
const asked = new Set<string>();
/** A small picture of a video for the list, one at a time: a browser has few connections to one address. */
export function wantThumb(file: SpaceFile) {
  if (asked.has(file.id)) return;
  asked.add(file.id);
  const mine = round;
  queue = queue.then(async () => {
    if (mine !== round) return;
    const video = await videoAt(file.url);
    try {
      await jump(video, Math.min(1, video.duration / 2));
      const thumb = shot(video);
      useAssets.setState(({ thumbs }) => ({ thumbs: { ...thumbs, [file.id]: thumb } }));
    } finally { letGo(video); }
  }).catch(() => undefined);
}

/** When the editor closes: everything it held is let go. */
export function releaseAssets() {
  round++;
  for (const { url } of Object.values(useAssets.getState().assets)) URL.revokeObjectURL(url);
  loading.clear();
  asked.clear();
  useAssets.setState({ assets: {}, thumbs: {} });
}
