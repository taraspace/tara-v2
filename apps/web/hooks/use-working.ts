"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChatJob, ChatSummary } from "@tara/sdk";

import { chatClient } from "@/lib/chat/client";
import { keepSame } from "@/lib/keep-same";
import { usePings } from "@/lib/live";
import { workNow } from "@/lib/workspace/session-groups";

/** In case a ping was missed while something runs. */
const AGAIN = 15_000;

/** What is being worked on in these sessions, and a way to stop all of it in one of them. */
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
  const stop = useCallback((chat: string, stopReply: (id: string) => Promise<void>) => {
    const work = works.get(chat);
    if (work?.reply) void stopReply(chat);
    if (work?.jobs.length) void Promise.allSettled(work.jobs.map((job) => chatClient.stopJob(job))).then(read);
  }, [works, read]);
  return { works, stop };
}
