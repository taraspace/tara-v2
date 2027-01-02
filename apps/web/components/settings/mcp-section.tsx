"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { errorText } from "@/lib/api";
import { Button } from "@tara/ui/ui/button";

type Connection = { client_id: string; name: string; created_at: string };

const subscribe = () => () => {};

async function connections(): Promise<Connection[]> {
  const response = await fetch("/v1/connections");
  if (!response.ok) throw new Error("Could not load your connected apps.");
  return ((await response.json()) as { connections: Connection[] }).connections;
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2 rounded-xl border border-border p-3">
        <code className="min-w-0 flex-1 text-sm break-all">{value}</code>
        <Button variant="outline" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy"}</Button>
      </div>
    </div>
  );
}

export function McpSection() {
  const url = useSyncExternalStore(subscribe, () => `${window.location.origin}/mcp`, () => "/mcp");
  const [apps, setApps] = useState<Connection[]>();
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState<string>();

  const failed = (problem: unknown) => setError(errorText(problem));
  useEffect(() => {
    connections().then(setApps, failed);
  }, []);

  async function remove(clientId: string) {
    setError(undefined);
    try {
      const response = await fetch("/v1/connections/remove", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: clientId }) });
      if (!response.ok) throw new Error("Could not remove it. Try again.");
      setRemoving(undefined);
      setApps(await connections());
    } catch (problem) {
      failed(problem);
    }
  }

  return (
    <section aria-label="Tara MCP" className="space-y-5">
      <SectionHeading title="Tara MCP" description="Let another agent use your Tara apps. It opens a page here for you to sign in and allow it; no key to copy." />
      <CopyLine label="Server address" value={url} />
      <CopyLine label="Claude Code" value={`claude mcp add --transport http tara ${url}`} />
      <p className="text-sm text-muted-foreground">In Claude Code, run <code>/mcp</code>, pick tara and sign in.</p>
      <h3 className="text-sm font-medium">Connected apps</h3>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {apps?.length ? (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {apps.map((app) => (
            <li key={app.client_id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{app.name}</p>
                <p className="mt-1 text-sm text-muted-foreground">allowed {app.created_at.slice(0, 10)}</p>
              </div>
              {removing === app.client_id ? (
                <div className="flex shrink-0 gap-2">
                  <Button variant="destructive" onClick={() => void remove(app.client_id)}>Remove now</Button>
                  <Button variant="ghost" onClick={() => setRemoving(undefined)}>Keep</Button>
                </div>
              ) : <Button variant="outline" onClick={() => setRemoving(app.client_id)}>Remove</Button>}
            </li>
          ))}
        </ul>
      ) : null}
      {apps && !apps.length ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
    </section>
  );
}
