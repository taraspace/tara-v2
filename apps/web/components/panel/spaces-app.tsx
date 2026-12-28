"use client";

import type { SpaceFile, SpaceSummary } from "@tara/sdk";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Archive, Folder, FolderLock, Plus, Search, Sparkles } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Thumb } from "@/components/panel/space-files";
import { SpaceView } from "@/components/panel/space-view";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { errorText } from "@/lib/api";
import { when } from "@/lib/spaces/browse";
import { DOORS, spacesClient } from "@/lib/spaces/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const IDEA = "Make me a Space for ";

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Spaces in Orbit: yours, the ones you were invited to, and the public ones. */
export function SpacesApp({ bar, onText }: Props) {
  const open = usePanelStore((state) => state.space);
  // A file tapped among the recent ones or in the chat: its Space opens on it.
  const file = usePanelStore((state) => state.spaceFile);
  const showSpaceFile = usePanelStore((state) => state.showSpaceFile);
  const first = file?.space === open ? file : undefined;
  const setSpace = usePanelStore((state) => state.setSpace);
  const viewer = useWorkspaceStore((state) => state.viewer.status);

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  const guest = viewer !== "user";
  // Signing in or out starts over: what may be seen changes with it.
  return open
    ? <SpaceView key={`${open}:${guest}:${first?.at ?? ""}`} slug={open} first={first} guest={guest} bar={bar} onBack={() => setSpace(null)} onText={onText} />
    : <List key={String(guest)} guest={guest} bar={bar} onOpen={(slug, picked) => { if (picked) showSpaceFile({ space: slug, id: picked.id, name: picked.name }); else setSpace(slug); }} onText={onText} />;
}

type Shelf = "mine" | "joined" | "explore";
const SHELVES: readonly (readonly [Shelf, string])[] = [["mine", "Yours"], ["joined", "Joined"], ["explore", "Explore"]];

/** Recent files come from the Spaces changed last: a few small requests, not one for every Space. */
const RECENT_SPACES = 4;
const RECENT_FILES = 6;
type Recent = { space: SpaceSummary; file: SpaceFile };

type Lists = { mine: SpaceSummary[]; joined: SpaceSummary[]; explore: SpaceSummary[]; storing: boolean };

function List({ guest, bar, onOpen, onText }: Props & { guest: boolean; onOpen: (slug: string, file?: SpaceFile) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "spaces");
  const pathname = usePathname();
  const [shelf, setShelf] = useState<Shelf>(guest ? "explore" : "mine");
  const [archived, setArchived] = useState(false);
  const [making, setMaking] = useState(false);
  const [loaded, setLoaded] = useState<{ archived: boolean; lists: Lists }>();
  const [problem, setProblem] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [recent, setRecent] = useState<Recent[]>([]);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    const own = guest ? Promise.resolve({ spaces: [], joined: [], storing: true }) : spacesClient.mine(archived);
    Promise.all([own, spacesClient.explore()]).then(
      ([{ spaces, joined, storing }, explore]) => { if (!stale) { setLoaded({ archived, lists: { mine: spaces, joined, explore, storing } }); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [guest, archived, changed, looking]);

  const lists = loaded?.archived === archived ? loaded.lists : undefined;
  const asked = words.trim().toLowerCase();
  const spaces = lists?.[shelf].filter((space) => !asked || `${space.name} ${space.summary}`.toLowerCase().includes(asked));

  const mine = lists?.mine;
  useEffect(() => {
    if (guest || archived || !mine) return;
    let stale = false;
    // One Space that fails only leaves its files out.
    void Promise.all(mine.slice(0, RECENT_SPACES).map((space) => spacesClient.files(space.slug).then(({ files }) => files.map((file) => ({ space, file })), () => []))).then((found) => {
      if (!stale) setRecent(found.flat().filter(({ file }) => file.state !== "removed").sort((a, b) => Date.parse(b.file.created_at) - Date.parse(a.file.created_at)).slice(0, RECENT_FILES));
    });
    return () => { stale = true; };
  }, [guest, archived, mine]);
  const empty = shelf === "mine" ? (archived ? "Nothing is archived." : "No Spaces yet.") : shelf === "joined" ? "Nobody has invited you to a Space yet." : "No public Spaces yet.";
  const home = shelf === "mine" && !archived;

  return <ScrollArea className="flex-1">
    {guest ? null : <AppBar slot={bar} menu={[
      { label: archived ? "Show active" : "Show archived", icon: Archive, onSelect: () => { setShelf("mine"); setArchived(!archived); } },
      { label: "Ask Tara to make one", icon: Sparkles, onSelect: () => onText(IDEA) },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New</Button>
    </AppBar>}
    <div className="@container mx-auto w-full max-w-6xl space-y-4 p-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search Spaces" placeholder="Search Spaces" value={words} onChange={(event) => setWords(event.target.value)} className="pl-9" />
      </div>
      {guest ? <p className="text-sm text-muted-foreground">
        <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to make a Space of your own.
      </p> : <div role="group" aria-label="Which Spaces" className="flex gap-1">
        {SHELVES.map(([id, label]) => <Button key={id} type="button" size="xs" variant={shelf === id ? "secondary" : "ghost"} aria-pressed={shelf === id} onClick={() => setShelf(id)}>{id === "mine" && archived ? "Archived" : label}</Button>)}
      </div>}
      {making ? <NewSpace onClose={() => setMaking(false)} onMade={(slug) => { setMaking(false); onOpen(slug); }} /> : null}
      {lists && !lists.storing ? <p role="status" className="text-xs text-muted-foreground">File storage is not set up, so Spaces cannot take files.</p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!spaces && !problem ? <div role="status" aria-label="Loading Spaces" className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">{[0, 1, 2, 3].map((at) => <Skeleton key={at} className="h-16 rounded-xl motion-reduce:animate-none" />)}</div> : null}
      {home && !asked && recent.length ? <section aria-label="Recent files" className="space-y-2">
        <h3 className="text-sm font-medium">Recent files</h3>
        <ul className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @3xl:grid-cols-6">
          {recent.map(({ space, file }) => <li key={file.id}>
            <button type="button" onClick={() => onOpen(space.slug, file)} className="block w-full overflow-hidden rounded-xl border border-border bg-card text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
              <Thumb file={file} className="aspect-[4/3] w-full" />
              <span className="block px-3 py-2">
                <span className="block truncate text-sm font-medium" title={file.name}>{file.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{when(file.created_at)} · {space.name}</span>
              </span>
            </button>
          </li>)}
        </ul>
      </section> : null}
      {home && !asked && recent.length ? <h3 className="text-sm font-medium">Spaces</h3> : null}
      {spaces?.length === 0 ? <p className="text-sm text-muted-foreground">{asked ? `No Space matches “${words.trim()}”.` : empty}</p> : null}
      {spaces?.length === 0 && home && !asked && !making ? <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="accent" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New Space</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onText(IDEA)}><Sparkles aria-hidden="true" />Ask Tara to make one</Button>
      </div> : null}
      <ul className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
        {spaces?.map((space) => {
          const Icon = shelf === "mine" && space.door === "private" ? FolderLock : Folder;
          return <li key={space.slug}>
            <button type="button" onClick={() => onOpen(space.slug)} title={space.summary || undefined} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-5" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{space.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{shelf === "mine" ? DOORS[space.door].name : `By ${space.owner}`} · {when(space.updated_at)}</span>
              </span>
            </button>
          </li>;
        })}
      </ul>
    </div>
  </ScrollArea>;
}

function NewSpace({ onMade, onClose }: { onMade: (slug: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const make = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      onMade((await spacesClient.create({ name, summary })).slug);
    } catch (failure) {
      setProblem(errorText(failure));
      setBusy(false);
    }
  };

  return <form onSubmit={make} className="space-y-2 rounded-xl border border-border bg-card p-3">
    <Input aria-label="Name" placeholder="Name" required maxLength={80} autoFocus value={name} onChange={(event) => setName(event.target.value)} />
    <Input aria-label="What it is for" placeholder="What it is for (optional)" maxLength={300} value={summary} onChange={(event) => setSummary(event.target.value)} />
    <p className="text-xs text-muted-foreground">It starts private. You choose later who can get in.</p>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <div className="flex gap-2">
      <Button type="submit" size="sm" variant="accent" disabled={busy || !name.trim()}>{busy ? "Making…" : "Make Space"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}
