/** Keeps each session's view of Orbit on the server, so going back to a session brings its apps back. */
import { TaraError, type TaraChat } from "@tara/sdk";

import { chatClient } from "@/lib/chat/client";
import { parseView } from "@/lib/orbit/apps";
import { usePanelStore, viewOf, type PanelState } from "@/stores/panel-store";

type Options = {
  api: Pick<TaraChat, "orbit" | "saveOrbit">;
  store: { getState: () => PanelState; subscribe: (listen: (state: PanelState) => void) => () => void };
  /** How long changes are gathered before they are saved. */
  delayMs?: number;
};

/** A new session is saved once its first message has arrived, which uploading pictures can delay. */
const TRIES = 8;

export function createOrbitSync({ api, store, delayMs = 800 }: Options) {
  /** What the server holds, as far as this page knows. */
  const saved = new Map<string, string>();
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  const text = (state: PanelState) => JSON.stringify(viewOf(state));

  const save = (session: string, view: string, delay: number, tries: number) => {
    clearTimeout(waiting.get(session));
    waiting.set(session, setTimeout(() => {
      waiting.delete(session);
      api.saveOrbit(session, JSON.parse(view) as object).then(
        () => void saved.set(session, view),
        (problem: unknown) => {
          // Anything newer is already waiting; what is refused for good is not sent again.
          if (waiting.has(session) || tries >= TRIES) return;
          if (problem instanceof TaraError && problem.status < 500 && problem.status !== 404) return;
          save(session, view, delay * 2, tries + 1);
        },
      );
    }, delay));
  };

  store.subscribe((state) => {
    const { session } = state;
    try {
      sessionStorage.setItem("tara:v2:kept", JSON.stringify(state.kept));
    } catch { /* private mode: this visit only */ }
    if (!session) return;
    const view = text(state);
    // Nothing to say about a session that never had anything open.
    if (view === (saved.get(session) ?? JSON.stringify(parseView(null))) && !waiting.has(session)) return;
    save(session, view, delayMs, 1);
  });

  return {
    /** Shows what `session` had open. Null is a new session, which starts on a clean home screen. */
    async open(session: string | null, signedIn: boolean) {
      store.getState().enter(session);
      if (!session || !signedIn) return;
      const before = text(store.getState());
      try {
        const view = parseView(await api.orbit(session));
        const state = store.getState();
        // Left alone since, and nothing of ours still on its way: the server's word wins.
        if (state.session !== session || waiting.has(session) || text(state) !== before) return;
        saved.set(session, JSON.stringify(view));
        state.restore(view);
      } catch {
        // The view stays as this page last had it.
      }
    },
  };
}

export const orbitSync = createOrbitSync({ api: chatClient, store: usePanelStore });
