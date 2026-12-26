"use client";

/** MCP servers people bring themselves, in the Connectors app: adding one by its address, and its page with its tools.
 * The core keeps the keys sealed and never sends them back. */
import { useState, type ReactNode } from "react";
import { ChevronRight, Server } from "lucide-react";

import { Tools } from "@/components/panel/connector-page";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { nameFor, type OwnServer } from "@/lib/connectors";

const field = "h-10 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function ServerIcon({ large }: { large?: boolean }) {
  return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-foreground ${large ? "size-12" : "size-10"}`}>
    <Server className={large ? "size-6" : "size-5"} />
  </span>;
}

const status = (server: OwnServer) =>
  !server.enabled ? "Switched off" : server.auth === "oauth" && !server.signedIn ? "Sign in to use it" : "Added by you";

export function ServerCards({ servers, onOpen }: { servers: OwnServer[]; onOpen: (id: string) => void }) {
  return <ul className="grid gap-3 @2xl:grid-cols-2">
    {servers.map((server) => <li key={server.id} className="relative flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-card-foreground hover:bg-muted">
      <ServerIcon />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => onOpen(server.id)} className="block max-w-full text-left text-sm font-medium break-words outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">{server.name}</button>
        <p className="truncate text-sm text-muted-foreground">{server.url}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{status(server)}</p>
      </div>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </li>)}
  </ul>;
}

function Field({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-sm">
    <span className="font-medium">{label}</span>
    {children}
    {note ? <span className="block text-muted-foreground">{note}</span> : null}
  </label>;
}

export function AddServer({ busy, onAdd }: { busy: boolean; onAdd: (body: Record<string, unknown>) => void }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState<string>();
  const [auth, setAuth] = useState("none");
  const [token, setToken] = useState("");
  const [header, setHeader] = useState({ name: "", value: "" });
  const [transport, setTransport] = useState("auto");
  // The name follows the address until they write their own.
  const called = name ?? nameFor(url);
  const ready = called.trim() && url.trim() && (auth !== "bearer" || token) && (auth !== "headers" || (header.name && header.value));

  return <form className="space-y-4" onSubmit={(event) => {
    event.preventDefault();
    if (!ready || busy) return;
    onAdd({
      name: called.trim(), url: url.trim(), transport, auth,
      ...(auth === "bearer" ? { token } : {}),
      ...(auth === "headers" ? { headers: { [header.name.trim()]: header.value } } : {}),
    });
  }}>
    <div>
      <h3 className="text-base font-medium">Add your own MCP server</h3>
      <p className="text-sm text-muted-foreground">Add only servers you trust: what Tara sends to a tool goes to whoever runs the server.</p>
    </div>
    <Field label="Address" note="A public https address, from the service's own instructions.">
      <Input type="url" required autoComplete="off" className="h-10" placeholder="https://example.com/mcp" value={url} onChange={(event) => setUrl(event.target.value)} />
    </Field>
    <Field label="Name">
      <Input required maxLength={60} autoComplete="off" className="h-10" value={called} onChange={(event) => setName(event.target.value)} />
    </Field>
    <Field label="How to sign in" note={auth === "none" ? "If it needs a sign-in, you do that on its own page in the next step." : "Kept sealed, and never shown again."}>
      <select className={field} value={auth} onChange={(event) => setAuth(event.target.value)}>
        <option value="none">No key</option>
        <option value="bearer">With a token</option>
        <option value="headers">With a header, such as X-API-Key</option>
      </select>
    </Field>
    {auth === "bearer" ? <Field label="Token">
      <Input type="password" autoComplete="off" className="h-10" value={token} onChange={(event) => setToken(event.target.value)} />
    </Field> : null}
    {auth === "headers" ? <div className="grid gap-4 @md:grid-cols-2">
      <Field label="Header name"><Input autoComplete="off" className="h-10" placeholder="X-API-Key" value={header.name} onChange={(event) => setHeader({ ...header, name: event.target.value })} /></Field>
      <Field label="Header value"><Input type="password" autoComplete="off" className="h-10" value={header.value} onChange={(event) => setHeader({ ...header, value: event.target.value })} /></Field>
    </div> : null}
    <details className="text-sm">
      <summary className="flex min-h-10 cursor-pointer items-center text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">More options</summary>
      <Field label="Connection" note="Leave this alone unless its instructions name one.">
        <select className={field} value={transport} onChange={(event) => setTransport(event.target.value)}>
          <option value="auto">Find out</option>
          <option value="http">Streamable HTTP</option>
          <option value="sse">SSE (older)</option>
        </select>
      </Field>
    </details>
    <Button type="submit" variant="accent" disabled={busy || !ready}>Add server</Button>
  </form>;
}

export function ServerPage({ server, busy, onSignIn, onChange, onRemove }: {
  server: OwnServer;
  busy: boolean;
  onSignIn: () => void;
  onChange: (patch: { enabled?: boolean; trustReadOnly?: boolean }) => void;
  onRemove: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const waiting = server.auth === "oauth" && !server.signedIn;
  const signIn = <Button variant="accent" size="sm" disabled={busy} onClick={onSignIn}>{server.signedIn && server.auth === "oauth" ? "Sign in again" : "Sign in"}</Button>;

  return <div className="space-y-6">
    <header className="flex flex-wrap items-center gap-3">
      <ServerIcon large />
      <div className="min-w-0 flex-1 basis-32">
        <h3 className="text-base font-medium break-words">{server.name}</h3>
        <p className="text-sm text-muted-foreground">{status(server)}</p>
      </div>
      <div className="flex gap-2">
        {waiting ? signIn : null}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsking(true)}>Remove</Button>
      </div>
    </header>
    <p className="text-sm break-all text-muted-foreground">{server.url}</p>

    <div className="divide-y divide-border rounded-xl border border-border bg-card">
      <Choice label="Let Tara use this server" checked={server.enabled} busy={busy} onChange={(enabled) => onChange({ enabled })} />
      <Choice label="Look things up without asking" note="For tools the server says only read. Turn this on only if you trust it." checked={server.trustReadOnly} busy={busy} onChange={(trustReadOnly) => onChange({ trustReadOnly })} />
    </div>

    {!server.enabled || waiting
      ? <section aria-label="Tools" className="space-y-2">
        <h4 className="text-sm font-medium">Tools</h4>
        <p className="text-sm text-muted-foreground">{waiting ? "Sign in to see what it can do." : "Switch it on to see what it can do."}</p>
      </section>
      : <Tools key={`${server.id} ${server.auth}`} name={server.name} path={`/v1/mcp-servers/${server.id}/test`} method="POST" asksAlways={!server.trustReadOnly}
        help={server.auth === "none" || server.auth === "oauth" ? signIn : undefined}
        explain={(problem) => server.auth !== "bearer" && server.auth !== "headers" && problem.includes("refused the sign-in") ? `${server.name} needs you to sign in first.` : problem} />}

    <Dialog open={asking} onOpenChange={setAsking}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {server.name}?</DialogTitle>
          <DialogDescription>Tara forgets its address and sign-in. Nothing on the server itself is changed, and you can add it again.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep it</DialogClose>
          <Button variant="destructive" onClick={() => { setAsking(false); onRemove(); }}>Remove</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function Choice({ label, note, checked, busy, onChange }: { label: string; note?: string; checked: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 p-3 text-sm">
    <span className="min-w-0">{label}{note ? <span className="block text-muted-foreground">{note}</span> : null}</span>
    <input type="checkbox" className="size-5 shrink-0 accent-foreground" checked={checked} disabled={busy} onChange={(event) => onChange(event.target.checked)} />
  </label>;
}
