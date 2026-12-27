import { isOpen, type ChatAgent, type TurnStatus } from "@tara/sdk";
import { Check, ChevronRight, LoaderCircle, Square, X } from "lucide-react";

export const agentWord: Record<TurnStatus, string> = { queued: "Waiting", running: "Working", waiting: "Waiting", done: "Done", failed: "Failed", stopped: "Stopped" };

export function AgentMark({ status }: { status: TurnStatus }) {
  return <span className="shrink-0 text-muted-foreground" title={agentWord[status]}>
    {status === "done" ? <Check className="size-3.5" aria-label={agentWord.done} />
      : status === "failed" ? <X className="size-3.5 text-destructive" aria-label={agentWord.failed} />
        : status === "stopped" ? <Square className="size-3.5" aria-label={agentWord.stopped} />
          : <LoaderCircle className="size-3.5 motion-safe:animate-spin text-accent" aria-label={agentWord[status]} />}
  </span>;
}

/** The subagents one reply started, and how far each has got. With `onOpen` each opens to show its work. */
export function AgentList({ agents, onOpen }: { agents: ChatAgent[]; onOpen?: (agent: ChatAgent) => void }) {
  if (!agents.length) return null;
  const done = agents.filter((agent) => agent.status === "done").length;
  const row = "tara-ai-tool-row flex w-full items-center gap-2 text-left";
  // Open while they work, so there is something to press; folded away in a finished reply.
  return <details open={agents.some((agent) => isOpen(agent.status))} className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
    <summary className="cursor-pointer rounded text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">{agents.length === 1 ? "1 subagent" : `${agents.length} subagents`} · {done} done</summary>
    <ul className={onOpen ? "mt-1 -mx-1.5" : "mt-2 space-y-1.5"}>
      {agents.map((agent) => <li key={agent.id}>
        {onOpen ? <button type="button" title="See its work" onClick={() => onOpen(agent)} className={`${row} group/agent min-h-8 rounded-md px-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11`}>
          <AgentMark status={agent.status} />
          <span className="min-w-0 flex-1 truncate">{agent.task}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground group-hover/agent:text-foreground" aria-hidden="true" />
        </button> : <span className={row}><AgentMark status={agent.status} /><span className="min-w-0 flex-1 truncate">{agent.task}</span></span>}
      </li>)}
    </ul>
  </details>;
}
