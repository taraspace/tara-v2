"use client";

/** The Tipiṭaka in Orbit: shelves down to a book's sections, a plain reading page, and search. All of it is the core's
 * `tipitaka` app, the same actions Tara uses. */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Folder, Library, MessageSquare, Search, X } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { TextLoading } from "@/components/panel/space-loading";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const SCRIPTS = [["romn", "Roman"], ["mymr", "မြန်မာ"], ["thai", "ไทย"]] as const;
type Script = (typeof SCRIPTS)[number][0];
const LANG: Record<Script, string> = { romn: "pi-Latn", mymr: "pi-Mymr", thai: "pi-Thai" };
const SCRIPT_KEY = "tara:v2:tipitaka-script";
const SEEN_KEY = "tara:v2:tipitaka-read";

/** The pages last read in this browser, newest first. */
function recent(): Seen[] {
  try {
    const kept = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]") as Seen[];
    return Array.isArray(kept) ? kept.filter((seen) => Number.isInteger(seen.section) && typeof seen.title === "string") : [];
  } catch {
    return [];
  }
}

type Step = { id: number; title: string };
type Shelf = { path: Step[]; entries: (Step & { folder: boolean })[]; meaning: boolean; credit: string };
/** How the box searches: the Pali words themselves, or what is meant, in any language. */
type Mode = "words" | "meaning";
type Para = { id: number; kind: string; n: string | null; text: string };
type Reading = { section: number; path: Step[]; paragraphs: Para[]; page: number; pages: number; previous: number | null; next: number | null; credit: string };
type Hit = { paragraph: number; through: number; section: number; n: string | null; path: string; snippet: string };
type Found = { hits: Hit[]; more: boolean };

/** Where the person wants to be. */
type Place = { shelf: number | null } | { section: number; page: number; paragraph?: number; through?: number };
/** A page read before, to go back to. */
type Seen = { section: number; page: number; title: string; under: string };
/** What is on screen: it stays until the next one has arrived, so nothing blinks in between. */
type Loaded = { place: Place; script: Script } & ({ shelf: Shelf; reading?: undefined } | { reading: Reading; shelf?: undefined });
/** A page number past any section's end: the core answers with the last page. */
const LAST = 1_000_000;

const argsFor = (place: Place, script: Script): [string, Record<string, unknown>] => "shelf" in place
  ? ["books", { script, ...(place.shelf ? { parent: place.shelf } : {}) }]
  : ["read", { script, ...(place.paragraph ? { paragraph: place.paragraph } : { section: place.section, page: place.page }) }];

const call = <T,>(action: string, args: Record<string, unknown>) => appsClient.run("tipitaka", action, args, { key: crypto.randomUUID() }).then((answer) => answer.result as T);

function saved(): Script {
  const kept = typeof window === "undefined" ? null : window.localStorage.getItem(SCRIPT_KEY);
  return SCRIPTS.find(([id]) => id === kept)?.[0] ?? "romn";
}

export function TipitakaApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  if (viewer === "loading") return <div className="p-4"><TextLoading /></div>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">Sign in to read the Tipiṭaka.</p>;
  return <Reader bar={bar} onText={onText} />;
}

function Reader({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const [script, setScript] = useState<Script>(saved);
  const [place, setPlace] = useState<Place>({ shelf: null });
  const [loaded, setLoaded] = useState<Loaded>();
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("words");
  const [found, setFound] = useState<Found>();
  // The results stay while a passage from them is read, so going back finds the same list at the same place.
  const [listing, setListing] = useState(false);
  const [opened, setOpened] = useState<number | null>(null);
  const [seen, setSeen] = useState<Seen[]>(recent);
  const list = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  useEffect(() => { if (listing && list.current) list.current.scrollTop = scrolled.current; }, [listing, found]);
  const [problem, setProblem] = useState<string | null>(null);
  const setScreen = usePanelStore((state) => state.setScreen);

  // The texts never change, so what was fetched is kept while the app is open.
  const kept = useRef(new Map<string, Promise<unknown>>());
  const get = useCallback((place: Place, script: Script) => {
    const [action, args] = argsFor(place, script);
    const key = `${action}:${JSON.stringify(args)}`;
    let answer = kept.current.get(key);
    if (!answer) {
      answer = call<unknown>(action, args);
      kept.current.set(key, answer);
      // A failure is not kept: asking again tries again.
      answer.catch(() => kept.current.delete(key));
      if (kept.current.size > 80) kept.current.delete(kept.current.keys().next().value!);
    }
    return answer;
  }, []);

  useEffect(() => {
    let stale = false;
    get(place, script).then((answer) => {
      if (stale) return;
      setProblem(null);
      if ("shelf" in place) { setLoaded({ place, script, shelf: answer as Shelf }); return; }
      const reading = answer as Reading;
      setLoaded({ place, script, reading });
      const title = reading.path.at(-1)?.title ?? "Tipiṭaka";
      const now = [{ section: reading.section, page: reading.page, title, under: reading.path.at(-2)?.title ?? "" }, ...recent().filter((other) => other.section !== reading.section)].slice(0, 8);
      window.localStorage.setItem(SEEN_KEY, JSON.stringify(now));
      setSeen(now);
      // The pages on either side are fetched now, so turning to them is instant.
      const { section, page, pages, previous, next } = reading;
      const beside: Place[] = [];
      if (page < pages) beside.push({ section, page: page + 1 });
      else if (next) beside.push({ section: next, page: 1 });
      if (page > 1) beside.push({ section, page: page - 1 });
      else if (previous) beside.push({ section: previous, page: LAST });
      for (const other of beside) void get(other, script).catch(() => {});
    }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [place, script, get]);

  const busy = !problem && (loaded?.place !== place || loaded.script !== script);
  const shelf = loaded?.shelf;
  const reading = loaded?.reading;
  const onShelf = !reading;

  useEffect(() => {
    if (!asked) return;
    let stale = false;
    call<Found>("search", { query: asked, script, mode }).then(
      (next) => { if (!stale) { setFound(next); setProblem(null); } },
      (failure) => { if (!stale) { setFound({ hits: [], more: false }); setProblem(errorText(failure)); } },
    );
    return () => { stale = true; };
  }, [asked, script, mode]);

  // The passage being read goes with the next message, so "explain this" means it.
  useEffect(() => {
    if (!reading || listing || !reading.paragraphs.length) return;
    const title = reading.path.map((step) => step.title).join(" › ").replace(/[[\]"\r\n]+/g, " ").slice(0, 200);
    const first = reading.paragraphs[0].id;
    const last = reading.paragraphs[reading.paragraphs.length - 1].id;
    setScreen({
      app: "tipitaka",
      label: `${reading.path.at(-1)?.title ?? "Tipiṭaka"} · page ${reading.page}`,
      note: `[On my screen in Tipiṭaka: section ${reading.section} (${title}), page ${reading.page} of ${reading.pages}, paragraphs ${first} to ${last}. Read it with tipitaka_read.]`,
    });
    return () => setScreen(null);
  }, [reading, listing, setScreen]);

  const pick = (next: Script) => {
    window.localStorage.setItem(SCRIPT_KEY, next);
    setScript(next);
  };
  const clear = () => { setListing(false); setAsked(null); setFound(undefined); setOpened(null); setProblem(null); };
  const open = (next: Place) => { clear(); setPlace(next); };
  const search = (event: FormEvent) => {
    event.preventDefault();
    if (query.trim().length < 2) return;
    setFound(undefined);
    setOpened(null);
    scrolled.current = 0;
    setListing(true);
    setAsked(query.trim());
  };

  const path = reading?.path ?? shelf?.path ?? [];
  // Read from a result: the way back is to the results, and the passage is marked until the person moves elsewhere.
  const fromSearch = !listing && !!asked;
  // Titles can be very long, so the bar names only where the person is; the row under it goes up one level.
  const here = path.at(-1);
  const above = path.at(-2);
  const crumbs = [{ label: "Tipiṭaka", onSelect: () => open({ shelf: null }) }, ...(here ? [{ label: here.title }] : [])];
  const up = () => open({ shelf: above?.id ?? null });
  // While reading, the paragraph the person came for is brought into view.
  const marked = loaded && "paragraph" in loaded.place && loaded.place.paragraph ? [loaded.place.paragraph, loaded.place.through ?? loaded.place.paragraph] as const : undefined;

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={crumbs} menu={[]}>
      {reading && !listing ? <Button type="button" size="xs" variant="accent" onClick={() => onText("Explain this passage. ")}><MessageSquare aria-hidden="true" />Ask Tara</Button> : null}
    </AppBar>
    <div className="flex items-center gap-2 px-2 pt-1.5">
      {here || listing || fromSearch ? <Button type="button" size="xs" variant="outline" className="shrink-0" onClick={() => open({ shelf: null })}><Library aria-hidden="true" />Library</Button> : null}
      {fromSearch ? <Button type="button" size="xs" variant="secondary" onClick={() => setListing(true)}><ChevronLeft aria-hidden="true" />Results</Button> : null}
      {above && !listing && !fromSearch ? <Button type="button" size="xs" variant="ghost" className="min-w-0 shrink justify-start" onClick={up}>
        <ChevronLeft aria-hidden="true" /><span lang={LANG[loaded?.script ?? script]} className="truncate">{above.title}</span>
      </Button> : null}
      <div role="group" aria-label="Script" className="ml-auto flex shrink-0 items-center gap-0.5">
        {SCRIPTS.map(([id, label]) => <Button key={id} type="button" size="xs" variant={script === id ? "secondary" : "ghost"} aria-pressed={script === id} onClick={() => pick(id)}>{label}</Button>)}
      </div>
    </div>
    {onShelf || listing ? <div className="space-y-1.5 px-3 pt-2">
      <form onSubmit={search} role="search" className="flex items-center gap-1">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search the Tipiṭaka" placeholder={mode === "words" ? "Pali words: metta, မေတ္တာ, เมตฺตา" : "Ask in any language, e.g. how to deal with anger"} className="h-8" />
        {listing ? <Button type="button" size="icon-sm" variant="ghost" aria-label="Close search" onClick={clear}><X aria-hidden="true" /></Button> : null}
        <Button type="submit" size="icon-sm" variant="outline" aria-label="Search"><Search aria-hidden="true" /></Button>
      </form>
      {shelf?.meaning || mode === "meaning" || listing ? <div role="group" aria-label="How to search" className="flex items-center gap-1">
        {(["words", "meaning"] as const).map((id) => <Button key={id} type="button" size="xs" variant={mode === id ? "secondary" : "ghost"} aria-pressed={mode === id}
          onClick={() => { if (id === mode) return; setFound(undefined); setProblem(null); setMode(id); }}>{id === "words" ? "Words" : "Meaning"}</Button>)}
        {mode === "meaning" ? <span className="truncate text-xs text-muted-foreground">Root texts only</span> : null}
      </div> : null}
    </div> : null}
    {/* A thin line that moves while the next page is on its way; its room is always kept, so nothing shifts. */}
    <div className="h-0.5 overflow-hidden" role={busy ? "status" : undefined} aria-label={busy ? "Loading" : undefined}>
      {busy && loaded ? <div className="tara-ai-progress h-full w-1/2 bg-accent motion-reduce:animate-none" /> : null}
    </div>
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {listing
      ? <ScrollArea className="flex-1" viewportRef={list}>
        <div className="mx-auto w-full max-w-2xl space-y-2 p-3">
          {!found ? <TextLoading label="Searching" /> : null}
          {found && !found.hits.length && !problem ? <p className="text-sm text-muted-foreground">{mode === "words" ? "Nothing has all of those words in one paragraph." : "Nothing was found."}</p> : null}
          {found?.hits.map((hit) => <button key={hit.paragraph} type="button" onClick={() => {
              scrolled.current = list.current?.scrollTop ?? 0;
              setOpened(hit.paragraph);
              setListing(false);
              setPlace({ section: hit.section, page: 1, paragraph: hit.paragraph, through: hit.through });
            }}
            aria-current={opened === hit.paragraph ? "true" : undefined}
            className={`block w-full rounded-lg border p-3 text-left outline-none hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring ${opened === hit.paragraph ? "border-accent bg-accent/10" : "border-border bg-card"}`}>
            <span className="block truncate text-xs text-muted-foreground">{hit.path}{hit.n ? ` · ${hit.n}` : ""}</span>
            <span lang={LANG[script]} className="mt-1 block text-sm leading-relaxed">{hit.snippet}</span>
          </button>)}
          {found?.more ? <p className="text-xs text-muted-foreground">{mode === "words" ? "The first 20 are shown. Add a word to narrow them." : "The 20 closest are shown."}</p> : null}
        </div>
      </ScrollArea>
      : onShelf
        ? <ScrollArea className="flex-1">
          <div className="mx-auto w-full max-w-md p-3">
            {!loaded && !problem ? <TextLoading /> : null}
            <ul key={shelf?.path.at(-1)?.id ?? 0} lang={LANG[loaded?.script ?? script]} className="animate-in divide-y divide-border duration-200 fade-in motion-reduce:animate-none">
              {shelf?.entries.map((entry) => <li key={entry.id}>
                <button type="button" onClick={() => open(entry.folder ? { shelf: entry.id } : { section: entry.id, page: 1 })}
                  className="flex w-full items-center gap-3 rounded-md px-1 py-2.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                  {entry.folder ? <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  <span className="min-w-0 flex-1 break-words">{entry.title}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>)}
            </ul>
            {shelf && !path.length && seen.length ? <section aria-label="Recently read" className="pt-5">
              <h3 className="px-1 pb-1 text-xs font-medium text-muted-foreground">Recently read</h3>
              <ul className="divide-y divide-border">
                {seen.map((item) => <li key={item.section}>
                  <button type="button" onClick={() => open({ section: item.section, page: item.page })}
                    className="block w-full rounded-md px-1 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="block truncate text-sm">{item.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.under ? `${item.under} · ` : ""}page {item.page}</span>
                  </button>
                </li>)}
              </ul>
            </section> : null}
            {shelf && !path.length ? <p className="pt-4 text-xs text-muted-foreground">{shelf.credit}. For study, not for sale.</p> : null}
          </div>
        </ScrollArea>
        : <Page reading={reading} lang={LANG[loaded?.script ?? script]} marked={marked} onTurn={(section, page) => { setProblem(null); setPlace({ section, page }); }} />}
  </div>;
}

/** How each kind of line is set. */
const look = (kind: string) => {
  if (["nikaya", "book", "chapter", "title", "head"].includes(kind)) return "pt-2 text-center text-base font-semibold";
  if (kind.startsWith("sub")) return "pt-1 text-center font-medium";
  if (kind === "centre" || kind === "trailer") return "text-center text-muted-foreground";
  if (kind.startsWith("gatha")) return `pl-8 ${kind === "gathalast" ? "pb-2" : "-mb-2"}`;
  return "";
};

function Page({ reading, lang, marked, onTurn }: { reading: Reading; lang: string; marked: readonly [number, number] | undefined; onTurn: (section: number, page: number) => void }) {
  const { section, page, pages, previous, next } = reading;
  const back = page > 1 ? () => onTurn(section, page - 1) : previous ? () => onTurn(previous, LAST) : undefined;
  const forward = page < pages ? () => onTurn(section, page + 1) : next ? () => onTurn(next, 1) : undefined;
  return <div className="flex min-h-0 flex-1 flex-col" onKeyDown={(event) => {
    if (event.key === "ArrowLeft") back?.();
    if (event.key === "ArrowRight") forward?.();
  }}>
    {/* Keyed, so each new page starts at its top and fades in; the bar above and below stays put. */}
    <ScrollArea key={`${section}:${page}`} className="flex-1" viewportProps={{ tabIndex: 0 }}>
      <article lang={lang} className="mx-auto w-full max-w-2xl animate-in space-y-3 px-4 py-4 text-[0.95rem] leading-7 break-words duration-200 fade-in motion-reduce:animate-none">
        {reading.paragraphs.map((para) => <p key={para.id} ref={para.id === marked?.[0] ? (node) => node?.scrollIntoView({ block: "start" }) : undefined}
          className={`${look(para.kind)} ${marked && para.id >= marked[0] && para.id <= marked[1] ? "-mx-2 border-l-2 border-accent bg-accent/15 px-2" : ""}`}>
          {para.n && para.text.startsWith(para.n) ? <><span className="mr-1 text-xs font-medium text-muted-foreground">{para.n}</span>{para.text.slice(para.n.length).replace(/^[\s.။]+/, "")}</> : para.text}
        </p>)}
      </article>
    </ScrollArea>
    <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
      <Button type="button" size="xs" variant="ghost" disabled={!back} onClick={back}><ChevronLeft aria-hidden="true" />Back</Button>
      <span className="text-xs text-muted-foreground tabular-nums">{page} of {pages}</span>
      <Button type="button" size="xs" variant="ghost" disabled={!forward} onClick={forward}>Next<ChevronRight aria-hidden="true" /></Button>
    </div>
  </div>;
}
