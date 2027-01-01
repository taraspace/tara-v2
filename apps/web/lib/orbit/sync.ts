/** Keeps each session's view of Orbit on the server, so going back to a session brings its apps back. */
import { TaraError, type TaraChat } from "@tara/sdk";

import { chatClient } from "@/lib/chat/client";
import { parseView, type OrbitView } from "@/lib/orbit/apps";
import { KEPT_KEY, NEW_SESSION, usePanelStore, viewOf, type PanelState } from "@/stores/panel-store";

type Options = {
  api: Pick<TaraChat, "orbit" | "saveOrbit">;
  store: { getState: () => PanelState; subscribe: (listen: (state: PanelState) => void) => () => void };
  /** How long changes are gathered before they are saved. */
  delayMs?: number;
};

/** Session storage: the sessions whose newest view had not reached the server when the page went away. */
const UNSAVED_KEY = "tara:v2:unsaved";

/** A new session is saved once its first message has arrived, which uploading pictures can delay. */
const TRIES = 8;

export function createOrbitSync({ api, store, delayMs = 800 }: Options) {
  /** What the server holds, as far as this page knows. */
  const saved = new Map<string, string>();
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  /** Views read before their session was opened, so it opens with its apps in place. */
  const early = new Map<string, OrbitView>();
  const asking = new Set<string>();
  const late = new Set<string>();
  try { for (const id of JSON.parse(sessionStorage.getItem(UNSAVED_KEY) ?? "[]") as string[]) late.add(id); } catch { /* none */ }
  const noteUnsaved = () => {
    try { sessionStorage.setItem(UNSAVED_KEY, JSON.stringify([...new Set([...waiting.keys(), ...late])])); } catch { /* private mode */ }
  };
  const text = (state: PanelState) => JSON.stringify(viewOf(state));

  const save = (session: string, view: string, delay: number, tries: number) => {
    clearTimeout(waiting.get(session));
    waiting.set(session, setTimeout(() => {
      waiting.delete(session);
      api.saveOrbit(session, JSON.parse(view) as object).then(
        () => { saved.set(session, view); noteUnsaved(); },
        (problem: unknown) => {
          // Anything newer is already waiting; what is refused for good is not sent again.
          if (waiting.has(session) || tries >= TRIES) return;
          if (problem instanceof TaraError && problem.status < 500 && problem.status !== 404) return;
          save(session, view, delay * 2, tries + 1);
        },
      );
    }, delay));
    noteUnsaved();
  };

  store.subscribe((state) => {
    const { session } = state;
    try {
      // What is open now too, so a reload shows it again. In a team, the person's own apps are the ones put aside.
      const now = state.stashed ?? { session, view: viewOf(state) };
      const id = now.session ?? NEW_SESSION;
      const others = Object.entries(state.kept).filter(([other]) => other !== id);
      sessionStorage.setItem(KEPT_KEY, JSON.stringify(Object.fromEntries([...others, [id, now.view]])));
    } catch { /* private mode: this visit only */ }
    if (!session) return;
    const view = text(state);
    // Nothing to say about a session that never had anything open.
    if (view === (saved.get(session) ?? JSON.stringify(parseView(null))) && !waiting.has(session)) return;
    save(session, view, delayMs, 1);
  });

  return {
    /** Reads what a session had open before the person goes there (the pointer is on it). */
    async prefetch(session: string) {
      const state = store.getState();
      if (state.session === session || state.kept[session] || early.has(session) || asking.has(session)) return;
      asking.add(session);
      try {
        early.set(session, parseView(await api.orbit(session)));
      } catch {
        // Opening it asks again.
      } finally {
        asking.delete(session);
      }
    },
    /** Shows what `session` had open. Null is a new session, which starts on a clean home screen. */
    async open(session: string | null, signedIn: boolean) {
      const from = store.getState();
      const known = session && from.session !== session && !from.kept[session] ? early.get(session) : undefined;
      from.enter(session);
      if (!session || !signedIn) return;
      early.delete(session);
      if (known && store.getState().session === session && !waiting.has(session)) {
        saved.set(session, JSON.stringify(known));
        store.getState().restore(known);
      }
      const before = text(store.getState());
      // Reloaded before the last change was saved: this browser's view is the newer one.
      if (late.delete(session)) {
        save(session, before, 0, 1);
        return;
      }
      try {
        const view = parseView(await api.orbit(session));
        const state = store.getState();
        // Left alone since, and nothing of ours still on its way: the server's word wins.
        if (state.session !== session || waiting.has(session) || text(state) !== before) return;
        saved.set(session, JSON.stringify(view));
        if (JSON.stringify(view) !== before) state.restore(view);
      } catch {
        // The view stays as this page last had it.
      }
    },
  };
}

export const orbitSync = createOrbitSync({ api: chatClient, store: usePanelStore });
