"use client";

/** One service in the Connectors app: what it is for, whether it is connected, and everything Tara can do with it. */
import { useEffect, useState, type ReactNode } from "react";
import { Bug, Cable, CalendarDays, ChevronDown, CircleCheck, Cloud, Contact, Database, FilePenLine, FileText, GitBranch, HardDrive, ListTodo, Mail, MessagesSquare, NotebookPen, Presentation, Search, SquareKanban, Table, Triangle, type LucideIcon } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { inShort, send, splitTools, toolName, type Connector, type ConnectorTool } from "@/lib/connectors";
import { isWide, usePanelStore } from "@/stores/panel-store";

const ICONS: Record<string, LucideIcon> = {
  github: GitBranch, vercel: Triangle, notion: FileText, linear: ListTodo, atlassian: SquareKanban, sentry: Bug, neon: Database, cloudflare: Cloud, colab: NotebookPen,
  gmail: Mail, "google-drive": HardDrive, "google-docs": FilePenLine, "google-sheets": Table, "google-slides": Presentation, "google-calendar": CalendarDays, "google-tasks": CircleCheck, "google-contacts": Contact, "google-chat": MessagesSquare,
};

const isGoogle = (id: string) => id === "gmail" || id === "colab" || id.startsWith("google-");

export function ServiceIcon({ id, large }: { id: string; large?: boolean }) {
  const Icon = ICONS[id] ?? Cable;
  return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-foreground ${large ? "size-12" : "size-10"}`}>
    <Icon className={large ? "size-6" : "size-5"} />
  </span>;
}

export function Status({ connector }: { connector: Connector }) {
  if (connector.needsSignIn) return <span className="text-destructive">Sign in again to keep using it</span>;
  if (connector.connected) return <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />Connected</span>;
  return connector.canSignIn ? <>Not connected</> : <>Not available yet</>;
}

/** The one thing to press for a service that is not in use: connect it, or sign in again. */
export function ConnectButton({ connector, busy, onSignIn, className }: { connector: Connector; busy: boolean; onSignIn: (id: string) => void; className?: string }) {
  if (!connector.canSignIn || (connector.connected && !connector.needsSignIn)) return null;
  return <Button variant="accent" size="sm" className={className} disabled={busy} aria-label={`${connector.needsSignIn ? "Sign in again to" : "Connect"} ${connector.name}`} onClick={() => onSignIn(connector.id)}>
    {connector.needsSignIn ? "Sign in again" : "Connect"}
  </Button>;
}

export function ConnectorPage({ connector, busy, onSignIn, onDisconnect, onEnded }: {
  connector: Connector;
  busy: boolean;
  onSignIn: (id: string) => void;
  onDisconnect: (id: string) => void;
  /** The tools could not be read; the sign-in may have ended, so the list is read again. */
  onEnded: () => void;
}) {
  const say = usePanelStore((state) => state.say);
  const setOpen = usePanelStore((state) => state.setOpen);
  const [asking, setAsking] = useState(false);
  const ready = connector.connected && !connector.needsSignIn;
  const ask = (text: string) => {
    say(text);
    // On a phone the apps cover the message box the words just went into.
    if (!isWide()) setOpen(false, false);
  };

  return <div className="space-y-6">
    <header className="flex flex-wrap items-center gap-3">
      <ServiceIcon id={connector.id} large />
      <div className="min-w-0 flex-1 basis-32">
        <h3 className="text-base font-medium">{connector.name}</h3>
        <p className="text-sm text-muted-foreground"><Status connector={connector} /></p>
      </div>
      <div className="flex gap-2">
        <ConnectButton connector={connector} busy={busy} onSignIn={onSignIn} />
        {connector.connected ? <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsking(true)}>Disconnect</Button> : null}
      </div>
    </header>
    <p className="text-sm">{connector.description}. {ready ? "Tara can look things up in it, and change things there with your permission." : "You sign in on their own page; Tara never sees your password."}</p>
    {isGoogle(connector.id) ? <GoogleNote /> : null}

    {connector.examples.length ? <section aria-label="Try asking" className="space-y-2">
      <h4 className="text-sm font-medium">Try asking</h4>
      <ul className="grid gap-2 @lg:grid-cols-2">
        {connector.examples.map((text) => <li key={text}>
          {ready
            ? <button type="button" onClick={() => ask(text)} className="min-h-10 w-full rounded-xl border border-border bg-card p-3 text-left text-sm text-card-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{text}</button>
            : <p className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">{text}</p>}
        </li>)}
      </ul>
    </section> : null}

    {ready
      ? <Tools key={connector.id} name={connector.name} path={`/v1/connectors/${connector.id}/tools`} onEnded={onEnded} />
      : <section aria-label="Tools" className="space-y-2">
        <h4 className="text-sm font-medium">Tools</h4>
        <p className="text-sm text-muted-foreground">{connector.name} shows its tools {connector.needsSignIn ? "again once you sign in" : "once you connect it"}.</p>
      </section>}

    <Dialog open={asking} onOpenChange={setAsking}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Disconnect {connector.name}?</DialogTitle>
          <DialogDescription>Tara forgets this sign-in and can no longer use {connector.name}. Nothing there is changed, and you can connect it again.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep it</DialogClose>
          <Button variant="destructive" onClick={() => { setAsking(false); onDisconnect(connector.id); }}>Disconnect</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

/** Google asks that this is said in the app itself, not only on the privacy page. */
export function GoogleNote() {
  return <p className="text-sm text-muted-foreground">
    Tara uses what is in a Google app only to answer you, and asks before changing anything. What it looks up goes to the AI model that writes the reply and stays in your chat. It is never sold, used for ads, or used to train general AI models.{" "}
    <a href="/privacy#google" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">How we handle Google data</a>
  </p>;
}

/** Everything a service or a person's own server lets Tara do, asked of it each time. `asksAlways` is for an own server
 * not yet trusted: Tara asks before every tool there, also those that only look. */
export function Tools({ name, path, method = "GET", asksAlways, onEnded, help, explain }: {
  name: string; path: string; method?: "GET" | "POST"; asksAlways?: boolean; onEnded?: () => void; help?: ReactNode;
  /** Says a problem in better words, where the page knows more than the core did. */
  explain?: (problem: string) => string;
}) {
  const [tools, setTools] = useState<ConnectorTool[]>();
  const [error, setError] = useState<string>();
  const [again, setAgain] = useState(0);
  const [find, setFind] = useState("");

  useEffect(() => {
    let stale = false;
    send(path, { method }).then(
      (body: { tools: ConnectorTool[] }) => { if (!stale) { setTools(body.tools); setError(undefined); } },
      (problem: Error) => { if (!stale) { setError(problem.message); onEnded?.(); } },
    );
    return () => { stale = true; };
  }, [path, method, again, onEnded]);

  const { reads, acts } = splitTools(tools ?? [], find);
  return <section aria-label="Tools" className="space-y-4">
    <h4 className="flex items-baseline justify-between gap-2 text-sm font-medium">Tools
      {tools ? <span className="font-normal text-muted-foreground tabular-nums">{tools.length}</span> : null}
    </h4>
    {error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-sm">
      <p className="min-w-0 flex-1 basis-48">{explain ? explain(error) : error}</p>
      <Button variant="outline" size="sm" onClick={() => { setError(undefined); setAgain((count) => count + 1); }}>Try again</Button>
      {help}
    </div> : null}
    {!tools && !error ? <div role="status" aria-label={`Asking ${name} for its tools`} className="space-y-2">
      <Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" />
    </div> : null}
    {tools && tools.length > 8 ? <SearchField value={find} onChange={setFind} label={`Search ${name}'s tools`} /> : null}
    {tools && !reads.length && !acts.length ? <p className="text-sm text-muted-foreground">{find ? "No tool matches." : `${name} offers no tools.`}</p> : null}
    <ToolList title="Looks things up" note={asksAlways ? "Tara asks you first." : "Tara may use these without asking."} tools={reads} />
    <ToolList title="Can change things" note="Tara asks you first, unless you have let it act without asking." tools={acts} />
  </section>;
}

function ToolList({ title, note, tools }: { title: string; note: string; tools: ConnectorTool[] }) {
  if (!tools.length) return null;
  return <section aria-label={title} className="space-y-2">
    <div>
      <h5 className="text-sm font-medium">{title} <span className="font-normal text-muted-foreground tabular-nums">{tools.length}</span></h5>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {tools.map((tool) => <li key={tool.name}>
        <Row open={inShort(tool.description)} summary={toolName(tool)} />
      </li>)}
    </ul>
  </section>;
}

/** A line that opens to the service's own description, when it has one. */
function Row({ summary, open }: { summary: string; open: string }): ReactNode {
  if (!open) return <p className="flex min-h-11 items-center px-3 text-sm">{summary}</p>;
  return <details className="group">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 break-words">{summary}</span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
    </summary>
    <p className="px-3 pb-3 text-sm break-words text-muted-foreground">{open}</p>
  </details>;
}

export function SearchField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <div className="relative">
    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
    <Input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} aria-label={label} className="h-10 pl-9" />
  </div>;
}
