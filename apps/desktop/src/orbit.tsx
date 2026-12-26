import { type AppSummary, type Artifact, type ArtifactSummary } from "@tara/sdk";
import { buildRunnerHtml, RUNNER_ERROR, RUNNER_READY } from "@tara/ui/artifacts/runner";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { ArrowLeft, LoaderCircle, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ActionsApp } from "./actions";
import { apps, artifacts, baseUrl, errorText } from "./host";

// The app serves the runner page itself (a custom scheme: http://tararunner.localhost on Windows, tararunner://localhost elsewhere).
const RUNNER_URL = /Windows/i.test(navigator.userAgent) ? "http://tararunner.localhost/" : "tararunner://localhost/";
const HOST_READY = "tara-runner-host-ready";
const SEND_HTML = "tara-runner-html";
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// What was read this run, so opening one again shows it at once while a fresh read runs.
let listCache: ArtifactSummary[] | undefined;
const readCache = new Map<string, Artifact>();
const reading = new Map<string, Promise<Artifact>>();
function read(id: string) {
  const now = reading.get(id);
  if (now) return now;
  const next = artifacts.read(id).then((artifact) => { readCache.set(id, artifact); return artifact; }).finally(() => reading.delete(id));
  reading.set(id, next);
  return next;
}

/**
 * Runs artifact code. The app's own security rules (CSP) forbid inline scripts and eval, which artifacts need, so the
 * code never runs on the app's page: a sandboxed frame (`allow-scripts`, never `allow-same-origin`) loads one small
 * page from the website and is sent the finished runner page. It has an opaque origin and no network.
 */
function Frame({ files, onError }: { files: Record<string, string>; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => buildRunnerHtml(files, baseUrl), [files]);
  const [up, setUp] = useState<string | null>(null);
  const starting = up !== html;

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string; message?: unknown } | null;
      if (data?.type === HOST_READY) frame.current?.contentWindow?.postMessage({ type: SEND_HTML, html }, "*");
      else if (data?.type === RUNNER_READY) setUp(html);
      else if (data?.type === RUNNER_ERROR && typeof data.message === "string") { setUp(html); onError(data.message); }
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [html, onError]);

  // A frame that never says it is up (the website lacks the page, or the network is down) must not spin forever.
  useEffect(() => {
    if (!starting) return;
    const wait = setTimeout(() => onError("The artifact page did not load. Check your connection, or the website may not have the artifact runner yet."), 12_000);
    return () => clearTimeout(wait);
  }, [starting, html, onError]);

  return <div className="relative flex min-h-0 flex-1 flex-col">
    <iframe ref={frame} key={html} title="Artifact" sandbox="allow-scripts allow-pointer-lock" referrerPolicy="no-referrer" src={RUNNER_URL} className={`min-h-0 w-full flex-1 border-0 bg-white transition-opacity duration-200 ${starting ? "opacity-0" : "opacity-100"}`} />
    {starting ? <div role="status" className="absolute inset-0 grid place-items-center bg-background">
      <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground"><LoaderCircle className="size-6 animate-spin text-accent" aria-hidden="true" /><span>Starting…</span></div>
    </div> : null}
  </div>;
}

function Viewer({ id, onBack }: { id: string; onBack: () => void }) {
  const [artifact, setArtifact] = useState<Artifact | undefined>(() => readCache.get(id));
  const [problem, setProblem] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    setDeleting(true);
    try {
      await artifacts.remove(id);
      readCache.delete(id);
      listCache = listCache?.filter((one) => one.id !== id);
      onBack();
    } catch (failure) {
      setProblem(errorText(failure));
      setDeleting(false);
    }
  };
  const fail = useCallback((message: string) => setRunError(message), []);

  useEffect(() => {
    let stale = false;
    read(id).then((next) => { if (!stale) setArtifact(next); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex h-10 shrink-0 items-center gap-2 px-2">
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the library" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{artifact?.title ?? "Artifact"}</span>
      {artifact ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">v{artifact.shown}</span> : null}
      {artifact ? <Button type="button" variant="ghost" size="icon-sm" aria-label="Delete this artifact" onClick={() => setAsking(true)}><Trash2 aria-hidden="true" /></Button> : null}
    </div>
    {asking ? <div role="alertdialog" aria-label="Delete this artifact?" className="mx-3 mb-2 space-y-2 rounded-md border border-border bg-card p-3 text-sm">
      <p>Delete it with all its versions? It cannot be brought back.</p>
      <div className="flex gap-2">
        <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={() => void remove()}>Delete</Button>
        <Button type="button" variant="outline" size="sm" disabled={deleting} onClick={() => setAsking(false)}>Cancel</Button>
      </div>
    </div> : null}
    {problem ? <p role="alert" className="px-4 text-sm text-destructive">{problem}</p> : null}
    {runError ? <p role="alert" className="mx-3 mb-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{runError}</p> : null}
    {artifact ? <Frame files={artifact.files} onError={fail} /> : !problem ? <div className="grid flex-1 place-items-center"><LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-hidden="true" /></div> : null}
  </div>;
}

function Library({ onOpen }: { onOpen: (id: string) => void }) {
  const [archived, setArchived] = useState(false);
  const [list, setList] = useState<ArtifactSummary[] | undefined>(listCache);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const next = await artifacts.list(archived);
      if (!archived) listCache = next;
      setList(next);
      setProblem(null);
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  }, [archived]);
  useEffect(() => { if (archived) setList(undefined); void load(); }, [archived, load]);

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-3 p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{archived ? "Archived" : "Library"}</h2>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => setArchived(!archived)}>{archived ? "Show active" : "Show archived"}</Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh" disabled={busy} onClick={() => void load()}><RefreshCw className={busy ? "animate-spin" : ""} aria-hidden="true" /></Button>
        </div>
      </div>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {list?.length === 0 ? <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">{archived ? "Nothing is archived." : "Nothing yet. Ask Tara in the chat to make a game, a tool or a beat."}</p> : null}
      <ul className="flex flex-col gap-2">
        {list?.map((artifact) => <li key={artifact.id}>
          <button type="button" onClick={() => onOpen(artifact.id)} onPointerEnter={() => void read(artifact.id).catch(() => {})} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent/15 text-sm font-semibold uppercase text-accent">{artifact.title.trim().charAt(0) || "A"}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{artifact.title}</span><span className="block text-xs text-muted-foreground">Updated {day(artifact.updated_at)} · v{artifact.version}</span></span>
          </button>
        </li>)}
      </ul>
    </div>
  </ScrollArea>;
}

let appsCache: AppSummary[] | undefined;

/** Every Orbit app the core has. Artifacts has its own screen; the rest run through their actions. */
function Home({ onOpen }: { onOpen: (app: AppSummary) => void }) {
  const [list, setList] = useState<AppSummary[] | undefined>(appsCache);
  const [search, setSearch] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { apps.list().then((next) => { appsCache = next; setList(next); }, (failure) => setProblem(errorText(failure))); }, []);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((app) => words.every((word) => `${app.name} ${app.description} ${app.keywords.join(" ")}`.toLowerCase().includes(word)));
  shown.sort((a, b) => Number(b.app === "artifacts") - Number(a.app === "artifacts"));
  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-3 p-3">
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search apps" aria-label="Search apps" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!list && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      <ul className="grid grid-cols-2 gap-2">
        {shown.map((app) => <li key={app.app}>
          <button type="button" onClick={() => onOpen(app)} className="flex h-full w-full flex-col gap-1 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
            <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-accent/15 text-sm font-semibold uppercase text-accent">{app.name.charAt(0)}</span>
            <span className="truncate text-sm font-medium">{app.name}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{app.description}</span>
          </button>
        </li>)}
      </ul>
    </div>
  </ScrollArea>;
}

/** The panel beside the chat: every Orbit app from the core list. Artifacts has a screen of its own. */
export function OrbitPanel({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState<AppSummary | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const back = () => { if (viewing) setViewing(null); else setOpen(null); };
  return <aside aria-label="Orbit" className="hidden w-[min(34rem,45%)] shrink-0 flex-col border-l border-border bg-background lg:flex">
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
      {open ? <Button type="button" variant="ghost" size="sm" onClick={back}><ArrowLeft aria-hidden="true" />{viewing ? open.name : "Apps"}</Button> : <span className="px-1 text-sm font-medium">Orbit</span>}
      {open && !viewing ? <span className="min-w-0 flex-1 truncate text-sm font-medium">{open.name}</span> : <span className="flex-1" />}
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Close Orbit" onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
    {!open ? <Home onOpen={setOpen} />
      : open.app === "artifacts" ? (viewing ? <Viewer key={viewing} id={viewing} onBack={() => setViewing(null)} /> : <Library onOpen={setViewing} />)
        : <ActionsApp key={open.app} app={open.app} />}
  </aside>;
}
