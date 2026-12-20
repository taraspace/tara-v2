"use client";

import { useState } from "react";
import { Loader2, ScanEye } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { AuditReport } from "@/components/audit/audit-report";
import { errorText } from "@/lib/api";
import { auditClient, type AuditResult } from "@/lib/audit/client";

/** Paste a link, get the audit. `signedIn` keeps it in the member's history (`onDone`); otherwise nothing is kept. */
export function AuditForm({ signedIn, onDone, initial }: { signedIn: boolean; onDone?: (result: AuditResult) => void; initial?: AuditResult }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [wide, setWide] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<AuditResult | undefined>(initial);

  async function submit(event: React.FormEvent, deep = false) {
    event.preventDefault();
    if (busy || !url.trim()) return;
    setBusy(true);
    setWide(deep);
    setProblem(null);
    try {
      const answer = signedIn ? await (deep ? auditClient.deep(url.trim()) : auditClient.run(url.trim())) : await auditClient.runPublic(url.trim());
      setResult(answer);
      onDone?.(answer);
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="flex gap-2">
        <Input aria-label="Website link" placeholder="https://your-site.com" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={300} value={url} onChange={(change) => setUrl(change.target.value)} className="min-h-10 flex-1" />
        <Button type="submit" variant="accent" disabled={busy || !url.trim()} className="min-h-10 min-w-24">
          {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Reading…</> : "Audit"}
        </Button>
      </form>
      {signedIn ? <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy || !url.trim()} onClick={(event) => submit(event, true)} className="min-h-10">
          <ScanEye className="size-4" aria-hidden="true" /> Deep audit with AI
        </Button>
        <p className="text-xs text-muted-foreground">Adds a phone screenshot, Google&apos;s speed numbers and an AI review of what it sees. Costs a small amount of your credit (about 40 units plus the AI&apos;s own price); up to 10 a day.</p>
      </div> : <p className="text-xs text-muted-foreground">Sign in to add a screenshot, speed numbers and an AI review.</p>}
      {busy ? <p role="status" className="text-sm text-muted-foreground">{wide ? "Reading the site, taking a screenshot and asking the AI. This takes about a minute." : "Reading the home page and up to five more. This takes about ten seconds."}</p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {result ? <AuditReport result={result} /> : null}
    </div>
  );
}
