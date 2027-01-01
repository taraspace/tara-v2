import { expect, test } from "bun:test";

import { chatInPath } from "@/lib/chat/go";
import { createOrbitSync } from "@/lib/orbit/sync";
import { isRecent, markRead } from "@/lib/recent";
import { createPanelStore } from "@/stores/panel-store";

test("the address says which chat is shown", () => {
  expect(chatInPath("/chat")).toBeNull();
  expect(chatInPath("/chat/abc")).toBe("abc");
  expect(chatInPath("/fellows/abc")).toBeNull();
  expect(chatInPath("/chats/abc")).toBeNull();
});

test("something read is recent for a minute", () => {
  expect(isRecent("a", 1000)).toBe(false);
  markRead("a", 1000);
  expect(isRecent("a", 60_000)).toBe(true);
  expect(isRecent("a", 61_001)).toBe(false);
  expect(isRecent("b", 1000)).toBe(false);
});

const panel = () => {
  const store = createPanelStore(() => undefined, () => undefined);
  store.getState().init(true);
  return store;
};
const NOTES = { tabs: ["notes"], active: "notes" };
const quiet = () => new Promise((resolve) => setTimeout(resolve, 15));

test("a session read ahead opens with its apps at once, and reading saves nothing", async () => {
  const store = panel();
  const saves: string[] = [];
  const sync = createOrbitSync({ api: { orbit: async () => NOTES, saveOrbit: async (id) => void saves.push(id) }, store, delayMs: 1 });
  await sync.prefetch("one");
  expect(store.getState().active).toBeNull();
  const opening = sync.open("one", true);
  // Before the server has answered again.
  expect(store.getState()).toMatchObject({ session: "one", active: "notes", tabs: ["notes"] });
  await opening;
  await quiet();
  expect(saves).toEqual([]);
});

test("what the person had open here wins over what was read ahead", async () => {
  const store = panel();
  const sync = createOrbitSync({ api: { orbit: async () => NOTES, saveOrbit: async () => {} }, store, delayMs: 10_000 });
  await sync.prefetch("one");
  store.getState().enter("one");
  store.getState().launch("paint");
  await sync.open("one", true);
  expect(store.getState().active).toBe("paint");
});

test("the server's newer view replaces one read ahead", async () => {
  const store = panel();
  let view: object = NOTES;
  const sync = createOrbitSync({ api: { orbit: async () => view, saveOrbit: async () => {} }, store, delayMs: 1 });
  await sync.prefetch("one");
  view = { tabs: ["bag"], active: "bag" };
  await sync.open("one", true);
  expect(store.getState().active).toBe("bag");
});

test("a reload shows the app that was open, in a new chat and before the server had it", async () => {
  const items = new Map<string, string>();
  const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
  const had = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { value: storage, configurable: true });
  try {
    const saves: [string, unknown][] = [];
    const load = (delayMs: number) => {
      const store = createPanelStore(() => undefined, () => storage as unknown as Storage);
      const sync = createOrbitSync({ api: { orbit: async () => ({ tabs: ["bag"], active: "bag" }), saveOrbit: async (id, view) => void saves.push([id, view]) }, store, delayMs });
      return { store, sync };
    };
    const first = load(60_000);
    first.store.getState().init(true);
    first.store.getState().launch("servers");
    const again = load(60_000);
    again.store.getState().init(true);
    expect(again.store.getState()).toMatchObject({ tabs: ["servers"], active: "servers" });

    // A chat with a change the server has not had: the older view there does not take its place.
    await again.sync.open("chat-1", true);
    again.store.getState().launch("notes");
    const third = load(1);
    await third.sync.open("chat-1", true);
    third.store.getState().init(true);
    expect(third.store.getState().active).toBe("notes");
    await new Promise((done) => setTimeout(done, 20));
    expect(saves.at(-1)).toMatchObject(["chat-1", { active: "notes" }]);

    // A chat that began is not a new one any more: the next new chat starts clean.
    third.sync.open(null, true);
    const fourth = load(1);
    fourth.store.getState().init(true);
    expect(fourth.store.getState().tabs).toEqual([]);
  } finally {
    if (had) Object.defineProperty(globalThis, "sessionStorage", had); else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
