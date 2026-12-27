import { isOpen, TaraError, type ChatAgentView, type ChatToolCall, type TaraChat } from "@tara/sdk";

/** What a subagent is doing now, not saved yet. */
export type AgentLive = { reasoning: string; text: string; calls: ChatToolCall[] };
export const NOTHING_LIVE: AgentLive = { reasoning: "", text: "", calls: [] };

type Client = Pick<TaraChat, "agent" | "events">;

/**
 * Follows one subagent until it ends: `onView` with what is saved, `onLive` with what is being made. Pieces come many to
 * a millisecond, so the caller draws at most once a frame. It ends by itself; `signal` ends it sooner.
 */
export async function watchAgent(client: Client, id: string, signal: AbortSignal, onView: (view: ChatAgentView) => void, onLive: (live: AgentLive) => void, retryMs = 1500) {
  let live = NOTHING_LIVE;
  const show = (next: AgentLive) => { live = next; onLive(next); };
  const read = async () => {
    const view = await client.agent(id, signal);
    if (!signal.aborted) onView(view);
    return view;
  };
  let failures = 0;
  while (!signal.aborted) {
    try {
      const view = await read();
      if (!isOpen(view.status)) return show(NOTHING_LIVE);
      // The stream starts from the beginning, so what is already saved passes by first and is dropped at each `saved`.
      show(NOTHING_LIVE);
      let ended = false;
      for await (const event of client.events(id, signal)) {
        if (signal.aborted) return;
        failures = 0;
        if (event.type === "text") show({ ...live, text: live.text + event.text });
        else if (event.type === "reasoning") show({ ...live, reasoning: live.reasoning + event.text });
        else if (event.type === "tool") {
          const before = live.calls.find((call) => call.id === event.call);
          const call: ChatToolCall = {
            ...before, id: event.call, name: event.name, arguments: event.arguments ?? before?.arguments ?? "",
            ...(event.status === "started" ? {} : { ok: event.status === "done", result: event.result }),
          };
          show({ ...live, calls: before ? live.calls.map((other) => (other === before ? call : other)) : [...live.calls, call] });
        } else if (event.type === "step") show(NOTHING_LIVE);
        else {
          await read();
          show(NOTHING_LIVE);
          if (event.type === "end") { ended = true; break; }
        }
      }
      if (ended) return;
    } catch (problem) {
      if (signal.aborted) return;
      if ((problem instanceof TaraError && problem.status === 404) || ++failures >= 5) throw problem;
    }
    await new Promise((done) => setTimeout(done, retryMs));
  }
}
