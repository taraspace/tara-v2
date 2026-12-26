"use client";

import type { Artifact, ArtifactSummary } from "@tara/sdk";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Ellipsis, Search, Sparkles, Trash2 } from "lucide-react";

import { SignedIn } from "@/components/account/signed-in";
import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { ArtifactFrame } from "@/components/panel/artifact-frame";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { artifactsClient, cachedArtifact, forgetArtifact, listed, prefetchArtifact, readArtifact } from "@/lib/artifacts/client";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { usePanelStore } from "@/stores/panel-store";

const IDEA = "Make me an artifact: ";
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function ArtifactsApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const open = usePanelStore((state) => state.artifact);
  const setArtifact = usePanelStore((state) => state.setArtifact);
  const changed = usePanelStore((state) => state.changed);

  return <SignedIn>
    {() => open
      ? <Viewer key={open} bar={bar} id={open} changed={changed} onBack={() => setArtifact(null)} />
      : <List changed={changed} onOpen={setArtifact} onText={onText} />}
  </SignedIn>;
}

function List({ changed, onOpen, onText }: { changed: number; onOpen: (id: string) => void; onText: (text: string) => void }) {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState<{ archived: boolean; artifacts: ArtifactSummary[] } | undefined>(() => {
    const known = listed.get(false);
    return known ? { archived: false, artifacts: known } : undefined;
  });
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    artifactsClient.list(archived).then(
      (artifacts) => {
        listed.set(archived, artifacts);
        if (!stale) { setLoaded({ archived, artifacts }); setProblem(null); }
        // The few at the top are the likeliest to be opened.
        if (!stale && !archived) artifacts.slice(0, 3).forEach((artifact) => prefetchArtifact(artifact.id));
      },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [archived, changed]);

  const all = loaded?.archived === archived ? loaded.artifacts : listed.get(archived);
  const needle = query.trim().toLowerCase();
  const artifacts = all && needle ? all.filter((artifact) => artifact.title.toLowerCase().includes(needle)) : all;

  return <ScrollArea className="flex-1">
    <div className="@container space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{archived ? "Archived" : "Library"}</h2>
          {all ? <p className="text-xs text-muted-foreground">{all.length} {all.length === 1 ? "artifact" : "artifacts"}</p> : null}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setArchived(!archived); setQuery(""); }}>{archived ? "Show active" : "Show archived"}</Button>
      </div>
      {all && all.length > 4 ? <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search artifacts" aria-label="Search artifacts" className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
      </div> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!artifacts && !problem ? <ul className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3" aria-label="Loading artifacts" aria-busy="true">
        {[0, 1, 2, 3].map((row) => <li key={row}><Skeleton className="h-24 rounded-2xl" style={{ animationDelay: `${row * 120}ms` }} /></li>)}
      </ul> : null}
      {artifacts?.length === 0 ? <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{needle ? "No artifact matches." : archived ? "Nothing is archived." : "Nothing yet. Ask Tara in the chat to make a game, a tool or a beat."}</p> : null}
      <ul className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
        {artifacts?.map((artifact) => <li key={artifact.id} className="relative">
          <button type="button" onClick={() => onOpen(artifact.id)} onPointerEnter={() => prefetchArtifact(artifact.id)} onPointerDown={() => prefetchArtifact(artifact.id)} onFocus={() => prefetchArtifact(artifact.id)} className="group flex min-h-24 w-full flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-3.5 pr-11 text-left outline-none transition-[border-color,transform,box-shadow] duration-150 hover:border-accent/60 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100">
            <span className="flex items-start gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-sm font-semibold uppercase text-accent">{artifact.title.trim().charAt(0) || "A"}</span>
              <span className="line-clamp-2 min-w-0 pt-1 text-sm font-medium leading-snug">{artifact.title}</span>
            </span>
            <span className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Updated {day(artifact.updated_at)}</span>
              <span className="rounded-pill bg-muted px-2 py-0.5">v{artifact.version}</span>
            </span>
          </button>
          <span className="absolute right-1 top-1">
            <CardMenu artifact={artifact} onProblem={setProblem} />
          </span>
        </li>)}
      </ul>
      {archived ? null : <Button type="button" variant="outline" size="sm" onClick={() => onText(IDEA)}><Sparkles aria-hidden="true" />Ask Tara to make one</Button>}
    </div>
  </ScrollArea>;
}

/** The lists read again after a change. */
const listsChanged = () => usePanelStore.setState((state) => ({ changed: state.changed + 1 }));

/** Asks, then deletes for good. False when the person said no. */
async function deleteArtifact({ id, title }: ArtifactSummary) {
  if (!await confirmAction({
    title: `Delete "${title}"?`,
    description: "It goes with all its versions and cannot be brought back. To only hide it, archive it.",
    confirm: "Delete",
    destructive: true,
  })) return false;
  await artifactsClient.remove(id);
  forgetArtifact(id);
  return true;
}

function CardMenu({ artifact, onProblem }: { artifact: ArtifactSummary; onProblem: (problem: string | null) => void }) {
  const run = async (change: () => Promise<unknown>) => {
    try {
      onProblem(null);
      if (await change() !== false) listsChanged();
    } catch (failure) {
      onProblem(errorText(failure));
    }
  };
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon" className="size-10 text-muted-foreground" aria-label={`Actions for ${artifact.title}`} />}>
      <Ellipsis aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onClick={() => void run(() => artifactsClient.archive(artifact.id, !artifact.archived))}>
        {artifact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}{artifact.archived ? "Restore" : "Archive"}
      </DropdownMenuItem>
      <DropdownMenuItem className="text-destructive" onClick={() => void run(() => deleteArtifact(artifact))}><Trash2 aria-hidden="true" />Delete</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

const VIEWS = [["preview", "Preview"], ["code", "Code"], ["versions", "Versions"]] as const;
type View = (typeof VIEWS)[number][0];

function Viewer({ bar, id, changed, onBack }: { bar: HTMLElement | null; id: string; changed: number; onBack: () => void }) {
  // A copy read earlier shows at once; the read below brings it up to date.
  const [artifact, setArtifact] = useState<Artifact | undefined>(() => cachedArtifact(id));
  /** Null follows the newest. */
  const [version, setVersion] = useState<number | null>(null);
  const [view, setView] = useState<View>("preview");
  const [file, setFile] = useState("App.jsx");
  const [problem, setProblem] = useState<string | null>(null);
  const [broke, setBroke] = useState<{ of: string; message: string }>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let stale = false;
    (version === null ? readArtifact(id) : artifactsClient.read(id, version)).then(
      (read) => { if (!stale) { setArtifact(read); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [id, version, changed, reload]);

  const act = async (change: () => Promise<unknown>) => {
    try {
      await change();
      setVersion(null);
      setReload((now) => now + 1);
      listsChanged();
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  const remove = async (gone: Artifact) => {
    try {
      if (!await deleteArtifact(gone)) return;
      onBack();
      listsChanged();
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  const shown = artifact ? `${artifact.id}:${artifact.shown}` : "";
  const code = artifact ? (artifact.files[file] ?? artifact.files["App.jsx"] ?? "") : "";

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: "Artifacts", onSelect: onBack }, { label: artifact?.title ?? "Artifact" }]}
      views={{ value: view, options: VIEWS, onChange: setView }}
      menu={artifact ? [{ label: artifact.archived ? "Restore" : "Archive", icon: artifact.archived ? ArchiveRestore : Archive, onSelect: () => void act(() => artifactsClient.archive(id, !artifact.archived)) }, { label: "Delete", icon: Trash2, onSelect: () => void remove(artifact) }] : []}
    />
    {artifact && artifact.shown !== artifact.version ? <p role="status" className="border-b border-border px-3 py-1 text-xs text-muted-foreground">Looking at v{artifact.shown}</p> : null}
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {!artifact ? (problem ? null : <div className="flex flex-1 flex-col gap-3 p-3" aria-busy="true" aria-label="Loading artifact">
      <Skeleton className="h-5 w-1/3" />
      <Skeleton className="min-h-40 flex-1 rounded-xl" />
    </div>) : view === "preview" ? <>
      {broke?.of === shown ? <p role="alert" className="max-h-24 overflow-hidden px-3 py-2 text-xs text-destructive">{broke.message} Tell Tara what you see and ask for a fix.</p> : null}
      <ArtifactFrame files={artifact.files} onError={(message) => setBroke({ of: shown, message })} />
    </> : view === "code" ? <>
      <div className="flex flex-wrap gap-1 px-2 py-1.5">
        {Object.keys(artifact.files).map((path) => <Button key={path} type="button" size="xs" variant={path === file ? "secondary" : "ghost"} aria-pressed={path === file} onClick={() => setFile(path)}>{path}</Button>)}
      </div>
      <ScrollArea className="flex-1" orientation="both">
        <pre className="p-3 font-mono text-xs leading-relaxed text-foreground">{code}</pre>
      </ScrollArea>
    </> : <ScrollArea className="flex-1">
      <ul className="space-y-2 p-3">
        {artifact.versions.map((entry) => <li key={entry.number} className="flex items-center gap-2 rounded-lg border border-border p-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">v{entry.number} · {entry.by === "tara" ? "Tara" : "You"} · {day(entry.created_at)}</p>
            {entry.note ? <p className="truncate text-xs text-muted-foreground">{entry.note}</p> : null}
          </div>
          <Button type="button" size="xs" variant="outline" onClick={() => { setVersion(entry.number); setView("preview"); }}>View</Button>
          {entry.number === artifact.version || artifact.archived ? null : <Button type="button" size="xs" variant="ghost" onClick={() => void act(() => artifactsClient.revert(id, entry.number))}>Restore</Button>}
        </li>)}
      </ul>
    </ScrollArea>}
  </div>;
}
