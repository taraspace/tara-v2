"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { DEFAULT_THREAD_STYLE, isOpen, replyParts, shownReasoning, toolLabel, type ChatAgent, type ChatAgentView, type ThreadStyle } from "@tara/sdk";

import { AgentMark, agentWord } from "@tara/ui/chat/agent-list";
import { Conversation, ConversationContent, ConversationScrollButton } from "@tara/ui/chat/conversation";
import { ThinkingStatus } from "@tara/ui/chat/thinking-status";
import { Bubble, Reasoning, ThreadMessage, ToolCalls } from "@tara/ui/chat/thread-message";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { NOTHING_LIVE, watchAgent, type AgentLive } from "@/lib/chat/agent";
import { chatClient } from "@/lib/chat/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

// Someone who opens a subagent wants to see everything it does, whatever their chat hides.
const LOOK: ThreadStyle = { ...DEFAULT_THREAD_STYLE, userStyle: "rail", textSize: "m", spacing: "compact", width: "wide", work: "steps", reasoning: "open", tools: "details", agents: false, model: false, time: false, stats: false, copy: true, speak: false };
const NONE: ChatAgent[] = [];

/** One subagent at work: its task, its thinking, every tool with what it was given and gave back, and its answer. */
function Agent({ id, onStatus }: { id: string; onStatus: (view: ChatAgentView) => void }) {
  const [view, setView] = useState<ChatAgentView | null>(null);
  const [live, setLive] = useState<AgentLive>(NOTHING_LIVE);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const told = useRef(onStatus);
  useEffect(() => { told.current = onStatus; }, [onStatus]);
  useEffect(() => {
    const stop = new AbortController();
    let frame = 0;
    let latest = NOTHING_LIVE;
    const draw = (next: AgentLive) => {
      latest = next;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setLive(latest); });
    };
    watchAgent(chatClient, id, stop.signal, (next) => { setView(next); told.current(next); }, draw).catch(() => { if (!stop.signal.aborted) setFailed(true); });
    return () => { stop.abort(); cancelAnimationFrame(frame); };
  }, [id, tries]);

  if (failed) return <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <p className="text-sm text-muted-foreground">This subagent could not be read.</p>
    <Button type="button" variant="outline" className="h-10" onClick={() => { setFailed(false); setTries(tries + 1); }}>Try again</Button>
  </div>;
  if (!view) return <div className="flex flex-1 flex-col gap-3 p-4" role="status" aria-label="Opening the subagent">
    {["w-3/4", "w-full", "w-1/2"].map((width) => <span key={width} className={`h-4 rounded bg-muted motion-safe:animate-pulse ${width}`} />)}
  </div>;
  const working = isOpen(view.status);
  const reasoning = shownReasoning(live.reasoning);
  // The calls being run are also in the last saved message; they are shown once, live, with their results as they come.
  const running = new Set(live.calls.map((call) => call.id));
  const calling = live.calls.find((call) => call.ok === undefined);
  const status = calling ? `Using ${toolLabel(calling.name)}…` : live.text ? "Writing…" : view.status === "queued" ? "Waiting to start…" : "Thinking…";
  return <Conversation className="min-h-0 flex-1">
    <ConversationContent className="w-full gap-3 px-4 py-4">
      {view.messages.map((message, at) => {
        const parts = replyParts({ messages: view.messages, turns: [] }, at, LOOK);
        const calls = parts.tools?.calls?.filter((call) => !running.has(call.id));
        return <ThreadMessage key={message.id} message={message} look={LOOK} parts={{ ...parts, tools: calls?.length ? { ...parts.tools!, calls } : undefined }} />;
      })}
      {reasoning ? <Reasoning text={reasoning} open label={live.text ? "Thought" : "Thinking…"} /> : null}
      {live.calls.length ? <ToolCalls turn={id} calls={live.calls} open /> : null}
      {live.text ? <Bubble role="assistant" text={live.text} isStreaming look={LOOK} /> : null}
      {working ? <ThinkingStatus label={status} active progress={`${live.text.length}:${live.reasoning.length}:${live.calls.length}`} />
        : view.status !== "done" ? <p role="status" className="text-sm text-muted-foreground">{view.error ?? (view.status === "stopped" ? "Stopped before it finished." : "It could not finish.")}</p> : null}
      <span aria-live="polite" className="sr-only">{working ? "The subagent is working" : "The subagent has ended"}</span>
    </ConversationContent>
    <ConversationScrollButton />
  </Conversation>;
}

/** The subagents of one reply, over whatever app is open in Orbit: a list, and one of them at work. */
export function AgentView() {
  const watching = usePanelStore((state) => state.watching);
  const watch = usePanelStore((state) => state.watch);
  const agents = useWorkspaceStore((state) => state.chats[watching?.chat ?? ""]?.turns.find((turn) => turn.id === watching?.turn)?.agents) ?? NONE;
  const [seen, setSeen] = useState<ChatAgentView | null>(null);
  if (!watching) return null;
  const { agent: id } = watching;
  const at = agents.findIndex((agent) => agent.id === id);
  const agent = agents[at];
  // What was just read here is newer than the chat's own list.
  const status = seen && seen.id === id ? seen.status : agent?.status;
  const done = agents.filter((other) => other.status === "done").length;
  return <section aria-label="Subagents" className="flex min-h-0 flex-1 flex-col motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in">
    <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border px-1.5 py-1">
      {id && agents.length > 1 ? <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label="All subagents of this reply" title="All subagents" onClick={() => watch({ ...watching, agent: null })}><ArrowLeft aria-hidden="true" /></Button> : null}
      <h3 className="min-w-0 flex-1 truncate px-2 text-sm font-medium" title={agent?.task ?? undefined}>
        {id ? agent?.task ?? "Subagent" : agents.length === 1 ? "1 subagent" : `${agents.length} subagents`}
      </h3>
      <span className="flex shrink-0 items-center gap-1.5 px-1 text-xs text-muted-foreground tabular-nums">
        {id ? status ? <><AgentMark status={status} />{agentWord[status]}{agents.length > 1 ? ` · ${at + 1} of ${agents.length}` : ""}</> : null : `${done} done`}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label="Close subagents" title="Close" onClick={() => watch(null)}><X aria-hidden="true" /></Button>
    </header>
    {id ? <Agent key={id} id={id} onStatus={setSeen} /> : <ScrollArea className="min-h-0 flex-1">
      <ul className="flex flex-col p-2">
        {agents.map((other) => <li key={other.id}>
          <button type="button" onClick={() => watch({ ...watching, agent: other.id })} className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <AgentMark status={other.status} />
            <span className="line-clamp-2 min-w-0 flex-1">{other.task}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </li>)}
      </ul>
    </ScrollArea>}
  </section>;
}
