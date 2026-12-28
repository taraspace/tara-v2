"use client";

import { callWords, type ChatJob } from "@tara/sdk";
import { useState } from "react";

import { Elapsed } from "./elapsed";

function Row({ job, onStop }: { job: ChatJob; onStop: (id: string) => Promise<void> }) {
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { label, detail } = callWords(job.tool, job.arguments);
  const running = job.status === "running";
  const stopping = running && (asked || job.stopping);
  const stop = () => {
    setAsked(true);
    setProblem(undefined);
    onStop(job.id).catch((why: unknown) => {
      setAsked(false);
      setProblem(why instanceof Error ? why.message : "It could not be stopped. Try again.");
    });
  };
  return <li className="flex min-h-9 flex-wrap items-center gap-x-2 px-3 py-1 text-xs text-muted-foreground">
    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full bg-accent ${running ? "motion-safe:animate-pulse" : ""}`} />
    <span className="shrink-0 text-foreground">{label}</span>
    <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={detail}>{detail}</span>
    {running ? <><Elapsed since={Date.parse(job.started_at)} />
      <button type="button" disabled={stopping} aria-label={`Stop ${label}`} onClick={stop} className="inline-flex min-h-7 shrink-0 items-center rounded-pill px-2.5 text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:min-h-10">{stopping ? "Stopping…" : "Stop"}</button></>
      : <span className="shrink-0">Ended. Tara reads it next.</span>}
    {problem ? <p role="alert" className="basis-full text-destructive">{problem}</p> : null}
  </li>;
}

/** What runs in the background of a chat. One that has ended stays until Tara has its result; then her reply tells it. */
export function JobList({ jobs, onStop }: { jobs: ChatJob[] | undefined; onStop: (id: string) => Promise<void> }) {
  const shown = (jobs ?? []).filter((job) => job.status === "running" || (job.pending && job.status !== "stopped"));
  if (!shown.length) return null;
  return <ul aria-label="Running in the background" className="mb-2 rounded-xl border border-border bg-card/85 py-1">
    {shown.map((job) => <Row key={job.id} job={job} onStop={onStop} />)}
  </ul>;
}
