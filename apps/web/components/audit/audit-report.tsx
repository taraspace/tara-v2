"use client";

import { useEffect, useState } from "react";
import { Check, Download, Loader2, Sparkles, TriangleAlert, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { auditClient, type AuditResult, type Deep, type DeepPicture } from "@/lib/audit/client";
import { downloadAudit } from "@/lib/audit/pdf";

const tone = (score: number) => (score >= 80 ? "text-emerald-600 dark:text-emerald-400" : score >= 50 ? "text-amber-600 dark:text-amber-400" : "text-destructive");
const severity = { high: "High", medium: "Medium", low: "Low" } as const;

/** The paid part: still being made, given back, or the review with its pictures. */
function DeepPart({ id, deep }: { id?: string; deep: Deep }) {
  if (deep.state === "running") return (
    <p role="status" className="flex items-start gap-2 rounded-xl border border-border bg-card/50 p-3 text-sm">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden="true" />
      <span>Taking the screenshots and asking the AI. This takes a few minutes. You can close this page: the finished audit will be in your earlier audits.</span>
    </p>
  );
  if (deep.state === "failed") return <p role="alert" className="rounded-xl border border-border bg-card/50 p-3 text-sm">The deep audit did not finish ({deep.error}). You were not charged; the free audit is below.</p>;
  return (
    <section aria-labelledby="audit-ai" className="space-y-3 rounded-xl border border-border bg-card/50 p-3">
      <h3 id="audit-ai" className="flex items-center gap-2 text-sm font-medium"><Sparkles className="size-4" aria-hidden="true" /> AI review</h3>
      <p className="text-sm">{deep.review.summary}</p>
      {deep.speed ? <ul className="flex flex-wrap gap-2 text-xs">
        {([["Speed", deep.speed.performance], ["Search", deep.speed.seo], ["Access", deep.speed.accessibility]] as const).map(([label, value]) => value === null ? null : (
          <li key={label} className="rounded-md border border-border px-2 py-1">{label} <span className={`font-medium tabular-nums ${tone(value)}`}>{value}</span></li>
        ))}
        {deep.speed.lcpSeconds !== null ? <li className="rounded-md border border-border px-2 py-1">Main content <span className="font-medium tabular-nums">{deep.speed.lcpSeconds}s</span></li> : null}
      </ul> : null}
      {id && deep.pictures?.length ? (
        <ul className="grid grid-cols-2 gap-2 @lg:grid-cols-5" aria-label="Screenshots">
          {deep.pictures.map((picture, number) => <li key={number}><Shot audit={id} number={number} picture={picture} /></li>)}
        </ul>
      ) : null}
      <ul className="space-y-2">
        {deep.review.issues.map((issue, index) => (
          <li key={index} className="rounded-lg border border-border bg-card p-3">
            <p className="text-sm font-medium">{issue.title} <span className="text-xs font-normal text-muted-foreground">· {severity[issue.severity]}</span></p>
            {issue.evidence ? <p className="mt-1 text-xs text-muted-foreground">Saw: {issue.evidence}</p> : null}
            <p className="mt-1 text-sm">{issue.fix}</p>
            {issue.example ? <p className="mt-1 rounded-md bg-muted px-2 py-1 text-sm">{issue.example}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Saves the finished audit, pictures and all, as a PDF. Free, any number of times. */
function DownloadPdf({ result }: { result: AuditResult }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setProblem(null);
    try {
      await downloadAudit(result);
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={busy} onClick={save} className="min-h-10">
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />} {busy ? "Making the PDF…" : "Download PDF"}
      </Button>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    </div>
  );
}

/** One screenshot, fetched with the member's sign-in; a click opens it whole. */
function Shot({ audit, number, picture }: { audit: string; number: number; picture: DeepPicture }) {
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | undefined;
    let gone = false;
    auditClient.picture(audit, number).then((address) => {
      if (gone) return URL.revokeObjectURL(address);
      made = address;
      setSrc(address);
    }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [audit, number]);
  const path = new URL(picture.url).pathname;
  return (
    <figure className="space-y-1">
      {src ? (
        <a href={src} target="_blank" rel="noreferrer" className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {/* A local address made from the core's answer; shown as a picture only. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={`${path} on a ${picture.screen}`} className="h-32 w-full rounded-lg border border-border object-cover object-top" />
        </a>
      ) : <div className="grid h-32 place-items-center rounded-lg border border-border bg-muted text-xs text-muted-foreground">{failed ? "Not available" : "Loading…"}</div>}
      <figcaption className="truncate text-xs text-muted-foreground">{picture.screen} · {path}</figcaption>
    </figure>
  );
}

/** One audit, drawn the same in Orbit and on the public page. Words from the site are shown as text, never as markup. */
export function AuditReport({ result }: { result: AuditResult }) {
  const passed = result.checks.filter((check) => check.pass);
  return (
    <div className="@container space-y-6">
      <div className="flex items-center gap-4">
        <div className={`text-5xl font-semibold tabular-nums ${tone(result.score)}`} aria-label={`Score ${result.score} out of 100`}>{result.score}</div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{result.host}</p>
          <p className="text-sm text-muted-foreground">{result.summary}</p>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-2 @lg:grid-cols-5">
        {result.scores.map((part) => (
          <li key={part.id} className="rounded-lg border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">{part.label}</p>
            <p className={`text-xl font-medium tabular-nums ${tone(part.score)}`}>{part.score}</p>
          </li>
        ))}
      </ul>
      {result.id && result.deep && result.deep.state !== "running" && result.deep.state !== "failed" ? <DownloadPdf result={result} /> : null}
      {result.deep ? <DeepPart id={result.id} deep={result.deep} /> : null}
      <section aria-labelledby="audit-issues">
        <h3 id="audit-issues" className="mb-2 text-sm font-medium">{result.issues.length ? `What to fix (${result.issues.length})` : "Nothing to fix"}</h3>
        <ul className="space-y-2">
          {result.issues.map((issue) => (
            <li key={issue.id} className="rounded-lg border border-border bg-card p-3">
              <p className="flex items-start gap-2 text-sm font-medium">
                <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${issue.severity === "high" ? "text-destructive" : "text-amber-600 dark:text-amber-400"}`} aria-hidden="true" />
                <span>{issue.title} <span className="text-xs font-normal text-muted-foreground">· {severity[issue.severity]}</span></span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Found: {issue.evidence}</p>
              <p className="mt-1 text-sm">{issue.fix}</p>
            </li>
          ))}
        </ul>
      </section>
      {passed.length ? (
        <section aria-labelledby="audit-passed">
          <h3 id="audit-passed" className="mb-2 text-sm font-medium">Working ({passed.length})</h3>
          <ul className="space-y-1">
            {passed.map((check) => (
              <li key={check.id} className="flex items-start gap-2 text-sm text-muted-foreground">
                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>{check.label} <span className="text-xs">({check.detail})</span></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="audit-pages">
        <h3 id="audit-pages" className="mb-2 text-sm font-medium">Pages read ({result.pages.length})</h3>
        <ul className="space-y-1">
          {result.pages.map((page) => (
            <li key={page.url} className="flex items-start gap-2 text-sm">
              {page.status >= 200 && page.status < 300 ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> : <X className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />}
              <span className="min-w-0 break-words">{page.title || new URL(page.url).pathname} <span className="text-xs text-muted-foreground">· {page.status || "no answer"} · {page.words} words</span></span>
            </li>
          ))}
        </ul>
        {result.skipped?.length ? <p className="mt-2 text-xs break-words text-muted-foreground">Left out, as they look like pages for signed-in people: {result.skipped.join(", ")}</p> : null}
      </section>
      <p className="text-xs text-muted-foreground">{result.notes}</p>
    </div>
  );
}
