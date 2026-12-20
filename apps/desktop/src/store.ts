import { DEFAULT_THREAD_STYLE, isOpen, TaraError, type ChatReply, type ChatSummary, type ChatTurn, type ChatView, type LiveReply, type ThreadStyle, type User } from "@tara/sdk";
import { create } from "zustand";

import { api, chat, errorText, setSession } from "./host";
import { keychain, lab, notifyReady } from "./native";

export type Viewer = { status: "loading" } | { status: "guest" } | { status: "user"; user: User } | { status: "error"; message: string };

const MODEL_KEY = "tara:desktop:model";
const empty: LiveReply = { text: "", reasoning: "", steps: [] };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const LAB_TOOLS = ["lab_describe", "lab_run"];
/** Lab calls already taken, so a call is run once even if the chat is read again before the answer lands. */
const labTaken = new Set<string>();

function labInput(value: unknown) {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    script: typeof input.script === "string" ? input.script : "",
    ticks: typeof input.ticks === "number" ? input.ticks : undefined,
    seed: typeof input.seed === "number" ? input.seed : undefined,
    expect: Array.isArray(input.expect) ? input.expect.filter((line): line is string => typeof line === "string") : undefined,
  };
}

const isAsking = (turn: ChatTurn) => turn.status === "waiting" && turn.asks.some((ask) => ask.state === "open");
/** A reply is being made, so a new message waits. One waiting for the person does not count. */
export const isBusy = (view: ChatView | undefined) => view?.turns.some((turn) => isOpen(turn.status) && !isAsking(turn)) ?? false;
const isWorking = (view: ChatView) => view.turns.some((turn) => isOpen(turn.status));

type State = {
  viewer: Viewer;
  sessions: ChatSummary[];
  /** The chat on screen; none is the new-chat screen. */
  current: string | null;
  chats: Record<string, ChatView | undefined>;
  live: Record<string, LiveReply | undefined>;
  errors: Record<string, string | undefined>;
  models: string[];
  model: string | undefined;
  style: ThreadStyle;
  boot(): Promise<void>;
  /** After sign-in: the token goes to the system's store. */
  signedIn(token: string): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  open(id: string | null): void;
  setModel(model: string): void;
  send(text: string): string;
  stop(id: string): Promise<void>;
  answer(id: string, turn: string, call: string, reply: ChatReply): Promise<void>;
  remove(id: string): Promise<void>;
};

export const useStore = create<State>()((set, get) => {
  let watcher: AbortController | null = null;
  const sending = new Map<string, Promise<string | null>>();
  // The reply being followed: the words on screen, and how to drop them once a read brings them saved.
  const followed = new Map<string, { turn: string; words: () => string; drop: () => void }>();

  const patch = (id: string, change: Partial<ChatSummary>) =>
    set({ sessions: get().sessions.map((session) => (session.id === id ? { ...session, ...change } : session)) });

  async function load(id: string, signal?: AbortSignal, clear?: boolean) {
    const view = await chat.read(id, signal);
    if (signal?.aborted) return view;
    const following = followed.get(id);
    const words = following?.words().trim();
    const saved = following && [...view.messages].reverse().find((message) => message.turn === following.turn && message.role === "assistant");
    if (following && words && saved?.text.trim().startsWith(words)) {
      // The words being streamed are saved now; showing both would put the answer on screen twice.
      following.drop();
      clear = true;
    }
    set({ chats: { ...get().chats, [id]: view }, ...(clear ? { live: { ...get().live, [id]: empty } } : {}) });
    patch(id, { title: view.title, working: isWorking(view), asking: view.turns.some(isAsking) });
    answerLab(id, view);
    return view;
  }

  /** Tara's calls to Taralab, which runs inside this app: run each waiting one here and answer it. */
  function answerLab(id: string, view: ChatView) {
    for (const turn of view.turns) {
      if (turn.status !== "waiting") continue;
      for (const ask of turn.asks) {
        if (ask.kind !== "device" || ask.state !== "open" || !LAB_TOOLS.includes(ask.tool)) continue;
        const key = `${turn.id}:${ask.call}`;
        if (labTaken.has(key)) continue;
        labTaken.add(key);
        const run = ask.tool === "lab_describe" ? lab.describe() : lab.run(labInput(ask.arguments));
        void run
          .then((result) => ({ ok: true, result }))
          .catch((problem) => ({ ok: false, result: typeof problem === "string" ? problem : problem instanceof Error ? problem.message : "The lab failed." }))
          .then((reply) => get().answer(id, turn.id, ask.call, reply));
      }
    }
  }

  /** Follows one reply. True once it has ended; false when the stream closed first. */
  async function follow(id: string, turn: string, signal: AbortSignal) {
    let live = empty;
    let frame = 0;
    const flush = () => {
      frame = 0;
      set({ live: { ...get().live, [id]: live } });
    };
    const cancel = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    // Pieces come many to a millisecond; the screen takes them once a frame.
    const show = (next: LiveReply, now = false) => {
      live = next;
      if (now) {
        cancel();
        flush();
      } else if (!frame) frame = requestAnimationFrame(flush);
    };
    show(empty, true);
    const following = { turn, words: () => live.text, drop: () => { cancel(); live = empty; } };
    followed.set(id, following);
    // A stream can go quiet without ending, and subagents finish without a word on it: read again now and then.
    let lastRead = 0;
    const timer = setInterval(() => {
      const view = get().chats[id];
      if (!view) return;
      if (view.turns.some((other) => other.status === "waiting" && !isAsking(other)) || (view.turns.some((other) => other.status === "running") && Date.now() - lastRead > 5000)) {
        lastRead = Date.now();
        void load(id, signal).catch(() => {});
      }
    }, 2000);
    try {
      for await (const event of chat.events(turn, signal)) {
        if (signal.aborted) return false;
        if (event.type === "text") show({ ...live, text: live.text + event.text });
        else if (event.type === "reasoning") show({ ...live, reasoning: live.reasoning + event.text });
        else if (event.type === "tool") {
          const state: "running" | "done" | "failed" = event.status === "started" ? "running" : event.status === "failed" ? "failed" : "done";
          const steps = live.steps.some((step) => step.call === event.call)
            ? live.steps.map((step) => (step.call === event.call ? { ...step, state } : step))
            : [...live.steps, { call: event.call, name: event.name, state } as const];
          show({ ...live, steps });
        } else if (event.type === "step") show(empty, true);
        else {
          cancel();
          await load(id, signal, true);
          live = empty;
          if (event.type === "end") {
            if (event.status === "done") void notifyReady(get().chats[id]?.title ?? "Tara", "Your reply is ready.");
            return true;
          }
        }
      }
      return false;
    } finally {
      cancel();
      clearInterval(timer);
      if (followed.get(id) === following) followed.delete(id);
    }
  }

  async function watch(id: string, signal: AbortSignal) {
    // A message still on its way: the chat may not exist yet.
    if (await sending.get(id)) return;
    let failures = 0;
    while (!signal.aborted && failures < 20) {
      try {
        const view = await load(id, signal);
        const turn = view.turns.find((other) => isOpen(other.status));
        if (!turn || signal.aborted) return;
        if (!(await follow(id, turn.id, signal))) await pause(700);
        failures = 0;
      } catch (problem) {
        if (signal.aborted) return;
        if (problem instanceof TaraError && problem.status === 404) return;
        if (++failures >= 3) set({ errors: { ...get().errors, [id]: errorText(problem) } });
        await pause(Math.min(failures, 5) * 700);
      }
    }
  }

  function start(id: string) {
    watcher?.abort();
    watcher = new AbortController();
    void watch(id, watcher.signal);
  }

  return {
    viewer: { status: "loading" },
    sessions: [],
    current: null,
    chats: {},
    live: {},
    errors: {},
    models: [],
    model: undefined,
    style: DEFAULT_THREAD_STYLE,

    boot: async () => {
      try {
        const token = await keychain.get();
        if (!token) return set({ viewer: { status: "guest" } });
        setSession(token);
        const user = await api.me();
        set({ viewer: { status: "user", user } });
        void get().refresh();
        void chat.style().then((style) => set({ style }), () => {});
        void chat.models().then((list) => {
          const models = list.map((model) => model.id);
          const saved = localStorage.getItem(MODEL_KEY);
          set({ models, model: saved && models.includes(saved) ? saved : models[0] });
        }, () => {});
      } catch (problem) {
        if (problem instanceof TaraError && problem.status === 401) {
          await keychain.clear().catch(() => {});
          setSession(null);
          set({ viewer: { status: "guest" } });
        } else set({ viewer: { status: "error", message: errorText(problem) } });
      }
    },
    signedIn: async (token) => {
      await keychain.set(token);
      setSession(token);
      set({ viewer: { status: "loading" } });
      await get().boot();
    },
    signOut: async () => {
      watcher?.abort();
      await api.auth.signOut().catch(() => {});
      await keychain.clear().catch(() => {});
      setSession(null);
      set({ viewer: { status: "guest" }, sessions: [], chats: {}, live: {}, errors: {}, current: null });
    },
    refresh: async () => {
      try {
        const sessions = await chat.list();
        const pending = get().sessions.filter((session) => sending.has(session.id) && !sessions.some((other) => other.id === session.id));
        set({ sessions: [...pending, ...sessions] });
      } catch {
        /* the list shows as it was */
      }
    },
    open: (id) => {
      watcher?.abort();
      watcher = null;
      set({ current: id });
      if (id) start(id);
    },
    setModel: (model) => {
      set({ model });
      try {
        localStorage.setItem(MODEL_KEY, model);
      } catch {
        /* not kept */
      }
    },
    /** Sends to the open chat, or starts one. Returns the chat's id. */
    send: (text) => {
      const id = get().current ?? crypto.randomUUID();
      const model = get().model;
      const messageId = crypto.randomUUID();
      const before = get().chats[id];
      const turn = `sending-${messageId}`;
      // The words just sent show at once; the server's copy replaces them.
      const view: ChatView = {
        id,
        title: before?.title ?? "New chat",
        messages: [...(before?.messages ?? []), { id: messageId, turn, role: "user", text, tools: [], at: new Date().toISOString() }],
        turns: before?.turns ?? [],
      };
      set({
        current: id,
        chats: { ...get().chats, [id]: view },
        errors: { ...get().errors, [id]: undefined },
        sessions: before ? get().sessions : [{ id, title: "New chat", updated_at: new Date().toISOString(), working: true, asking: false }, ...get().sessions],
      });
      if (!model) {
        set({ errors: { ...get().errors, [id]: "No model is available. Try again in a moment." } });
        return id;
      }
      // `ask`: this app shows Tara's questions and approvals.
      const sent = chat.send(id, { id: messageId, text, model, ask: true, device: { kind: "desktop" } }).then(() => null, (problem) => errorText(problem));
      sending.set(id, sent);
      void sent.then((problem) => {
        sending.delete(id);
        if (problem) set({ errors: { ...get().errors, [id]: problem } });
        else {
          start(id);
          void get().refresh();
        }
      });
      return id;
    },
    stop: async (id) => {
      const turn = get().chats[id]?.turns.find((other) => isOpen(other.status));
      if (turn) await chat.stop(turn.id).catch((problem) => set({ errors: { ...get().errors, [id]: errorText(problem) } }));
    },
    answer: async (id, turn, call, reply) => {
      try {
        await chat.answer(turn, call, reply);
        await load(id);
        if (get().current === id) start(id);
      } catch (problem) {
        set({ errors: { ...get().errors, [id]: errorText(problem) } });
      }
    },
    remove: async (id) => {
      await chat.remove(id);
      if (get().current === id) get().open(null);
      set({ sessions: get().sessions.filter((session) => session.id !== id) });
    },
  };
});
