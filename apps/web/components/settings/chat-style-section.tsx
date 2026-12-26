"use client";

import { DEFAULT_THREAD_STYLE, THREAD_STYLE_FIELDS, THREAD_STYLE_PRESETS, presetOf, threadParts, type ApprovalMode, type ChatAgent, type ChatView, type ThreadStyle, type ThreadStyleField } from "@tara/sdk";

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";

import { AgentList } from "@tara/ui/chat/agent-list";
import { THREAD_SPACING, ThreadMessage } from "@tara/ui/chat/thread-message";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { chatClient } from "@/lib/chat/client";
import { useChatStyle } from "@/hooks/use-chat-style";
import { useChatStyleStore } from "@/stores/chat-style-store";

const picked = "relative has-checked:border-ring has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring";
// The website always shows the speaker under a reply (Settings → Read aloud), so there is no switch for it here.
const FIELDS = THREAD_STYLE_FIELDS.filter((field) => field.key !== "speak");
// Short tabs, so every choice is seen beside the preview without scrolling far. A group the spec adds later still shows.
const TAB_OF: Record<string, TabId> = { Look: "look", "While Tara works": "steps", "What Tara did": "steps", "Under each reply": "replies" };
type TabId = "styles" | "look" | "steps" | "replies" | "approvals";
const TABS: Array<{ id: TabId; label: string }> = [{ id: "styles", label: "Styles" }, { id: "look", label: "Look" }, { id: "steps", label: "Steps" }, { id: "replies", label: "Replies" }, { id: "approvals", label: "Approvals" }];
const HINT: Partial<Record<keyof ThreadStyle, string>> = {
  work: "Folded puts thinking, tools and short notes under “Worked for 12 s”. Click it to see them.",
  live: "What you see before the reply is finished.",
};
const APPROVALS: Array<[ApprovalMode, string, string]> = [
  ["standard", "Standard", "Ask for destructive or external tools only. Reads never ask."],
  ["strict", "Strict", "Ask for every tool, including reads and searches."],
  ["yolo", "Hands off", "Run approvals through without asking. Questions still surface."],
];
const STATUS = { idle: "Saved to your account", saving: "Saving…", saved: "Saved", failed: "Not saved. Check your connection and choose again." };

/** A made-up chat with one of everything a style can show or hide. */
const at = "2026-01-15T09:30:00Z";
const agent: ChatAgent = { id: "a", call: "c2", status: "done", task: "Check opening hours", model: "kimi-k3.1", created_at: at, finished_at: at };
const SAMPLE: Pick<ChatView, "messages" | "turns"> = {
  messages: [
    { id: "1", turn: "t", role: "user", text: "Plan a morning in Bagan.", tools: [], at },
    {
      id: "2", turn: "t", role: "assistant", text: "Let me see what opens early.", tools: ["web_search", "spawn_agent"], at, model: "kimi-k3.1", ms: 2100, reasoning_ms: 900,
      reasoning: "A sunrise view first, then breakfast nearby. I should check what opens early.",
      calls: [{ id: "c1", name: "web_search", arguments: '{"q":"Bagan sunrise viewpoints"}', result: "3 results", ok: true, started_at: "2026-01-15T09:30:00.000Z", finished_at: "2026-01-15T09:30:00.800Z" }],
      usage: { total_tokens: 640 },
    },
    {
      id: "3", turn: "t", role: "assistant", tools: [], at, model: "kimi-k3.1", ms: 1800, usage: { total_tokens: 580 },
      text: "Start at a **sunrise viewpoint** around 6:00, then have breakfast in Old Bagan and visit Ananda temple before it gets hot.",
    },
  ],
  turns: [{ id: "t", status: "done", error: null, agents: [agent], asks: [], model: "kimi-k3.1", effort: null, created_at: at, finished_at: at }],
};

function Preview({ look }: { look: ThreadStyle }) {
  return <ScrollArea className="h-full rounded-xl border border-border bg-background">
    {/* The width choice is not drawn here: the preview is narrower than either column. */}
    <div className={`flex flex-col p-4 ${THREAD_SPACING[look.spacing]}`} role="group" aria-label="Preview">
      {SAMPLE.messages.map((message, index) => {
        const parts = threadParts(SAMPLE, index, look);
        // A change of the reasoning choice folds or unfolds it again, even after a click.
        return <ThreadMessage key={`${message.id}-${look.reasoning}`} message={message} parts={parts} look={look} continues={index === 2}>
          {parts.agents ? <AgentList agents={SAMPLE.turns[0].agents} /> : null}
        </ThreadMessage>;
      })}
    </div>
  </ScrollArea>;
}

/** One setting: a switch for shown or hidden, else its choices. */
function Field({ field, look, change }: { field: ThreadStyleField; look: ThreadStyle; change: (changes: Partial<ThreadStyle>) => void }) {
  const hint = HINT[field.key];
  const id = useId();
  if (typeof field.values[0].value === "boolean") {
    const on = look[field.key] === true;
    return <button type="button" role="switch" aria-checked={on} onClick={() => change({ [field.key]: !on } as Partial<ThreadStyle>)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {field.label}
      <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 items-center rounded-pill border p-0.5 ${on ? "justify-end border-accent bg-accent" : "border-border bg-muted"}`}><span className={`size-4.5 rounded-pill ${on ? "bg-accent-foreground" : "bg-muted-foreground"}`} /></span>
    </button>;
  }
  return <fieldset aria-describedby={hint ? id : undefined}>
    <legend className="mb-1.5 text-sm">{field.label}</legend>
    <div className="flex flex-wrap gap-1.5">
      {field.values.map((option) => <label key={String(option.value)} className={`flex min-h-9 cursor-pointer items-center rounded-lg border border-border px-3 text-sm text-muted-foreground hover:text-foreground has-checked:text-foreground pointer-coarse:min-h-10 ${picked}`}>
        <input type="radio" className="sr-only" name={`chat-style-${field.key}`} checked={look[field.key] === option.value} onChange={() => change({ [field.key]: option.value } as Partial<ThreadStyle>)} />
        {option.label}
      </label>)}
    </div>
    {hint ? <p id={id} className="mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
  </fieldset>;
}

const card = "min-h-14 rounded-lg border border-border px-3 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring";

function Approvals() {
  const [approval, setApproval] = useState<ApprovalMode>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    chatClient.approval().then(setApproval, (problem: Error) => setError(errorText(problem)));
  }, []);
  const save = (mode: ApprovalMode) => {
    const before = approval;
    setApproval(mode);
    setBusy(true);
    setError(undefined);
    void chatClient.saveApproval(mode).then(setApproval, (problem: Error) => {
      // What is shown is what the account has.
      setApproval(before);
      setError(errorText(problem));
    }).finally(() => setBusy(false));
  };
  return <>
    <p className="text-sm text-muted-foreground">How much Tara asks before acting, in every app you use Tara in.</p>
    <div className="grid gap-2" role="radiogroup" aria-label="Approvals">
      {APPROVALS.map(([value, label, note]) => <button key={value} type="button" role="radio" aria-checked={approval === value} disabled={busy || !approval} onClick={() => save(value)} className={`${card} aria-checked:border-ring aria-checked:bg-muted`}>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{note}</span>
      </button>)}
    </div>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </>;
}

/**
 * The preview and the choices are always both in sight: side by side where there is room, else the preview above. Only the
 * choices scroll, so this fills the dialog itself (see `settings-dialog.tsx`).
 */
export function ChatStyleSection() {
  const look = useChatStyle();
  const status = useChatStyleStore((state) => state.status);
  const save = useChatStyleStore((state) => state.change);
  const change = (changes: Partial<ThreadStyle>) => void save(changes);
  const preset = presetOf(look);
  const [tab, setTab] = useState<TabId>("styles");
  const id = useId();

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const now = TABS.findIndex((other) => other.id === tab);
    const to = event.key === "ArrowRight" ? now + 1 : event.key === "ArrowLeft" ? now - 1 : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    const next = (to + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };
  // How much of the work shows comes first: it decides what the rest of that tab means.
  const fields = FIELDS.filter((field) => (TAB_OF[field.group] ?? "look") === tab).sort((one, other) => Number(other.key === "work") - Number(one.key === "work"));
  let panel: ReactNode;
  if (tab === "styles") {
    panel = <>
      <div className="grid grid-cols-2 gap-2">
        {THREAD_STYLE_PRESETS.map((option) => <button key={option.id} type="button" aria-pressed={preset === option.id} onClick={() => change(option.style)} className={`${card} aria-pressed:border-ring aria-pressed:bg-muted`}>
          <span className="block text-sm font-medium">{option.label}</span>
          <span className="block text-xs text-muted-foreground">{option.note}</span>
        </button>)}
      </div>
      <p className="text-sm text-muted-foreground">{preset ? "Pick one, then change any part of it in the other tabs." : "You have your own mix. Picking a style replaces it."}</p>
      <Button type="button" variant="outline" size="sm" className="self-start" disabled={preset === "classic"} onClick={() => change(DEFAULT_THREAD_STYLE)}>Reset to default</Button>
    </>;
  } else if (tab === "approvals") panel = <Approvals />;
  else {
    panel = <>
      {fields.map((field) => <Field key={field.key} field={field} look={look} change={change} />)}
      {tab === "steps" ? <p className="text-xs text-muted-foreground">Questions, approvals, artifacts and errors always show.</p> : null}
    </>;
  }

  return <section aria-label="Chat thread" className="@container h-full min-h-0">
    <div className="flex h-full min-h-0 flex-col gap-3 p-4 @xl:flex-row-reverse @xl:gap-5 @xl:p-5">
      <div className="flex h-[36%] min-h-28 shrink-0 flex-col gap-2 @xl:h-auto @xl:min-h-0 @xl:flex-1 @xl:basis-0">
        <div className="min-h-0 flex-1"><Preview look={look} /></div>
        <p role="status" className={`shrink-0 text-xs ${status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{STATUS[status]}</p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 @xl:basis-0">
        <h2 className="hidden text-lg font-semibold tracking-tight @xl:block">Chat thread</h2>
        <div role="tablist" aria-label="Chat thread settings" onKeyDown={keys} className="flex shrink-0 gap-0.5 rounded-lg bg-muted p-1">
          {TABS.map((option) => <button key={option.id} type="button" role="tab" id={`${id}-${option.id}`} aria-selected={tab === option.id} aria-controls={`${id}-panel`} tabIndex={tab === option.id ? 0 : -1} onClick={() => setTab(option.id)}
            className="h-8 flex-auto rounded-md px-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-background aria-selected:font-medium aria-selected:text-foreground pointer-coarse:h-10">{option.label}</button>)}
        </div>
        <ScrollArea key={tab} className="-mx-1 min-h-0 flex-1">
          <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className={`flex flex-col px-1 pt-1 pb-4 ${tab === "replies" ? "gap-1" : "gap-5"}`}>{panel}</div>
        </ScrollArea>
      </div>
    </div>
  </section>;
}
