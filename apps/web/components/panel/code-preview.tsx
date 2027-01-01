"use client";

/** A running project's web page, in a frame. The address comes from the core (`/v1/sandboxes/{id}/ports/{port}`) and is
 * on the machine provider's own domain, so the page cannot reach Taraspace's cookies or API. Anyone holding the
 * address can open it while the machine runs. */
import { useEffect, useState } from "react";
import { Ellipsis, ExternalLink, RefreshCw } from "lucide-react";
import { createTaraSandboxes } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { safeHttpUrl } from "@/lib/safe-url";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export const DEFAULT_PORT = 3000;

/** A port number the person typed, or undefined when it cannot be one. */
export function portOf(text: string): number | undefined {
  if (!/^\d{2,5}$/.test(text.trim())) return undefined;
  const port = Number(text);
  return port >= 1024 && port <= 65535 ? port : undefined;
}

/** Goes up once, when the reply that was being made as this opened ends: Tara often opens a page before its server answers. */
function useReplyEnd() {
  const working = useWorkspaceStore((state) => { const { session } = usePanelStore.getState(); return state.sessions.some((other) => other.id === session && other.working); });
  const [was] = useState(working);
  return was && !working ? 1 : 0;
}

/** The address, port and reload of a running project's page. Kept apart from the frame so a screen can put the buttons in its own header. */
export function usePreview(sandboxId: string, saves: number, first?: number) {
  const [text, setText] = useState(String(first ?? DEFAULT_PORT));
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [stopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  const port = portOf(text);
  const reloadKey = saves + useReplyEnd();

  useEffect(() => {
    if (!port || !sandboxId) return;
    let stale = false;
    sandboxes.preview(sandboxId, port).then(
      (address) => {
        if (stale) return;
        const found = safeHttpUrl(address);
        setUrl(found);
        setError(found ? undefined : "The machine gave no web address for this port.");
      },
      (problem) => { if (!stale) { setUrl(undefined); setError(errorText(problem)); } },
    );
    return () => { stale = true; };
  }, [port, sandboxId]);

  // A machine stops when its time is up. Its page would then be the provider's error, so it is asked about at that time.
  useEffect(() => {
    if (!sandboxId) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => void sandboxes.get(sandboxId).then((machine) => {
      if (stale) return;
      const over = machine.status === "stopped" || machine.status === "failed";
      setStopped(over);
      if (over || !machine.expires_at) return;
      const left = new Date(machine.expires_at).getTime() - Date.now();
      timer = setTimeout(look, Math.min(Math.max(left + 2000, 15_000), 3_600_000));
    }, () => undefined);
    look();
    return () => { stale = true; clearTimeout(timer); };
  }, [sandboxId, round]);

  // A saved file reloads the page after a moment, once the dev server has seen it.
  useEffect(() => {
    if (!reloadKey) return;
    const timer = setTimeout(() => setRound((value) => value + 1), 800);
    return () => clearTimeout(timer);
  }, [reloadKey]);
  return { text, setText, url, error, stopped, round, reload: () => setRound((value) => value + 1), port };
}
export type Preview = ReturnType<typeof usePreview>;

/** Reload, a tab of its own, and everything used less in one menu, so the page gets the room. `views` are the other things this screen can show. */
export function PreviewControls({ preview, views, onAsk }: { preview: Preview; views: { label: string; show: () => void }[]; onAsk: (text: string) => void }) {
  const { text, setText, url, port, reload } = preview;
  const [asking, setAsking] = useState(false);
  return <>
    {asking ? <input autoFocus value={text} onChange={(event) => setText(event.target.value)} onBlur={() => setAsking(false)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") setAsking(false); }}
      inputMode="numeric" aria-label="Port" aria-invalid={!port} className="h-7 w-16 rounded-md border border-border bg-transparent px-2 text-xs outline-none focus-visible:border-ring aria-invalid:border-destructive" /> : null}
    <Button size="icon-sm" variant="ghost" aria-label="Reload the page" title="Reload" onClick={reload}><RefreshCw /></Button>
    {url ? <Button size="icon-sm" variant="ghost" nativeButton={false} aria-label="Open in a new tab" title="Open in a new tab" render={<a href={url} target="_blank" rel="noreferrer noopener" />}><ExternalLink /></Button> : null}
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="More" title="More"><Ellipsis /></Button>} />
      <DropdownMenuContent align="end" className="w-44">
        {views.map((view) => <DropdownMenuItem key={view.label} onClick={view.show}>{view.label}</DropdownMenuItem>)}
        {views.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onClick={() => setAsking(true)}>Port {text}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAsk(`Start the dev server for this project on port ${port ?? DEFAULT_PORT}, listening on 0.0.0.0, and check the preview works.`)}>Ask Tara to start it</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}

export function PreviewFrame({ preview, onAsk }: { preview: Preview; onAsk: (text: string) => void }) {
  const { port, error, url, round, stopped } = preview;
  if (stopped) return <div className="grid min-h-0 flex-1 place-items-center p-6 text-center">
    <div className="space-y-3">
      <p className="text-sm font-medium">This page is asleep</p>
      <p className="max-w-64 text-sm text-muted-foreground">Its machine ran out of time and stopped, so nothing is charged.</p>
      <Button size="sm" variant="accent" onClick={() => onAsk(`The machine behind my page has stopped. Start the project again on port ${port ?? DEFAULT_PORT} and show me the page.`)}>Ask Tara to start it again</Button>
    </div>
  </div>;
  return <>
    {!port ? <p role="alert" className="px-3 py-2 text-center text-sm text-destructive">Use a port from 1024 to 65535.</p> : null}
    {error ? <p role="alert" className="px-3 py-2 text-center text-sm text-destructive">{error}</p> : null}
    {url
      ? <iframe key={`${url}:${round}`} title="Project preview" src={url} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-same-origin" referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0 bg-white" />
      : null}
  </>;
}
