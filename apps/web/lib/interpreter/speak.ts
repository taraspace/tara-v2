"use client";
/**
 * Reading translations aloud with the voices the browser already has (no server, no credit). Gemini speech for languages
 * the device has no voice for (Burmese often) is not built: `hasVoice` says so and the screen shows it.
 */
import type { Indian, Pair, Piece } from "./client";

type Lang = "th" | "en" | "my" | Indian;
const TAG: Record<Lang, string> = { th: "th-TH", en: "en-US", my: "my-MM", hi: "hi-IN", bn: "bn-IN", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN", kn: "kn-IN", ml: "ml-IN", pa: "pa-IN", od: "or-IN" };

/** The language a piece was translated into, from the project's pair and the language heard. */
export function target(pair: Pair, heard: Piece["language"]): Lang | null {
  if (heard === "none" || pair === "my") return null;
  const [a, b] = pair.split("-") as [Lang, Lang];
  return heard === a ? b : heard === b ? a : null;
}

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

function voiceFor(lang: Lang) {
  const voices = synth()?.getVoices() ?? [];
  return voices.find((voice) => voice.lang.toLowerCase() === TAG[lang].toLowerCase())
    ?? voices.find((voice) => voice.lang.toLowerCase().startsWith(TAG[lang].slice(0, 2)));
}

/** Whether this device can say that language (voices may load a moment after the page does). */
export const hasVoice = (lang: Lang) => voiceFor(lang) != null;

export function stop() { synth()?.cancel(); }

/** Says `text` and resolves when it ends (or at once if there is no voice). */
export function say(text: string, lang: Lang, fast = false): Promise<boolean> {
  const engine = synth();
  const voice = voiceFor(lang);
  if (!engine || !voice || !text.trim()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = fast ? 1.25 : 1;
    utterance.onend = () => resolve(true);
    utterance.onerror = () => resolve(false);
    engine.speak(utterance);
  });
}

/** What to read for a piece: the translation of each turn, in order. */
export function lines(piece: Piece): string {
  const turns = piece.turns.length > 1 ? piece.turns.map((turn) => turn.translation) : [piece.translation];
  return turns.filter(Boolean).join(". ");
}
