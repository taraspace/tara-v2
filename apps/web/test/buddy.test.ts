import { describe, expect, test } from "bun:test";
import type { BuddyNeed, BuddyNow } from "@tara/sdk";

import { buddyOf, DEFAULT_APPEARANCE } from "../lib/appearance";
import { buddyLine, sameNeed, BUDDY_SOURCES, STARS, starPlaces, withLook } from "../lib/buddy";
import { createLive } from "../lib/live";
import { BUDDIES } from "../lib/one-look";
import { createBuddyStore } from "../stores/buddy-store";

const need = (n: number, place = "t1"): BuddyNeed => ({
  source: "messages", item: `${place}:${n}`, kind: "message", from: "Thiri", image: null, text: ["Ready?"], more: false, about: "",
  choices: [], words: { kind: "action", app: "messages", action: "reply", arguments: { threadId: place }, field: "body" }, place, until: null,
});
const nothing: BuddyNow = { look: null, next: null, later: null, held: null, againIn: null, stars: [], drawings: 0 };

function world(undoMs = 60_000) {
  const said: string[] = [];
  const done: string[] = [];
  const server = { now: { ...nothing, next: need(1) } as BuddyNow | null, down: false, refuse: false };
  const store = createBuddyStore({
    undoMs,
    api: {
      now: async ({ holding } = {}) => {
        if (server.down) throw new Error("down");
        return server.now && { ...server.now, held: holding ? server.now.held ?? server.now.next : null };
      },
      later: async () => { server.now = { ...nothing, later: need(1) }; },
      done: async (one) => void done.push(one.item),
    },
    run: async (_, words) => { if (server.refuse) throw new Error("Too many messages"); said.push(words); server.now = nothing; },
  });
  return { store, server, said, done, words: need(1).words! };
}

describe("the buddy", () => {
  test("nothing goes before Undo is over, and Undo gives the words back", async () => {
    const { store, said, done, words } = world();
    await store.getState().refresh();
    store.getState().start(need(1));
    store.getState().write(need(1), "Yes!");
    store.getState().answer(words, "Yes!");
    expect(said).toEqual([]);
    store.getState().undo();
    expect(store.getState().answering?.item).toBe("t1:1");
    expect(store.getState().drafts["messages:t1"]).toBe("Yes!");
    store.getState().answer(words, "Yes!");
    await store.getState().flush();
    expect(said).toEqual(["Yes!"]);
    expect(done).toEqual(["t1:1"]);
    expect(store.getState()).toMatchObject({ sending: null, cheers: 1, drafts: {} });
    await store.getState().flush();
    expect(said).toHaveLength(1);
  });

  test("what could not be sent comes back with its words", async () => {
    const { store, server, words, done } = world();
    await store.getState().refresh();
    server.refuse = true;
    store.getState().start(need(1));
    store.getState().write(need(1), "Yes!");
    store.getState().answer(words, "Yes!");
    await store.getState().flush();
    expect(store.getState().answering?.item).toBe("t1:1");
    expect(store.getState().drafts["messages:t1"]).toBe("Yes!");
    expect(store.getState().note).toContain("Too many messages");
    expect(done).toEqual([]);
  });

  test("words for one person never show for another", () => {
    const { store } = world();
    store.getState().write(need(1), "for Thiri");
    expect(store.getState().drafts["messages:t2"]).toBeUndefined();
    // A newer message in the same conversation keeps them.
    store.getState().start(need(2));
    expect(store.getState().drafts["messages:t1"]).toBe("for Thiri");
  });

  test("one answered elsewhere closes, a newer message joins it, and being cut off is not being asleep", async () => {
    const { store, server } = world();
    await store.getState().refresh();
    store.getState().start(need(1));
    server.now = { ...nothing, next: need(2) };
    await store.getState().refresh();
    expect(store.getState().answering?.item).toBe("t1:2");
    server.now = nothing;
    await store.getState().refresh();
    expect(store.getState().answering).toBeNull();
    server.down = true;
    await store.getState().refresh();
    expect(store.getState()).toMatchObject({ lost: true, open: true });
  });

  test("not open to someone: no buddy of its own, and off stays off", async () => {
    const { store, server } = world();
    server.now = null;
    await store.getState().refresh();
    expect(store.getState()).toMatchObject({ open: false, now: null });
    expect(buddyOf(DEFAULT_APPEARANCE)).toBeNull();
    expect(buddyOf(DEFAULT_APPEARANCE, true)?.kind).toBe("whale");
    expect(buddyOf({ ...DEFAULT_APPEARANCE, buddy: "off" }, true)).toBeNull();
  });

  test("who it is from is said, never what they wrote; every drawing has its stars", () => {
    expect(buddyLine({ ...need(1), text: ["secret"] })).toBe("Thiri wrote to you");
    expect(buddyLine({ ...need(1), kind: "request", from: "Rude name" })).toBe("Someone new says hi");
    for (const kind of BUDDIES) expect(starPlaces(kind)).toHaveLength(STARS);
    expect(withLook(DEFAULT_APPEARANCE, { choice: "dragon", name: "", throws: "own", quiet: [] })).toEqual(DEFAULT_APPEARANCE);
    expect(BUDDY_SOURCES.map((one) => one.id)).toEqual(["messages", "chat", "fellows"]);
  });

  test("a Fellow's result and its trouble are told apart, and only results join up", () => {
    const update = (n: number): BuddyNeed => ({ ...need(n, "f1"), source: "fellows", kind: "update", from: "Bao", words: null, text: ["secret"] });
    const failed: BuddyNeed = { ...update(3), kind: "trouble" };
    expect(buddyLine(update(1))).toBe("Bao finished something");
    expect(buddyLine(failed)).toBe("Bao needs a look");
    expect(sameNeed(update(1), update(2))).toBe(true);
    expect(sameNeed(update(1), failed)).toBe(false);
    expect(sameNeed(failed, { ...failed, item: "f1:failed-4" })).toBe(false);
  });
});

test("every screen shares one live connection, closed when the last one stops", async () => {
  let opened = 0;
  let closed = 0;
  let push: (text: string) => void = () => {};
  const live = createLive({
    page: undefined,
    open: async (signal) => {
      opened += 1;
      signal.addEventListener("abort", () => { closed += 1; });
      return new Response(new ReadableStream({ start: (stream) => { push = (text) => stream.enqueue(new TextEncoder().encode(text)); } }));
    },
  });
  const heard = [0, 0];
  const first = live.subscribe(() => { heard[0] += 1; });
  const second = live.subscribe(() => { heard[1] += 1; });
  await Bun.sleep(5);
  push("event: ping\ndata: {}\n\n");
  await Bun.sleep(5);
  expect({ opened, heard, state: live.state() }).toEqual({ opened: 1, heard: [1, 1], state: "on" });
  first();
  await Bun.sleep(5);
  expect(closed).toBe(0);
  second();
  await Bun.sleep(5);
  expect(closed).toBe(1);
});
