"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, ArrowUp, ChevronRight, Keyboard, Languages, Lightbulb, Maximize2, MessageCircle, Mic, Pause, Pencil, Play, RefreshCw, Search, Square, Trash2, Undo2, Volume2, VolumeX, X } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Textarea } from "@tara/ui/ui/textarea";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { listen, MIC_ENDED, micProblem, type Listening } from "@/lib/interpreter/listen";
import { hasVoice, lines, say as speak, stop as stopSpeaking, target } from "@/lib/interpreter/speak";
import { interpreterClient, PAIRS, wav, type Pair, type Piece, type Project, type ProjectSummary } from "@/lib/interpreter/client";
import { usePanelStore } from "@/stores/panel-store";

type Bar = { bar: HTMLElement | null };

const RATE = 16000;
const pairName = (pair: Pair) => PAIRS.find(([value]) => value === pair)?.[1] ?? pair;
/** The pairs offered with one tap; the rest are under "More". */
const COMMON: Pair[] = ["th-en", "en-my", "th-my", "en-hi"];
const LAST_PAIR = "tara:v2:interpreter-pair";
const lastPair = (): Pair => {
  const saved = typeof window === "undefined" ? null : window.localStorage.getItem(LAST_PAIR);
  return PAIRS.find(([value]) => value === saved)?.[0] ?? "th-en";
};
const when = (stamp: string) => new Date(stamp).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * Interpreter: record or type, and a model in the core (`crates/interpreter`) writes down the exact words, translates
 * them and labels who spoke, on the member's credit. Projects keep what was heard; sound is not kept.
 */
export function InterpreterApp({ bar }: Bar) {
  const [open, setOpen] = useState<string | null>(null);
  return <section aria-label="Interpreter" className="relative flex min-h-0 flex-1 flex-col">
    {open ? <One key={open} id={open} bar={bar} onBack={() => setOpen(null)} /> : <Projects bar={bar} onOpen={setOpen} />}
  </section>;
}

function Projects({ bar, onOpen }: Bar & { onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [archived, setArchived] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [pair, setPair] = useState<Pair>(lastPair);
  const key = useRef(crypto.randomUUID());
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    let live = true;
    interpreterClient.projects(archived).then(
      (list) => { if (live) { setProjects(list); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [archived, again, changed]);

  const choose = (next: Pair) => { setPair(next); window.localStorage.setItem(LAST_PAIR, next); key.current = crypto.randomUUID(); };
  /** One tap: a conversation is made without asking for a name; Tara names it once it has something in it. */
  const start = () => act(async () => {
    const id = await interpreterClient.create(`Untitled · ${when(new Date().toISOString())}`, pair, key.current);
    key.current = crypto.randomUUID();
    onOpen(id);
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: archived ? "Archived" : "Interpreter" }]}
      menu={[
        { label: archived ? "Back to conversations" : "Archived conversations", icon: archived ? ArchiveRestore : Archive, onSelect: () => setArchived(!archived) },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
      ]}
    />
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 p-4">
        {!archived ? <div className="flex flex-col items-center gap-4 rounded-3xl border border-border bg-gradient-to-b from-accent/10 to-transparent px-4 py-7 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent"><Languages aria-hidden="true" className="size-6" /></span>
          <h2 className="text-lg font-semibold">Talk in two languages</h2>
          <div role="radiogroup" aria-label="Languages" className="flex flex-wrap justify-center gap-2">
            {COMMON.map((value) => <button key={value} type="button" role="radio" aria-checked={pair === value} onClick={() => choose(value)}
              className={`min-h-10 rounded-full border px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring @md:min-h-9 ${pair === value ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card hover:border-accent/50"}`}>{pairName(value)}</button>)}
            <select value={COMMON.includes(pair) ? "" : pair} onChange={(event) => { if (event.target.value) choose(event.target.value as Pair); }} aria-label="More languages"
              className={`min-h-10 rounded-full border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring @md:min-h-9 ${COMMON.includes(pair) ? "border-border bg-card" : "border-accent bg-accent text-accent-foreground"}`}>
              <option value="" className="bg-card text-foreground">More…</option>
              {PAIRS.filter(([value]) => !COMMON.includes(value)).map(([value, label]) => <option key={value} value={value} className="bg-card text-foreground">{label}</option>)}
            </select>
          </div>
          <Button type="button" variant="accent" className="h-12 w-full max-w-60 rounded-full text-base" disabled={busy} onClick={() => { void start(); }}><Mic aria-hidden="true" />Start</Button>
          <p className="text-xs text-muted-foreground">Uses your credit. Sound is not kept.</p>
        </div> : null}
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!projects && !loadProblem ? <p className="text-center text-sm text-muted-foreground">Loading…</p> : null}
        {archived && projects?.length === 0 ? <p className="text-center text-sm text-muted-foreground">Nothing archived.</p> : null}
        {projects?.length ? <div>
          {!archived ? <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Recent</h3> : null}
          <ul className="divide-y divide-border">
            {projects.map((project) => <li key={project.id}>
              <button type="button" onClick={() => onOpen(project.id)} className="flex min-h-14 w-full items-center gap-2 rounded-lg px-1 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{project.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{pairName(project.pair)} · {when(project.updatedAt)}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>)}
          </ul>
        </div> : null}
      </div>
    </ScrollArea>
  </>;
}

function One({ id, bar, onBack }: Bar & { id: string; onBack: () => void }) {
  const [project, setProject] = useState<Project>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [typing, setTyping] = useState(false);
  const [finding, setFinding] = useState(false);
  const [large, setLarge] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [heardProblem, setHeardProblem] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [aloud, setAloud] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const spoken = useRef(new Set<string>());
  const named = useRef(new Set<string>());
  const run = useRef(0);
  const ask = usePanelStore((state) => state.say);
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));
  const rec = useRef<Listening | null>(null);
  const line = useRef<Promise<void>>(Promise.resolve());
  const end = useRef<HTMLDivElement>(null);
  const started = useRef(new Date().toISOString());

  useEffect(() => {
    let live = true;
    interpreterClient.project(id).then(
      (loaded) => { if (live) { setProject(loaded); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [id, again]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [project?.pieces.length]);
  useEffect(() => () => { run.current++; stopSpeaking(); rec.current?.stop(); }, []);

  /** Each stretch of speech is sent on its own, in order, and arrives as its own piece. */
  const sendSegment = (frames: Float32Array[]) => {
    const key = crypto.randomUUID();
    setWaiting((count) => count + 1);
    line.current = line.current.then(async () => {
      try {
        await interpreterClient.sound(id, wav(frames, RATE), key);
        setHeardProblem(null);
        setAgain((count) => count + 1);
      } catch (failure) {
        setHeardProblem(errorText(failure));
      } finally {
        setWaiting((count) => count - 1);
      }
    });
  };

  const finish = () => {
    rec.current?.stop();
    rec.current = null;
    setRecording(false);
    setSpeaking(false);
    setLevel(0);
  };

  const start = () => act(async () => {
    setHeardProblem(null);
    rec.current = await listen(sendSegment, (now, _score, loudness) => { setSpeaking(now); setLevel(Math.min(1, loudness * 9)); },
      { onEnd: () => { finish(); setHeardProblem(MIC_ENDED); } }).catch((problem) => { throw new Error(micProblem(problem)); });
    setRecording(true);
  });

  /** Reads aloud with the microphone deaf, so the translation is not heard as someone speaking. */
  const voiced = async (text: string, lang: NonNullable<ReturnType<typeof target>>) => {
    rec.current?.mute(true);
    try { await speak(text, lang); } finally { rec.current?.mute(false); }
  };

  const pieces = project?.pieces ?? [];
  const needle = find.trim().toLowerCase();
  const shown = needle ? pieces.filter((piece) => `${piece.transcript} ${piece.translation} ${piece.turns.map((turn) => `${turn.speaker} ${turn.transcript} ${turn.translation}`).join(" ")}`.toLowerCase().includes(needle)) : pieces;
  const into = (piece: Piece) => (project ? target(project.pair, piece.language) : null);
  const voiceMissing = !!project && pieces.some((piece) => { const lang = into(piece); return lang && !hasVoice(lang); });

  /** One piece, read aloud; pressing it again stops. */
  const play = async (piece: Piece) => {
    const lang = into(piece);
    if (!lang) return;
    run.current++;
    stopSpeaking();
    if (playing === piece.id) { setPlaying(null); setAll(false); return; }
    setAll(false);
    setPlaying(piece.id);
    const mine = run.current;
    await voiced(lines(piece), lang);
    if (run.current === mine) setPlaying(null);
  };

  /** Every shown piece in turn. */
  const playAll = async () => {
    run.current++;
    stopSpeaking();
    if (all) { setAll(false); setPlaying(null); return; }
    const mine = run.current;
    setAll(true);
    for (const piece of shown) {
      const lang = into(piece);
      if (!lang) continue;
      setPlaying(piece.id);
      await voiced(lines(piece), lang);
      if (run.current !== mine) return;
    }
    setPlaying(null);
    setAll(false);
  };

  /** With "Speak translations" on, each piece that arrives while it is on is read once. */
  useEffect(() => {
    if (!project) return;
    for (const piece of project.pieces) {
      if (spoken.current.has(piece.id)) continue;
      spoken.current.add(piece.id);
      if (!aloud || all || piece.createdAt < started.current) continue;
      const lang = target(project.pair, piece.language);
      if (lang) void voiced(lines(piece), lang);
    }
  }, [aloud, project, all]);

  /** A project still called Untitled gets a name once it has three pieces; a title the person wrote stays. */
  useEffect(() => {
    if (!project || !project.title.startsWith("Untitled") || project.pieces.length < 3 || named.current.has(project.id)) return;
    named.current.add(project.id);
    interpreterClient.name(project.id).then((done) => { if (done.renamed) setAgain((count) => count + 1); }, () => {});
  }, [project]);

  const correct = (piece: Piece, words: { transcript?: string; translation?: string }) => act(() => interpreterClient.correct(piece.id, words));
  const removePiece = (piece: Piece) => act(() => interpreterClient.remove(piece.id));
  const undoPiece = (piece: Piece) => act(() => interpreterClient.undo(piece.id));
  const explain = (piece: Piece) => ask(`In my interpreter project "${project?.title}" (${project?.id}), what did this mean: "${piece.transcript}"${piece.translation ? ` (translated: "${piece.translation}")` : ""}? Explain any cultural or politeness nuance and suggest what to reply. Read the project with interpreter_project if you need the conversation around it.`);
  const askAbout = () => ask(`About my interpreter project "${project?.title}" (${project?.id}): `);

  const send = () => act(async () => {
    await interpreterClient.text(id, text, crypto.randomUUID());
    setText("");
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: "Interpreter", onSelect: onBack }, { label: project?.title ?? "…" }]}
      menu={[
        { label: "All projects", icon: ArrowLeft, onSelect: onBack },
        { label: all ? "Stop playing" : "Play all translations", icon: all ? Pause : Play, onSelect: () => { void playAll(); } },
        { label: "Ask Tara about this", icon: MessageCircle, onSelect: askAbout },
        { label: project?.archived ? "Bring back" : "Archive", icon: project?.archived ? ArchiveRestore : Archive, onSelect: () => { void act(async () => { await interpreterClient.change(id, { archived: !project?.archived }); }); } },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1), separated: true },
      ]}
    />
    {project ? <div className="flex min-h-10 items-center gap-2 px-4">
      {finding ? <>
        <Input autoFocus value={find} onChange={(event) => setFind(event.target.value)} placeholder="Find a word" aria-label="Find in this conversation" className="h-8 min-w-0 flex-1" />
        <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label="Close search" onClick={() => { setFinding(false); setFind(""); }}><X aria-hidden="true" /></Button>
      </> : <>
        <p className="flex-1 truncate text-center text-xs text-muted-foreground">{pairName(project.pair)}</p>
        {pieces.length > 3 ? <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label="Find in this conversation" onClick={() => setFinding(true)}><Search aria-hidden="true" /></Button> : null}
      </>}
    </div> : null}
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-3">
        {voiceMissing ? <p className="text-center text-xs text-muted-foreground">This device has no voice for one of these languages, so that side cannot be read aloud.</p> : null}
        {needle && shown.length === 0 ? <p className="text-center text-sm text-muted-foreground">Nothing matches “{find.trim()}”.</p> : null}
        {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
        {!project && !loadProblem ? <p className="text-center text-sm text-muted-foreground">Loading…</p> : null}
        {project?.pieces.length === 0 && !waiting ? <div className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="text-lg font-medium">Say something</p>
          <p className="max-w-64 text-sm text-muted-foreground">Tap the microphone and speak either language. Pause, and the translation appears.</p>
        </div> : null}
        {shown.map((piece) => <PieceView key={piece.id} piece={piece} right={piece.language !== project?.pair.split("-")[0]} playing={playing === piece.id} onPlay={into(piece) && hasVoice(into(piece)!) ? () => { void play(piece); } : undefined} onLarge={() => setLarge(lines(piece) || piece.transcript)} onExplain={() => explain(piece)} onCorrect={(words) => correct(piece, words)} onRemove={() => removePiece(piece)} onUndo={() => undoPiece(piece)} />)}
        {waiting > 0 ? <p className="flex items-center justify-center gap-1.5 text-muted-foreground" role="status" aria-label="Translating">
          {[0, 150, 300].map((delay) => <span key={delay} aria-hidden="true" className="size-1.5 animate-bounce rounded-full bg-accent motion-reduce:animate-none" style={{ animationDelay: `${delay}ms` }} />)}
        </p> : null}
        <div ref={end} />
      </div>
    </ScrollArea>
    <div className="flex flex-col gap-2 px-4 pt-2 pb-4">
      {problem || heardProblem ? <p role="alert" className="text-center text-sm text-destructive">{problem ?? heardProblem}</p> : null}
      {typing && !recording ? <form className="mx-auto flex w-full max-w-xl items-center gap-2 rounded-full border border-border bg-card p-1.5" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void send(); }}>
        <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0 rounded-full" aria-label="Back to the microphone" onClick={() => setTyping(false)}><Mic aria-hidden="true" /></Button>
        <Input autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="Type to translate" maxLength={4000} aria-label="Text to translate" className="min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0" />
        <Button type="submit" size="icon" variant="accent" className="size-10 shrink-0 rounded-full" disabled={busy || !text.trim()} aria-label="Translate"><ArrowUp aria-hidden="true" /></Button>
      </form> : <div className="mx-auto flex w-full max-w-xs items-center justify-between">
        <Button type="button" size="icon" variant="ghost" className="size-11 rounded-full text-muted-foreground" disabled={recording} aria-label="Type instead" title="Type instead" onClick={() => setTyping(true)}><Keyboard aria-hidden="true" /></Button>
        <span className="relative grid size-20 place-items-center">
          {recording ? <span aria-hidden="true" className="absolute inset-1 rounded-full bg-accent/25 transition-transform duration-100 motion-reduce:hidden" style={{ transform: `scale(${1 + (speaking ? level * 0.45 : 0)})` }} /> : null}
          <Button type="button" variant="accent" size="icon" className="relative size-16 rounded-full shadow-lg [&_svg]:size-6" disabled={busy && !recording} aria-label={recording ? "Stop listening" : "Listen"}
            onClick={() => { if (recording) finish(); else void start(); }}>
            {recording ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
          </Button>
        </span>
        <Button type="button" size="icon" variant="ghost" className={`size-11 rounded-full ${aloud ? "bg-accent/15 text-accent" : "text-muted-foreground"}`} aria-pressed={aloud} aria-label="Read translations aloud" title={aloud ? "Reading translations aloud" : "Read translations aloud"}
          onClick={() => { setAloud(!aloud); if (aloud) stopSpeaking(); }}>{aloud ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}</Button>
      </div>}
      <p className="h-4 text-center text-xs text-muted-foreground" aria-live="polite">{recording ? (speaking ? "Hearing you…" : "Listening…") : ""}</p>
    </div>
    {large !== null ? <button type="button" autoFocus onClick={() => setLarge(null)} onKeyDown={(event) => { if (event.key === "Escape") setLarge(null); }} aria-label={`${large}. Tap to close`}
      className="absolute inset-0 z-20 flex animate-in flex-col items-center justify-center gap-6 bg-background p-6 text-center duration-200 fade-in zoom-in-95 motion-reduce:animate-none">
      <span className="max-h-full overflow-hidden text-3xl leading-relaxed font-semibold break-words @md:text-4xl">{large}</span>
      <span className="text-xs font-normal text-muted-foreground">Tap to close</span>
    </button> : null}
  </>;
}

const LANGUAGE: Record<Piece["language"], string> = { th: "Thai", en: "English", my: "Burmese", hi: "Hindi", bn: "Bengali", ta: "Tamil", te: "Telugu", mr: "Marathi", gu: "Gujarati", kn: "Kannada", ml: "Malayalam", pa: "Punjabi", od: "Odia", none: "No speech" };

function PieceView({ piece, right, playing, onPlay, onLarge, onExplain, onCorrect, onRemove, onUndo }: {
  piece: Piece; right: boolean; playing: boolean; onPlay?: () => void; onLarge: () => void; onExplain: () => void;
  onCorrect: (words: { transcript?: string; translation?: string }) => void; onRemove: () => void; onUndo: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [transcript, setTranscript] = useState(piece.transcript);
  const [translation, setTranslation] = useState(piece.translation);
  if (piece.language === "none") return <p className="text-center text-xs text-muted-foreground">No speech heard.</p>;
  const turns = piece.turns.length > 1 ? piece.turns : [{ speaker: "", transcript: piece.transcript, translation: piece.translation }];
  const action = "size-9 rounded-full text-muted-foreground @md:size-8";
  // The two languages sit on their own sides, as in a conversation. The translation is what gets shown, so it is big.
  return <div className={`flex animate-in flex-col gap-1 duration-300 fade-in slide-in-from-bottom-2 motion-reduce:animate-none ${right ? "items-end" : "items-start"}`}>
    <span className="px-2 text-[11px] text-muted-foreground">{LANGUAGE[piece.language]}{piece.source === "text" ? " · typed" : ""}</span>
    <div className={`max-w-[88%] rounded-3xl px-4 py-3 ${right ? "rounded-tr-md bg-accent/15" : "rounded-tl-md bg-muted"} ${editing ? "w-full" : ""}`}>
      {editing ? <form className="flex flex-col gap-2" onSubmit={(event) => {
        event.preventDefault();
        onCorrect({ ...(transcript !== piece.transcript ? { transcript } : {}), ...(translation !== piece.translation ? { translation } : {}) });
        setEditing(false);
      }}>
        <Textarea rows={2} lang={piece.language} value={transcript} onChange={(event) => setTranscript(event.target.value)} aria-label="What was said" />
        <Textarea rows={2} value={translation} onChange={(event) => setTranslation(event.target.value)} aria-label="Translation" />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant="accent" className="h-10 @md:h-8" disabled={(transcript === piece.transcript && translation === piece.translation) || !transcript.trim() || !translation.trim()}>Save</Button>
          <Button type="button" size="sm" variant="ghost" className="h-10 @md:h-8" onClick={() => { onUndo(); setEditing(false); }}><Undo2 aria-hidden="true" />Undo</Button>
          <Button type="button" size="sm" variant="ghost" className="h-10 @md:h-8" onClick={() => { onRemove(); setEditing(false); }}><Trash2 aria-hidden="true" />Remove</Button>
        </div>
      </form> : turns.map((turn, index) => <div key={index} className={index ? "mt-3" : ""}>
        <p lang={piece.language} className="text-sm leading-relaxed break-words text-muted-foreground">{turn.speaker ? <b className="mr-1">{turn.speaker}</b> : null}{turn.transcript}</p>
        {turn.translation ? <p className="mt-0.5 text-lg leading-relaxed font-medium break-words">{turn.translation}</p> : null}
      </div>)}
    </div>
    <div className="flex items-center">
      {onPlay ? <Button type="button" size="icon" variant="ghost" className={action} onClick={onPlay} aria-label={playing ? "Stop reading" : "Read the translation aloud"}>{playing ? <Pause aria-hidden="true" /> : <Volume2 aria-hidden="true" />}</Button> : null}
      <Button type="button" size="icon" variant="ghost" className={action} onClick={onLarge} aria-label="Show large, to hold up to someone" title="Show large"><Maximize2 aria-hidden="true" /></Button>
      <Button type="button" size="icon" variant="ghost" className={action} onClick={() => { setTranscript(piece.transcript); setTranslation(piece.translation); setEditing(!editing); }} aria-label="Correct this" title="Correct"><Pencil aria-hidden="true" /></Button>
      <Button type="button" size="icon" variant="ghost" className={action} onClick={onExplain} aria-label="What did they mean? Ask Tara" title="Ask Tara"><Lightbulb aria-hidden="true" /></Button>
    </div>
  </div>;
}
