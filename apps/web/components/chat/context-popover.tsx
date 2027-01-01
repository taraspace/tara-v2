"use client";

import { useRouter } from "next/navigation";
import { ChevronRight, Maximize2, Pin } from "lucide-react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";

import { ContextChart } from "@/components/chat/context-chart";
import {
  compactChat,
  continueChat,
  fetchChatContext,
  fetchChatContextHistory,
  pinTurn,
  type ContextEvent,
  type ContextHistory,
  type ContextPoint,
  type ContextReport,
} from "@/lib/chat/context";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { useWorkspaceStore } from "@/stores/workspace-store";

const fmt = (n: number) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${n}`;
};

const share = (tokens: number, budget: number) => {
  if (!budget || !tokens) return "0%";
  const value = (tokens / budget) * 100;
  return value < 0.1 ? "<0.1%" : `${value.toFixed(1)}%`;
};

const COLOR = {
  instructions: "bg-teal-500",
  summary: "bg-amber-500",
  replySummary: "bg-violet-500",
  earlier: "bg-sky-500",
  current: "bg-indigo-500",
  tools: "bg-orange-500",
  free: "bg-muted-foreground/25",
} as const;

const problemText = (problem: unknown, fallback: string) => (problem instanceof Error ? problem.message : fallback);

/** A tiny ring for the header button: how much of the context budget is in use. */
function Ring({ percent }: { percent: number }) {
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return <svg viewBox="0 0 14 14" className="size-3.5 shrink-0 -rotate-90 text-sky-500" aria-hidden="true">
    <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2" className="opacity-20" />
    <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} strokeLinecap="round" />
  </svg>;
}

function Row({ color, label, note, tokens, budget, expanded, onToggle }: {
  color: string;
  label: string;
  note?: string;
  tokens: number;
  budget?: number;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const inner = <>
    <span className={`size-2.5 shrink-0 rounded-[3px] ${color}`} aria-hidden="true" />
    <span className="min-w-0 flex-1 truncate">
      <span className="text-foreground/90">{label}</span>
      {note ? <span className="ml-1.5 text-[10px] text-muted-foreground">{note}</span> : null}
    </span>
    <span className="shrink-0 tabular-nums text-foreground/90">{fmt(tokens)}</span>
    <span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">{budget === undefined ? "" : share(tokens, budget)}</span>
    {onToggle
      ? <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-90" : ""}`} aria-hidden="true" />
      : <span className="size-3.5 shrink-0" aria-hidden="true" />}
  </>;
  return onToggle
    ? <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-xs transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring">{inner}</button>
    : <div className="flex w-full items-center gap-2 px-1 py-1 text-xs">{inner}</div>;
}

function eventLabel(event: ContextEvent) {
  const detail = event.detail;
  if (event.kind === "chat_digest") {
    if (detail.seed) return "Summary carried over";
    const turns = detail.turns ?? (detail.upto != null ? detail.upto + 1 : undefined);
    const range = turns ? ` · turns 1–${turns}` : "";
    return detail.manual ? `Chat compacted${range}` : `Auto-compacted chat${range}`;
  }
  if (event.kind === "turn_digest") return `Reply compacted${detail.steps ? ` · ${detail.steps} steps` : ""}`;
  return event.kind;
}

function eventTime(at: string) {
  if (!at) return "";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function pointDetail(point: ContextPoint) {
  const t = point.tokens;
  if (!t) return null;
  const parts = [
    ["Instructions", t.instructions ?? 0],
    ["Chat summary", t.chat_summary ?? 0],
    ["Earlier turns", t.earlier ?? 0],
    ["This reply", t.current ?? 0],
    ["Tools", t.tools ?? 0],
  ] as const;
  return parts.filter(([, value]) => value > 0).map(([name, value]) => `${name} ${fmt(value)}`).join(" · ");
}

/**
 * The Context panel for one session: what the next model call will carry (Now), how the context changed over time
 * (Over time), and the context tools: Compact now, Continue in a new chat and Keep turns (pin).
 */
/** What each chat had when last looked at, so going back to one does not show an empty ring first. */
const lastReports = new Map<string, ContextReport>();

export const ContextPopover = memo(function ContextPopover({ chatId, actions }: { chatId: string; /** What can be done with the chat, such as saving it. The same element each time. */ actions?: ReactNode }) {
  const router = useRouter();
  const model = useWorkspaceStore((state) => state.model);
  const openChat = useWorkspaceStore((state) => state.open);
  const chat = useWorkspaceStore((state) => state.chats[chatId]);
  // Changes when a reply saves a step or a turn changes state, so the panel follows a running reply.
  const signature = useWorkspaceStore((state) => {
    const view = state.chats[chatId];
    if (!view) return "";
    const last = view.turns.at(-1);
    return `${view.messages.length}:${view.turns.length}:${last?.status ?? ""}:${last?.finished_at ?? ""}:${view.turns.filter((turn) => turn.pinned).length}`;
  });
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"now" | "timeline">("now");
  const [expanded, setExpanded] = useState(false);
  const [tick, setTick] = useState(0);
  const [report, setReport] = useState<ContextReport | undefined>(() => lastReports.get(chatId));
  const [reportError, setReportError] = useState<string>();
  const [history, setHistory] = useState<ContextHistory>();
  const [historyError, setHistoryError] = useState<string>();
  const [section, setSection] = useState<string>();
  const [hover, setHover] = useState<number | null>(null);
  const [busy, setBusy] = useState<"compact" | "continue" | null>(null);
  const [confirmCompact, setConfirmCompact] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchChatContext(chatId, model, controller.signal).then(
      (next) => { lastReports.set(chatId, next); setReport(next); setReportError(undefined); },
      (problem) => { if (!controller.signal.aborted) setReportError(problemText(problem, "Could not read the context.")); },
    );
    return () => controller.abort();
  }, [chatId, model, signature, tick]);

  useEffect(() => {
    if (!open && !expanded) return;
    const controller = new AbortController();
    fetchChatContextHistory(chatId, 200, controller.signal).then(
      (next) => { setHistory(next); setHistoryError(undefined); },
      (problem) => { if (!controller.signal.aborted) setHistoryError(problemText(problem, "Could not read the timeline.")); },
    );
    return () => controller.abort();
  }, [chatId, signature, tick, open, expanded]);

  // While a reply runs, poll so the graph grows between saved steps too.
  useEffect(() => {
    if (!report?.working || (!open && !expanded)) return;
    const timer = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, [report?.working, open, expanded]);

  useEffect(() => {
    if (!open || expanded) return;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open, expanded]);

  const toggleSection = (name: string) => setSection((now) => (now === name ? undefined : name));
  const pct = report ? Math.round(report.percent) : 0;
  const conversation = report ? report.earlier.tokens + report.current.tokens : 0;
  const status = !report ? ""
    : report.active_status === "running" ? "Reply in progress — updating as steps finish."
    : report.active_status === "waiting" ? "Waiting for your answer."
    : report.active_status === "queued" ? "Message queued."
    : report.free > 0 ? `${fmt(report.free)} until auto-summary.`
    : "Auto-summary will run on the next step.";
  const refresh = () => setTick((n) => n + 1);
  const points = history?.points ?? [];
  const events = history?.events ?? [];
  const hovered = hover != null ? points[hover] : undefined;

  const doCompact = async () => {
    setBusy("compact");
    setActionError(undefined);
    setNotice(undefined);
    try {
      const result = await compactChat(chatId);
      setNotice(result.compacted ? `Compacted turns 1–${result.turns}.` : "Already compacted.");
      setConfirmCompact(false);
      refresh();
    } catch (problem) {
      setActionError(problemText(problem, "Could not compact the chat."));
    } finally {
      setBusy(null);
    }
  };

  const doContinue = async () => {
    setBusy("continue");
    setActionError(undefined);
    try {
      const result = await continueChat(chatId);
      setExpanded(false);
      setOpen(false);
      router.push(`/chat/${result.id}`);
    } catch (problem) {
      setActionError(problemText(problem, "Could not start a new chat."));
    } finally {
      setBusy(null);
    }
  };

  const doPin = async (turnId: string, pinned: boolean) => {
    setActionError(undefined);
    try {
      await pinTurn(turnId, pinned);
      void openChat(chatId);
      refresh();
    } catch (problem) {
      setActionError(problemText(problem, "Could not change that turn."));
    }
  };

  const timeline = <>
    {historyError ? <p role="alert" className="mt-3 text-xs text-destructive">{historyError}</p> : null}
    {!history && !historyError ? <p className="mt-3 text-xs text-muted-foreground">Reading the timeline…</p> : null}
    {history ? <>
      <div className="mt-3">
        <ContextChart points={points} events={events} height={112} onClick={() => { setHover(null); setExpanded(true); }} />
      </div>
      {!history.has_snapshots && points.length > 0 ? <p className="mt-2 text-[11px] text-muted-foreground">Showing reported prompt tokens per step. Breakdowns are recorded from now on.</p> : null}
      {events.length > 0 ? <ul className="mt-3 space-y-1 border-t border-border pt-2 text-[11px]">
        {events.slice(-4).reverse().map((event, index) => <li key={event.id ?? `event-${index}`} className="flex items-start gap-2">
          <span className={`mt-1 size-2 shrink-0 rounded-full ${event.kind === "chat_digest" ? "bg-amber-500" : "bg-violet-500"}`} aria-hidden="true" />
          <span className="min-w-0 flex-1 text-foreground/85">{eventLabel(event)}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{eventTime(event.at)}</span>
        </li>)}
      </ul> : null}
      <Button type="button" variant="outline" size="sm" className="mt-3 h-8 w-full gap-1.5 text-xs" onClick={() => { setHover(null); setExpanded(true); }}>
        <Maximize2 className="size-3.5" aria-hidden="true" /> Open full timeline
      </Button>
    </> : null}
  </>;

  const now = report ? <>
    <div className="mt-3 flex items-baseline justify-between gap-2">
      <span className="text-sm font-medium tabular-nums">{pct}% of budget</span>
      <span className="text-xs text-muted-foreground tabular-nums">{fmt(report.used)} / {fmt(report.budget)}</span>
    </div>
    <p className="mt-0.5 text-[11px] text-muted-foreground">{fmt(report.window)} model window · tools are sent alongside the budget</p>
    <p className="mt-0.5 text-[11px] text-muted-foreground">{report.capped
      ? `Tara caps what it sends at ${fmt(report.budget)} (the model's window is ${fmt(report.window)}); faster, cheaper replies.`
      : `Budget is 75% of the window after the ${fmt(report.output_reserve)} output reserve.`}</p>
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Context budget used" className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-muted">
      {report.instructions.tokens > 0 ? <span className={`shrink-0 ${COLOR.instructions}`} style={{ width: `${(report.instructions.tokens / report.budget) * 100}%` }} /> : null}
      {report.chat_summary.tokens > 0 ? <span className={`shrink-0 ${COLOR.summary}`} style={{ width: `${(report.chat_summary.tokens / report.budget) * 100}%` }} /> : null}
      {report.earlier.tokens > 0 ? <span className={`shrink-0 ${COLOR.earlier}`} style={{ width: `${(report.earlier.tokens / report.budget) * 100}%` }} /> : null}
      {report.current.tokens > 0 ? <span className={`shrink-0 ${COLOR.current}`} style={{ width: `${(report.current.tokens / report.budget) * 100}%` }} /> : null}
    </div>

    <div className="mt-3 space-y-0.5">
      <Row color={COLOR.earlier} label="Conversation" tokens={conversation} budget={report.budget} expanded={section === "conversation"} onToggle={() => toggleSection("conversation")} />
      {section === "conversation" ? <div className="mb-1 space-y-1 rounded-lg bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
        <div className="flex justify-between gap-2"><span>Earlier turns</span><span className="tabular-nums">{report.earlier.turns} turns · {report.earlier.messages} messages · {fmt(report.earlier.tokens)}</span></div>
        <div className="flex justify-between gap-2"><span>This reply</span><span className="tabular-nums">{report.current.steps} steps · {report.current.tool_results} tool results · {fmt(report.current.tokens)}</span></div>
        {report.current.cut > 0 ? <p>{report.current.cut} long {report.current.cut === 1 ? "item was" : "items were"} cut to fit.</p> : null}
      </div> : null}

      <Row color={COLOR.tools} label="Tools" note="sent separately" tokens={report.tools.tokens} expanded={section === "tools"} onToggle={report.tools.items.length ? () => toggleSection("tools") : undefined} />
      {section === "tools" ? <div className="mb-1 max-h-40 overflow-y-auto rounded-lg bg-muted/40 px-2 py-1.5 text-[11px]">
        <ul className="space-y-0.5">
          {report.tools.items.map((tool) => <li key={tool.name} className="flex justify-between gap-2">
            <span className="truncate font-mono text-foreground/80">{tool.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{fmt(tool.tokens)}</span>
          </li>)}
        </ul>
      </div> : null}

      <Row color={COLOR.instructions} label="Instructions" tokens={report.instructions.tokens} budget={report.budget} expanded={section === "instructions"} onToggle={report.instructions.parts.length ? () => toggleSection("instructions") : undefined} />
      {section === "instructions" ? <div className="mb-1 space-y-1 rounded-lg bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
        {report.instructions.parts.map((part) => <div key={part.name} className="flex justify-between gap-2">
          <span>{part.name}</span><span className="tabular-nums">{fmt(part.tokens)}</span>
        </div>)}
      </div> : null}

      {report.chat_summary.tokens > 0 || report.chat_summary.pending || report.chat_summary.text ? <>
        <Row color={COLOR.summary} label="Chat summary" tokens={report.chat_summary.tokens} budget={report.budget} expanded={section === "chat-summary"} onToggle={() => toggleSection("chat-summary")} />
        {section === "chat-summary" ? <div className="mb-1 space-y-1 rounded-lg bg-muted/40 px-2 py-1.5 text-[11px]">
          <p className="text-muted-foreground">{report.chat_summary.pending
            ? `Will be written on the next step (${report.chat_summary.left_out_turns ?? 0} earlier turns do not fit).`
            : `Covers turns 1–${report.chat_summary.turns}${report.chat_summary.stale ? " · will refresh on the next step" : ""}.`}</p>
          {report.chat_summary.text ? <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-foreground/80">{report.chat_summary.text}</p> : null}
        </div> : null}
      </> : null}

      {report.turn_summary.text ? <>
        <Row color={COLOR.replySummary} label="Reply summary" note="inside this reply" tokens={report.turn_summary.tokens} expanded={section === "turn-summary"} onToggle={() => toggleSection("turn-summary")} />
        {section === "turn-summary" ? <div className="mb-1 space-y-1 rounded-lg bg-muted/40 px-2 py-1.5 text-[11px]">
          <p className="text-muted-foreground">Covers {report.turn_summary.steps} earlier {report.turn_summary.steps === 1 ? "step" : "steps"} of this reply.</p>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-foreground/80">{report.turn_summary.text}</p>
        </div> : null}
      </> : null}

      <Row color={COLOR.free} label="Free space" tokens={report.free} budget={report.budget} />
    </div>

    <div className="mt-3 space-y-0.5 border-t border-border pt-2 text-[11px] text-muted-foreground">
      <div className="flex justify-between gap-2"><span>Output reserve</span><span className="tabular-nums">{fmt(report.output_reserve)}</span></div>
      <div className="flex justify-between gap-2"><span>{report.capped ? "Window above Tara's cap" : "Safety headroom"}</span><span className="tabular-nums">{fmt(report.headroom)}</span></div>
      <div className="flex justify-between gap-2"><span>Model window</span><span className="tabular-nums">{fmt(report.window)}</span></div>
    </div>

    <div className="mt-3 space-y-1 border-t border-border pt-2">
      <p className="text-xs text-foreground/90">{status}</p>
      <p className="text-[11px] text-muted-foreground">
        {report.last_usage ? `Last call: ${fmt(report.last_usage.prompt_tokens)} prompt tokens reported by the model. ` : ""}
        Estimated from message size (3 bytes ≈ 1 token). Older turns are summarised automatically.
      </p>
    </div>
  </> : null;

  const dialog = <Dialog open={expanded} onOpenChange={(next) => { setExpanded(next); if (!next) { setConfirmCompact(false); setActionError(undefined); setHover(null); } }}>
    <DialogContent className="max-h-[88dvh] max-w-2xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Context over time</DialogTitle>
        <DialogDescription>{report?.model ? `${report.model} · ${fmt(report.window)} window · ${fmt(report.budget)} budget${report.capped ? " (Tara cap)" : ""}` : "How the context grew, step by step."}</DialogDescription>
      </DialogHeader>

      <div className="rounded-xl border border-border p-3">
        <ContextChart points={points} events={events} height={220} expanded hover={hover} onHover={setHover} />
        {hovered ? <div className="mt-2 space-y-1 rounded-lg bg-muted/40 px-2 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="font-medium text-foreground/90">Turn {hovered.seq} · {hovered.model}{hovered.effort ? ` · effort ${hovered.effort}` : ""}</span>
            <span className="text-muted-foreground tabular-nums">{hovered.at ? new Date(hovered.at).toLocaleString() : ""}</span>
          </div>
          {hovered.tokens ? <p className="text-muted-foreground">{pointDetail(hovered)} · used {fmt(hovered.tokens.used ?? 0)} / {fmt(hovered.budget ?? 0)}</p> : null}
          {hovered.prompt_tokens != null ? <p className="text-foreground/85">Model reported {fmt(hovered.prompt_tokens)} prompt tokens{hovered.completion_tokens != null ? ` · ${fmt(hovered.completion_tokens)} completion tokens` : ""}.</p> : null}
          {hovered.tokens?.turn_summary ? <p className="text-muted-foreground">Reply summary inside this reply: {fmt(hovered.tokens.turn_summary)} tokens.</p> : null}
        </div> : <p className="mt-1 text-[11px] text-muted-foreground">Hover or tap the chart to inspect a step. Dashed line: budget. Dots: provider-reported prompt tokens. Markers: compactions.</p>}
      </div>

      {!history?.has_snapshots && points.length > 0 ? <p className="text-[11px] text-muted-foreground">Older chat: showing reported prompt tokens per step. Breakdowns are recorded from now on.</p> : null}

      {events.length > 0 ? <section aria-label="Compactions" className="space-y-1">
        <h3 className="text-xs font-medium text-muted-foreground">Compactions</h3>
        <ul className="space-y-1 text-xs">
          {events.slice().reverse().map((event, index) => <li key={event.id ?? `dialog-event-${index}`} className="flex items-start gap-2">
            <span className={`mt-1 size-2 shrink-0 rounded-full ${event.kind === "chat_digest" ? "bg-amber-500" : "bg-violet-500"}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-foreground/85">{eventLabel(event)}{event.detail.chars ? <span className="text-muted-foreground"> · {fmt(event.detail.chars)} chars</span> : null}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{eventTime(event.at)}</span>
          </li>)}
        </ul>
      </section> : null}

      <section aria-label="Context tools" className="space-y-2 border-t border-border pt-3">
        <h3 className="text-xs font-medium text-muted-foreground">Context tools</h3>
        <div className="flex flex-wrap gap-2">
          {confirmCompact ? <>
            <span className="self-center text-[11px] text-muted-foreground">Uses one summary call on your credit.</span>
            <Button type="button" size="sm" className="h-8 text-xs" disabled={busy !== null} onClick={() => void doCompact()}>{busy === "compact" ? "Compacting…" : "Yes, compact"}</Button>
            <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={busy !== null} onClick={() => setConfirmCompact(false)}>Cancel</Button>
          </> : <>
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={busy !== null || !report} onClick={() => { setNotice(undefined); setConfirmCompact(true); }}>Compact now</Button>
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={busy !== null || !report?.chat_summary.text} title={report?.chat_summary.text ? "Start a fresh chat carrying this summary" : "Compact the chat first so there is a summary to carry over"} onClick={() => void doContinue()}>{busy === "continue" ? "Starting…" : "Continue in new chat"}</Button>
          </>}
        </div>
        {notice ? <p role="status" className="text-[11px] text-muted-foreground">{notice}</p> : null}
        {actionError ? <p role="alert" className="text-[11px] text-destructive">{actionError}</p> : null}
        <p className="text-[11px] text-muted-foreground">Compact now summarises earlier turns at once. Pinned turns stay verbatim and are left out of summaries.</p>
      </section>

      <section aria-label="Turns" className="space-y-1 border-t border-border pt-3">
        <h3 className="text-xs font-medium text-muted-foreground">Keep turns verbatim</h3>
        {chat?.turns.length ? <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
          {chat.turns.slice().reverse().map((turn) => {
            const text = chat.messages.find((message) => message.turn === turn.id && message.role === "user")?.text.replace(/\s+/g, " ").trim();
            return <li key={turn.id} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/40">
              <span className="min-w-0 flex-1 truncate text-foreground/85">{text ? text.slice(0, 70) : "Turn"}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">{turn.model}</span>
              <button
                type="button"
                aria-pressed={!!turn.pinned}
                aria-label={turn.pinned ? "Stop keeping this turn verbatim" : "Keep this turn verbatim"}
                title={turn.pinned ? "Pinned: kept verbatim and never summarised" : "Keep this turn verbatim"}
                onClick={() => void doPin(turn.id, !turn.pinned)}
                className={`grid size-7 pointer-coarse:size-10 shrink-0 place-items-center rounded-md outline-none transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring ${turn.pinned ? "text-amber-500" : "text-muted-foreground"}`}
              >
                <Pin className={`size-3.5 ${turn.pinned ? "fill-current" : ""}`} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul> : <p className="text-[11px] text-muted-foreground">No turns yet.</p>}
      </section>
    </DialogContent>
  </Dialog>;

  return <div ref={root}>
    <button
      ref={button}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={report ? `Context: ${pct}% of budget used` : "Context"}
      title="Context"
      onClick={() => { if (!open) setTick((n) => n + 1); setOpen((now) => !now); }}
      className="inline-flex h-8 pointer-coarse:h-10 pointer-coarse:min-w-10 justify-center items-center gap-1.5 rounded-pill border border-border/70 bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-expanded:border-accent/60 aria-expanded:text-foreground"
    >
      {/* As wide before the number is known as after, or the header moves each time a chat is opened. */}
      <Ring percent={report?.percent ?? 0} />
      <span className="hidden min-w-[4ch] text-center font-medium tabular-nums text-foreground/90 @md:inline">{report ? `${pct}%` : "–"}</span>
    </button>

    {open ? <aside
      role="dialog"
      aria-label="Context"
      className="absolute top-full right-3 left-3 z-50 mt-1.5 max-h-[min(78dvh,42rem)] overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg animate-in fade-in slide-in-from-top-1 duration-150 sm:right-4 sm:left-auto sm:w-[22rem]"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Context</h2>
        {report ? <span className="truncate text-xs text-muted-foreground tabular-nums">{report.model || "default"}</span> : null}
      </div>
      <div className="mt-2 inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px] pointer-coarse:text-sm" role="tablist" aria-label="Context view">
        <button type="button" role="tab" aria-selected={tab === "now"} onClick={() => setTab("now")} className={`rounded-md px-2 py-1 pointer-coarse:min-h-10 pointer-coarse:px-4 transition-colors ${tab === "now" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Now</button>
        <button type="button" role="tab" aria-selected={tab === "timeline"} onClick={() => setTab("timeline")} className={`rounded-md px-2 py-1 pointer-coarse:min-h-10 pointer-coarse:px-4 transition-colors ${tab === "timeline" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Over time</button>
      </div>

      {reportError ? <p role="alert" className="mt-3 text-xs text-destructive">{reportError}</p> : null}
      {tab === "now" ? <>
        {!report && !reportError ? <p className="mt-3 text-xs text-muted-foreground">Reading context…</p> : null}
        {now}
      </> : timeline}
      {actions}
    </aside> : null}

    {dialog}
  </div>;
});
