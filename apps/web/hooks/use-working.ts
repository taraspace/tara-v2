"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChatJob, ChatSummary } from "@tara/sdk";

import type { Ended } from "@/components/workspace/working-now";
import { chatClient } from "@/lib/chat/client";
import { keepSame } from "@/lib/keep-same";
import { usePings } from "@/lib/live";
import { endOf, workNow, type Work } from "@/lib/workspace/session-groups";

/** How long a row says it is done before the session joins the others. */
const SAID = 3000;
/** In case a ping was missed while something runs. */
const AGAIN = 15_000;

/** What is being worked on in these sessions, and what ended a moment ago. */
export function useWorking(sessions: ChatSummary[]) {
  const pings = usePings();
  const [jobs, setJobs] = useState<ChatJob[]>([]);
  const running = jobs.some((job) => job.status === "running");
  const read = useCallback(() => chatClient.jobs().then((next) => setJobs((before) => keepSame(before, next)), () => {}), []);
  useEffect(() => { void read(); }, [pings, read]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void read(), AGAIN);
    return () => clearInterval(timer);
  }, [running, read]);

  const works = useMemo(() => workNow(sessions, jobs), [sessions, jobs]);
  const [before, setBefore] = useState(works);
  const [ended, setEnded] = useState<Ended[]>([]);
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  if (before !== works) {
    setBefore(works);
    const now = new Set(works.map((work) => work.key));
    const left = before.filter((work) => !now.has(work.key) && !stopped.has(work.key)).flatMap((work): Ended[] => {
      // A reply that left something running in the background is not over.
      const end = works.some((other) => other.chat === work.chat) ? null : endOf(work, sessions, jobs);
      return end ? [{ work, end }] : [];
    });
    const still = ended.filter((one) => !works.some((work) => work.chat === one.work.chat) && sessions.some((session) => session.id === one.work.chat));
    // Stopped once is not stopped for good: the next reply there may say it is done.
    if ([...stopped].some((key) => !now.has(key))) setStopped(new Set([...stopped].filter((key) => now.has(key))));
    if (left.length || still.length !== ended.length) setEnded([...left, ...still]);
  }
  useEffect(() => {
    if (!ended.length) return;
    const timer = setTimeout(() => setEnded([]), SAID);
    return () => clearTimeout(timer);
  }, [ended]);

  const stop = useCallback((work: Work, stopReply: (id: string) => Promise<void>) => {
    setStopped((all) => new Set(all).add(work.key));
    void (work.job ? chatClient.stopJob(work.job).then(read, read) : stopReply(work.chat));
  }, [read]);
  return { works, ended, stop };
}
