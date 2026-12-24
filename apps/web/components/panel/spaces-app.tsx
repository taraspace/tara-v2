"use client";

import type { SpaceSummary } from "@tara/sdk";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Archive, Plus, Sparkles } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { SpaceView } from "@/components/panel/space-view";
import { Badge } from "@tara/ui/ui/badge";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { DOORS, spacesClient } from "@/lib/spaces/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const IDEA = "Make me a Space for ";

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Spaces in Orbit: yours, the ones you were invited to, and the public ones. */
export function SpacesApp({ bar, onText }: Props) {
  const open = usePanelStore((state) => state.space);
  const setSpace = usePanelStore((state) => state.setSpace);
  const viewer = useWorkspaceStore((state) => state.viewer.status);

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  const guest = viewer !== "user";
  // Signing in or out starts over: what may be seen changes with it.
  return open
    ? <SpaceView key={`${open}:${guest}`} slug={open} guest={guest} bar={bar} onBack={() => setSpace(null)} onText={onText} />
    : <List key={String(guest)} guest={guest} bar={bar} onOpen={setSpace} onText={onText} />;
}

type Shelf = "mine" | "joined" | "explore";
const SHELVES: readonly (readonly [Shelf, string])[] = [["mine", "Yours"], ["joined", "Joined"], ["explore", "Explore"]];

type Lists = { mine: SpaceSummary[]; joined: SpaceSummary[]; explore: SpaceSummary[]; storing: boolean };

function List({ guest, bar, onOpen, onText }: Props & { guest: boolean; onOpen: (slug: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "spaces");
  const pathname = usePathname();
  const [shelf, setShelf] = useState<Shelf>(guest ? "explore" : "mine");
  const [archived, setArchived] = useState(false);
  const [making, setMaking] = useState(false);
  const [loaded, setLoaded] = useState<{ archived: boolean; lists: Lists }>();
  const [problem, setProblem] = useState<string | null>(null);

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
  const spaces = lists?.[shelf];
  const empty = shelf === "mine" ? (archived ? "Nothing is archived." : "No Spaces yet.") : shelf === "joined" ? "Nobody has invited you to a Space yet." : "No public Spaces yet.";

  return <ScrollArea className="flex-1">
    {guest ? null : <AppBar slot={bar} menu={[
      { label: archived ? "Show active" : "Show archived", icon: Archive, onSelect: () => { setShelf("mine"); setArchived(!archived); } },
      { label: "Ask Tara to make one", icon: Sparkles, onSelect: () => onText(IDEA) },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New</Button>
    </AppBar>}
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      {guest ? <p className="text-sm text-muted-foreground">
        <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to make a Space of your own.
      </p> : <div role="group" aria-label="Which Spaces" className="flex gap-1">
        {SHELVES.map(([id, label]) => <Button key={id} type="button" size="xs" variant={shelf === id ? "secondary" : "ghost"} aria-pressed={shelf === id} onClick={() => setShelf(id)}>{id === "mine" && archived ? "Archived" : label}</Button>)}
      </div>}
      {making ? <NewSpace onClose={() => setMaking(false)} onMade={(slug) => { setMaking(false); onOpen(slug); }} /> : null}
      {lists && !lists.storing ? <p role="status" className="text-xs text-muted-foreground">File storage is not set up, so Spaces cannot take files.</p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!spaces && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {spaces?.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : null}
      {spaces?.length === 0 && shelf === "mine" && !archived && !making ? <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="accent" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New Space</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onText(IDEA)}><Sparkles aria-hidden="true" />Ask Tara to make one</Button>
      </div> : null}
      <ul className="space-y-2">
        {spaces?.map((space) => <li key={space.slug}>
          <button type="button" onClick={() => onOpen(space.slug)} className="w-full space-y-1 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-medium">{space.name}</span>
              {shelf === "mine" ? <Badge variant={space.door === "private" ? "secondary" : "outline"}>{DOORS[space.door].name}</Badge> : <span className="shrink-0 truncate text-xs text-muted-foreground">{space.owner}</span>}
            </span>
            {space.summary ? <span className="line-clamp-2 text-xs text-muted-foreground">{space.summary}</span> : null}
          </button>
        </li>)}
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
