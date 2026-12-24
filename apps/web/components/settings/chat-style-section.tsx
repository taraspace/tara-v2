"use client";

import { DEFAULT_THREAD_STYLE, THREAD_STYLE_FIELDS, THREAD_STYLE_PRESETS, presetOf, replyParts, type ApprovalMode, type ChatAgent, type ChatView, type ThreadStyle } from "@tara/sdk";

import { useEffect, useState } from "react";

import { AgentList } from "@tara/ui/chat/agent-list";
import { THREAD_SPACING, ThreadMessage } from "@tara/ui/chat/thread-message";
import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { chatClient } from "@/lib/chat/client";
import { useChatStyle } from "@/hooks/use-chat-style";
import { useChatStyleStore } from "@/stores/chat-style-store";

const picked = "relative has-checked:border-ring has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring";
// The website always shows the speaker under a reply (Settings → Read aloud), so there is no switch for it here.
const FIELDS = THREAD_STYLE_FIELDS.filter((field) => field.key !== "speak");
const groups = [...new Set(FIELDS.map((field) => field.group))];
const STATUS = { idle: "Saved to your account.", saving: "Saving…", saved: "Saved.", failed: "Not saved. Check your connection and choose again." };

/** A made-up chat with one of everything a style can show or hide. */
const at = "2026-01-15T09:30:00Z";
const agent: ChatAgent = { id: "a", call: "c2", status: "done", task: "Check opening hours", model: "kimi-k3.1", created_at: at, finished_at: at };
const SAMPLE: Pick<ChatView, "messages" | "turns"> = {
  messages: [
    { id: "1", turn: "t", role: "user", text: "Plan a morning in Bagan.", tools: [], at },
    {
      id: "2", turn: "t", role: "assistant", text: "", tools: ["web_search", "spawn_agent"], at, model: "kimi-k3.1", ms: 2100, reasoning_ms: 900,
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
  return <ScrollArea className="h-[45dvh] rounded-xl border border-border bg-background lg:h-[70dvh]">
    {/* The width choice is not drawn here: the preview is narrower than either column. */}
    <div className={`flex flex-col p-4 ${THREAD_SPACING[look.spacing]}`} aria-label="Preview">
      {SAMPLE.messages.map((message, index) => {
        const parts = replyParts(SAMPLE, index, look);
        // A change of the reasoning choice folds or unfolds it again, even after a click.
        return <ThreadMessage key={`${message.id}-${look.reasoning}`} message={message} parts={parts} look={look} continues={index === 2}>
          {parts.agents ? <AgentList agents={SAMPLE.turns[0].agents} /> : null}
        </ThreadMessage>;
      })}
    </div>
  </ScrollArea>;
}

export function ChatStyleSection() {
  const look = useChatStyle();
  const status = useChatStyleStore((state) => state.status);
  const change = useChatStyleStore((state) => state.change);
  const preset = presetOf(look);
  const [approval, setApproval] = useState<ApprovalMode>();
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState<string>();

  useEffect(() => {
    chatClient.approval().then(setApproval, (problem: Error) => setApprovalError(errorText(problem)));
  }, []);

  const saveApproval = (mode: ApprovalMode) => {
    setApproval(mode);
    setApprovalBusy(true);
    setApprovalError(undefined);
    void chatClient.saveApproval(mode).then(
      (saved) => {
        setApproval(saved);
        setApprovalBusy(false);
      },
      (problem: Error) => {
        setApprovalError(errorText(problem));
        setApprovalBusy(false);
      },
    );
  };

  return <section aria-label="Chat thread">
    <SectionHeading title="Chat thread" description="Choose what you see in a chat. It follows your account." />
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="top-0 z-10 bg-background pb-2 max-lg:sticky lg:order-2">
        <div className="lg:sticky lg:top-0">
          <Preview look={look} />
          <p role="status" className={`mt-2 text-xs ${status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{STATUS[status]}</p>
        </div>
      </div>
      <div className="space-y-7">
        <div className="space-y-2">
          <h3 className="text-[15px] font-medium">Start from</h3>
          <div className="grid grid-cols-2 gap-2">
            {THREAD_STYLE_PRESETS.map((option) => <button key={option.id} type="button" aria-pressed={preset === option.id} onClick={() => void change(option.style)} className="rounded-lg border border-border px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:border-ring aria-pressed:bg-muted">
              <span className="block text-[15px] font-medium">{option.label}</span>
              <span className="block text-xs text-muted-foreground">{option.note}</span>
            </button>)}
          </div>
          {preset ? null : <p className="text-xs text-muted-foreground">Your own mix.</p>}
        </div>
        {groups.map((group) => <div key={group} className="space-y-4">
          <h3 className="text-[15px] font-medium">{group}</h3>
          {FIELDS.filter((field) => field.group === group).map((field) => <fieldset key={field.key}>
            <legend className="mb-1.5 text-[13px] text-muted-foreground">{field.label}</legend>
            <div className="flex flex-wrap gap-1.5">
              {field.values.map((option) => <label key={String(option.value)} className={`cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm ${picked}`}>
                <input type="radio" className="sr-only" name={`chat-style-${field.key}`} checked={look[field.key] === option.value} onChange={() => void change({ [field.key]: option.value } as Partial<ThreadStyle>)} />
                {option.label}
              </label>)}
            </div>
          </fieldset>)}
        </div>)}
        <p className="text-xs text-muted-foreground">Questions, approvals, artifacts and errors always show.</p>
        <div className="space-y-2">
          <h3 className="text-[15px] font-medium">Approvals</h3>
          <p className="text-xs text-muted-foreground">How much Tara asks before acting. Saved on your account, on every client.</p>
          <div className="grid gap-2" role="radiogroup" aria-label="Approvals">
            {([
              ["standard", "Standard", "Ask for destructive or external tools only. Reads never ask."],
              ["strict", "Strict", "Ask for every tool, including reads and searches."],
              ["yolo", "Hands off", "Run approvals through without asking. Questions still surface."],
            ] as Array<[ApprovalMode, string, string]>).map(([value, label, note]) => <button key={value} type="button" role="radio" aria-checked={approval === value} disabled={approvalBusy || !approval} onClick={() => void saveApproval(value)} className={`rounded-lg border border-border px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-checked:border-ring aria-checked:bg-muted ${approvalBusy ? "opacity-70" : ""}`}>
              <span className="block text-[15px] font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{note}</span>
            </button>)}
          </div>
          {approvalError ? <p role="alert" className="text-sm text-destructive">{approvalError}</p> : null}
        </div>
        <Button type="button" variant="outline" size="sm" disabled={preset === "classic"} onClick={() => void change(DEFAULT_THREAD_STYLE)}>Reset to default</Button>
      </div>
    </div>
  </section>;
}
