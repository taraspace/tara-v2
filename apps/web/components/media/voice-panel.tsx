"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Languages, Pause, Play, Sparkles, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { clock } from "@/lib/media/edit";
import { letGo } from "@/lib/media/keep-playing";
import { cents, MOST_WORDS, opening, priceOf, sayFor, tongue, type Script, type Voice } from "@/lib/media/narrate";
import { appsClient as apps } from "@/lib/orbit/apps-client";
import { languagesFor, providerName, speech, voiceModels, type VoiceModel } from "@/lib/voice/client";
import { cannot, runs } from "@/lib/voice/speak";

type Props = {
  space: string;
  /** The words, their language and the voice: the editor keeps them while this is closed. */
  script: Script;
  onScript: (change: (now: Script) => Script) => void;
  /** No room for another sound. */
  full: boolean;
  /** The voice is a file in the Space now. */
  onSpoken: (voice: Voice, captions: boolean) => Promise<void>;
  /** She starts to speak here: the video stops. */
  onListen: () => void;
  onClose: () => void;
};

/** Words for Tara to say in the video: written here or by her, heard first, then added with their captions. */
export function VoicePanel({ space, script, onScript, full, onSpoken, onListen, onClose }: Props) {
  const { text, language, written, picked } = script;
  const set = (part: Partial<Script>) => onScript((now) => ({ ...now, ...part }));
  const [about, setAbout] = useState<string | null>(null);
  const [models, setModels] = useState<VoiceModel[] | null>(null);
  const [captions, setCaptions] = useState(true);
  const [busy, setBusy] = useState<"write" | "translate" | "listen" | "add" | null>(null);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const address = useRef<string | null>(null);
  /** The sample heard last, so hearing it again is not paid again. */
  const sample = useRef("");
  const once = useRef({ of: "", key: "" });

  const lead = useEffectEvent((first: string) => onScript((now) => (now.picked ? now : { ...now, picked: first })));
  useEffect(() => {
    let gone = false;
    voiceModels("speech").then((found) => {
      if (gone) return;
      // The one that speaks the most languages leads.
      const list = found.filter((one) => one.voices?.length).sort((a, b) => Number(b.id.startsWith("gemini")) - Number(a.id.startsWith("gemini")));
      setModels(list);
      if (list[0]) lead(`${list[0].id}/${list[0].voices![0]}`);
    }, (failure) => { if (!gone) { setModels([]); setProblem(errorText(failure)); } });
    const player = new Audio();
    const tell = () => setPlaying(!player.paused);
    for (const name of ["play", "pause", "ended"]) player.addEventListener(name, tell);
    audio.current = player;
    return () => { gone = true; letGo(player); if (address.current) URL.revokeObjectURL(address.current); };
  }, []);

  const [modelId, voice = ""] = picked.split("/");
  const model = models?.find((one) => one.id === modelId);
  const words = text.trim();
  const cost = priceOf([...words].length, model);
  const cant = words ? cannot(modelId, runs(words)).replace(/ Choose Gemini.*$/, " Choose another voice.") : "";
  const languages = languagesFor(modelId);
  // Its script tells some languages; for the rest, what Tara last wrote it in.
  const other = !!words && !!language && written !== language && !runs(words).some((run) => run.lang && run.lang === language.replace(/^od\b/, "or").split("-")[0]);
  const ready = !!words && !!model && !cant && !busy;

  const during = async (what: NonNullable<typeof busy>, run: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try { await run(); } catch (failure) { setProblem(errorText(failure)); }
    setBusy(null);
  };
  const write = () => during("write", async () => {
    const { result } = await apps.run("video", "write_words", { about: about!.trim(), ...(language ? { language: tongue(language) } : {}) }, { yes: true });
    set({ text: (result as { text: string }).text, written: language });
    setAbout(null);
  });
  const translate = () => during("translate", async () => {
    const { result } = await apps.run("video", "write_words", { text: words, language: tongue(language) }, { yes: true });
    set({ text: (result as { text: string }).text, written: language });
  });
  const listen = () => {
    const player = audio.current;
    if (!player) return;
    if (playing) { player.pause(); return; }
    const said = opening(words);
    void during("listen", async () => {
      const of = `${picked}/${said}`;
      if (sample.current !== of) {
        const made = await speech(said, modelId, voice);
        if (address.current) URL.revokeObjectURL(address.current);
        address.current = URL.createObjectURL(made);
        player.src = address.current;
        sample.current = of;
      }
      player.currentTime = 0;
      onListen();
      await player.play();
    });
  };
  const add = () => during("add", async () => {
    audio.current?.pause();
    const args = { text: words, model: modelId, voice, space };
    const of = JSON.stringify(args);
    // The same words again after a lost answer are not paid for twice.
    if (once.current.of !== of) once.current = { of, key: crypto.randomUUID() };
    const { result } = await apps.run("video", "narrate", args, { yes: true, key: once.current.key });
    once.current = { of: "", key: "" };
    await onSpoken(result as Voice, captions);
  });

  return <aside aria-label="Tara's voice" className="absolute inset-0 z-20 flex flex-col bg-background @3xl:static @3xl:w-72 @3xl:shrink-0 @3xl:bg-transparent"
    onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <div className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-3">
      <h2 className="flex-1 text-sm font-medium">Tara&apos;s voice</h2>
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Close Tara's voice" title="Close" onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-2 px-3 pt-0.5 pb-1">
        <div className="space-y-1.5">
          <label htmlFor="tara-says" className="sr-only">What Tara says</label>
          <Textarea id="tara-says" value={text} maxLength={MOST_WORDS} rows={3} placeholder="What should Tara say?" disabled={busy === "write" || busy === "translate" || busy === "add"} onChange={(event) => set({ text: event.target.value, ...(event.target.value.trim() ? {} : { written: "" }) })} className="field-sizing-fixed h-20 resize-none text-sm" />
          {about === null
            ? <div className="flex flex-wrap items-center gap-0.5">
              <Button type="button" variant="ghost" size="xs" disabled={!!busy} onClick={() => setAbout("")}><Sparkles aria-hidden="true" />Write it for me</Button>
              {other ? <Button type="button" size="xs" variant="ghost" disabled={!!busy} title={`Put the words into ${tongue(language)}`} onClick={() => void translate()}><Languages aria-hidden="true" />{busy === "translate" ? "Wait…" : "Translate"}</Button> : null}
              <Button type="button" size="xs" variant="ghost" disabled={!ready && !playing} title="Hear the first sentence" onClick={listen}>{playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{busy === "listen" ? "Wait…" : playing ? "Stop" : "Listen"}</Button>
            </div>
            : <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (about.trim() && !busy) void write(); }}>
              <Input autoFocus aria-label="What it is about" value={about} maxLength={1000} placeholder="What is it about?" autoComplete="off" disabled={busy === "write"} onChange={(event) => setAbout(event.target.value)} className="h-9 min-w-0 flex-1" />
              <Button type="submit" size="sm" variant="outline" disabled={!about.trim() || !!busy}>{busy === "write" ? "Writing…" : "Write"}</Button>
            </form>}
        </div>
        <div className="flex items-center gap-1.5">
          <label htmlFor="tara-language" className="sr-only">Language</label>
          <select id="tara-language" value={language} disabled={!!busy} onChange={(event) => set({ language: event.target.value })} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            {languages.map(([id, name]) => <option key={id} value={id}>{id ? name : "Any language"}</option>)}
          </select>
          <label htmlFor="tara-voice" className="sr-only">Voice</label>
          <select id="tara-voice" value={picked} disabled={!models || !!busy} onChange={(event) => { audio.current?.pause(); const next = event.target.value; set({ picked: next, language: languagesFor(next).some(([id]) => id === language) ? language : "" }); }} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            {(models ?? []).map((one) => <optgroup key={one.id} label={`${providerName(one.id)} (${one.id})`}>{one.voices!.map((name) => <option key={name} value={`${one.id}/${name}`}>{name.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase())}</option>)}</optgroup>)}
          </select>
        </div>
        {models?.length === 0 ? <p className="text-sm text-muted-foreground">No voice is set up here yet.</p> : null}
        <label className="flex min-h-10 items-center justify-between gap-3 text-sm">Show the words as captions
          <input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} className="size-5 shrink-0 accent-[var(--accent)]" />
        </label>
      </div>
    </ScrollArea>
    {/* Always in sight, however low the window: what it costs is read before it is pressed. */}
    <div className="shrink-0 space-y-1.5 px-3 pt-1 pb-2">
      {cant || problem ? <p role="alert" className="text-sm text-destructive">{cant || problem}</p> : null}
      {full ? <p role="alert" className="text-sm text-destructive">There is no room for another sound. Delete one first.</p> : null}
      <Button type="button" variant="accent" className="w-full" disabled={!ready || full} onClick={() => void add()}>{busy === "add" ? "Speaking…" : "Add to the video"}</Button>
      <p aria-live="polite" className="text-center text-xs text-muted-foreground tabular-nums">{words ? `About ${clock(Math.max(1, sayFor(words)))} long${cost === null ? "" : ` · ${cents(cost)} of your credit`}` : "You see what it costs before you add it."}</p>
    </div>
  </aside>;
}
