"use client";

import { useCallback, useEffect, useState } from "react";
import { History, MessageSquare, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { AuditForm } from "@/components/audit/audit-form";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { auditClient, type AuditResult, type AuditRow } from "@/lib/audit/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Site audit in Orbit: paste a link, read what a visitor meets. Signed in, audits are kept; signed out, a few a day, nothing kept. */
export function AuditApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const looking = usePanelStore((state) => state.active === "audit");
  const signedIn = viewer === "user";
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [shown, setShown] = useState<AuditResult>();
  const [fresh, setFresh] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);

  const load = useCallback(() => {
    if (!signedIn) return;
    auditClient.history().then((answer) => setRows(answer.audits), (failure) => setProblem(errorText(failure)));
  }, [signedIn]);
  useEffect(() => { if (looking) load(); }, [looking, load, again]);

  const open = (id: string) => auditClient.read(id).then((answer) => { setShown(answer); setFresh((count) => count + 1); setProblem(null); }, (failure) => setProblem(errorText(failure)));
  const menu = [
    ...(signedIn ? [{ label: "Refresh history", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) }] : []),
    ...(shown ? [{ label: "Ask Tara what to fix first", icon: MessageSquare, onSelect: () => onText(`Here is the audit of ${shown.host} (score ${shown.score}). What should I fix first, and how? ${shown.summary}`) }] : []),
  ];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Site audit" }]} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-6 p-4">
      <p className="text-sm text-muted-foreground">Paste a website&apos;s link. It checks what search engines see, whether a visitor can find the contact, the offer and a next step, and what is broken. Free; it reads at most six pages of the site.</p>
      <AuditForm key={fresh} signedIn={signedIn} initial={shown} onDone={(result) => { setShown(result); load(); }} />
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {signedIn && rows.length ? <section aria-labelledby="audit-history">
        <h3 id="audit-history" className="mb-2 flex items-center gap-2 text-sm font-medium"><History className="size-4" aria-hidden="true" /> Your earlier audits</h3>
        <ul className="space-y-1">
          {rows.map((row) => <li key={row.id}>
            <button type="button" onClick={() => open(row.id)} className="flex min-h-10 w-full items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 truncate">{row.host}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.deep ? "Deep · " : ""}{row.score ?? "–"} · {new Date(row.at * 1000).toLocaleDateString()}</span>
            </button>
          </li>)}
        </ul>
      </section> : null}
    </div>
  </ScrollArea>;
}
