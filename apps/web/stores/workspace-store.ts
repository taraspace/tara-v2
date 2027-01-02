import { isOpen, TaraError, withStep, type ActionShow, type ChatDevice, type ChatEffort, type ChatReply, type ChatSummary, type ChatTurn, type ChatView, type LiveReply, type TaraChat, type TeamRef, type User } from "@tara/sdk";
import { create } from "zustand";

import { errorText } from "@/lib/api";
import { chatClient } from "@/lib/chat/client";
import { keepSame } from "@/lib/keep-same";
import { mergeFirstPage, mergeNextPage, PAGE } from "@/lib/workspace/session-pages";
import { effortFor } from "@/lib/chat/efforts";
import { listModels, type Model } from "@/lib/chat/models";
import { changesArtifacts, forgetArtifacts } from "@/lib/artifacts/client";
import { changesCalendar } from "@/lib/calendar/client";
import { changesReviews } from "@/lib/reviews/client";
import { changesLeaderboard } from "@/lib/leaderboard/client";
import { changesMarkets } from "@/lib/markets/client";
import { changesProjects } from "@/lib/projects/client";
import { changesNotes } from "@/lib/notes/client";
import { changesSkills } from "@/lib/skills/client";
import { browserDevice, watchBrowserCalls } from "@/lib/taraference/tools";
import { changesMessages } from "@/lib/messages/client";
import { changesSpaces } from "@/lib/spaces/client";
import { asksPicture, pictureAsked } from "@/lib/orbit/opens";
import { pictureBudget, pictureSrc, uploadPicture, type Picture } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

export type Viewer = { status: "loading" } | { status: "guest" } | { status: "user"; user: User } | { status: "error"; message: string };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const MODEL_KEY = "tara:v2:model";
const EFFORT_KEY = "tara:v2:effort";
const GENIUS_KEY = "tara:v2:genius";
const SESSIONS_KEY = "tara:v2:sessions";
const CHAT_KEY = "tara:v2:chat";

export { EFFORTS, effortFor } from "@/lib/chat/efforts";

/** What is arriving right now for the open chat and is not saved yet. */
/** A reply as it is being made; what of it shows is `liveParts` in `@tara/sdk`. */
export type Live = LiveReply;

export type WorkspaceState = {
  viewer: Viewer;
  /** The person's chats as the server lists them, as far as they have been loaded. */
  sessions: ChatSummary[];
  /** Where the next page of sessions starts; null when all are loaded. */
  more: string | null;
  paging: "idle" | "loading" | "failed";
  /** Whether the server's session list has answered at least once; until then an empty list means "loading", not "none". */
  sessionsLoaded: boolean;
  chats: Record<string, ChatView | undefined>;
  live: Record<string, Live | undefined>;
  errors: Record<string, string | undefined>;
  /** Chats the server says are not this person's. */
  missing: Record<string, boolean | undefined>;
  /** The session started on `/chat`, so the sidebar can mark it. */
  startedChatId: string | null;
  newChatNonce: number;
  /** The chat model picked in this browser. */
  model: string | undefined;
  setModel: (model: string) => void;
  /** How hard the next message asks the model to think. Auto (undefined) sends nothing. */
  effort: ChatEffort | undefined;
  setEffort: (effort: ChatEffort | undefined) => void;
  /** Genius Mode, opt in: each message asks for helpers under deadlines. Off unless turned on in Settings. */
  genius: boolean;
  setGenius: (on: boolean) => void;
  /** The thinking levels each model takes, from the model list. A model not in it gets none. */
  levels: Record<string, ChatEffort[] | undefined>;
  setLevels: (list: readonly Model[]) => void;
  setViewer: (viewer: Viewer) => void;
  /** Reads the first page of the list again. */
  refresh: () => Promise<void>;
  /** Loads the page after what is loaded; one request at a time. */
  loadMore: () => Promise<void>;
  /** Shows a chat and watches its reply. The returned function stops watching; the reply carries on. */
  open: (id: string) => () => void;
  /** Reads a chat ahead of opening it (a pointer over its row), so it shows at once. Does nothing if it is known. */
  prefetch: (id: string) => void;
  /** `sent` resolves to what went wrong, or null once the server has the message. */
  send: (sessionId: string | null, text: string, pictures?: Picture[], after?: boolean) => { id: string; sent: Promise<string | null> };
  /** Replies asked to stop and not yet seen to end, by chat. Their words on screen stay as they are. */
  stopping: Record<string, string[] | undefined>;
  /** Chats whose last Stop did not reach the server, until it is pressed again. */
  stopFailed: Record<string, boolean | undefined>;
  /** Shows at once; pressing again does nothing. Never says a reply stopped until the server does. */
  stop: (id: string) => Promise<void>;
  /** Answers a question or an approval. */
  answer: (id: string, turn: string, call: string, reply: ChatReply) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Keeps sessions at the top of the list, or lets them go. */
  pin: (ids: string[], pinned: boolean) => Promise<void>;
  /** Brings back what was just removed. Answers what went wrong, or null. */
  restore: (ids: string[]) => Promise<string | null>;
  startNewChat: () => void;
  setStartedChat: (id: string | null) => void;
  /** The person is in another place (Personal or a team): its sessions are shown. `leave` stops watching the open one. */
  moved: (leave: boolean) => void;
};

type Options = {
  api: TaraChat;
  models: () => Promise<Model[]>;
  storage: () => Storage | undefined;
  /** How long to wait before watching again. */
  retryMs?: number;
  /** How often a chat with something in the background is read again. */
  jobMs?: number;
  upload?: typeof uploadPicture;
  /** A tool a reply used has finished well. */
  onToolDone?: (name: string) => void;
  /** A tool asks for something to be opened. */
  onShow?: (show: ActionShow, chat: ChatView | undefined) => void;
  /** The device the next message may name, so the reply is offered its tools (this browser's, when allowed). */
  device?: () => ChatDevice | undefined;
  /** The team the person is in; null or left out is Personal. */
  place?: () => TeamRef | null;
  /** The models the team allows; null is any. */
  allowed?: () => readonly string[] | null;
  /** Who is signed in changed. Told before anything is read for them. */
  onViewer?: (user: string | null) => void;
};

export const isWorking = (view: ChatView | undefined) => view?.turns.some((turn) => isOpen(turn.status)) ?? false;

const isAsking = (turn: ChatTurn) => turn.status === "waiting" && turn.asks.some((ask) => ask.state === "open");

/** A reply is being made, so a new message waits. One waiting for the person does not count: they may move on. */
export const isBusy = (view: ChatView | undefined) => view?.turns.some((turn) => isOpen(turn.status) && !isAsking(turn)) ?? false;

/** Every reply open in it was asked to stop, and none has been seen to end yet. */
export function isStopping(view: ChatView | undefined, turns: string[] | undefined) {
  const open = view?.turns.filter((turn) => isOpen(turn.status)) ?? [];
  return open.length > 0 && open.every((turn) => turns?.includes(turn.id));
}

const message = (problem: unknown) => errorText(problem, "Tara could not do that. Try again.");

export function createWorkspaceStore({ api, models, storage, retryMs = 700, jobMs = 4000, upload = uploadPicture, onToolDone, onShow, device, place, allowed, onViewer }: Options) {
  // A stream read again repeats its events; the person is not pulled back to what they already left.
  const shown = new Set<string>();
  let watcher: { id: string; controller: AbortController } | null = null;
  const sending = new Map<string, Promise<string | null>>();
  const fetching = new Set<string>();
  // The reply each chat is following: the words on screen, and how to drop them once a read brings them saved
  // (a read can land before the stream says the step ended, and both would show).
  const followed = new Map<string, { turn: string; words: () => string; drop: () => void; redraw: () => void }>();
  // Replies the server has taken a Stop for.
  const accepted = new Set<string>();
  // The newest few chats are read once the list arrives, when the browser has nothing else to do.
  let warmed = false;
  // Whether the server's first page is in (until then the list is this browser's saved one), and whose list it is.
  let read = false;
  let listing = 0;
  // Deleted here: an answer already on its way does not bring one back.
  const gone = new Map<string, ChatSummary | undefined>();
  // The open chats the list was already read again for.
  const sought = new Set<string>();
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  return create<WorkspaceState>()((set, get) => {
    const signedIn = () => get().viewer.status === "user";
    const fail = (id: string, problem: unknown) => set({ errors: { ...get().errors, [id]: message(problem) } });
    const patch = (id: string, change: Partial<ChatSummary>) => {
      const sessions = keepSame(get().sessions, get().sessions.map((session) => (session.id === id ? { ...session, ...change } : session)));
      if (sessions === get().sessions) return;
      set({ sessions });
      saveSessions(sessions);
    };
    const team = () => place?.()?.id;
    /** These are no longer shown as stopping. */
    const release = (id: string, turns: string[]) => {
      const left = (get().stopping[id] ?? []).filter((turn) => !turns.includes(turn));
      set({ stopping: { ...get().stopping, [id]: left.length ? left : undefined } });
    };
    // The sidebar paints from the last list this account saw, while refresh() replaces it with the server's.
    // Keyed by account so a different sign-in on this browser never sees the previous one's titles.
    const listKey = (userId: string) => { const at = team(); return at ? `${SESSIONS_KEY}:${userId}:${at}` : `${SESSIONS_KEY}:${userId}`; };
    const sessionsKey = () => { const viewer = get().viewer; return viewer.status === "user" ? listKey(viewer.user.id) : null; };
    const cachedSessions = (userId: string): ChatSummary[] => {
      try {
        const saved = JSON.parse(storage()?.getItem(listKey(userId)) ?? "[]") as ChatSummary[];
        // Working/asking are live facts, not list facts: a cached spinner would lie, so they start false.
        return Array.isArray(saved) ? saved.filter((s) => typeof s?.id === "string" && typeof s?.title === "string").slice(0, 260).map((s) => ({ ...s, working: false, asking: false, work: null })) : [];
      } catch { return []; }
    };
    const saveSessions = (list: readonly ChatSummary[]) => {
      // Every pinned one and the newest of the rest: about what the first page will bring.
      try { const key = sessionsKey(); if (key) storage()?.setItem(key, JSON.stringify(list.filter((session, at) => session.pinned || at < 60))); } catch { /* private mode: no cache */ }
    };
    // Whole conversations, cached per account (last 10, each at most ~250 KB) so opening one paints at once
    // from this browser while load() replaces it with the server's copy. Never the only copy: the server's wins.
    const chatKey = (id: string) => { const viewer = get().viewer; return viewer.status === "user" ? `${CHAT_KEY}:${viewer.user.id}:${id}` : null; };
    const cachedChat = (id: string): ChatView | undefined => {
      try {
        const key = chatKey(id);
        const saved = key ? JSON.parse(storage()?.getItem(key) ?? "null") as ChatView | null : null;
        return saved && saved.id === id && Array.isArray(saved.messages) && Array.isArray(saved.turns) ? saved : undefined;
      } catch { return undefined; }
    };
    const saveChat = (view: ChatView) => {
      try {
        const key = chatKey(view.id);
        const store = storage();
        if (!key || !store) return;
        const json = JSON.stringify(view);
        if (json.length > 250_000) return;
        store.setItem(key, json);
        const indexKey = key.slice(0, key.length - view.id.length) + "index";
        const index = (JSON.parse(store.getItem(indexKey) ?? "[]") as string[]).filter((other) => other !== view.id);
        index.unshift(view.id);
        for (const evicted of index.splice(10)) store.removeItem(key.slice(0, key.length - view.id.length) + evicted);
        store.setItem(indexKey, JSON.stringify(index));
      } catch { /* full or private mode: no cache */ }
    };

    const opened = () => (watcher && !watcher.controller.signal.aborted ? watcher.id : undefined);
    // An open chat older than what is loaded still has its row: the server sends it when told which one is open.
    function seek() {
      const id = opened();
      if (!read || !id || sought.has(id) || sending.has(id) || !get().chats[id] || get().sessions.some((session) => session.id === id)) return;
      sought.add(id);
      void get().refresh();
    }

    const startOver = () => { read = false; listing++; gone.clear(); sought.clear(); };

    // One that is older than the first page would not come back with the next refresh: its row is put back.
    function comeBack(ids: string[]) {
      const rows = ids.flatMap((id) => gone.get(id) ?? []);
      ids.forEach((id) => gone.delete(id));
      if (rows.length) set({ sessions: mergeNextPage(get().sessions, rows) });
    }

    async function load(id: string, signal?: AbortSignal, live?: Live) {
      const read = await api.read(id, signal);
      // A read during a reply mostly brings back what is on screen: those messages stay the same objects.
      const before = get().chats[id]?.jobs ?? [];
      const view = keepSame(get().chats[id], read);
      // What it changed is shown again, as after a call inside a reply.
      for (const job of view.jobs ?? []) if (job.status === "done" && before.some((other) => other.id === job.id && other.status === "running")) onToolDone?.(job.tool);
      if (signal?.aborted) return view;
      const following = followed.get(id);
      const words = following?.words().trim();
      const saved = following && view.messages.findLast((message) => message.turn === following.turn && message.role === "assistant");
      if (!live && following && words && saved && saved.text.trim().startsWith(words)) {
        // The words being streamed are saved now; showing both would put the answer on screen twice.
        following.drop();
        live = { text: "", reasoning: "", steps: [] };
      }
      // Nothing is being made any more, so words left over from a reply would only repeat the saved one.
      if (!live && !isWorking(view) && get().live[id]) live = { text: "", reasoning: "", steps: [] };
      set({ chats: { ...get().chats, [id]: view }, missing: { ...get().missing, [id]: false }, ...(live ? { live: { ...get().live, [id]: live } } : {}) });
      saveChat(view);
      patch(id, { title: view.title, working: isWorking(view), asking: view.turns.some(isAsking) });
      const ended = (get().stopping[id] ?? []).filter((turn) => accepted.has(turn) && !view.turns.some((other) => other.id === turn && isOpen(other.status)));
      if (ended.length) release(id, ended);
      seek();
      return view;
    }

    /** Follows one reply. True once it has ended; false when the stream closed first. */
    async function follow(id: string, turn: string, signal: AbortSignal) {
      const empty: Live = { text: "", reasoning: "", steps: [], turn };
      let live = empty;
      // Pieces come many to a millisecond; the screen takes them at most once a frame, or each piece would
      // redraw the reply (and its Markdown) on its own.
      let frame: ReturnType<typeof setTimeout> | number | undefined;
      const flush = () => {
        frame = undefined;
        // Stopping: what is on screen stays as it was. Over: the saved reply has taken its place.
        if (get().stopping[id]?.includes(turn) || get().chats[id]?.turns.some((other) => other.id === turn && !isOpen(other.status))) return;
        set({ live: { ...get().live, [id]: live } });
      };
      const cancel = () => {
        if (frame === undefined) return;
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame as number);
        else clearTimeout(frame);
        frame = undefined;
      };
      const show = (next: Live, now = false) => {
        live = next;
        if (now) {
          cancel();
          flush();
        } else if (frame === undefined) {
          frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(flush) : setTimeout(flush, 16);
        }
      };
      show(empty, true);
      const following = { turn, words: () => live.text, drop: () => { cancel(); live = empty; }, redraw: flush };
      followed.set(id, following);
      // The stream can go quiet without ending (a stalled SSE connection delivers nothing),
      // so a reply being made is read again now and then: anything finished shows up regardless.
      let lastRunningRead = 0;
      const timer = setInterval(() => {
        const view = get().chats[id];
        if (!view) return;
        // Subagents finish without a word on this stream.
        if (view.turns.some((other) => other.status === "waiting" && !isAsking(other))) {
          void load(id, signal).catch(() => {});
        } else if (view.turns.some((other) => other.status === "running") && (get().stopping[id] || Date.now() - lastRunningRead > 5000)) {
          lastRunningRead = Date.now();
          void load(id, signal).catch(() => {});
        }
      }, 2000);
      try {
        for await (const event of api.events(turn, signal)) {
          if (signal.aborted) return false;
          if (event.type === "text") show({ ...live, text: live.text + event.text });
          else if (event.type === "reasoning") show({ ...live, reasoning: live.reasoning + event.text });
          else if (event.type === "writing") show({ ...live, writing: event.path });
          else if (event.type === "tool") {
            show({ ...live, steps: withStep(live.steps, event), writing: undefined });
            if (event.status === "done" && !event.job) onToolDone?.(event.name);
            if (event.show) {
              const key = `${turn}:${event.show.action ?? ""}:${event.show.app}:${event.show.id}`;
              if (!shown.has(key)) {
                shown.add(key);
                onShow?.(event.show, get().chats[id]);
              }
            }
          }
          else if (event.type === "step") show(empty, true);
          else {
            // A frame still waiting would put the old words back over the saved reply.
            cancel();
            await load(id, signal, empty);
            live = empty;
            if (event.type === "end") return true;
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
      // A message still on its way: the chat may not exist yet. If it fails there is nothing to watch.
      if (await sending.get(id)) return;
      let failures = 0;
      while (!signal.aborted && failures < 20) {
        try {
          const view = await load(id, signal);
          const turn = view.turns.find((other) => isOpen(other.status));
          if (signal.aborted) return;
          if (!turn) {
            // Something runs in the background: its end starts a reply that nobody sent a message for.
            if (!view.jobs?.some((job) => job.status === "running" || job.pending)) return;
            failures = 0;
            await pause(jobMs);
            continue;
          }
          if (!(await follow(id, turn.id, signal))) await pause(retryMs);
          failures = 0;
        } catch (problem) {
          if (signal.aborted) return;
          if (problem instanceof TaraError && problem.status === 404) return set({ missing: { ...get().missing, [id]: true } });
          if (++failures >= 3) fail(id, problem);
          await pause(Math.min(failures, 5) * retryMs);
        }
      }
    }

    function start(id: string) {
      // Paint the cached copy at once; watch() then replaces it with the server's.
      if (!get().chats[id]) { const cached = cachedChat(id); if (cached) set({ chats: { ...get().chats, [id]: cached }, missing: { ...get().missing, [id]: false } }); }
      watcher?.controller.abort();
      const controller = new AbortController();
      watcher = { id, controller };
      void watch(id, controller.signal);
    }

    return {
      viewer: { status: "loading" },
      sessions: [],
      more: null,
      paging: "idle",
      sessionsLoaded: false,
      chats: {},
      live: {},
      errors: {},
      missing: {},
      stopping: {},
      stopFailed: {},
      startedChatId: null,
      newChatNonce: 0,
      model: undefined,
      effort: undefined,
      genius: false,
      levels: {},
      setLevels: (list) => set({ levels: Object.fromEntries(list.map((model) => [model.id, model.efforts ?? []])) }),
      setModel: (model) => {
        set({ model });
        try {
          storage()?.setItem(MODEL_KEY, model);
        } catch {}
      },
      setEffort: (effort) => {
        set({ effort });
        try {
          if (effort === undefined) storage()?.removeItem(EFFORT_KEY);
          else storage()?.setItem(EFFORT_KEY, effort);
        } catch {}
      },
      setGenius: (on) => {
        set({ genius: on });
        try {
          if (on) storage()?.setItem(GENIUS_KEY, "1");
          else storage()?.removeItem(GENIUS_KEY);
        } catch {}
      },
      setViewer: (viewer) => {
        let model = get().model;
        let effort = get().effort;
        try {
          model ??= storage()?.getItem(MODEL_KEY) ?? undefined;
          effort ??= (storage()?.getItem(EFFORT_KEY) as ChatEffort | null) ?? undefined;
        } catch {}
        try {
          set({ genius: storage()?.getItem(GENIUS_KEY) === "1" });
        } catch {}
        watcher?.controller.abort();
        watcher = null;
        warmed = false;
        onViewer?.(viewer.status === "user" ? viewer.user.id : null);
        const before = get().viewer;
        if (before.status !== viewer.status || (before.status === "user" && viewer.status === "user" && before.user.id !== viewer.user.id)) forgetArtifacts();
        startOver();
        set({ viewer, model, effort, sessions: viewer.status === "user" ? cachedSessions(viewer.user.id) : [], more: null, paging: "idle", sessionsLoaded: false, chats: {}, live: {}, errors: {}, missing: {}, stopping: {}, stopFailed: {} });
        if (viewer.status === "user") void get().refresh();
      },
      refresh: async () => {
        if (!signedIn()) return;
        try {
          const at = team();
          const asked = listing;
          const page = await api.page({ limit: PAGE, open: opened(), team: at });
          // The person moved meanwhile: this is the list of where they were.
          if (!signedIn() || team() !== at || asked !== listing) return;
          const before = get().sessions;
          // The saved list is not built on: the server's replaces it.
          const merged = mergeFirstPage(read ? before : [], get().more, page);
          read = true;
          const sessions = merged.sessions.filter((session) => !gone.has(session.id));
          // A message on its way is not on the server's list yet.
          const pending = before.filter((session) => sending.has(session.id) && !sessions.some((other) => other.id === session.id));
          const now = keepSame(before, [...pending, ...sessions]);
          set({ sessions: now, more: merged.more, sessionsLoaded: true, ...(merged.more ? {} : { paging: "idle" }) });
          if (now !== before) saveSessions(now);
          // A reply stopped from the list, with no chat on screen to read: the list says when it is over.
          for (const [id, turns = []] of Object.entries(get().stopping)) {
            if (id === opened()) continue;
            const row = now.find((session) => session.id === id);
            const over = turns.filter((turn) => accepted.has(turn) && (!row?.working || (row.work && row.work.turn !== turn)));
            if (over.length) release(id, over);
          }
          if (!warmed) {
            warmed = true;
            // Warm the five most recent at once, so the likely next open is already here (and cached for reloads).
            sessions.slice(0, 5).forEach((session) => get().prefetch(session.id));
          }
          seek();
        } catch {
          // The list stays as it was; the next refresh tries again.
          set({ sessionsLoaded: true });
        }
      },
      loadMore: async () => {
        const cursor = get().more;
        if (!signedIn() || !cursor || get().paging === "loading") return;
        const [at, asked] = [team(), listing];
        const moved = () => team() !== at || asked !== listing;
        set({ paging: "loading" });
        try {
          const page = await api.page({ limit: PAGE, cursor, team: at });
          if (moved()) return;
          // The list started over meanwhile (a refresh): this page belongs to the old one.
          if (get().more !== cursor) return set({ paging: "idle" });
          set({ sessions: keepSame(get().sessions, mergeNextPage(get().sessions, page.chats.filter((session) => !gone.has(session.id)))), more: page.next ?? null, paging: "idle" });
        } catch {
          if (!moved()) set({ paging: "failed" });
        }
      },
      prefetch: (id) => {
        if (!signedIn() || get().chats[id] || fetching.has(id) || sending.has(id)) return;
        fetching.add(id);
        void api.read(id).then(
          // Opening it may have read it meanwhile, and that copy is as new or newer.
          (view) => { if (signedIn() && !get().chats[id]) { set({ chats: { ...get().chats, [id]: view } }); saveChat(view); } },
          () => {},
        ).finally(() => fetching.delete(id));
      },
      open: (id) => {
        start(id);
        // Sending restarts the watcher, so stop whichever one is on this chat.
        return () => {
          if (watcher?.id === id) watcher.controller.abort();
        };
      },
      send: (sessionId, text, pictures = [], after = false) => {
        const id = sessionId ?? crypto.randomUUID();
        const clean = text.trim();
        const view = get().chats[id];
        if (!clean && !pictures.length) return { id, sent: Promise.resolve(null) };
        // While a reply runs, a new message steers it: it pauses at a safe point and reads this. `after` waits its turn.
        // Messages still on their way here go out one after another, so the core numbers them as they were sent.
        const before = sending.get(id);
        const following = isBusy(view) || before !== undefined;
        // A reply being stopped is not steered: the message is read once it has ended.
        const held = get().stopping[id] ?? [];
        const running = view && { ...view, turns: view.turns.filter((turn) => !held.includes(turn.id)) };
        const steer = (isBusy(running) || (before !== undefined && !held.length)) && !after;
        const turn = crypto.randomUUID();
        const listed = get().sessions.find((session) => session.id === id);
        const started = sessionId === null ? place?.() : null;
        const base: ChatView = view ?? { id, title: listed?.title ?? (clean.slice(0, 64) || "New session"), messages: [], turns: [], ...(started ? { team: started } : {}) };
        const at = team();
        const now = new Date().toISOString();
        const shown: ChatView = {
          ...base,
          messages: [...base.messages, { id: turn, turn, role: "user", text: clean, tools: [], at: now, ...(steer ? { steer } : {}), ...(pictures.length ? { images: pictures.map((picture) => picture.url) } : {}) }],
          turns: [...base.turns, { id: turn, status: "queued", error: null, agents: [], asks: [], model: get().model ?? "", effort: effortFor(get().effort, get().levels[get().model ?? ""]) ?? null, created_at: now, finished_at: null }],
        };
        set({
          chats: { ...get().chats, [id]: shown },
          sessions: [{ ...listed, id, title: base.title, updated_at: new Date().toISOString(), working: true, asking: false }, ...get().sessions.filter((session) => session.id !== id)],
          errors: { ...get().errors, [id]: undefined },
          stopFailed: { ...get().stopFailed, [id]: false },
          missing: { ...get().missing, [id]: false },
        });
        saveSessions(get().sessions);

        // As they were when it was sent: the person may choose another model while it waits for the one before.
        const picked = { model: get().model, effort: get().effort, genius: get().genius };
        const post = async () => {
          await before;
          let model = picked.model ?? (await models())[0]?.id;
          const only = shown.team ? allowed?.() : null;
          if (model && only && !only.includes(model)) model = (await models()).find((other) => only.includes(other.id))?.id ?? only[0];
          if (!model) throw new Error("No model is available right now.");
          const images = await Promise.all(pictures.map((picture) => upload(picture.url, pictureBudget(pictures.length))));
          // A level the model does not take is not sent: the core would refuse it, and the switch is hidden there.
          let levels = get().levels[model];
          if (!levels) {
            const list = await models().catch(() => []);
            get().setLevels(list);
            levels = get().levels[model];
          }
          const effort = effortFor(picked.effort, levels);
          // The person's computer is not used in a team: the core refuses it.
          const on = shown.team ? undefined : device?.();
          const body = { id: turn, text: clean, model, ask: true, ...(steer ? { steer } : {}), ...(effort ? { effort } : {}), ...(picked.genius ? { genius: true } : {}), ...(images.length ? { images } : {}), ...(on ? { device: on } : {}), ...(shown.team ? { team: shown.team.id } : {}) };
          try {
            await api.send(id, body);
          } catch (problem) {
            if (problem instanceof TaraError && problem.status < 500) throw problem;
            // Only the answer may have been lost. The same id cannot add the message twice.
            await api.send(id, body);
          }
        };
        const sent = post().then(
          () => null,
          (problem: unknown) => {
            // Only this message is taken back; others queued with it stay.
            const now = get().chats[id];
            const rest = now?.messages.some((other) => other.turn !== turn) ? { ...now, messages: now.messages.filter((other) => other.turn !== turn), turns: now.turns.filter((other) => other.id !== turn) } : view;
            const others = get().sessions.filter((session) => session.id !== id);
            set({ chats: { ...get().chats, [id]: rest }, sessions: rest || team() !== at ? get().sessions : listed ? [listed, ...others] : others, errors: { ...get().errors, [id]: message(problem) } });
            return message(problem);
          },
        );
        sending.set(id, sent);
        void sent.then((problem) => {
          if (sending.get(id) === sent) sending.delete(id);
          if (problem) return;
          // A reply already being followed leads on to this one when it ends.
          if (!following && watcher?.id === id && !watcher.controller.signal.aborted) start(id);
          void get().refresh();
        });
        return { id, sent };
      },
      stop: async (id) => {
        const known = get().chats[id]?.turns ?? [];
        const held = get().stopping[id] ?? [];
        // Stopped from the list, where the chat itself may not have been read.
        const listed = get().sessions.find((session) => session.id === id)?.work?.turn;
        const open = known.filter((turn) => isOpen(turn.status)).map((turn) => turn.id);
        const turns = [...new Set([...open, ...(listed && !known.some((turn) => turn.id === listed) ? [listed] : [])])].filter((turn) => !held.includes(turn));
        if (!turns.length) return;
        // Before anything is awaited, so the press shows at once.
        set({ stopping: { ...get().stopping, [id]: [...held, ...turns] }, stopFailed: { ...get().stopFailed, [id]: false }, errors: { ...get().errors, [id]: undefined } });
        // The message never arrived, so there is nothing to stop.
        if (await sending.get(id)) return release(id, turns);
        try {
          // The newest first, so one waiting its turn does not start as the one before it ends.
          for (const turn of [...turns].reverse()) await api.stop(turn);
        } catch (problem) {
          release(id, turns);
          followed.get(id)?.redraw();
          set({ stopFailed: { ...get().stopFailed, [id]: true } });
          fail(id, new Error(`Could not stop: ${message(problem)} Press Stop to try again.`));
          return;
        }
        turns.forEach((turn) => accepted.add(turn));
        // The saved reply, without waiting for the stream to say it ended.
        if (get().chats[id]) void load(id).catch(() => {});
        void get().refresh();
      },
      answer: async (id, turn, call, reply) => {
        set({ errors: { ...get().errors, [id]: undefined } });
        try {
          await api.answer(turn, call, reply);
        } catch (problem) {
          fail(id, problem);
        }
        // Either way the server knows how things stand now: answered, or closed from somewhere else.
        await load(id).catch(() => {});
        if (watcher?.id === id && !watcher.controller.signal.aborted) start(id);
      },
      rename: async (id, title) => {
        const clean = title.trim().slice(0, 160);
        if (!clean) return;
        patch(id, { title: clean });
        const view = get().chats[id];
        if (view) set({ chats: { ...get().chats, [id]: { ...view, title: clean } } });
        try {
          await api.rename(id, clean);
        } catch (problem) {
          fail(id, problem);
          await get().refresh();
        }
      },
      remove: async (id) => {
        if (watcher?.id === id) watcher.controller.abort();
        gone.set(id, get().sessions.find((session) => session.id === id));
        set({ sessions: get().sessions.filter((session) => session.id !== id), chats: { ...get().chats, [id]: undefined } });
        saveSessions(get().sessions);
        try { const key = chatKey(id); if (key) storage()?.removeItem(key); } catch { /* no cache */ }
        await sending.get(id);
        try {
          await api.remove(id);
        } catch (problem) {
          comeBack([id]);
          fail(id, problem);
          await get().refresh();
        }
      },
      pin: async (ids, pinned) => {
        ids.forEach((id) => patch(id, { pinned }));
        try {
          await Promise.all(ids.map((id) => api.pin(id, pinned)));
        } finally {
          // A refresh that crossed the change may have undone it here.
          ids.forEach((id) => patch(id, { pinned }));
          await get().refresh();
        }
      },
      restore: async (ids) => {
        const back = await Promise.allSettled(ids.map((id) => api.restore(id)));
        comeBack(ids.filter((_, at) => back[at].status === "fulfilled"));
        await get().refresh();
        const lost = back.find((one) => one.status === "rejected");
        return lost ? message(lost.reason) : null;
      },
      startNewChat: () => set({ startedChatId: null, newChatNonce: get().newChatNonce + 1 }),
      setStartedChat: (startedChatId) => set({ startedChatId }),
      moved: (leave) => {
        const viewer = get().viewer;
        if (viewer.status !== "user") return;
        if (leave) {
          watcher?.controller.abort();
          get().startNewChat();
        }
        warmed = false;
        startOver();
        set({ sessions: cachedSessions(viewer.user.id), more: null, paging: "idle", sessionsLoaded: false });
        void get().refresh();
      },
    };
  });
}

export const useWorkspaceStore = createWorkspaceStore({
  api: chatClient,
  models: () => listModels(),
  storage: () => (typeof window === "undefined" ? undefined : window.localStorage),
  onToolDone: (name) => {
    // In a team the tools are the team's: nothing of the person's own apps changed.
    if (useTeamStore.getState().place) return void useTeamStore.setState((state) => ({ changed: state.changed + 1 }));
    if (changesArtifacts(name)) usePanelStore.getState().artifactsChanged();
    if (changesSpaces(name)) usePanelStore.getState().spacesChanged();
    if (changesMessages(name)) usePanelStore.getState().messagesChanged();
    if (changesCalendar(name)) usePanelStore.getState().appChanged("calendar");
    if (changesReviews(name)) usePanelStore.getState().appChanged("reviews");
    if (changesLeaderboard(name)) usePanelStore.getState().appChanged("leaderboard");
    if (changesMarkets(name)) usePanelStore.getState().appChanged("markets");
    if (changesProjects(name)) usePanelStore.getState().appChanged("projects");
    if (changesNotes(name)) usePanelStore.getState().appChanged("notes");
    if (changesSkills(name)) usePanelStore.getState().appChanged("skills");
  },
  onShow: (show, chat) => {
    if (useTeamStore.getState().place) {
      if (show.app === "team-notes" && show.id) {
        useTeamStore.getState().showNote(show.id);
        if (isWide()) usePanelStore.getState().setOpen(true, true);
      }
      return;
    }
    const panel = usePanelStore.getState();
    const picture = asksPicture(show) && show.action === "open" ? pictureAsked(show.id, chat?.messages ?? [], pictureSrc) : null;
    if (picture) {
      panel.showPicture(picture);
      panel.setOpen(true, isWide());
    } else panel.reveal(show, isWide());
  },
  device: browserDevice,
  place: () => useTeamStore.getState().place,
  allowed: () => useTeamStore.getState().controls?.models ?? null,
  onViewer: (user) => useTeamStore.getState().start(user),
});

// Another place: the personal apps are put aside (or brought back), and that place's sessions are listed.
useTeamStore.subscribe((state, before) => {
  if (state.place?.id === before.place?.id) return;
  if (state.place) usePanelStore.getState().stash();
  else usePanelStore.getState().unstash();
  // A sign-out has its own clearing up.
  useWorkspaceStore.getState().moved(state.left !== before.left);
});

// Tara's calls to this browser (local_gpu, local_ai, local_js) are run here and answered.
watchBrowserCalls(
  (listener) => useWorkspaceStore.subscribe((state) => listener(state.chats)),
  (id, turn, call, reply) => useWorkspaceStore.getState().answer(id, turn, call, reply),
);
