"use client";

/** The sidebar's Settings → Voice: who writes down what is said, in which language, and a box to try it. Kept in this browser. */
import { useEffect, useState } from "react";
import { AudioLines, Check, Globe, Sparkles } from "lucide-react";

import { VoiceButton } from "@/components/chat/voice-button";
import { SectionHeading } from "@/components/settings/section-heading";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { languagesFor, setVoicePrefs, useVoicePrefs, voiceModels, type VoiceModel } from "@/lib/voice/client";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** How a voice model is introduced; one not listed here still shows, under its own name. */
const looks = (id: string) => id.startsWith("sarvam")
  ? { name: "Sarvam", note: "Indian languages and English", icon: AudioLines, tile: "from-orange-500 to-rose-500" }
  : id.startsWith("muse")
  ? { name: "Muse", note: "25 languages with Thai; no Burmese", icon: Globe, tile: "from-sky-500 to-blue-700" }
  : id.startsWith("gemini")
    ? { name: "Gemini", note: "Thai, Burmese, Chinese and many more", icon: Sparkles, tile: "from-blue-500 to-violet-500" }
    : { name: id, note: "Speech to text", icon: Globe, tile: "from-teal-500 to-emerald-600" };

export function VoiceSettings() {
  const prefs = useVoicePrefs();
  const signedIn = useWorkspaceStore((state) => state.viewer.status === "user");
  const [models, setModels] = useState<VoiceModel[]>();
  const [heard, setHeard] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let stale = false;
    voiceModels().then((found) => { if (!stale) setModels(found); }, () => { if (!stale) setModels([]); });
    return () => { stale = true; };
  }, [signedIn]);

  if (!signedIn) return null;
  const choose = (model: string) => {
    setHeard("");
    setProblem(null);
    setVoicePrefs({ ...prefs, model, language: languagesFor(model).some(([id]) => id === prefs.language) ? prefs.language : "" });
  };
  return <section aria-label="Voice" className="space-y-3">
    <SectionHeading title="Voice" description="Speak instead of typing: the microphone is in the message box." />
    {!models ? <div className="space-y-2">{[0, 1].map((at) => <Skeleton key={at} className="h-16 rounded-xl" />)}</div> : null}
    {models && !models.length ? <p className="text-sm text-muted-foreground">No voice model is set up on this server.</p> : null}
    <div role="radiogroup" aria-label="Who writes down what you say" className="space-y-2">
      {(models ?? []).map((model) => {
        const { name, note, icon: Icon, tile } = looks(model.id);
        const on = model.id === prefs.model;
        return <button key={model.id} type="button" role="radio" aria-checked={on} onClick={() => choose(model.id)}
          className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-accent bg-accent/10 shadow-sm" : "border-border bg-card hover:border-accent/50"}`}>
          <span className={`grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${tile}`}><Icon className="size-5" aria-hidden="true" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{note}</span>
            {model.pricing?.usd ? <span className="block text-xs text-muted-foreground">${model.pricing.usd} a clip</span> : null}
          </span>
          <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${on ? "border-accent bg-accent text-accent-foreground" : "border-border"}`}>{on ? <Check className="size-3" aria-hidden="true" /> : null}</span>
        </button>;
      })}
    </div>

    {models?.length ? <>
      <div>
        <p className="mb-1.5 text-xs text-muted-foreground">Language you speak</p>
        <div role="radiogroup" aria-label="Language you speak" className="flex flex-wrap gap-1.5">
          {languagesFor(prefs.model).map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={prefs.language === id} onClick={() => setVoicePrefs({ ...prefs, language: id })}
            className={`rounded-full border px-3 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${prefs.language === id ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card hover:border-accent/50"}`}>{id ? name : "Auto"}</button>)}
        </div>
      </div>

      <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Auto send</span>
          <span className="block text-xs text-muted-foreground">Sends what you said when you pause, without pressing anything. You don&apos;t get to check the words first.</span>
        </span>
        <input type="checkbox" className="size-5 shrink-0 accent-[var(--accent)]" checked={!!prefs.autoSend} onChange={(event) => setVoicePrefs({ ...prefs, autoSend: event.target.checked })} />
      </label>

      <div className="rounded-xl border border-dashed border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">Try it</p>
          <VoiceButton onProblem={setProblem} onWords={(words) => setHeard((now) => (now ? `${now} ${words}` : words))} />
        </div>
        <p className={`mt-2 min-h-10 text-sm leading-relaxed break-words ${heard ? "" : "text-muted-foreground"}`}>{heard || "Press the microphone and say something. What it hears appears here."}</p>
        {problem ? <p role="alert" className="mt-1 text-xs text-destructive">{problem}</p> : null}
      </div>
    </> : null}
  </section>;
}
