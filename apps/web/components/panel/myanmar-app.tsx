"use client";

/** Myanmar in Orbit: how to get somewhere in Yangon by bus, a stop's buses, a bus's stops, and a small library in
 * Burmese. All of it is the core's `myanmar` app, the same actions Tara uses. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpDown, BusFront, ChevronLeft, ChevronRight, CreditCard, Footprints, MessageSquare, Search, TriangleAlert } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { TextLoading } from "@/components/panel/space-loading";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { buses, coming, day, run, summary, TOPICS, type About, type Entries, type Journey, type Line, type Option, type Place, type Reading, type Stop, type Stops, type Topic } from "@/lib/myanmar/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type View = "route" | "stops" | "line" | "library";
const VIEWS = [["route", "Route"], ["stops", "Stops"], ["line", "Bus"], ["library", "Library"]] as const;
const EXAMPLES: readonly (readonly [string, string])[] = [["Hledan", "Sule"], ["မြေနီကုန်း", "ဗိုလ်ချုပ်ဈေး"], ["8 mile", "Yuzana Plaza"]];

/** What was typed, and the stop it was chosen to mean. */
type Field = { text: string; id?: string };
const asked = (field: Field) => field.id ?? field.text.trim();

/** One question at a time: a newer one replaces an older one that is still on its way. */
function useAsk<T>() {
  const [state, setState] = useState<{ busy: boolean; answer?: T; problem?: string }>({ busy: false });
  const turn = useRef(0);
  const ask = (action: string, args: Record<string, unknown>) => {
    const mine = ++turn.current;
    setState({ busy: true });
    run<T>(action, args).then(
      (answer) => { if (mine === turn.current) setState({ busy: false, answer }); },
      (failure) => { if (mine === turn.current) setState({ busy: false, problem: errorText(failure) }); },
    );
  };
  const clear = () => { turn.current++; setState({ busy: false }); };
  return { ...state, ask, clear };
}

export function MyanmarApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  if (viewer === "loading") return <div className="p-4"><TextLoading /></div>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">Sign in to look up Yangon buses.</p>;
  return <Myanmar bar={bar} onText={onText} />;
}

function Myanmar({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const [view, setView] = useState<View>("route");
  const [from, setFrom] = useState<Field>({ text: "" });
  const [to, setTo] = useState<Field>({ text: "" });
  const [place, setPlace] = useState("");
  const [number, setNumber] = useState("");
  const journey = useAsk<Journey>();
  const stops = useAsk<Stops>();
  const line = useAsk<Line>();
  const setScreen = usePanelStore((state) => state.setScreen);

  const go = (start: Field, end: Field) => {
    setFrom(start);
    setTo(end);
    if (asked(start) && asked(end)) journey.ask("route", { from: asked(start), to: asked(end), every_stop: true });
  };
  const openStop = (text: string, id?: string) => { setPlace(text); setView("stops"); stops.ask("stops", { place: id ?? text }); };
  const openLine = (bus: string, back = false) => { setNumber(bus); setView("line"); line.ask("line", { bus, back }); };
  /** A stop chosen as one end; the other is kept, and with both there the way is looked up. */
  const use = (end: "from" | "to", stop: Stop) => {
    setView("route");
    journey.clear();
    const field = { text: stop.name, id: stop.id };
    if (end === "from") go(field, to);
    else go(from, field);
  };

  // What is on screen goes with the next message, so "is there a faster way?" means this journey.
  const shown = view === "route" ? journey.answer : undefined;
  const label = shown?.options && shown.from && shown.to ? `${shown.from.name} → ${shown.to.name}` : null;
  const ends = label ? `from ${shown!.from!.id ?? from.text} to ${shown!.to!.id ?? to.text}`.replace(/[[\]"\r\n]+/g, " ") : null;
  useEffect(() => {
    if (!label || !ends) return;
    setScreen({ app: "myanmar", label, note: `[On my screen in Myanmar: Yangon buses ${ends}. Look them up with yangon_bus_route.]` });
    return () => setScreen(null);
  }, [label, ends, setScreen]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={[{ label: "Myanmar" }]} views={{ value: view, options: VIEWS, onChange: setView }}
      menu={[{ label: "Ask Tara", icon: MessageSquare, onSelect: () => onText(label ? "About this bus journey: " : "Which bus goes from ") }]} />
    <ScrollArea key={view} className="flex-1">
      <div className="mx-auto w-full max-w-xl space-y-4 p-4">
        {view === "route" ? <Route from={from} to={to} state={journey} onFrom={setFrom} onTo={setTo} onGo={go} onStop={openStop} onLine={openLine} />
          : view === "stops" ? <StopsView place={place} state={stops} onPlace={setPlace} onFind={openStop} onLine={openLine} onUse={use} />
          : view === "line" ? <LineView number={number} state={line} onNumber={setNumber} onFind={openLine} onStop={openStop} />
          : <LibraryView />}
      </div>
    </ScrollArea>
  </div>;
}

type Asking<T> = { busy: boolean; answer?: T; problem?: string };

/** Loading and failure look the same in every view. */
function Answer<T>({ state, label, children }: { state: Asking<T>; label: string; children: (answer: T) => ReactNode }) {
  if (state.busy) return <TextLoading label={label} />;
  if (state.problem) return <p role="alert" className="text-sm text-destructive">{state.problem}</p>;
  return state.answer ? children(state.answer) : null;
}

/** A stop's name as on the sign, and how it sounds for those who cannot read it. */
function StopName({ stop, strong = false }: { stop: { name: string; sounds_like?: string }; strong?: boolean }) {
  return <span className="min-w-0 break-words">
    <span lang="my" className={strong ? "font-medium" : undefined}>{stop.name}</span>
    {stop.sounds_like && stop.sounds_like !== stop.name ? <span className="ml-1.5 text-sm text-muted-foreground">{stop.sounds_like}</span> : null}
  </span>;
}

function Warning({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-2 text-sm text-muted-foreground"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>{children}</span></p>;
}

function Foot({ about }: { about: About }) {
  const updated = day(about.updated);
  return <p className="border-t border-border pt-3 text-sm text-muted-foreground">
    {updated ? <>Made by volunteers, last changed {updated}. It has no fares, times or live buses, and a route may have changed: ask at the stop. </> : <>{about.note} </>}
    Source: {about.source}.
  </p>;
}

/** Places to choose from. */
function Places({ places, onPick }: { places: Place[]; onPick: (place: Place) => void }) {
  return <ul className="divide-y divide-border rounded-lg border border-border bg-card">
    {places.map((place) => <li key={place.id}>
      <button type="button" onClick={() => onPick(place)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="min-w-0 flex-1"><StopName stop={place} strong /><span className="block text-muted-foreground">{[place.township, `${place.buses.length} ${place.buses.length === 1 ? "bus" : "buses"}`].filter(Boolean).join(" · ")}</span></span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>)}
  </ul>;
}

function Route({ from, to, state, onFrom, onTo, onGo, onStop, onLine }: {
  from: Field; to: Field; state: Asking<Journey>; onFrom: (field: Field) => void; onTo: (field: Field) => void;
  onGo: (from: Field, to: Field) => void; onStop: (text: string, id?: string) => void; onLine: (bus: string) => void;
}) {
  const submit = (event: FormEvent) => { event.preventDefault(); onGo(from, to); };
  return <>
    <form onSubmit={submit} className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <Input value={from.text} onChange={(event) => onFrom({ text: event.target.value })} maxLength={120} aria-label="From" placeholder="From: Hledan, လှည်းတန်း" className="h-10" />
          <Input value={to.text} onChange={(event) => onTo({ text: event.target.value })} maxLength={120} aria-label="To" placeholder="To: Sule, ဆူးလေ" className="h-10" />
        </div>
        <Button type="button" size="icon" variant="ghost" aria-label="Swap from and to" title="Swap from and to" onClick={() => onGo(to, from)}><ArrowUpDown aria-hidden="true" /></Button>
      </div>
      <Button type="submit" variant="accent" className="w-full" disabled={!asked(from) || !asked(to) || state.busy}><Search aria-hidden="true" />Find a bus</Button>
    </form>
    {!state.busy && !state.answer && !state.problem ? <div className="space-y-2">
      <p className="text-sm text-muted-foreground">City buses in Yangon (YBS). Type a stop in Burmese or English letters, or try one:</p>
      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map(([start, end]) => <Button key={start} type="button" size="sm" variant="outline" onClick={() => onGo({ text: start }, { text: end })}>{start} → {end}</Button>)}
      </div>
    </div> : null}
    <Answer state={state} label="Looking for a bus">{(journey) => <div className="space-y-4">
      {(["from", "to"] as const).map((end) => {
        const pick = (place: Place) => { const field = { text: place.name, id: place.id }; onGo(end === "from" ? field : from, end === "to" ? field : to); };
        const typed = end === "from" ? from.text : to.text;
        const choose = journey.choose?.[end];
        const missing = journey.not_found?.[end];
        if (choose) return <section key={end} className="space-y-2"><h3 className="text-sm font-medium">Which “{typed}” {end === "from" ? "do you start from" : "are you going to"}?</h3><Places places={choose} onPick={pick} /></section>;
        if (missing) return <section key={end} className="space-y-2">
          <h3 className="text-sm font-medium">No stop is called “{typed}”.</h3>
          <p className="text-sm text-muted-foreground">{missing.closest.length ? "The closest names:" : "Try a stop or street near it."}</p>
          {missing.closest.length ? <Places places={missing.closest} onPick={pick} /> : null}
        </section>;
        const known = journey[end];
        return known?.guessed_from && journey.options ? <p key={end} className="text-sm text-muted-foreground">“{typed}” was taken as <StopName stop={known} />.</p> : null;
      })}
      {journey.note ? <p className="text-sm">{journey.note}</p> : null}
      {journey.options?.map((option) => <Choice key={option.rides.map((ride) => `${ride.bus}${ride.get_on.id}`).join()} option={option} onStop={onStop} onLine={onLine} />)}
      {journey.options ? <Foot about={journey.about} /> : null}
    </div>}</Answer>
  </>;
}

/** One way to get there, step by step. */
function Choice({ option, onStop, onLine }: { option: Option; onStop: (text: string, id?: string) => void; onLine: (bus: string) => void }) {
  return <article className="space-y-3 rounded-lg border border-border bg-card p-3 text-sm">
    <h3 className="text-muted-foreground">{summary(option)}</h3>
    {option.rides.map((ride, at) => <div key={`${ride.bus}${at}`} className="space-y-2">
      <Walk metres={ride.walk_to_stop_m} to={at ? "the next stop" : "the stop"} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button type="button" size="sm" variant="secondary" aria-label={`Bus ${buses(ride)}: see its stops`} className="h-auto min-h-9 whitespace-normal" onClick={() => onLine(ride.bus)}><BusFront aria-hidden="true" />{buses(ride)}</Button>
        <span className="min-w-0 text-muted-foreground">towards <span lang="my">{ride.towards.name}</span></span>
        {ride.takes_card ? <span className="inline-flex items-center gap-1 text-muted-foreground"><CreditCard className="size-4" aria-hidden="true" />YPS card</span> : null}
      </div>
      <ol className="ml-2 border-l-2 border-accent">
        <Step label="Get on" stop={ride.get_on} onStop={onStop} />
        {ride.way && ride.way.length > 2 ? <li className="pl-4">
          <details className="group/between">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 shrink-0 transition-transform group-open/between:rotate-90 motion-reduce:transition-none" aria-hidden="true" />{ride.way.length - 2} {ride.way.length === 3 ? "stop" : "stops"} between</summary>
            <ol className="space-y-1.5 pb-2">{ride.way.slice(1, -1).map((stop, place) => <li key={`${stop.id}${place}`}><StopName stop={stop} /></li>)}</ol>
          </details>
        </li> : null}
        <Step label="Get off" stop={ride.get_off} onStop={onStop} />
      </ol>
      {ride.check ? <Warning>{ride.check}</Warning> : null}
    </div>)}
    <Walk metres={option.walk_at_end_m} to="where you are going" />
  </article>;
}

function Step({ label, stop, onStop }: { label: string; stop: Stop; onStop: (text: string, id?: string) => void }) {
  return <li className="relative pl-4">
    <span aria-hidden="true" className="absolute top-4 -left-[7px] size-3 rounded-full border-2 border-accent bg-card" />
    <button type="button" onClick={() => onStop(stop.name, stop.id)} className="min-h-10 w-full rounded-md py-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
      <span className="mr-1.5 text-muted-foreground">{label}</span><StopName stop={stop} strong />
    </button>
  </li>;
}

function Walk({ metres, to }: { metres: number; to: string }) {
  if (metres < 30) return null;
  return <p className="flex items-center gap-2 text-muted-foreground"><Footprints className="size-4 shrink-0" aria-hidden="true" />Walk about {Math.round(metres / 10) * 10} m to {to}</p>;
}

function StopsView({ place, state, onPlace, onFind, onLine, onUse }: {
  place: string; state: Asking<Stops>; onPlace: (text: string) => void; onFind: (text: string) => void; onLine: (bus: string) => void; onUse: (end: "from" | "to", stop: Stop) => void;
}) {
  return <>
    <SearchBox value={place} onChange={onPlace} onSearch={onFind} label="Stop" placeholder="A stop: Tamwe, တာမွေ" />
    {!state.busy && !state.answer && !state.problem ? <p className="text-sm text-muted-foreground">See which buses stop at a place, and where to buy or top up a YPS card near it.</p> : null}
    <Answer state={state} label="Looking for stops">{(found) => <div className="space-y-3">
      {!found.stops.length ? <p className="text-sm">No stop is called that.{found.closest?.length ? " The closest names:" : " Try a stop or street near it."}</p> : null}
      {(found.stops.length ? found.stops : found.closest ?? []).map((stop) => <article key={stop.id} className="space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
        <h3><StopName stop={stop} strong /><span className="block text-muted-foreground">{stop.township}</span></h3>
        <div className="flex flex-wrap gap-1.5">{stop.buses.map((bus) => <Button key={bus} type="button" size="xs" variant="secondary" aria-label={`Bus ${bus}: see its stops`} className="min-w-10 text-sm tabular-nums" onClick={() => onLine(bus)}>{bus}</Button>)}</div>
        {stop.card_shops?.length ? <p className="flex items-start gap-2 text-muted-foreground"><CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>YPS card: {stop.card_shops.map((shop) => `${shop.name} (${shop.away_m} m)`).join(", ")}</span></p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => onUse("from", stop)}>From here</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onUse("to", stop)}>To here</Button>
        </div>
      </article>)}
      {found.more ? <p className="text-sm text-muted-foreground">There are more: type more of the name, or add the township after a comma.</p> : null}
      <Foot about={found.about} />
    </div>}</Answer>
  </>;
}

function LineView({ number, state, onNumber, onFind, onStop }: {
  number: string; state: Asking<Line>; onNumber: (text: string) => void; onFind: (bus: string, back?: boolean) => void; onStop: (text: string, id?: string) => void;
}) {
  return <>
    <SearchBox value={number} onChange={onNumber} onSearch={(text) => onFind(text)} label="Bus number" placeholder="A bus number: 36" maxLength={12} />
    {!state.busy && !state.answer && !state.problem ? <p className="text-sm text-muted-foreground">See every stop of a bus, in order.</p> : null}
    <Answer state={state} label="Looking up the bus">{(line) => <div className="space-y-3 text-sm">
      <h3 className="text-base font-medium">Bus {line.bus}<span className="ml-2 text-sm font-normal text-muted-foreground">{line.stops.length} {line.stops.length === 1 ? "stop" : "stops"} · about {Math.round(line.km)} km{line.takes_card ? " · YPS card" : ""}</span></h3>
      {line.ways.length > 1 ? <div role="group" aria-label="Which way" className="flex flex-col gap-1.5">
        {line.ways.map((way) => {
          const here = way.bus === line.bus && way.back === line.back;
          return <Button key={`${way.bus}${way.back}`} type="button" size="sm" variant={here ? "secondary" : "outline"} aria-pressed={here} className="h-auto min-h-10 justify-start py-1.5 text-left whitespace-normal" onClick={() => onFind(way.bus, way.back)}>
            <span className="min-w-0"><span className="mr-1.5 text-muted-foreground">{way.bus}</span><span lang="my">{way.from?.name} → {way.to?.name}</span></span>
          </Button>;
        })}
      </div> : null}
      {line.note ? <Warning>{line.note}</Warning> : null}
      <ol className="ml-2 border-l-2 border-accent">
        {line.stops.map((stop, at) => <li key={`${stop.id}${at}`} className="relative pl-4">
          {stop.check ? <div className="py-1"><Warning>{stop.check}</Warning></div> : null}
          <button type="button" onClick={() => onStop(stop.name, stop.id)} className="min-h-10 w-full rounded-md py-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><StopName stop={stop} /></button>
        </li>)}
      </ol>
      <Foot about={line.about} />
    </div>}</Answer>
  </>;
}

function SearchBox({ value, onChange, onSearch, label, placeholder, maxLength = 100, optional = false }: {
  value: string; onChange: (text: string) => void; onSearch: (text: string) => void; label: string; placeholder: string; maxLength?: number; optional?: boolean;
}) {
  return <form role="search" className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (optional || value.trim()) onSearch(value.trim()); }}>
    <Input value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} placeholder={placeholder} maxLength={maxLength} className="h-10" />
    <Button type="submit" size="icon" variant="outline" aria-label="Search"><Search aria-hidden="true" /></Button>
  </form>;
}

function LibraryView() {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [query, setQuery] = useState("");
  // The words the list was made with: what is typed since does not change the next page.
  const [searched, setSearched] = useState({ query: "", offset: 0 });
  const list = useAsk<Entries>();
  const reading = useAsk<Reading>();
  const [open, setOpen] = useState<string | null>(null);

  const search = (next: Topic, words: string, offset = 0) => {
    setTopic(next);
    setOpen(null);
    setSearched({ query: words, offset });
    // Without words, the holidays of this year.
    const query = next === "holidays" && !words ? String(new Date().getFullYear()) : words;
    list.ask("library", { topic: next, query, offset });
  };
  const read = (id: string, part = 1) => { setOpen(id); reading.ask("library", { topic, id, part }); };

  if (open) return <>
    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(null)}><ChevronLeft aria-hidden="true" />Back to the list</Button>
    <Answer state={reading} label="Opening">{(entry) => <article className="space-y-3">
      <h3 lang="my" className="text-lg leading-relaxed font-medium">{entry.title}</h3>
      {entry.by ? <p className="text-sm text-muted-foreground">{entry.by}</p> : null}
      <p lang="my" className="text-[0.95rem] leading-7 break-words whitespace-pre-line">{entry.text}</p>
      {entry.parts > 1 ? <div className="flex items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={entry.part <= 1} onClick={() => read(entry.id, entry.part - 1)}><ChevronLeft aria-hidden="true" />Back</Button>
        <span className="text-sm text-muted-foreground tabular-nums">{entry.part} of {entry.parts}</span>
        <Button type="button" size="sm" variant="ghost" disabled={entry.part >= entry.parts} onClick={() => read(entry.id, entry.part + 1)}>Next<ChevronRight aria-hidden="true" /></Button>
      </div> : null}
      <Foot about={entry.about} />
    </article>}</Answer>
  </>;

  const inline = topic === "proverbs" || topic === "holidays";
  return <>
    <div role="group" aria-label="What to look in" className="flex flex-wrap gap-1.5">
      {TOPICS.map(([id, label]) => <Button key={id} type="button" size="sm" variant={topic === id ? "secondary" : "outline"} aria-pressed={topic === id} onClick={() => { setQuery(""); search(id, ""); }}>{label}</Button>)}
    </div>
    {topic ? <SearchBox value={query} onChange={setQuery} onSearch={(words) => search(topic, words)} optional label="Search" placeholder={topic === "holidays" ? "A year or month: 2027-04" : "Burmese words, e.g. ကျား"} />
      : <p className="text-sm text-muted-foreground">Proverbs, recipes, farming guides, festivals, prayers and holidays, in Burmese.</p>}
    <Answer state={list} label="Looking">{(found) => {
      const entries = topic === "holidays" && !searched.query ? coming(found.entries, new Date().toLocaleDateString("en-CA")) : found.entries;
      return <div className="space-y-3">
        {!entries.length ? <p className="text-sm">Nothing was found. Try another word.</p> : <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {entries.map((entry, at) => <li key={`${entry.id}${at}`}>
            {inline ? <div className="px-3 py-2.5 text-sm">
              {topic === "holidays" ? <span className="block text-muted-foreground">{day(entry.id)}</span> : null}
              <span lang={topic === "holidays" ? "en" : "my"} className="font-medium">{entry.title}</span>
              <span lang="my" className="mt-1 block leading-relaxed text-muted-foreground">{entry.text}</span>
            </div> : <button type="button" onClick={() => read(entry.id)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              <span lang="my" className="min-w-0 flex-1 leading-relaxed break-words">{entry.title}</span><ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>}
          </li>)}
        </ul>}
        {topic && (searched.offset > 0 || found.more) ? <div className="flex items-center justify-between gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={!searched.offset} onClick={() => search(topic, searched.query, Math.max(0, searched.offset - 20))}><ChevronLeft aria-hidden="true" />Back</Button>
          <span className="text-sm text-muted-foreground tabular-nums">{searched.offset + 1} to {searched.offset + found.entries.length} of {found.total}</span>
          <Button type="button" size="sm" variant="ghost" disabled={!found.more} onClick={() => search(topic, searched.query, searched.offset + 20)}>Next<ChevronRight aria-hidden="true" /></Button>
        </div> : null}
        <Foot about={found.about} />
      </div>;
    }}</Answer>
  </>;
}
