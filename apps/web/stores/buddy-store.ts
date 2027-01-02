"use client";

import { createTaraApps, createTaraBuddy, createTaraChat, type BuddyNeed, type BuddyNow, type BuddyRun, type TaraBuddy } from "@tara/sdk";
import { create } from "zustand";

import { draftKey, sameNeed } from "@/lib/buddy";
import { authorization } from "@/lib/core";

/** Nothing sent can be taken back, so what Undo does is stop it from being sent. */
export const UNDO_MS = 5_000;

export type Sending = { need: BuddyNeed; run: BuddyRun; words: string; /** Said by pressing a choice, not typed. */ pressed: boolean };

type State = {
  /** Null until the core has said whether this person has a buddy that brings things. */
  open: boolean | null;
  /** The core could not be asked: the buddy must not look asleep. */
  lost: boolean;
  now: BuddyNow | null;
  answering: BuddyNeed | null;
  sending: Sending | null;
  /** What happened, said once under the box. */
  note: string | null;
  /** Goes up when something was answered: the buddy is glad. */
  cheers: number;
  drafts: Record<string, string>;
  refresh: (chat?: string) => Promise<void>;
  start: (need: BuddyNeed) => void;
  stop: () => void;
  write: (need: BuddyNeed, words: string) => void;
  /** Waits for `UNDO_MS`, then sends. One at a time: the one before goes first. */
  answer: (run: BuddyRun, words: string, pressed?: boolean) => void;
  undo: () => void;
  /** Sends what is waiting now: the page is being left. */
  flush: () => Promise<void>;
  /** Puts off what is being answered, or `need`. */
  later: (need?: BuddyNeed) => Promise<void>;
  tell: (note: string | null) => void;
  reset: () => void;
};

type Options = { api: Pick<TaraBuddy, "now" | "later" | "done">; run: (run: BuddyRun, words: string, key: string) => Promise<void>; undoMs?: number };

const EMPTY = { open: null, lost: false, now: null, answering: null, sending: null, note: null, cheers: 0, drafts: {} };

export function createBuddyStore({ api, run, undoMs = UNDO_MS }: Options) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chat: string | undefined;
  /** Only the newest read counts. */
  let reads = 0;

  return create<State>()((set, get) => ({
    ...EMPTY,
    refresh: async (at) => {
      if (at !== undefined) chat = at || undefined;
      const read = (reads += 1);
      const held = get().answering;
      try {
        const now = await api.now({ chat, holding: held ?? undefined });
        if (read !== reads) return;
        set({ open: now !== null, lost: false, now });
        // Answered somewhere else meanwhile, or a newer message joined it.
        const { answering } = get();
        if (!now || !answering || answering !== held) return;
        if (now.held) set({ answering: now.held });
        else set({ answering: null, note: "That one is already done." });
      } catch {
        if (read === reads) set({ lost: true });
      }
    },
    start: (need) => set({ answering: need, note: null }),
    stop: () => set({ answering: null }),
    write: (need, words) => set({ drafts: { ...get().drafts, [draftKey(need)]: words } }),
    answer: (what, words, pressed = false) => {
      const need = get().answering;
      if (!need) return;
      void get().flush();
      set({ answering: null, note: null, sending: { need, run: what, words, pressed } });
      timer = setTimeout(() => void get().flush(), undoMs);
    },
    undo: () => {
      const { sending } = get();
      if (!sending) return;
      clearTimeout(timer);
      set({ sending: null, answering: sending.need });
    },
    flush: async () => {
      const { sending } = get();
      clearTimeout(timer);
      if (!sending) return;
      const { need, words } = sending;
      // Gone from the screen at once; the next read says how things stand.
      const { now } = get();
      set({ sending: null, now: now && { ...now, next: sameNeed(now.next, need) ? null : now.next, later: sameNeed(now.later, need) ? null : now.later } });
      try {
        await run(sending.run, words, crypto.randomUUID());
      } catch (problem) {
        // The words are still in its draft.
        set({ note: `Not sent: ${problem instanceof Error ? problem.message : "try again."}`, answering: get().answering ?? need });
        await get().refresh();
        return;
      }
      const drafts = { ...get().drafts };
      if (!sending.pressed) delete drafts[draftKey(need)];
      set({ drafts, cheers: get().cheers + 1 });
      // Letting a stranger in leaves their words still to be answered: no star for that yet.
      await api.done(need).catch(() => {});
      await get().refresh();
    },
    later: async (need = get().answering ?? undefined) => {
      if (!need) return;
      const { now } = get();
      set({ answering: null, note: "No rush. I’ll bring it back in a while.", now: now && { ...now, next: sameNeed(now.next, need) ? null : now.next } });
      try {
        await api.later(need);
      } catch {
        // It stays where it was.
      }
      await get().refresh();
    },
    tell: (note) => set({ note }),
    reset: () => {
      clearTimeout(timer);
      reads += 1;
      chat = undefined;
      set(EMPTY);
    },
  }));
}

const token = () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length));
/** `keepalive`: an answer still goes when the page is closed right after it. */
const lasting = (input: string, init?: RequestInit) => fetch(input, { ...init, keepalive: true });
export const buddyClient = createTaraBuddy({ baseUrl: "", token });
const apps = createTaraApps({ baseUrl: "", token, fetch: lasting });
const chats = createTaraChat({ baseUrl: "", token, fetch: lasting });

export const useBuddyStore = createBuddyStore({
  api: buddyClient,
  run: async (run, words, key) => {
    // Pressing it was the person's yes.
    if (run.kind === "action") await apps.run(run.app, run.action, run.field ? { ...run.arguments, [run.field]: words } : run.arguments, { yes: true, key });
    else if (run.kind === "job") await chats.seenJob(run.job);
    else await chats.answer(run.turn, run.call, { text: words });
  },
});
