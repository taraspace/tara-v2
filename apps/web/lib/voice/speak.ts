"use client";
/** Tara's replies read aloud: with the voices the browser already has (no server, no credit), or by the speech model
 * the person chose, on their credit. While she speaks the microphone does not listen (`voice-button.tsx`), so she
 * never hears herself. */
import { useSyncExternalStore } from "react";

import { errorText } from "@/lib/api";
import { providerName, speech, voicePrefs } from "@/lib/voice/client";

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

/** The language a script points to, for choosing a voice; "" leaves it to the browser. */
const SCRIPTS: readonly (readonly [RegExp, string])[] = [
  [/[\u1000-\u109f]/, "my"], [/[\u0e00-\u0e7f]/, "th"], [/[\u0900-\u097f]/, "hi"], [/[\u0980-\u09ff]/, "bn"], [/[\u0a00-\u0a7f]/, "pa"], [/[\u0a80-\u0aff]/, "gu"],
  [/[\u0b00-\u0b7f]/, "or"], [/[\u0b80-\u0bff]/, "ta"], [/[\u0c00-\u0c7f]/, "te"], [/[\u0c80-\u0cff]/, "kn"], [/[\u0d00-\u0d7f]/, "ml"],
  [/[\u3040-\u30ff]/, "ja"], [/[\uac00-\ud7af]/, "ko"], [/[\u4e00-\u9fff]/, "zh"], [/[\u0600-\u06ff]/, "ar"],
];

/** A reply in pieces of one script each, so each is read by a voice for it: a Burmese sentence with English names in
 * it needs two. `lang` is "" for Latin letters; spaces, digits and marks stay with the piece they are in. */
export function runs(text: string): { lang: string; text: string }[] {
  const out: { lang: string; text: string }[] = [];
  for (const word of text.split(/(\s+)/)) {
    for (const [part] of word.matchAll(/[\u1000-\u109f]+|[\u0e00-\u0e7f]+|[^\u1000-\u109f\u0e00-\u0e7f]+/g)) {
      const lang = SCRIPTS.find(([script]) => script.test(part))?.[1] ?? (/\p{L}/u.test(part) ? "" : undefined);
      const last = out[out.length - 1];
      if (last && (lang === undefined || last.lang === lang)) last.text += part;
      else out.push({ lang: lang ?? "", text: part });
    }
  }
  return out.map((run) => ({ lang: run.lang, text: run.text.trim() })).filter((run) => run.text);
}

/** What Sarvam reads: Latin letters and Indian scripts. */
const SARVAM_READS = new Set(["", "hi", "bn", "pa", "gu", "or", "ta", "te", "kn", "ml"]);
const languageOf = (lang: string) => new Intl.DisplayNames(["en"], { type: "language" }).of(lang) ?? "this language";
const CHOOSE = "Choose Gemini in Settings → Read aloud.";
/** Why the chosen provider cannot read these pieces, or "". Gemini reads them all; Sarvam reads India's languages;
 * others are not trusted with Burmese or Thai. Nothing is switched by itself: another reader may cost more. */
export function cannot(speaker: string, parts: { lang: string }[]): string {
  if (!speaker || speaker.startsWith("gemini")) return "";
  const beyond = parts.find((part) => (speaker.startsWith("sarvam") ? !SARVAM_READS.has(part.lang) : part.lang === "my" || part.lang === "th"));
  return beyond ? `${providerName(speaker)} can't read ${languageOf(beyond.lang)}. ${CHOOSE}` : "";
}

/** A reply as it should sound: no code, no link addresses, no Markdown marks. */
export function spoken(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    // A name such as `edit_picture_file` or `photo-7-edited` is several words, not one.
    .replace(/(?<=\p{L}|\p{N})[_-](?=\p{L}|\p{N})/gu, " ")
    .replace(/[*_`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Short stretches at sentence ends: some browsers cut a long one off in the middle. */
export function stretches(text: string, most = 180): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?।॥။\n])\s+/)) {
    let rest = sentence;
    while (rest.length > most) {
      const space = rest.lastIndexOf(" ", most);
      const cut = space > 0 ? space : most;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trim();
    }
    if (!rest) continue;
    if (out.length && out[out.length - 1].length + rest.length < most) out[out.length - 1] += ` ${rest}`;
    else out.push(rest);
  }
  return out;
}

/** The mic stays on while Tara reads, so what she says can come back through the speakers. Kept for a short while to
 * be told apart from the person (ported from LinguaLocal's echo check). */
const ECHO_WINDOW_MS = 30_000;
let said: { text: string; at: number }[] = [];
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
const pairs = (text: string) => {
  const found = new Map<string, number>();
  for (let at = 0; at < text.length - 1; at += 1) found.set(text.slice(at, at + 2), (found.get(text.slice(at, at + 2)) ?? 0) + 1);
  return found;
};
/** How alike two strings are, 0 to 1, by the pairs of letters they share. */
const alike = (one: string, other: string) => {
  if (one.length < 2 || other.length < 2) return 0;
  const there = pairs(other);
  let both = 0;
  pairs(one).forEach((count, pair) => { both += Math.min(count, there.get(pair) ?? 0); });
  return (2 * both) / (one.length - 1 + other.length - 1);
};
export function remember(text: string, now = Date.now()) {
  said = [...said.filter((one) => one.at >= now - ECHO_WINDOW_MS), { text: letters(text), at: now }];
}
/** How much of what she said looks most like `words`: the microphone usually catches a piece from the middle of a
 * sentence, and the writing down gets some letters wrong. */
const closest = (words: string, text: string) => {
  if (text.includes(words)) return 1;
  let best = alike(words, text);
  const step = Math.max(1, Math.floor(words.length / 8));
  for (let at = 0; at + words.length * 0.8 <= text.length; at += step) best = Math.max(best, alike(words, text.slice(at, at + words.length)));
  return best;
};
/** Whether what the microphone heard is Tara's own recent words. A very short reply of the person's is kept: it is too
 * little to tell. */
export function isEcho(heard: string, now = Date.now()) {
  const words = letters(heard);
  if (words.length < 6) return false;
  const all = said.filter((one) => one.at >= now - ECHO_WINDOW_MS).map((one) => one.text).join("");
  return !!all && closest(words, all) >= 0.6;
}

let speaking = false;
let turn = 0;
const listeners = new Set<() => void>();
/** Told when the reading under way ends or is stopped. */
let finished: (() => void) | null = null;
const set = (now: boolean) => {
  if (speaking === now) return;
  speaking = now;
  listeners.forEach((tell) => tell());
  if (now) return;
  const tell = finished;
  finished = null;
  tell?.();
};

/** The provider's sound that is playing, and how to end the wait for it. */
let playing: { audio: HTMLAudioElement; done: () => void } | null = null;

export function stopReading() {
  turn += 1;
  playing?.audio.pause();
  playing?.done();
  synth()?.cancel();
  set(false);
}

/** Phones play sound only if it starts inside a tap, and a reply comes long after one. A player that was started in a tap
 * may go on playing later, so there is one for the whole visit. */
let player: HTMLAudioElement | null = null;
const allowed = { player: false, device: false };
/** 10 ms of nothing. */
const SILENCE = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
const BLOCKED = "This device blocked the sound. Press the speaker under the reply to hear it.";

/** Call inside a tap, before anything is waited for: what is read later may then be heard. Outside one it does nothing. */
export function allowSound(speaker = voicePrefs().speaker) {
  if (speaking) return;
  if (speaker) {
    if (allowed.player) return;
    player ??= new Audio();
    player.src = SILENCE;
    player.play().then(() => { allowed.player = true; }, () => {});
    return;
  }
  const engine = synth();
  if (!engine || allowed.device) return;
  const nothing = new SpeechSynthesisUtterance(" ");
  nothing.volume = 0;
  nothing.onend = () => { allowed.device = true; };
  engine.speak(nothing);
}

export const play = (sound: Blob, rate: number) => new Promise<void>((resolve, reject) => {
  const url = URL.createObjectURL(sound);
  const audio = (player ??= new Audio());
  // The player is shared: a piece that is over must not touch the one after it.
  const mine = { audio, done: () => { close(); resolve(); } };
  const close = () => { if (playing === mine) playing = null; URL.revokeObjectURL(url); };
  const fail = (problem: unknown) => {
    close();
    reject(problem instanceof Error && problem.name === "NotAllowedError" ? new Error(BLOCKED) : new Error("The sound could not be played."));
  };
  playing = mine;
  audio.onended = mine.done;
  audio.onerror = fail;
  audio.src = url;
  // A new source goes back to the default speed.
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
  audio.play().catch(fail);
});

/** A provider reads it, a stretch at a time, the next one fetched while this one plays. */
async function readBy(text: string, model: string, voice: string, onProblem: (problem: string) => void) {
  stopReading();
  // When the speaker button was pressed, this is still inside the tap.
  allowSound(model);
  const mine = turn;
  set(true);
  remember(text);
  const parts = stretches(text, 500);
  const fetched = (at: number) => {
    const sound = speech(parts[at], model, voice);
    sound.catch(() => {});
    return sound;
  };
  try {
    let next = fetched(0);
    for (let at = 0; at < parts.length && mine === turn; at += 1) {
      const sound = await next;
      if (mine !== turn) return;
      if (at + 1 < parts.length) next = fetched(at + 1);
      remember(parts[at]);
      await play(sound, voicePrefs().rate ?? 1);
    }
  } catch (problem) {
    if (mine === turn) onProblem(errorText(problem, "The reply could not be read aloud."));
  }
  if (mine === turn) set(false);
}

/** The device's voice for each piece of a reply, the one named where it speaks the language. */
function onDevice(engine: SpeechSynthesis, parts: { lang: string }[], named: string | undefined) {
  const voices = engine.getVoices();
  const speaks = (lang: string) => (one: SpeechSynthesisVoice) => one.lang.toLowerCase().startsWith(lang);
  // Latin letters in a reply of another language are read in English.
  const mixed = parts.some((part) => part.lang);
  const wanted = voices.find((one) => one.name === named);
  const voiceFor = (lang: string) => {
    const spoken = lang || (mixed ? "en" : "");
    return wanted && (!spoken || speaks(spoken)(wanted)) ? wanted : spoken ? voices.find(speaks(spoken)) : undefined;
  };
  const missing = voices.length > 0 && parts.some((part) => part.lang && !voiceFor(part.lang));
  return { voices, mixed, voiceFor, missing };
}
/** Why the chosen reader cannot read this reply, or "" when it can. */
export function unreadable(markdown: string): string {
  const { speaker, voice } = voicePrefs();
  const parts = runs(spoken(markdown));
  if (speaker) return cannot(speaker, parts);
  const engine = synth();
  if (!engine) return "This device cannot read aloud.";
  const device = onDevice(engine, parts, voice);
  if (!device.missing) return "";
  const lang = parts.find((part) => part.lang && !device.voiceFor(part.lang))?.lang ?? "";
  return `This device has no ${languageOf(lang)} voice. ${CHOOSE}`;
}

/** Who would read this reply, for the speaker button's hover. Follows the same rules as `read`. */
export function reader(markdown: string): string {
  const why = unreadable(markdown);
  if (why) return `Not supported. ${why}`;
  const { speaker, speakerVoice, voice } = voicePrefs();
  if (speaker) return `${providerName(speaker)} · ${speaker}${speakerVoice ? ` · ${speakerVoice}` : ""}\nUses your credit.`;
  const engine = synth();
  if (!engine) return "";
  const parts = runs(spoken(markdown));
  const name = onDevice(engine, parts, voice).voiceFor(parts[0]?.lang ?? "")?.name;
  return `This device${name ? ` · ${name}` : ""}\nFree.`;
}

/** Reads a reply, with `named` to try a particular device voice. False when this device has no voice for its
 * language; a provider's trouble arrives at `onProblem`. */
export function read(markdown: string, named?: string, onProblem: (problem: string) => void = () => {}): boolean {
  const text = spoken(markdown);
  if (!text) return false;
  const { speaker, speakerVoice } = voicePrefs();
  const parts = runs(text);
  if (speaker && named === undefined) {
    const why = cannot(speaker, parts);
    if (why) { onProblem(why); return false; }
    void readBy(text, speaker, speakerVoice ?? "", onProblem);
    return true;
  }
  const engine = synth();
  if (!engine) return false;
  const { mixed, voiceFor, missing } = onDevice(engine, parts, named ?? voicePrefs().voice);
  if (missing) {
    // Trying a voice in Settings has its own words for this.
    if (named === undefined) onProblem(unreadable(markdown));
    return false;
  }
  stopReading();
  const mine = turn;
  const said = parts.flatMap((part) => stretches(part.text).map((stretch) => ({ lang: part.lang || (mixed ? "en" : ""), text: stretch })));
  set(true);
  said.forEach((part, at) => {
    remember(part.text);
    const utterance = new SpeechSynthesisUtterance(part.text);
    const voice = voiceFor(part.lang);
    if (voice) utterance.voice = voice;
    if (voice || part.lang) utterance.lang = voice?.lang ?? part.lang;
    utterance.rate = voicePrefs().rate ?? 1;
    const done = () => { if (mine === turn && at === said.length - 1) set(false); };
    utterance.onend = done;
    utterance.onerror = (event) => {
      if (mine === turn && event.error === "not-allowed") { stopReading(); onProblem(BLOCKED); return; }
      done();
    };
    engine.speak(utterance);
  });
  return true;
}

/** `read`, with word when it is over. */
export function readThen(markdown: string, onDone: () => void, onProblem?: (problem: string) => void): boolean {
  const started = read(markdown, undefined, onProblem);
  if (started) finished = onDone;
  return started;
}

export const useReading = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => speaking, () => false);
