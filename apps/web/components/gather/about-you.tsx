"use client";

import { LoaderCircle } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { gatherClient, MAX_LANGUAGES, type Profile } from "@/lib/gather/client";
import { cellKey, cellsFromSlots, DAY_PARTS, describeCells, slotsFromCells, type Cell } from "@/lib/gather/week-grid";

import { LiveDot, Section } from "./gather-parts";

const SOCIAL_LIMITS = { text: 300, perWeek: 3 } as const;
type TextKey = "workingOn" | "canHelp" | "lookingFor";
const IDEAS: Record<TextKey | "languages", string[]> = {
  workingOn: ["a clothing brand", "a farm co-op", "a mobile game", "my research", "a small shop"],
  canHelp: ["product photos", "pattern making", "selling online", "writing in English", "coding"],
  lookingFor: ["a co-founder", "a fabric supplier", "buyers", "a mentor", "people in Bangkok"],
  languages: ["Burmese", "English", "Thai", "Chinese"],
};
const GROUPS = [["any", "one-to-one or in a small group"], ["pair", "one-to-one"], ["group", "in a small group"]] as const;
const TIMES = ["once", "twice", "three times"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const blank = "mx-1 inline-block min-w-0 max-w-full border-b-2 border-dashed border-accent/60 bg-transparent px-0.5 font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground focus:border-solid focus:border-accent aria-invalid:border-destructive";
const token = "mx-1 inline rounded-md px-1 font-medium text-foreground underline decoration-accent decoration-2 underline-offset-[6px] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

const noopSubscribe = () => () => {};
/** Up to three languages from the browser, as English names: "Burmese, English". */
function browserLanguages(): string {
  try {
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    return [...new Set(navigator.languages.map((code) => names.of(code.split("-")[0]) ?? ""))].filter(Boolean).slice(0, 3).join(", ");
  } catch { return ""; }
}

/** What Tara matches on, written as one sentence with blanks. Taps and short words, no form. */
export function AboutYou({ initial, onSaved }: { initial: Profile; onSaved?: (profile: Profile) => void }) {
  const [profile, setProfile] = useState(initial);
  const [text, setText] = useState({ workingOn: initial.workingOn, canHelp: initial.canHelp, lookingFor: initial.lookingFor });
  const [languages, setLanguages] = useState<string | null>(initial.languages.length ? initial.languages.join(", ") : null);
  const [group, setGroup] = useState(initial.groupPreference);
  const [perWeek, setPerWeek] = useState(initial.perWeek);
  const [cells, setCells] = useState<Set<Cell> | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [focus, setFocus] = useState<TextKey | "languages" | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Read after hydration so server and client agree.
  const browserZone = useSyncExternalStore(noopSubscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", () => "UTC");
  const browserLangs = useSyncExternalStore(noopSubscribe, browserLanguages, () => "");
  const fresh = profile.timezone === "UTC" && profile.availability.length === 0;
  const zone = fresh ? browserZone : profile.timezone;
  const languageText = languages ?? browserLangs;
  const shownCells = cells ?? cellsFromSlots(profile.availability);
  const touch = () => { setDirty(true); setErrors({}); };

  const setField = (key: TextKey, value: string) => { touch(); setText((current) => ({ ...current, [key]: value })); };
  const addIdea = (key: TextKey | "languages", idea: string) => {
    if (key === "languages") { const list = languageText.split(",").map((item) => item.trim()).filter(Boolean); if (!list.includes(idea)) { touch(); setLanguages([...list, idea].join(", ")); } return; }
    const current = text[key].trim();
    setField(key, current ? `${current}, ${idea}` : idea);
  };
  const toggleCell = (cell: Cell) => { touch(); const next = new Set(shownCells); if (next.has(cell)) next.delete(cell); else next.add(cell); setCells(next); };

  async function save(optedIn: boolean) {
    const input = {
      ...text, optedIn, timezone: zone, groupPreference: group, perWeek,
      languages: languageText.split(",").map((item) => item.trim()).filter(Boolean).slice(0, MAX_LANGUAGES),
      availability: cells ? slotsFromCells(cells) : profile.availability,
    };
    const problems: Record<string, string> = {};
    if (optedIn && (!input.lookingFor.trim() || !input.canHelp.trim())) problems.text = "Say what you can help with and who you want to meet.";
    if (optedIn && !input.languages.length) problems.languages = "Add a language.";
    if (optedIn && !input.availability.length) problems.availability = "Pick some times.";
    if (Object.keys(problems).length) {
      setErrors(problems);
      if (problems.availability) setGridOpen(true);
      return;
    }
    setErrors({}); setSaving(true);
    try {
      const saved = (await gatherClient.saveProfile(input)).profile;
      setProfile(saved); setLanguages(saved.languages.join(", ")); setCells(null); setDirty(false); setGridOpen(false); onSaved?.(saved);
    } catch (cause) {
      setErrors({ form: errorText(cause) });
    } finally { setSaving(false); }
  }

  const field = (key: TextKey, label: string, placeholder: string) => <input
    aria-label={label} aria-invalid={Boolean(errors[key])} className={blank} size={Math.max(placeholder.length, text[key].length)} maxLength={SOCIAL_LIMITS.text}
    placeholder={placeholder} value={text[key]} onChange={(event) => setField(key, event.target.value)} onFocus={() => setFocus(key)} />;

  const when = describeCells(shownCells);
  const groupLabel = GROUPS.find(([value]) => value === group)?.[1] ?? GROUPS[0][1];
  const messages = Object.values(errors).filter(Boolean);

  return <Section
    id="get-matched"
    title="Get matched"
    hint="Finish the sentence and Tara looks for people who fit, then suggests a 30-minute call at a time you're all free. Nothing happens unless everyone says yes."
  >
    <div className="space-y-5">
      <p className="text-xl leading-[2.4] text-muted-foreground sm:text-2xl sm:leading-[2.3]">
        <span className="text-foreground">I&apos;m working on</span>{field("workingOn", "What you are working on", "something")}
        <span className="text-foreground">. I can help with</span>{field("canHelp", "What you can help with", "what you're good at")}
        <span className="text-foreground">, and I&apos;d love to meet</span>{field("lookingFor", "Who you want to meet", "who you're looking for")}
        <span className="text-foreground">. I speak</span>
        <input aria-label="Languages, separated by commas" aria-invalid={Boolean(errors.languages)} className={blank} size={Math.max(10, languageText.length)} placeholder="a language" value={languageText} onChange={(event) => { touch(); setLanguages(event.target.value); }} onFocus={() => setFocus("languages")} />
        <span className="text-foreground">, I&apos;m free</span>
        <button type="button" aria-expanded={gridOpen} className={`${token} ${errors.availability ? "decoration-destructive" : ""}`} onClick={() => setGridOpen((open) => !open)}>{when || "pick some times"}</button>
        <span className="text-foreground">, and I&apos;d like to meet</span>
        <button type="button" className={token} aria-label={`Group size: ${groupLabel}. Tap to change.`} onClick={() => { touch(); setGroup(GROUPS[(GROUPS.findIndex(([value]) => value === group) + 1) % GROUPS.length][0]); }}>{groupLabel}</button>
        <button type="button" className={token} aria-label={`At most ${TIMES[perWeek - 1]} a week. Tap to change.`} onClick={() => { touch(); setPerWeek((perWeek % SOCIAL_LIMITS.perWeek) + 1); }}>{TIMES[perWeek - 1]}</button>
        <span className="text-foreground">a week.</span>
      </p>

      {focus && !gridOpen ? <div className="flex flex-wrap items-center gap-1.5" aria-label="Ideas">
        <span className="mr-1 text-sm text-muted-foreground">Try</span>
        {IDEAS[focus].map((idea) => <button key={idea} type="button" className="h-8 rounded-full border border-border px-3 text-sm text-muted-foreground hover:border-foreground/40 hover:text-foreground" onMouseDown={(event) => event.preventDefault()} onClick={() => addIdea(focus, idea)}>{idea}</button>)}
      </div> : null}

      {gridOpen ? <div className="space-y-2">
        <div role="group" aria-label="When you are free each week" className="grid max-w-xl grid-cols-[5.5rem_repeat(7,minmax(0,1fr))] gap-1">
          <span />
          {WEEK.map((day) => <span key={day} className="pb-1 text-center text-xs font-medium text-muted-foreground">{DAY_NAMES[day]}</span>)}
          {DAY_PARTS.map((part) => <PartRow key={part.key} part={part} cells={shownCells} onToggle={toggleCell} />)}
        </div>
        <p className="text-xs text-muted-foreground">Tap the times you&apos;re usually free. Morning is 8–12, afternoon 12–5, evening 5–9, in {zone}.</p>
      </div> : null}

      {messages.length ? <ul role="alert" className="space-y-0.5 text-sm text-destructive">{messages.map((message) => <li key={message}>{message}</li>)}</ul> : null}

      <div className="flex flex-wrap items-center gap-3">
        {profile.optedIn ? <>
          <LiveDot label="Tara is looking for people for you" />
          {dirty ? <Button variant="accent" disabled={saving} onClick={() => void save(true)}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : null}Save changes</Button> : null}
          <Button variant="ghost" disabled={saving} onClick={() => void save(false)}>Pause matching</Button>
        </> : <>
          <Button variant="accent" size="lg" disabled={saving} onClick={() => void save(true)}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : null}Find me people</Button>
          <span className="text-xs text-muted-foreground">Before a call is on, people see only your first name and this sentence.</span>
        </>}
      </div>
    </div>
  </Section>;
}

function PartRow({ part, cells, onToggle }: { part: (typeof DAY_PARTS)[number]; cells: ReadonlySet<Cell>; onToggle: (cell: Cell) => void }) {
  return <>
    <span className="self-center text-sm text-muted-foreground">{part.label}</span>
    {WEEK.map((day) => {
      const cell = cellKey(day, part.key);
      const on = cells.has(cell);
      return <button key={cell} type="button" aria-pressed={on} aria-label={`${DAY_NAMES[day]} ${part.key}`} className={`h-10 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-ring ${on ? "bg-accent" : "bg-muted hover:bg-foreground/10"}`} onClick={() => onToggle(cell)} />;
    })}
  </>;
}
