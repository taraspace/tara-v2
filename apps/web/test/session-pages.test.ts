import { describe, expect, test } from "bun:test";
import type { ChatPage, ChatSummary, TaraChat } from "@tara/sdk";

import { mergeFirstPage, mergeNextPage } from "@/lib/workspace/session-pages";
import { createWorkspaceStore } from "@/stores/workspace-store";

/** Made `age` minutes ago. */
const session = (age: number, more: Partial<ChatSummary> = {}): ChatSummary => ({ id: `s${age}`, title: `s${age}`, updated_at: new Date(Date.UTC(2027, 0, 1) - age * 60_000).toISOString(), working: false, asking: false, ...more });
const ids = (list: ChatSummary[]) => list.map((one) => one.id).join(" ");
const page = (ages: number[], next: string | null, also: ChatSummary[] = []): ChatPage => ({ chats: ages.map((age) => session(age)), also, next });

describe("the first page over what is loaded", () => {
  const loaded = [session(1), session(2), session(3), session(4, { working: true, work: { turn: "t", since: "", doing: null } })];

  test("new and bumped sessions go on top, once; older ones stay and are at rest", () => {
    const bumped = session(4, { updated_at: session(-1).updated_at });
    const { sessions, more } = mergeFirstPage(loaded, "deep", { chats: [session(0), bumped, session(1), session(2)], also: [], next: "p1" });
    expect(ids(sessions)).toBe("s4 s0 s1 s2 s3");
    expect(more).toBe("deep");
    const rested = mergeFirstPage(loaded, "deep", page([1, 2], "p1"));
    expect(rested.sessions.at(-1)).toMatchObject({ id: "s4", working: false, work: null });
  });

  test("what is gone within the page goes; a pinned one no longer named goes too", () => {
    expect(ids(mergeFirstPage(loaded, "deep", page([1, 3], "p1")).sessions)).toBe("s1 s3 s4");
    const pinned = [...loaded, session(9, { pinned: true })];
    expect(ids(mergeFirstPage(pinned, "deep", page([1, 2], "p1")).sessions)).toBe("s1 s2 s3 s4");
    expect(ids(mergeFirstPage(pinned, "deep", page([1, 2], "p1", [session(9, { pinned: true })])).sessions)).toBe("s1 s2 s3 s4 s9");
  });

  test("with no further page it is the whole list", () => {
    expect(mergeFirstPage(loaded, "deep", page([1], null))).toMatchObject({ more: null, sessions: [{ id: "s1" }] });
  });

  test("more new ones than a page holds starts over, so none between is skipped", () => {
    const { sessions, more } = mergeFirstPage(loaded, "deep", page([-2, -1], "p1"));
    expect([ids(sessions), more]).toEqual(["s-2 s-1", "p1"]);
  });

  test("a further page joins without doubles, in order", () => {
    expect(ids(mergeNextPage([session(1), session(8)], [session(3), session(8)]))).toBe("s1 s3 s8");
  });
});

describe("the store", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  function setup() {
    const all = Array.from({ length: 70 }, (_, age) => session(age));
    const asked: { cursor?: string; limit: number }[] = [];
    let fail = false;
    const api = {
      page: async ({ limit, cursor }: { limit: number; cursor?: string }) => {
        asked.push({ limit, cursor });
        if (fail) throw new Error("down");
        const after = cursor ? all.findIndex((one) => one.id === cursor) + 1 : 0;
        const chats = all.slice(after, after + limit);
        return { chats, also: [], next: after + limit < all.length ? chats.at(-1)!.id : null };
      },
      read: async (id: string) => ({ id, title: id, messages: [], turns: [] }),
      remove: async (id: string) => void all.splice(all.findIndex((one) => one.id === id), 1),
      restore: async (id: string) => void all.push(session(Number(id.slice(1)))),
    } as unknown as TaraChat;
    const store = createWorkspaceStore({ api, models: async () => [], storage: () => undefined });
    store.getState().setViewer({ status: "user", user: { id: "u1", name: "D", email: "d@example.com", image: null } });
    return { store, asked, down: (on: boolean) => { fail = on; } };
  }

  test("loads a page, then the next only when asked, one request at a time", async () => {
    const { store, asked } = setup();
    await settle();
    expect([store.getState().sessions.length, asked]).toEqual([30, [{ limit: 30, cursor: undefined }]]);
    await Promise.all([store.getState().loadMore(), store.getState().loadMore()]);
    expect([store.getState().sessions.length, asked.length]).toEqual([60, 2]);
    // A refresh reads the first page only and keeps the rest.
    await store.getState().refresh();
    expect([store.getState().sessions.length, asked.at(-1)?.cursor, store.getState().more]).toEqual([60, undefined, "s59"]);
    await store.getState().loadMore();
    expect([store.getState().sessions.length, store.getState().more]).toEqual([70, null]);
    await store.getState().loadMore();
    expect(asked.length).toBe(4);
  });

  test("a page that fails says so and can be asked again", async () => {
    const { store, down } = setup();
    await settle();
    down(true);
    await store.getState().loadMore();
    expect([store.getState().paging, store.getState().sessions.length]).toEqual(["failed", 30]);
    down(false);
    await store.getState().loadMore();
    expect([store.getState().paging, store.getState().sessions.length]).toEqual(["idle", 60]);
  });

  test("an old session deleted and brought back is in its place again", async () => {
    const { store } = setup();
    await settle();
    await store.getState().loadMore();
    await store.getState().remove("s45");
    await store.getState().refresh();
    expect(store.getState().sessions.some((one) => one.id === "s45")).toBe(false);
    await store.getState().restore(["s45"]);
    expect(store.getState().sessions[45]?.id).toBe("s45");
  });
});
