"use client";
/** Speaking instead of typing: which voice model and language this browser uses, and one clip to words through the
 * gateway (`/v1/audio/transcriptions`), on the person's credit. A new provider appears here by itself once the gateway
 * lists a `transcribe` model. */
import { useSyncExternalStore } from "react";

import { authorization, failure } from "@/lib/core";

export type VoiceModel = { id: string; owned_by: string; kind?: string; voices?: string[]; pricing?: { usd?: string; input_usd?: string } };
/** `autoSend`: what is said goes to Tara after a pause, with no button pressed. */
export type VoicePrefs = { model: string; language: string; autoSend?: boolean; /** Spoken messages get a spoken reply; on unless turned off. */ readAloud?: boolean; /** How fast, and which of the device's voices ("" picks by language). */ rate?: number; voice?: string; /** Who reads: "" is this device, else a speech model; `speakerVoice` is one of its voices. */ speaker?: string; speakerVoice?: string; /** Speaking stops the reading; on unless turned off. */ talkOver?: boolean };

const KEY = "tara:v2:voice";
/** Not a model: the gateway picks one for the language (`segment.rs`). */
export const ROUTER = "tara-router";
/** The one Gemini model offered for hearing. Tara Router is not offered for now. */
const GEMINI = "gemini-transcribe-35";
export const DEFAULT_VOICE: VoicePrefs = { model: GEMINI, language: "" };
/** A saved choice that is no longer offered becomes the Gemini one. */
const offered = (model: string) => (model === ROUTER || (model.startsWith("gemini") && model !== GEMINI) ? GEMINI : model);

/** The Indian language a written script points to, so the next clip can go to the model made for it. Devanagari is
 * read as Hindi and Bengali script as Bengali: several languages share them. */
const SCRIPTS: readonly (readonly [RegExp, string])[] = [
  [/[\u0900-\u097f]/, "hi-IN"], [/[\u0980-\u09ff]/, "bn-IN"], [/[\u0a00-\u0a7f]/, "pa-IN"], [/[\u0a80-\u0aff]/, "gu-IN"], [/[\u0b00-\u0b7f]/, "od-IN"],
  [/[\u0b80-\u0bff]/, "ta-IN"], [/[\u0c00-\u0c7f]/, "te-IN"], [/[\u0c80-\u0cff]/, "kn-IN"], [/[\u0d00-\u0d7f]/, "ml-IN"],
];
export const spokenIn = (text: string): string => SCRIPTS.find(([script]) => script.test(text))?.[1] ?? "";

/** What Sarvam hears: Indian languages and English. */
const INDIAN: readonly (readonly [string, string])[] = [
  ["en-IN", "English"], ["hi-IN", "हिन्दी Hindi"], ["bn-IN", "বাংলা Bengali"], ["ta-IN", "தமிழ் Tamil"], ["te-IN", "తెలుగు Telugu"], ["mr-IN", "मराठी Marathi"],
  ["gu-IN", "ગુજરાતી Gujarati"], ["kn-IN", "ಕನ್ನಡ Kannada"], ["ml-IN", "മലയാളം Malayalam"], ["pa-IN", "ਪੰਜਾਬੀ Punjabi"], ["od-IN", "ଓଡ଼ିଆ Odia"],
  ["as-IN", "Assamese"], ["ur-IN", "اردو Urdu"], ["ne-IN", "Nepali"], ["kok-IN", "Konkani"], ["ks-IN", "Kashmiri"], ["sd-IN", "Sindhi"], ["sa-IN", "Sanskrit"],
  ["sat-IN", "Santali"], ["mni-IN", "Manipuri"], ["brx-IN", "Bodo"], ["mai-IN", "Maithili"], ["doi-IN", "Dogri"],
];
/** Offered with the models that are not Sarvam's. */
const WIDER: readonly (readonly [string, string])[] = [
  ["en", "English"], ["th", "ไทย Thai"], ["my", "မြန်မာ Burmese"], ["zh", "中文 Chinese"], ["ja", "日本語 Japanese"], ["ko", "한국어 Korean"], ["vi", "Vietnamese"],
  ["id", "Indonesian"], ["hi", "हिन्दी Hindi"], ["ta", "தமிழ் Tamil"], ["bn", "বাংলা Bengali"], ["es", "Spanish"], ["fr", "French"], ["ar", "العربية Arabic"],
];

/** Every language of both lists, once. */
const ALL = [...INDIAN, ...WIDER.filter(([id]) => !["en", "hi", "ta", "bn"].includes(id))];

/** The languages to offer for a model; "" (first) lets the model work it out. */
export const languagesFor = (model: string): readonly (readonly [string, string])[] => [["", "Detect automatically"],
  ...(model === ROUTER ? ALL : model.startsWith("sarvam") ? INDIAN : model.startsWith("muse") ? WIDER.filter(([id]) => id !== "my") : WIDER)];

const listeners = new Set<() => void>();
let kept: VoicePrefs | null = null;
function read(): VoicePrefs {
  if (kept) return kept;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<VoicePrefs> | null;
    kept = { model: typeof saved?.model === "string" ? offered(saved.model) : DEFAULT_VOICE.model, language: typeof saved?.language === "string" ? saved.language : "", autoSend: saved?.autoSend === true, readAloud: saved?.readAloud !== false,
      rate: typeof saved?.rate === "number" && saved.rate >= 0.5 && saved.rate <= 2 ? saved.rate : 1, voice: typeof saved?.voice === "string" ? saved.voice : "",
      speaker: typeof saved?.speaker === "string" ? saved.speaker : "", speakerVoice: typeof saved?.speakerVoice === "string" ? saved.speakerVoice : "", talkOver: saved?.talkOver !== false };
  } catch {
    kept = DEFAULT_VOICE;
  }
  return kept;
}
/** The choice as it is now, outside a component. */
export const voicePrefs = (): VoicePrefs => (typeof window === "undefined" ? DEFAULT_VOICE : read());
export function setVoicePrefs(next: VoicePrefs) {
  kept = next;
  try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: lasts for this visit */ }
  listeners.forEach((tell) => tell());
}
export const useVoicePrefs = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, read, () => DEFAULT_VOICE);

export async function voiceModels(kind: "transcribe" | "speech" = "transcribe"): Promise<VoiceModel[]> {
  const response = await fetch("/v1/models", { headers: await authorization() });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { data: VoiceModel[] }).data.filter((model) => model.kind === kind);
}

const base64 = (bytes: Uint8Array) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/** One stretch of text as sound, from a speech model, on the person's credit. */
export async function speech(input: string, model: string, voice: string): Promise<Blob> {
  const response = await fetch("/v1/audio/speech", {
    method: "POST",
    headers: { ...(await authorization()), "content-type": "application/json" },
    body: JSON.stringify({ model, input, ...(voice ? { voice } : {}) }),
  });
  if (!response.ok) throw await failure(response);
  return response.blob();
}

/** What a voice model is called when it is named to a person. */
export const providerName = (model: string) => model === ROUTER ? "Tara Router"
  : model.startsWith("sarvam") ? "Sarvam" : model.startsWith("gemini") ? "Gemini" : model.startsWith("muse") ? "Muse" : model.startsWith("polly") ? "Amazon" : model;

/** The language as the person knows it; "" reads as detected for them. */
export const languageName = (language: string) => [...INDIAN, ...WIDER].find(([id]) => id === language)?.[1] ?? "Auto language";

/** The words in one WAV clip, and the model that wrote them (the router chooses it). */
export async function transcribe(clip: Blob, prefs: VoicePrefs): Promise<{ text: string; model: string }> {
  const audio = base64(new Uint8Array(await clip.arrayBuffer()));
  const response = await fetch("/v1/audio/transcriptions", {
    method: "POST",
    headers: { ...(await authorization()), "content-type": "application/json" },
    body: JSON.stringify({ model: prefs.model, audio, diarize: false, ...(prefs.language ? { language: prefs.language } : {}) }),
  });
  if (!response.ok) throw await failure(response);
  const { text, model } = (await response.json()) as { text?: unknown; model?: unknown };
  return { text: typeof text === "string" ? text.trim() : "", model: typeof model === "string" ? model : prefs.model };
}
