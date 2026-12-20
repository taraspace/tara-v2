import { Check, Sparkles, TriangleAlert, X } from "lucide-react";

import type { AuditResult } from "@/lib/audit/client";

const tone = (score: number) => (score >= 80 ? "text-emerald-600 dark:text-emerald-400" : score >= 50 ? "text-amber-600 dark:text-amber-400" : "text-destructive");
const severity = { high: "High", medium: "Medium", low: "Low" } as const;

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
      {result.deep ? <section aria-labelledby="audit-ai" className="space-y-3 rounded-xl border border-border bg-card/50 p-3">
        <h3 id="audit-ai" className="flex items-center gap-2 text-sm font-medium"><Sparkles className="size-4" aria-hidden="true" /> AI review</h3>
        <div className="flex flex-col gap-3 @lg:flex-row">
          {result.deep.screenshot ? (
            // A data URL made by the core from the screenshot; shown as a picture only.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={result.deep.screenshot} alt={`Phone screenshot of ${result.host}`} className="max-h-96 w-44 shrink-0 self-start rounded-lg border border-border object-cover object-top" />
          ) : null}
          <div className="min-w-0 space-y-2">
            <p className="text-sm">{result.deep.review.summary}</p>
            {result.deep.speed ? <ul className="flex flex-wrap gap-2 text-xs">
              {([["Speed", result.deep.speed.performance], ["Search", result.deep.speed.seo], ["Access", result.deep.speed.accessibility]] as const).map(([label, value]) => value === null ? null : (
                <li key={label} className="rounded-md border border-border px-2 py-1">{label} <span className={`font-medium tabular-nums ${tone(value)}`}>{value}</span></li>
              ))}
              {result.deep.speed.lcpSeconds !== null ? <li className="rounded-md border border-border px-2 py-1">Main content <span className="font-medium tabular-nums">{result.deep.speed.lcpSeconds}s</span></li> : null}
            </ul> : null}
          </div>
        </div>
        <ul className="space-y-2">
          {result.deep.review.issues.map((issue, index) => (
            <li key={index} className="rounded-lg border border-border bg-card p-3">
              <p className="text-sm font-medium">{issue.title} <span className="text-xs font-normal text-muted-foreground">· {severity[issue.severity]}</span></p>
              {issue.evidence ? <p className="mt-1 text-xs text-muted-foreground">Saw: {issue.evidence}</p> : null}
              <p className="mt-1 text-sm">{issue.fix}</p>
              {issue.example ? <p className="mt-1 rounded-md bg-muted px-2 py-1 text-sm">{issue.example}</p> : null}
            </li>
          ))}
        </ul>
      </section> : null}
      <section aria-labelledby="audit-issues">
        <h3 id="audit-issues" className="mb-2 text-sm font-medium">{result.issues.length ? `What to fix (${result.issues.length})` : "Nothing to fix"}</h3>
        <ul className="space-y-2">
          {result.issues.map((issue) => (
            <li key={issue.id} className="rounded-lg border border-border bg-card p-3">
              <p className="flex items-start gap-2 text-sm font-medium">
                <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${issue.severity === "high" ? "text-destructive" : "text-amber-600 dark:text-amber-400"}`} aria-hidden="true" />
                <span>{issue.title} <span className="text-xs font-normal text-muted-foreground">Â· {severity[issue.severity]}</span></span>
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
              <span className="min-w-0 break-words">{page.title || new URL(page.url).pathname} <span className="text-xs text-muted-foreground">Â· {page.status || "no answer"} Â· {page.words} words</span></span>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-xs text-muted-foreground">{result.notes}</p>
    </div>
  );
}
