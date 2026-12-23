"use client";

import { useEffect, useState } from "react";
import { Loader2, ScanEye } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { AuditReport } from "@/components/audit/audit-report";
import { errorText } from "@/lib/api";
import { confirmAction } from "@/components/confirm-host";
import { auditClient, DEEP_PRICE, type AuditResult } from "@/lib/audit/client";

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
    if (deep && !(await confirmAction({
      title: `Deep audit for ${DEEP_PRICE}?`,
      description: `Up to 10 screenshots on a laptop, a desktop and a phone, Google's speed numbers and an AI review of ${url.trim()}. It takes a few minutes. ${DEEP_PRICE} of your credit, and nothing if it fails.`,
      confirm: `Pay ${DEEP_PRICE}`,
    }))) return;
    setBusy(true);
    setWide(deep);
    setProblem(null);
    try {
      const answer = signedIn ? await (deep ? auditClient.deep(url.trim(), crypto.randomUUID()) : auditClient.run(url.trim())) : await auditClient.runPublic(url.trim());
      setResult(answer);
      onDone?.(answer);
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  // A deep audit goes on in the core; this only looks whether it is done, so leaving the page loses nothing.
  const working = result?.deep?.state === "running" ? result.id : undefined;
  useEffect(() => {
    if (!working) return;
    let gone = false;
    const timer = setInterval(() => {
      auditClient.read(working).then((answer) => {
        if (gone || answer.deep?.state === "running") return;
        setResult((now) => (now?.id === working ? answer : now));
      }, () => { /* Looked at again in a moment. */ });
    }, 5000);
    return () => { gone = true; clearInterval(timer); };
  }, [working]);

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
          <ScanEye className="size-4" aria-hidden="true" /> Deep audit with AI · {DEEP_PRICE}
        </Button>
        <p className="text-xs text-muted-foreground">Adds up to 10 screenshots (laptop, desktop and phone), Google&apos;s speed numbers and an AI review of what it sees. {DEEP_PRICE} of your credit, and nothing if it fails.</p>
      </div> : <p className="text-xs text-muted-foreground">Sign in to add screenshots, speed numbers and an AI review.</p>}
      {busy ? <p role="status" className="text-sm text-muted-foreground">{wide ? "Reading the site first. The screenshots and the AI review follow in the background." : "Reading the home page and up to five more. This takes about ten seconds."}</p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {result ? <AuditReport result={result} /> : null}
    </div>
  );
}
