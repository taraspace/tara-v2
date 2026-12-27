import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";
import type { Layer, Project, Sound } from "@/lib/media/project";
import { frameOf, newId } from "@/lib/media/project";
import type { VoiceModel } from "@/lib/voice/client";

/** Tara's voice in a video: the words, what they cost, and the sound and captions they become. */

export const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

/** The core's limit (`narrate.rs`). */
export const MOST_WORDS = 1500;
/** What `narrate` answers. Times are seconds of the voice. */
export type Voice = { fileId: string; saved: string; seconds: number; captions: { text: string; start: number; end: number }[] };

/** Dollars for this many letters; null when the price is not known. */
export function priceOf(letters: number, model?: Pick<VoiceModel, "pricing">): number | null {
  const each = Number(model?.pricing?.input_usd);
  return Number.isFinite(each) && each > 0 ? (letters * each) / 1_000_000 : null;
}
/** 0.004 → "under 1¢"; 0.036 → "about 4¢"; 1.2 → "about $1.20". */
export const cents = (usd: number) => (usd < 0.01 ? "under 1¢" : usd < 0.995 ? `about ${Math.round(usd * 100)}¢` : `about $${usd.toFixed(2)}`);

/** About how long the words take to say. Scripts with a letter for every syllable or so say fewer letters a second. */
export function sayFor(text: string) {
  const letters = [...text.replace(/\p{M}/gu, "").trim()];
  const slow = letters.filter((one) => /[\u1000-\u109f\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(one)).length;
  return (letters.length - slow) / 15 + slow / 7;
}

/** A language by its English name, as the core is told it: "my" → "Burmese". */
export const tongue = (id: string) => (id ? new Intl.DisplayNames(["en"], { type: "language" }).of(id.replace(/^od\b/, "or").split("-")[0]) ?? id : "");
/** What the person is having said: kept while the panel is closed. `written` is the language Tara last put it in. */
export type Script = { text: string; language: string; written: string; picked: string };
export const NOTHING: Script = { text: "", language: "", written: "", picked: "" };

/** Its first sentence, to hear the voice by: short, so it costs next to nothing. */
export function opening(text: string) {
  const first = text.trim().match(/^[\s\S]*?[.!?…။။。！？](?=\s|$|[^\s.!?])/u)?.[0] ?? text.trim();
  const short = [...first].slice(0, 100).join("");
  return short.length < first.length ? short.replace(/\s+\S*$/, "") || short : short;
}

/** Puts a voice on the timeline at a moment, with its words on the picture as she says them. */
export function speakAt(project: Project, voice: Voice, at: number, captions: boolean): { project: Project; id: string } {
  const id = newId();
  const sound: Sound = { id, file: voice.fileId, name: voice.saved, length: voice.seconds, at, start: 0, end: voice.seconds, volume: 1, fadeIn: 0, fadeOut: 0, voice: true };
  const [width, height] = frameOf(project);
  const tall = height > width;
  const lines: Layer[] = captions ? voice.captions.map((line) => ({
    id: newId(), kind: "words", said: id, text: line.text, colour: "#ffffff", boxed: false, x: 0.5, y: tall ? 0.72 : 0.86, size: tall ? 0.07 : 0.045, from: at + line.start, to: at + line.end,
  })) : [];
  return { id, project: { ...project, sounds: [...project.sounds, sound], layers: [...project.layers, ...lines] } };
}
