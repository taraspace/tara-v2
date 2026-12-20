"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Lightbulb, MessageCircle, Mic, Pause, Pencil, Play, Trash2, Undo2, Plus, RefreshCw, Search, Send, Square, Volume2, VolumeX } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Textarea } from "@tara/ui/ui/textarea";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { listen } from "@/lib/interpreter/listen";
import { hasVoice, lines, say as speak, stop as stopSpeaking, target } from "@/lib/interpreter/speak";
import { interpreterClient, PAIRS, wav, type Pair, type Piece, type Project, type ProjectSummary } from "@/lib/interpreter/client";
import { usePanelStore } from "@/stores/panel-store";

type Bar = { bar: HTMLElement | null };

const RATE = 16000;
const pairName = (pair: Pair) => PAIRS.find(([value]) => value === pair)?.[1] ?? pair;

/**
 * Interpreter: record or type, and a model in the core (`crates/interpreter`) writes down the exact words, translates
 * them and labels who spoke, on the member's credit. Projects keep what was heard; sound is not kept.
 */
export function InterpreterApp({ bar }: Bar) {
  const [open, setOpen] = useState<string | null>(null);
  return <section aria-label="Interpreter" className="flex min-h-0 flex-1 flex-col">
    {open ? <One key={open} id={open} bar={bar} onBack={() => setOpen(null)} /> : <Projects bar={bar} onOpen={setOpen} />}
  </section>;
}

function Projects({ bar, onOpen }: Bar & { onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [archived, setArchived] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [making, setMaking] = useState(false);
  const [title, setTitle] = useState("");
  const [pair, setPair] = useState<Pair>("th-en");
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

  const create = () => act(async () => {
    const id = await interpreterClient.create(title.trim() || `Untitled · ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" })}`, pair, key.current);
    key.current = crypto.randomUUID();
    setTitle("");
    setMaking(false);
    onOpen(id);
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: archived ? "Archived projects" : "Interpreter" }]}
      menu={[
        { label: archived ? "Open projects" : "Archived projects", icon: archived ? ArchiveRestore : Archive, onSelect: () => setArchived(!archived) },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
      ]}
    >
      {!archived ? <Button type="button" size="sm" variant="accent" onClick={() => setMaking(true)} className="h-10 @md:h-8"><Plus aria-hidden="true" />New</Button> : null}
    </AppBar>
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        {making ? <form className="flex flex-col gap-2 rounded-lg border border-border p-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Name it (or leave blank, Tara names it)" maxLength={120} aria-label="Project title" />
          <select value={pair} onChange={(event) => setPair(event.target.value as Pair)} aria-label="Languages"
            className="h-10 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring @md:h-8">
            {PAIRS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(false)}>Cancel</Button>
            <Button type="submit" variant="accent" size="sm" className="h-10 @md:h-8" disabled={busy}>Make project</Button>
          </div>
        </form> : null}
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!projects && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {projects?.length === 0 && !making ? <div className="flex flex-col items-start gap-2 py-6 text-sm text-muted-foreground">
          <p>{archived ? "No archived projects." : "Make a project, pick the two languages, then record or type. A model writes down the exact words, translates them and labels who spoke. It uses your credit; sound is not kept."}</p>
          {!archived ? <Button type="button" variant="accent" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New project</Button> : null}
        </div> : null}
        <ul className="flex flex-col gap-2">
          {projects?.map((project) => <li key={project.id}>
            <button type="button" onClick={() => onOpen(project.id)}
              className="flex min-h-10 w-full flex-col gap-1 rounded-lg border border-border bg-transparent p-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="truncate text-sm font-medium">{project.title}</span>
              <span className="text-xs text-muted-foreground">{pairName(project.pair)} · {project.pieces} {project.pieces === 1 ? "piece" : "pieces"}</span>
            </button>
          </li>)}
        </ul>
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
  const [seconds, setSeconds] = useState(0);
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
  const rec = useRef<{ stop: () => void; clock: ReturnType<typeof setInterval> } | null>(null);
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
  useEffect(() => () => { run.current++; stopSpeaking(); if (rec.current) { clearInterval(rec.current.clock); rec.current.stop(); } }, []);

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

  const start = () => act(async () => {
    setHeardProblem(null);
    const listening = await listen(sendSegment, (now) => setSpeaking(now));
    let elapsed = 0;
    const clock = setInterval(() => { elapsed += 1; setSeconds(elapsed); }, 1000);
    rec.current = { stop: listening.stop, clock };
    setSeconds(0);
    setRecording(true);
  });

  const finish = () => {
    if (rec.current) { clearInterval(rec.current.clock); rec.current.stop(); rec.current = null; }
    setRecording(false);
    setSpeaking(false);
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
    await speak(lines(piece), lang);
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
      await speak(lines(piece), lang);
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
      if (lang) void speak(lines(piece), lang);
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
        { label: aloud ? "Stop speaking translations" : "Speak new translations", icon: aloud ? VolumeX : Volume2, onSelect: () => { setAloud(!aloud); if (aloud) stopSpeaking(); } },
        { label: all ? "Stop playing" : "Play all translations", icon: all ? Pause : Play, onSelect: () => { void playAll(); } },
        { label: "Ask Tara about this", icon: MessageCircle, onSelect: askAbout },
        { label: project?.archived ? "Bring back" : "Archive", icon: project?.archived ? ArchiveRestore : Archive, onSelect: () => { void act(async () => { await interpreterClient.change(id, { archived: !project?.archived }); }); } },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1), separated: true },
      ]}
    />
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        {project ? <div className="flex items-center gap-2">
          <p className="flex-1 text-xs text-muted-foreground">{pairName(project.pair)}{aloud ? " · speaking translations" : ""}</p>
          {pieces.length > 3 ? <label className="flex items-center gap-1 text-xs text-muted-foreground"><Search aria-hidden="true" className="size-3.5" />
            <Input value={find} onChange={(event) => setFind(event.target.value)} placeholder="Find" aria-label="Find in this project" className="h-8 w-28" /></label> : null}
        </div> : null}
        {voiceMissing ? <p className="text-xs text-muted-foreground">This device has no voice for one of the languages, so its translations cannot be read aloud here.</p> : null}
        {needle && shown.length === 0 ? <p className="text-sm text-muted-foreground">Nothing matches “{find.trim()}”.</p> : null}
        {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
        {!project && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {project?.pieces.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Nothing yet. Press the microphone and speak (pauses are skipped, each stretch of speech becomes a piece), or type a line below.</p> : null}
        {shown.map((piece) => <PieceView key={piece.id} piece={piece} playing={playing === piece.id} onPlay={into(piece) && hasVoice(into(piece)!) ? () => { void play(piece); } : undefined} onExplain={() => explain(piece)} onCorrect={(words) => correct(piece, words)} onRemove={() => removePiece(piece)} onUndo={() => undoPiece(piece)} />)}
        {waiting > 0 ? <p className="text-sm text-muted-foreground">Listening to {waiting === 1 ? "it" : `${waiting} pieces`}…</p> : null}
        <div ref={end} />
      </div>
    </ScrollArea>
    <div className="flex flex-col gap-2 border-t border-border p-3">
      {problem || heardProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? heardProblem}</p> : null}
      <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void send(); }}>
        <Button type="button" variant={recording ? "destructive" : "accent"} size="icon" className="size-10 shrink-0" disabled={busy && !recording} aria-label={recording ? "Stop and interpret" : "Record"}
          onClick={() => { if (recording) finish(); else void start(); }}>
          {recording ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </Button>
        {recording ? <span className="flex flex-1 items-center gap-2 text-sm tabular-nums text-muted-foreground" aria-live="off">
          <span aria-hidden="true" className={`size-2 rounded-full ${speaking ? "bg-destructive" : "bg-muted-foreground/40"}`} />
          {speaking ? "Hearing speech" : "Listening, silence is skipped"} · {seconds}s
        </span> : <>
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Or type a line to translate" maxLength={4000} aria-label="Text to translate" className="min-w-0 flex-1" />
          <Button type="submit" size="icon" variant="ghost" className="size-10 shrink-0" disabled={busy || !text.trim()} aria-label="Translate"><Send aria-hidden="true" /></Button>
        </>}
      </form>
    </div>
  </>;
}

const LANGUAGE: Record<Piece["language"], string> = { th: "Thai", en: "English", my: "Burmese", none: "No speech" };

function PieceView({ piece, playing, onPlay, onExplain, onCorrect, onRemove, onUndo }: {
  piece: Piece; playing: boolean; onPlay?: () => void; onExplain: () => void;
  onCorrect: (words: { transcript?: string; translation?: string }) => void; onRemove: () => void; onUndo: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [transcript, setTranscript] = useState(piece.transcript);
  const [translation, setTranslation] = useState(piece.translation);
  if (piece.language === "none") return <p className="text-xs text-muted-foreground">No speech heard.</p>;
  const turns = piece.turns.length > 1 ? piece.turns : [{ speaker: "", transcript: piece.transcript, translation: piece.translation }];
  return <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
    <div className="flex items-center gap-1">
      <span className="flex-1 text-xs text-muted-foreground">{LANGUAGE[piece.language]}{piece.source === "text" ? " · typed" : ""}</span>
      {onPlay ? <Button type="button" size="icon" variant="ghost" className="size-10 @md:size-8" onClick={onPlay} aria-label={playing ? "Stop reading" : "Read the translation aloud"}>{playing ? <Pause aria-hidden="true" /> : <Volume2 aria-hidden="true" />}</Button> : null}
      <Button type="button" size="icon" variant="ghost" className="size-10 @md:size-8" onClick={() => { setTranscript(piece.transcript); setTranslation(piece.translation); setEditing(!editing); }} aria-label="Correct this piece"><Pencil aria-hidden="true" /></Button>
      <Button type="button" size="icon" variant="ghost" className="size-10 @md:size-8" onClick={onExplain} aria-label="What did they mean? Ask Tara"><Lightbulb aria-hidden="true" /></Button>
    </div>
    {editing ? <form className="flex flex-col gap-2" onSubmit={(event) => {
      event.preventDefault();
      onCorrect({ ...(transcript !== piece.transcript ? { transcript } : {}), ...(translation !== piece.translation ? { translation } : {}) });
      setEditing(false);
    }}>
      <Textarea rows={2} lang={piece.language} value={transcript} onChange={(event) => setTranscript(event.target.value)} aria-label="What was said" />
      <Textarea rows={2} value={translation} onChange={(event) => setTranslation(event.target.value)} aria-label="Translation" />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="accent" className="h-10 @md:h-8" disabled={(transcript === piece.transcript && translation === piece.translation) || !transcript.trim() || !translation.trim()}>Save correction</Button>
        <Button type="button" size="sm" variant="ghost" className="h-10 @md:h-8" onClick={() => { onUndo(); setEditing(false); }}><Undo2 aria-hidden="true" />Put back earlier words</Button>
        <Button type="button" size="sm" variant="ghost" className="h-10 @md:h-8" onClick={() => { onRemove(); setEditing(false); }}><Trash2 aria-hidden="true" />Remove</Button>
      </div>
      <p className="text-xs text-muted-foreground">Changing the words clears who spoke. Removing hides the piece; nothing is deleted.</p>
    </form> : null}
    {editing ? null : turns.map((turn, index) => <div key={index} className="flex flex-col gap-0.5">
      <p lang={piece.language} className="text-sm">{turn.speaker ? <b className="mr-1 text-muted-foreground">{turn.speaker}</b> : null}{turn.transcript}</p>
      {turn.translation ? <p className="text-sm text-muted-foreground">{turn.translation}</p> : null}
    </div>)}
  </div>;
}
