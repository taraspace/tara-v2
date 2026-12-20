"use client";

/** Connectors: the person signs in to GitHub or Vercel once, and Tara can use them in chat.
 * The core keeps the tokens; this screen only lists, starts a sign-in and disconnects. Raw for now. */
import { useCallback, useEffect, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { authorization, failure } from "@/lib/core";

type Connector = {
  id: string;
  name: string;
  type: "oauth" | "mcp";
  description: string;
  connected: boolean;
  how: "oauth" | null;
  since: string | null;
  canSignIn: boolean;
};

async function send(path: string, init: RequestInit = {}) {
  const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) throw await failure(response);
  return response.json();
}

export function ConnectorsApp() {
  const [list, setList] = useState<Connector[]>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const load = useCallback(() => {
    send("/v1/connectors").then((body: { connectors: Connector[] }) => setList(body.connectors), (problem: Error) => setError(problem.message));
  }, []);

  useEffect(() => {
    let stale = false;
    send("/v1/connectors").then(
      (body: { connectors: Connector[] }) => { if (!stale) setList(body.connectors); },
      (problem: Error) => { if (!stale) setError(problem.message); },
    );
    // Back from a service's sign-in page.
    const query = new URLSearchParams(window.location.search);
    const outcome = query.get("connect");
    if (outcome) {
      // The address is the browser's, read once after the first render (never on the server).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice(outcome === "ok" ? "Connected." : "The sign-in did not finish. Try again.");
      query.delete("connect");
      query.delete("connector");
      const rest = query.toString();
      window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    }
    return () => { stale = true; };
  }, []);

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">Connect a service and Tara can read it and, when you say yes, act in it for you.</p>
      {notice ? <p className="text-sm">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!list && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      <ul className="space-y-3">
        {list?.map((connector) => <ConnectorRow key={connector.id} connector={connector} onChange={load} onError={setError} />)}
      </ul>
      <McpServers onError={setError} />
    </div>
  </ScrollArea>;
}

function ConnectorRow({ connector, onChange, onError }: { connector: Connector; onChange: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onChange();
    } catch (problem) {
      onError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signIn = () => run(async () => {
    const { url } = await send(`/v1/connectors/${connector.id}/connect`, {
      method: "POST",
      body: JSON.stringify({ returnTo: window.location.pathname + window.location.search }),
    }) as { url: string };
    window.location.assign(url);
  });

  return <li className="space-y-3 rounded-xl border border-border bg-card p-3">
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium">{connector.name}
          <span className="rounded-md border border-border px-1.5 py-0.5 text-[10px] font-normal uppercase tracking-wide text-muted-foreground">{connector.type === "mcp" ? "MCP" : "OAuth"}</span>
        </p>
        <p className="text-xs text-muted-foreground">{connector.description}</p>
        {connector.connected
          ? <p className="mt-1 text-xs text-muted-foreground">Connected by signing in</p>
          : null}
      </div>
      {connector.connected
        ? <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => send(`/v1/connectors/${connector.id}`, { method: "DELETE" }))}>Disconnect</Button>
        : connector.canSignIn ? <Button variant="accent" size="sm" disabled={busy} onClick={signIn}>Connect</Button> : null}
    </div>
    {!connector.connected && !connector.canSignIn
      ? <p className="text-xs text-muted-foreground">Not set up on this server yet.</p>
      : null}
  </li>;
}

type McpServer = {
  id: string;
  name: string;
  url: string;
  transport: string;
  auth: string;
  headerNames: string[];
  signedIn?: boolean;
  enabled: boolean;
  trustReadOnly: boolean;
};

/** Your own MCP servers: any address that speaks MCP (streamable HTTP or the older SSE). The core keeps the secrets
 * sealed and never sends them back; every tool call Tara makes on one asks you first unless you trust it read-only. */
function McpServers({ onError }: { onError: (message: string) => void }) {
  const [state, setState] = useState<{ enabled: boolean; servers: McpServer[] }>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: "", url: "", transport: "auto", auth: "none", token: "", headerName: "", headerValue: "", trust: false });

  const load = useCallback(() => {
    send("/v1/mcp-servers").then(setState, (problem: Error) => onError(problem.message));
  }, [onError]);
  useEffect(() => {
    // Read once when the app opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    // Back from a provider's sign-in page: say how it went and clean the address.
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("mcp");
    if (!outcome) return;
    url.searchParams.delete("mcp");
    url.searchParams.delete("mcp_server");
    window.history.replaceState(null, "", url.pathname + url.search);
    if (outcome !== "ok") onError("The sign-in did not finish. Try Sign in again.");
  }, [onError]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      load();
    } catch (problem) {
      onError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = () => run(async () => {
    const body: Record<string, unknown> = { name: form.name, url: form.url, transport: form.transport, auth: form.auth, trustReadOnly: form.trust };
    if (form.auth === "bearer") body.token = form.token;
    if (form.auth === "headers") body.headers = { [form.headerName]: form.headerValue };
    await send("/v1/mcp-servers", { method: "POST", body: JSON.stringify(body) });
    setForm({ name: "", url: "", transport: "auto", auth: "none", token: "", headerName: "", headerValue: "", trust: false });
    setAdding(false);
  });

  const signIn = (id: string) => run(async () => {
    const returnTo = window.location.pathname + window.location.search;
    const { url } = await send(`/v1/mcp-servers/${id}/connect`, { method: "POST", body: JSON.stringify({ returnTo }) }) as { url: string };
    window.location.assign(url);
  });

  const test = (id: string) => run(async () => {
    const result = await send(`/v1/mcp-servers/${id}/test`, { method: "POST" }) as { tools: { name: string }[] };
    setFound((was) => ({ ...was, [id]: result.tools.length ? result.tools.map((tool) => tool.name).join(", ") : "Connected, but it offers no tools." }));
  });

  if (!state) return null;
  if (!state.enabled) {
    return <section className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">Adding your own MCP server is turned off on this server.</section>;
  }
  const field = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm";
  return <section className="space-y-3">
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-sm font-medium">Your MCP servers</p>
        <p className="text-xs text-muted-foreground">Add any server by its address. Tara asks you before each tool call.</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add server"}</Button>
    </div>
    {adding ? <div className="space-y-2 rounded-xl border border-border bg-card p-3">
      <input className={field} placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <input className={field} placeholder="https://example.com/mcp" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
      <div className="flex gap-2">
        <select className={field} value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value })} aria-label="Transport">
          <option value="auto">Transport: detect</option>
          <option value="http">Streamable HTTP</option>
          <option value="sse">SSE (older)</option>
        </select>
        <select className={field} value={form.auth} onChange={(e) => setForm({ ...form, auth: e.target.value })} aria-label="Sign-in">
          <option value="none">No sign-in</option>
          <option value="bearer">Bearer token</option>
          <option value="headers">A header (e.g. X-API-Key)</option>
          <option value="oauth">Sign in with OAuth</option>
        </select>
      </div>
      {form.auth === "bearer" ? <input className={field} type="password" autoComplete="off" placeholder="Token" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} /> : null}
      {form.auth === "headers" ? <div className="flex gap-2">
        <input className={field} placeholder="Header name" value={form.headerName} onChange={(e) => setForm({ ...form, headerName: e.target.value })} />
        <input className={field} type="password" autoComplete="off" placeholder="Value" value={form.headerValue} onChange={(e) => setForm({ ...form, headerValue: e.target.value })} />
      </div> : null}
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={form.trust} onChange={(e) => setForm({ ...form, trust: e.target.checked })} />
        Trust its read-only tools (Tara may use them without asking)
      </label>
      <p className="text-xs text-muted-foreground">{form.auth === "oauth" ? "Save, then press Sign in on the server. You sign in on its own page; Tara keeps only the tokens, sealed." : "The token or header is sealed and never shown again."}</p>
      <Button variant="accent" size="sm" disabled={busy || !form.name || !form.url} onClick={add}>Save</Button>
    </div> : null}
    <ul className="space-y-3">
      {state.servers.map((server) => <li key={server.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{server.name}</p>
            <p className="truncate text-xs text-muted-foreground">{server.url}</p>
            <p className="text-xs text-muted-foreground">{server.transport === "auto" ? "detects transport" : server.transport.toUpperCase()} · {server.auth === "none" ? "no sign-in" : server.auth === "bearer" ? "bearer token" : server.auth === "oauth" ? (server.signedIn ? "OAuth, signed in" : "OAuth, not signed in") : server.headerNames.join(", ")}</p>
          </div>
          <label className="flex shrink-0 items-center gap-2 text-xs">
            <input type="checkbox" checked={server.enabled} disabled={busy} onChange={(e) => run(() => send(`/v1/mcp-servers/${server.id}`, { method: "PATCH", body: JSON.stringify({ enabled: e.target.checked }) }))} />
            On
          </label>
        </div>
        {found[server.id] ? <p className="text-xs text-muted-foreground">Tools: {found[server.id]}</p> : null}
        <div className="flex gap-2">
          {server.auth === "oauth" ? <Button variant="accent" size="sm" disabled={busy} onClick={() => signIn(server.id)}>{server.signedIn ? "Sign in again" : "Sign in"}</Button> : null}
          {server.auth === "oauth" && server.signedIn ? <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => send(`/v1/mcp-servers/${server.id}/connect`, { method: "DELETE" }))}>Sign out</Button> : null}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => test(server.id)}>Test connection</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => send(`/v1/mcp-servers/${server.id}`, { method: "DELETE" }))}>Remove</Button>
        </div>
      </li>)}
    </ul>
  </section>;
}
