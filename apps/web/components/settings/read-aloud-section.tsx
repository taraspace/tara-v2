"use client";

/** The sidebar's Settings → Read aloud: whether spoken messages get spoken replies, with which of this device's
 * voices and how fast. Kept in this browser. */
import { useEffect, useState } from "react";
import { AudioLines, Check, Monitor, Play, Sparkles, Square, Volume2 } from "lucide-react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@tara/ui/ui/button";
import { providerName, setVoicePrefs, useVoicePrefs, voiceModels, type VoiceModel } from "@/lib/voice/client";
import { read, stopReading, useReading } from "@/lib/voice/speak";

const SPEEDS = [[0.8, "Slow"], [1, "Normal"], [1.25, "Fast"], [1.5, "Faster"]] as const;
/** A line to hear a voice by, in its own language where one is known. */
const SAMPLES: Record<string, string> = {
  en: "Hello, I am Tara. This is how I will read my replies to you.", hi: "नमस्ते, मैं तारा हूँ। मैं आपको इसी तरह पढ़कर सुनाऊँगी।",
  th: "สวัสดี ฉันคือ Tara ฉันจะอ่านคำตอบให้คุณฟังแบบนี้", my: "မင်္ဂလာပါ။ အဖြေတွေကို ဒီလိုဖတ်ပြပါမယ်။",
  ta: "வணக்கம், நான் தாரா. உங்களுக்கு இப்படித்தான் படித்துக் காட்டுவேன்.",
};

const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card hover:border-accent/50"}`;

function useDeviceVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    // Some browsers have the list at once, others only say when it has arrived.
    const look = () => setVoices(window.speechSynthesis.getVoices());
    const soon = setTimeout(look, 0);
    window.speechSynthesis.addEventListener("voiceschanged", look);
    return () => { clearTimeout(soon); window.speechSynthesis.removeEventListener("voiceschanged", look); stopReading(); };
  }, []);
  return voices;
}

/** How a speaker is introduced; "" is the device itself. */
const looks = (id: string) => !id ? { note: "Its own voices. Free.", icon: Monitor, tile: "from-slate-500 to-slate-700" }
  : id.startsWith("sarvam") ? { note: "Indian languages and English, natural voices", icon: AudioLines, tile: "from-orange-500 to-rose-500" }
    : id.startsWith("gemini") ? { note: "Many languages, with Thai and Burmese", icon: Sparkles, tile: "from-blue-500 to-violet-500" }
      : { note: "English voices", icon: Volume2, tile: "from-amber-500 to-yellow-600" };

export function ReadAloudSection() {
  const prefs = useVoicePrefs();
  const voices = useDeviceVoices();
  const reading = useReading();
  const [find, setFind] = useState("");
  const [models, setModels] = useState<VoiceModel[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    voiceModels("speech").then((found) => { if (!stale) setModels(found); }, () => {});
    return () => { stale = true; };
  }, []);
  const speaker = prefs.speaker ?? "";
  const model = models.find((one) => one.id === speaker);
  const on = prefs.readAloud !== false;
  const rate = prefs.rate ?? 1;
  const needle = find.trim().toLowerCase();
  const shown = voices.filter((voice) => `${voice.name} ${voice.lang}`.toLowerCase().includes(needle));
  const hear = (voice?: SpeechSynthesisVoice) => read(SAMPLES[voice?.lang.slice(0, 2).toLowerCase() ?? "en"] ?? SAMPLES.en, voice?.name ?? "");
  // A provider's voice is heard by choosing it and asking it to say the line, which costs a little.
  const hearProvider = (voice: string) => {
    setProblem(null);
    setVoicePrefs({ ...prefs, speakerVoice: voice });
    setTimeout(() => read(SAMPLES.en, undefined, setProblem), 0);
  };

  return <section aria-label="Read aloud" className="space-y-5">
    <SectionHeading title="Read aloud" description="Speak a message and Tara answers out loud, with this device's own voices. It costs nothing." />
    <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
      <span className="min-w-0">
        <span className="block text-sm font-medium">Read replies to spoken messages</span>
        <span className="block text-xs text-muted-foreground">While the microphone is open. It stops listening as she speaks.</span>
      </span>
      <input type="checkbox" className="size-5 shrink-0 accent-[var(--accent)]" checked={on} onChange={(event) => setVoicePrefs({ ...prefs, readAloud: event.target.checked })} />
    </label>

    <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
      <span className="min-w-0">
        <span className="block text-sm font-medium">Stop her when I speak</span>
        <span className="block text-xs text-muted-foreground">The microphone stays on while she reads. With loud speakers she may hear herself; headphones help, or turn this off.</span>
      </span>
      <input type="checkbox" className="size-5 shrink-0 accent-[var(--accent)]" checked={prefs.talkOver !== false} onChange={(event) => setVoicePrefs({ ...prefs, talkOver: event.target.checked })} />
    </label>

    <div>
      <p className="mb-1.5 text-sm font-medium">Who reads</p>
      <div role="radiogroup" aria-label="Who reads" className="space-y-2">
        {["", ...models.map((one) => one.id)].map((id) => {
          const { note, icon: Icon, tile } = looks(id);
          const cost = models.find((one) => one.id === id)?.pricing?.input_usd;
          const picked = speaker === id;
          return <button key={id || "device"} type="button" role="radio" aria-checked={picked} onClick={() => { stopReading(); setProblem(null); setVoicePrefs({ ...prefs, speaker: id, speakerVoice: "" }); }}
            className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring ${picked ? "border-accent bg-accent/10 shadow-sm" : "border-border bg-card hover:border-accent/50"}`}>
            <span className={`grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${tile}`}><Icon className="size-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{id ? `${providerName(id)} · ${id}` : "This device"}</span>
              <span className="block truncate text-xs text-muted-foreground">{note}</span>
              {cost ? <span className="block text-xs text-muted-foreground">${cost} per million characters</span> : null}
            </span>
            <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${picked ? "border-accent bg-accent text-accent-foreground" : "border-border"}`}>{picked ? <Check className="size-3" aria-hidden="true" /> : null}</span>
          </button>;
        })}
      </div>
    </div>

    <div>
      <p className="mb-1.5 text-sm font-medium">Speed</p>
      <div role="radiogroup" aria-label="Speed" className="flex flex-wrap gap-1.5">
        {SPEEDS.map(([value, name]) => <button key={value} type="button" role="radio" aria-checked={rate === value} onClick={() => setVoicePrefs({ ...prefs, rate: value })} className={pill(rate === value)}>{name}</button>)}
      </div>
    </div>

    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {speaker ? <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Voice</p>
        {reading ? <Button type="button" size="xs" variant="outline" onClick={stopReading}><Square aria-hidden="true" />Stop</Button> : null}
      </div>
      <p className="text-xs text-muted-foreground">Pressing a voice says one line with it, on your credit.</p>
      <div role="radiogroup" aria-label="Voice" className="flex flex-wrap gap-1.5">
        {(model?.voices ?? []).map((voice, at) => {
          const picked = prefs.speakerVoice ? prefs.speakerVoice === voice : at === 0;
          return <button key={voice} type="button" role="radio" aria-checked={picked} onClick={() => hearProvider(voice)} className={`${pill(picked)} capitalize`}>{voice}</button>;
        })}
      </div>
    </div> : <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Voice</p>
        {reading ? <Button type="button" size="xs" variant="outline" onClick={stopReading}><Square aria-hidden="true" />Stop</Button> : null}
      </div>
      <p className="text-xs text-muted-foreground">A chosen voice is used for its own language. Other languages get the device&apos;s voice for them, where it has one.</p>
      {voices.length > 8 ? <input type="search" value={find} onChange={(event) => setFind(event.target.value)} aria-label="Find a voice" placeholder="Find a voice or language, e.g. hi, th, english" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /> : null}
      {!voices.length ? <p className="text-sm text-muted-foreground">This browser has not offered any voices.</p> : null}
      <ul className="space-y-1.5">
        {[undefined, ...shown].map((voice) => {
          const picked = (prefs.voice ?? "") === (voice?.name ?? "");
          return <li key={voice ? `${voice.name}:${voice.lang}` : "auto"} className={`flex items-center gap-2 rounded-xl border p-2 ${picked ? "border-accent bg-accent/10" : "border-border bg-card"}`}>
            <button type="button" aria-pressed={picked} onClick={() => setVoicePrefs({ ...prefs, voice: voice?.name ?? "" })} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${picked ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>{picked ? <Check className="size-4" aria-hidden="true" /> : <Volume2 className="size-4" aria-hidden="true" />}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{voice?.name ?? "Automatic"}</span>
                <span className="block truncate text-xs text-muted-foreground">{voice?.lang ?? "A voice to suit the language of the reply"}</span>
              </span>
            </button>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Hear ${voice?.name ?? "the automatic voice"}`} title="Hear it" onClick={() => hear(voice)}><Play aria-hidden="true" /></Button>
          </li>;
        })}
      </ul>
    </div>}
  </section>;
}
