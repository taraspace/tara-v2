"use client";

/** Connectors: the services a person lets Tara use. Connected shows theirs, Explore every one there is, and each opens
 * to its own page with its tools (`connector-page.tsx`). Servers people add themselves sit beside them (`connector-servers.tsx`). The core keeps the sign-ins; this screen only asks. */
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { ConnectButton, ConnectorPage, GoogleNote, SearchField, ServiceIcon, Status } from "@/components/panel/connector-page";
import { AddServer, ServerCards, ServerPage } from "@/components/panel/connector-servers";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { grouped, send, signIn, signInOwn, type Connector, type OwnServer } from "@/lib/connectors";

type View = "connected" | "explore";

/** How a sign-in went, in the words the core puts in the address (`connect=...`). */
const OUTCOMES: Record<string, string> = {
  refused: "You did not allow access, so nothing was connected.",
  expired: "That sign-in ran out or was started in another browser. Press Connect to start again.",
};

export function ConnectorsApp({ bar }: { bar: HTMLElement | null }) {
  const [list, setList] = useState<Connector[]>();
  /** Servers they added themselves; undefined where the server does not let people add any. */
  const [own, setOwn] = useState<OwnServer[]>();
  const [ownId, setOwnId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<View>();
  const [openId, setOpenId] = useState<string>();
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let stale = false;
    send("/v1/connectors").then(
      (body: { connectors: Connector[] }) => { if (!stale) setList(body.connectors); },
      (problem: Error) => { if (!stale) setError(problem.message); },
    );
    send("/v1/mcp-servers").then((body: { enabled: boolean; servers: OwnServer[] }) => { if (!stale) setOwn(body.enabled ? body.servers : undefined); }, () => {});
    return () => { stale = true; };
  }, [again]);

  useEffect(() => {
    // Back from a service's sign-in page: open that service, and say so if it did not work.
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("connect");
    const mcp = url.searchParams.get("mcp");
    if (outcome) {
      const id = url.searchParams.get("connector");
      // The address is the browser's, read once after the first render (never on the server).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (id) setOpenId(id);
      if (outcome !== "ok") setError(OUTCOMES[outcome] ?? "The service did not finish the sign-in. Try again in a moment.");
      url.searchParams.delete("connect");
      url.searchParams.delete("connector");
      window.history.replaceState(null, "", url.pathname + url.search);
    } else if (mcp) {
      const id = url.searchParams.get("mcp_server");
      if (id) setOwnId(id);
      if (mcp !== "ok") setError("The sign-in to your server did not finish. Open it and sign in again.");
      url.searchParams.delete("mcp");
      url.searchParams.delete("mcp_server");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }, []);

  const refresh = useCallback(() => setAgain((count) => count + 1), []);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const connect = (id: string) => void run(() => signIn(id));
  const disconnect = (id: string) => void run(() => send(`/v1/connectors/${id}`, { method: "DELETE" }));

  const mine = list?.filter((item) => item.connected) ?? [];
  const count = mine.length + (own?.length ?? 0);
  // Someone with nothing connected starts where there is something to do.
  const view: View = picked ?? (list && !count ? "explore" : "connected");
  const open = list?.find((item) => item.id === openId);
  const server = own?.find((item) => item.id === ownId);
  const home = () => { setOpenId(undefined); setOwnId(undefined); setAdding(false); setError(undefined); };
  const show = (next: View) => { setPicked(next); home(); setError(undefined); };
  const menu = [{ label: "Refresh", icon: RefreshCw, onSelect: () => { setError(undefined); refresh(); } }];
  const options: (readonly [View, string])[] = [["connected", count ? `Connected ${count}` : "Connected"], ["explore", "Explore"]];
  const problem = error ? <p role="alert" className="rounded-xl border border-border bg-card p-3 text-sm text-destructive">{error}</p> : null;

  if (open) return <ScrollArea key={open.id} className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Connectors", onSelect: home }, { label: open.name }]} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-4 p-4">
      {problem}
      <ConnectorPage connector={open} busy={busy} onSignIn={connect} onDisconnect={disconnect} onEnded={refresh} />
    </div>
  </ScrollArea>;

  if (server || adding) return <ScrollArea key={server?.id ?? "new"} className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Connectors", onSelect: home }, { label: server?.name ?? "Add your own" }]} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-4 p-4">
      {problem}
      {server
        ? <ServerPage server={server} busy={busy}
          onSignIn={() => void run(() => signInOwn(server))}
          onChange={(patch) => void run(() => send(`/v1/mcp-servers/${server.id}`, { method: "PATCH", body: JSON.stringify(patch) }))}
          onRemove={() => void run(async () => { await send(`/v1/mcp-servers/${server.id}`, { method: "DELETE" }); home(); })} />
        : <AddServer busy={busy} onAdd={(body) => void run(async () => {
          const { id } = await send("/v1/mcp-servers", { method: "POST", body: JSON.stringify(body) }) as { id: string };
          setOwnId(id);
          setAdding(false);
        })} />}
    </div>
  </ScrollArea>;

  const groups = grouped(list ?? [], find);
  return <ScrollArea className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Connectors" }]} views={{ value: view, options, onChange: show }} menu={menu} />
    <div className="@container mx-auto w-full max-w-4xl space-y-5 p-4">
      {problem}
      {!list ? (error ? null : <div role="status" aria-label="Loading" className="space-y-3">
        <Skeleton className="h-18" /><Skeleton className="h-18" /><Skeleton className="h-18" />
      </div>) : view === "connected" ? <>
        {mine.length ? <Cards items={mine} quiet busy={busy} onOpen={setOpenId} onSignIn={connect} /> : null}
        {own?.length ? <section aria-label="Your own servers" className="space-y-2">
          <h3 className="text-sm font-medium">Your own servers</h3>
          <ServerCards servers={own} onOpen={setOwnId} />
        </section> : null}
        {count ? null : <div className="space-y-3 rounded-xl border border-dashed border-border p-6 text-center">
            <p className="text-sm">Nothing is connected yet. Connect a service and Tara can look things up in it, and change things when you say yes.</p>
            <Button variant="accent" size="sm" onClick={() => show("explore")}>Explore services</Button>
        </div>}
        {count ? <Button variant="outline" className="w-full" onClick={() => show("explore")}>Connect another service</Button> : null}
      </> : <>
        <SearchField value={find} onChange={setFind} label="Search services" />
        {groups.length ? null : <p className="text-sm text-muted-foreground">No service matches.</p>}
        {groups.map(([title, items]) => <section key={title} aria-label={title} className="space-y-2">
          <h3 className="text-sm font-medium">{title}</h3>
          {title === "Google" ? <GoogleNote /> : null}
          <Cards items={items} busy={busy} onOpen={setOpenId} onSignIn={connect} />
        </section>)}
        {own ? <section aria-label="Your own" className="space-y-2">
          <h3 className="text-sm font-medium">Your own</h3>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border p-3">
            <p className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">Not listed here? Add any MCP server by its address.</p>
            <Button variant="outline" size="sm" onClick={() => { setError(undefined); setAdding(true); }}>Add your own</Button>
          </div>
        </section> : null}
      </>}
    </div>
  </ScrollArea>;
}

function Cards({ items, quiet, busy, onOpen, onSignIn }: { items: Connector[]; /** They are all connected, so only a sign-in that ended is worth saying. */ quiet?: boolean; busy: boolean; onOpen: (id: string) => void; onSignIn: (id: string) => void }) {
  return <ul className="grid gap-3 @2xl:grid-cols-2">
    {items.map((item) => <li key={item.id} className="relative flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-card-foreground hover:bg-muted">
      <ServiceIcon id={item.id} />
      <div className="min-w-0 flex-1">
        {/* The button covers the whole card, so a tap anywhere opens the service. */}
        <button type="button" onClick={() => onOpen(item.id)} className="block max-w-full text-left text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">{item.name}</button>
        <p className="text-sm text-muted-foreground">{item.description}</p>
        {item.needsSignIn || (!quiet && (item.connected || !item.canSignIn)) ? <p className="mt-0.5 text-sm text-muted-foreground"><Status connector={item} /></p> : null}
      </div>
      <ConnectButton connector={item} busy={busy} onSignIn={onSignIn} className="relative z-10" />
      {item.connected && !item.needsSignIn ? <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : null}
    </li>)}
  </ul>;
}
