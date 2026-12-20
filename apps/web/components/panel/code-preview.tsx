"use client";

/** A running project's web page, in a frame. The address comes from the core (`/v1/sandboxes/{id}/ports/{port}`) and is
 * on the machine provider's own domain, so the page cannot reach Taraspace's cookies or API. Anyone holding the
 * address can open it while the machine runs. */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { createTaraSandboxes } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { safeHttpUrl } from "@/lib/safe-url";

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

/** The address, port and reload of a running project's page. Kept apart from the frame so a screen can put the bar in its own header. */
export function usePreview(sandboxId: string, reloadKey: number, first?: number) {
  const [text, setText] = useState(String(first ?? DEFAULT_PORT));
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  const port = portOf(text);

  const find = useCallback(async (wanted: number) => {
    setError(undefined);
    try {
      const found = safeHttpUrl(await sandboxes.preview(sandboxId, wanted));
      if (!found) throw new Error("The machine gave no web address for this port.");
      setUrl(found);
    } catch (problem) {
      setUrl(undefined);
      setError(errorText(problem));
    }
  }, [sandboxId]);

  useEffect(() => {
    // Looking the address up is reading from outside React, so it may set state when it answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (port && sandboxId) void find(port);
  }, [port, find]);
  // A saved file reloads the page after a moment, once the dev server has seen it.
  useEffect(() => {
    if (!reloadKey) return;
    const timer = setTimeout(() => setRound((value) => value + 1), 800);
    return () => clearTimeout(timer);
  }, [reloadKey]);
  return { text, setText, url, error, round, reload: () => setRound((value) => value + 1), port };
}
export type Preview = ReturnType<typeof usePreview>;

export function PreviewBar({ preview, onAsk }: { preview: Preview; onAsk: (text: string) => void }) {
  const { text, setText, url, port, reload } = preview;
  return <div className="flex min-w-0 flex-1 items-center gap-1">
    <div className="flex h-9 min-w-0 flex-1 items-center gap-1 rounded-xl border border-border bg-background pr-1 pl-3 text-sm">
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={url}>{url ? new URL(url).host : "Finding the address…"}<span className="text-foreground/60">/</span></span>
      <label className="flex items-center gap-1 pr-1 text-xs text-muted-foreground">port
        <input value={text} onChange={(event) => setText(event.target.value)} inputMode="numeric" aria-label="Port" aria-invalid={!port} className="w-12 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-foreground outline-none aria-invalid:border-destructive" />
      </label>
      <Button size="icon-sm" variant="ghost" aria-label="Reload the page" title="Reload" onClick={reload}><RefreshCw /></Button>
      {url ? <Button size="icon-sm" variant="ghost" nativeButton={false} aria-label="Open in a new tab" title="Open in a new tab" render={<a href={url} target="_blank" rel="noreferrer noopener" />}><ExternalLink /></Button> : null}
    </div>
    <Button size="sm" variant="ghost" title="Ask Tara to install and start the dev server" onClick={() => onAsk(`Start the dev server for this project on port ${port ?? DEFAULT_PORT}, listening on 0.0.0.0, and check the preview works.`)}>Start server</Button>
  </div>;
}

export function PreviewFrame({ preview }: { preview: Preview }) {
  const { port, error, url, round } = preview;
  return <>
    {!port ? <p role="alert" className="px-3 py-2 text-center text-sm text-destructive">Use a port from 1024 to 65535.</p> : null}
    {error ? <p role="alert" className="px-3 py-2 text-center text-sm text-destructive">{error}</p> : null}
    {url
      ? <iframe key={`${url}:${round}`} title="Project preview" src={url} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-same-origin" referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0 bg-white" />
      : null}
  </>;
}

export function CodePreview({ sandboxId, reloadKey, onAsk, port: first }: { sandboxId: string; /** Goes up when a file was saved. */ reloadKey: number; onAsk: (text: string) => void; port?: number }) {
  const preview = usePreview(sandboxId, reloadKey, first);
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center px-3 py-2"><PreviewBar preview={preview} onAsk={onAsk} /></div>
    <PreviewFrame preview={preview} />
  </div>;
}
