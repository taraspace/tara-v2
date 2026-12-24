"use client";

import { LoaderCircle, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { gatherClient, languagesFrom, MAX_TOPIC, type Check, type Queue } from "@/lib/gather/client";
import { usePanelStore } from "@/stores/panel-store";

import { Face } from "./gather-parts";

/** The browser's languages as English names ("Burmese", "English"), used only if the person never told us theirs. */
function browserLanguages(): string[] {
  try {
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    return [...new Set(navigator.languages.map((code) => names.of(code.split("-")[0]) ?? ""))].filter(Boolean).slice(0, 3);
  } catch {
    return [];
  }
}

/** Seconds since or until `iso`, refreshed every second. */
function useSeconds(iso: string, direction: "since" | "until") {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const diff = Math.round((direction === "since" ? now - Date.parse(iso) : Date.parse(iso) - now) / 1000);
  return Math.max(0, diff);
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const POLL_MS = 3000;
const QUIET_SECONDS = 90;

/**
 * "Meet someone now": join the live queue, get matched with the first good fit, both say "I'm in" within 30 seconds,
 * and both land in the same Meet room. The server does the matching; this only polls while someone is waiting.
 */
export function MeetNow({ onDropIn, autoStart = false, languages }: { onDropIn: () => void; autoStart?: boolean; languages: string[] }) {
  const [state, setState] = useState<Queue>({ status: "idle" });
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = usePanelStore((store) => store.changed);
  const spoken = () => languages.length ? languages : languagesFrom([...browserLanguages(), "English"].join(","));

  // Pick up where this person left off, or after Tara started looking for them.
  const started = useRef(false);
  useEffect(() => {
    gatherClient.queue().then((next) => {
      if (!autoStart || started.current || next.status !== "idle") { setState(next); return; }
      started.current = true;
      window.history.replaceState(null, "", window.location.pathname);
      return gatherClient.meet("", spoken()).then(setState);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, changed]);
  // Asking is also how a waiting person keeps their place.
  useEffect(() => {
    if (state.status !== "waiting" && state.status !== "found") return;
    const timer = window.setInterval(() => {
      gatherClient.queue().then(setState, () => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [state.status]);

  useEffect(() => {
    if (state.status !== "go") return;
    usePanelStore.getState().setCall(null);
    window.location.assign(`/meet/${state.code}`);
  }, [state]);

  const act = async (work: () => Promise<Queue>) => {
    setBusy(true);
    setError(null);
    try { setState(await work()); }
    catch (cause) {
      setError(errorText(cause));
      gatherClient.queue().then(setState, () => {});
    }
    finally { setBusy(false); }
  };
  const join = () => act(() => gatherClient.meet(topic.trim(), spoken()));

  if (state.status === "waiting") return <Waiting state={state} busy={busy} onLeave={() => act(gatherClient.leave)} onDropIn={onDropIn} />;
  if (state.status === "found") return <Found state={state} busy={busy} error={error} onReady={() => act(gatherClient.ready)} onPass={() => act(gatherClient.leave)} />;
  if (state.status === "go") return <p role="status" className="flex items-center gap-2 text-lg font-medium"><Video className="size-5 text-accent" />Opening your room…</p>;

  return <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void join(); }}>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="accent" size="lg" disabled={busy}>
        {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Video className="size-4" />}Meet someone now
      </Button>
      <label className="sr-only" htmlFor="meet-now-topic">What do you want to talk about? (optional)</label>
      <input
        id="meet-now-topic"
        value={topic}
        onChange={(event) => setTopic(event.target.value)}
        maxLength={MAX_TOPIC}
        placeholder="About… (optional)"
        className="h-10 min-w-0 flex-1 border-b border-border bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground focus:border-accent sm:max-w-64"
      />
    </div>
    <p className="text-sm text-muted-foreground">A 30-minute video call with someone who fits, usually within a minute or two.</p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </form>;
}

/** What the last look found, in words. */
function checkLine(check: Check) {
  if (!check.looked) return "Nobody else is waiting yet.";
  const parts = [`Looked at ${check.looked}`];
  if (check.best !== null) parts.push(`best fit ${check.best}, bar ${check.bar}`);
  if (check.noLanguage) parts.push(`${check.noLanguage} without a shared language`);
  if (check.avoided) parts.push(`${check.avoided} met lately or blocked`);
  return parts.join(" · ");
}

function Waiting({ state, busy, onLeave, onDropIn }: { state: Extract<Queue, { status: "waiting" }>; busy: boolean; onLeave: () => void; onDropIn: () => void }) {
  const waited = useSeconds(state.since, "since");
  const drops = state.check.barDropsIn;
  return <div className="space-y-3" role="status" aria-live="polite">
    <div className="flex flex-wrap items-center gap-3">
      <span className="relative flex size-3" aria-hidden="true"><span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:hidden" /><span className="relative inline-flex size-3 rounded-full bg-accent" /></span>
      <p className="text-xl font-semibold">Finding someone<span className="ml-2 font-normal tabular-nums text-muted-foreground">{clock(waited)}</span></p>
      <Button variant="ghost" onClick={onLeave} disabled={busy}>Stop</Button>
    </div>
    <p className="text-sm text-muted-foreground">
      {state.topic ? <>About <span className="font-medium text-foreground">{state.topic}</span>. </> : null}
      {state.others ? `${state.others} ${state.others === 1 ? "other person is" : "others are"} looking right now.` : "You're the first one here. Keep this open."}
    </p>
    <p className="font-mono text-xs text-muted-foreground">{checkLine(state.check)}{drops !== null && state.check.bar > 0 ? ` · bar drops in ${clock(Math.max(0, drops))}` : ""}</p>
    {waited >= QUIET_SECONDS ? <p className="text-sm">It&apos;s quiet right now. <button type="button" className="font-medium text-accent underline-offset-4 hover:underline" onClick={onDropIn}>Drop into an open call</button> or keep waiting.</p> : null}
  </div>;
}

function Found({ state, busy, error, onReady, onPass }: { state: Extract<Queue, { status: "found" }>; busy: boolean; error: string | null; onReady: () => void; onPass: () => void }) {
  const left = useSeconds(state.readyBy, "until");
  return <div className="space-y-4" role="status" aria-live="assertive">
    <p className="text-sm font-semibold uppercase tracking-wide text-accent">Match found</p>
    <div className="flex items-center gap-3">
      <Face name={state.partner.name} />
      <div className="min-w-0">
        <p className="text-xl font-semibold">{state.partner.name}</p>
        {state.partner.topic ? <p className="text-sm text-muted-foreground text-pretty">{state.partner.topic}</p> : null}
      </div>
    </div>
    <p className="max-w-xl text-lg text-pretty">{state.reason}</p>
    {state.ready ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Waiting for {state.partner.name}… <span className="tabular-nums">{left}s</span></p>
      : <div className="flex flex-wrap items-center gap-2">
        <Button variant="accent" size="lg" onClick={onReady} disabled={busy}>I&apos;m in</Button>
        <Button variant="ghost" size="lg" onClick={onPass} disabled={busy}>Pass</Button>
        <span className="text-sm tabular-nums text-muted-foreground">{left}s</span>
      </div>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </div>;
}
