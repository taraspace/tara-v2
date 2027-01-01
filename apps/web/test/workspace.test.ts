import { describe, expect, test } from "bun:test";
import { createTaraChat, DEFAULT_THREAD_STYLE, TaraError, type ChatEvent, type ChatView, type TaraChat } from "@tara/sdk";

import { createWorkspaceStore, isBusy, isStopping, isWorking } from "@/stores/workspace-store";

const user = { id: "u1", name: "Demo", email: "demo@example.com", image: null };

/** A stand-in for the core: it holds the chats and replies only when `answer` is called. */
function server() {
  const chats = new Map<string, ChatView>();
  const calls: string[] = [];
  const waiting: (() => void)[] = [];
  let events: ChatEvent[] = [];

  function finish(status: "done" | "stopped", turn: string, text = "") {
    for (const view of chats.values()) {
      const found = view.turns.find((other) => other.id === turn);
      if (!found) continue;
      found.status = status;
      if (text) view.messages.push({ id: `${turn}:a`, turn, role: "assistant", text, tools: [], at: "" });
    }
    events = [...(text ? [{ type: "text" as const, text }] : []), { type: "end", status, error: null }];
    waiting.splice(0).forEach((resolve) => resolve());
  }

  const api: TaraChat = {
    models: async () => [{ id: "m" }],
    agent: async () => { throw new Error("not used"); },
    list: async () => [...chats.values()].map((view) => ({ id: view.id, title: view.title, updated_at: "", working: isWorking(view), asking: false })),
    page: async () => ({ chats: await api.list(), also: [], next: null }),
    async read(id) {
      const view = chats.get(id);
      if (!view) throw new TaraError(404, "Chat not found");
      return structuredClone(view);
    },
    async send(id, { id: turn, text }) {
      calls.push(`send ${text}`);
      const view = chats.get(id) ?? { id, title: "Hello", messages: [], turns: [] };
      view.messages.push({ id: `${turn}:q`, turn, role: "user", text, tools: [], at: "" });
      view.turns.push({ id: turn, status: "running", error: null, agents: [], asks: [], model: "m", effort: null, created_at: "", finished_at: null });
      chats.set(id, view);
    },
    orbit: async () => null,
    saveOrbit: async () => {},
    style: async () => DEFAULT_THREAD_STYLE,
    saveStyle: async () => DEFAULT_THREAD_STYLE,
    approval: async () => "standard",
    hiddenModels: async () => ({ makers: [], models: [] }),
    saveHiddenModels: async (hidden) => hidden,
    saveApproval: async (mode) => mode,
    rename: async (_id, title) => void calls.push(`rename ${title}`),
    pin: async (id, pinned) => void calls.push(`pin ${id} ${pinned}`),
    remove: async (id) => void chats.delete(id),
    restore: async (id) => void calls.push(`restore ${id}`),
    async stop(turn) {
      calls.push("stop");
      finish("stopped", turn);
    },
    async answer(turn, call, reply) {
      calls.push(`answer ${call} ${JSON.stringify(reply)}`);
      for (const view of chats.values()) {
        for (const found of view.turns) if (found.id === turn) Object.assign(found, { status: "running", asks: found.asks.map((ask) => ({ ...ask, state: "allowed" })) });
      }
    },
    background: async () => {},
    jobs: async () => [],
    stopJob: async () => {},
    seenJob: async () => {},
    call: async (_turn, call) => ({ id: call, name: "look", arguments: "{}" }),
    async *events() {
      await new Promise<void>((resolve) => waiting.push(resolve));
      yield* events;
    },
  };
  /** The latest reply stops to ask for a yes. */
  function ask() {
    const turn = [...chats.values()][0].turns.at(-1)!;
    Object.assign(turn, { status: "waiting", asks: [{ call: "c1", kind: "approval", tool: "pay", arguments: {}, state: "open" }] });
  }
  /** Something runs in the background of the only chat; the returned function ends it, which starts a reply. */
  function job() {
    const view = [...chats.values()][0];
    view.jobs = [{ id: "j", chat: view.id, title: "", turn: "t", call: "c", tool: "create_note", arguments: "{}", status: "running", stopping: false, pending: true, reply: null, seen: false, result: null, started_at: "", ended_at: null }];
    return () => {
      view.jobs = [{ ...view.jobs![0], status: "done", pending: false, reply: "woken" }];
      view.turns.push({ id: "woken", status: "running", error: null, agents: [], asks: [], model: "m", effort: null, created_at: "", finished_at: null });
    };
  }
  return { api, calls, ask, job, answer: (text: string) => finish("done", [...chats.values()][0].turns.at(-1)!.id, text) };
}

function setup(api: TaraChat) {
  const store = createWorkspaceStore({ api, models: async () => [{ id: "m", owned_by: "x" }], storage: () => undefined, retryMs: 1 });
  store.getState().setViewer({ status: "user", user });
  return store;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("workspace store", () => {
  test("a chat with something in the background is looked at until its end starts a reply", async () => {
    const core = server();
    const done: string[] = [];
    const store = createWorkspaceStore({ api: core.api, models: async () => [{ id: "m", owned_by: "x" }], storage: () => undefined, retryMs: 1, jobMs: 1, onToolDone: (name) => done.push(name) });
    store.getState().setViewer({ status: "user", user });
    const { id, sent } = store.getState().send(null, "train it");
    await sent;
    const stop = store.getState().open(id);
    await settled();
    const end = core.job();
    core.answer("It runs.");
    await settled();
    expect([isWorking(store.getState().chats[id]), store.getState().chats[id]?.jobs?.[0]?.status, done]).toEqual([false, "running", []]);
    end();
    await settled();
    expect([isWorking(store.getState().chats[id]), done]).toEqual([true, ["create_note"]]);
    core.answer("It is trained.");
    await settled();
    expect(store.getState().chats[id]?.messages.at(-1)?.text).toBe("It is trained.");
    stop();
  });

  test("a message shows at once, is saved on the server and its reply is watched", async () => {
    const core = server();
    const store = setup(core.api);
    const { id, sent } = store.getState().send(null, " hello ");
    expect(store.getState().chats[id]?.messages.map((message) => message.text)).toEqual(["hello"]);
    expect(store.getState().sessions[0]).toMatchObject({ id, working: true });
    store.getState().open(id);
    expect(await sent).toBeNull();
    await settled();
    core.answer("hi there");
    await settled();
    expect(store.getState().chats[id]?.messages.map((message) => message.text)).toEqual(["hello", "hi there"]);
    expect(isWorking(store.getState().chats[id])).toBe(false);
    expect(store.getState().sessions[0]?.working).toBe(false);
  });

  test("leaving does not stop the reply; coming back shows it", async () => {
    const core = server();
    const store = setup(core.api);
    const { id, sent } = store.getState().send(null, "hello");
    const close = store.getState().open(id);
    await sent;
    close();
    core.answer("made while away");
    expect(core.calls).not.toContain("stop");
    store.getState().open(id);
    await settled();
    expect(store.getState().chats[id]?.messages.at(-1)?.text).toBe("made while away");
  });

  test("only stop ends a reply", async () => {
    const core = server();
    const store = setup(core.api);
    const { id, sent } = store.getState().send(null, "hello");
    await sent;
    await store.getState().stop(id);
    expect(core.calls).toContain("stop");
  });

  test("a reply waiting for the person takes their answer, or a new message instead", async () => {
    const core = server();
    const store = setup(core.api);
    const { id, sent } = store.getState().send(null, "hello");
    await sent;
    core.ask();
    store.getState().open(id);
    await settled();
    expect(isBusy(store.getState().chats[id])).toBe(false);
    expect(store.getState().sessions[0]).toMatchObject({ working: true, asking: true });
    const turn = store.getState().chats[id]!.turns[0].id;
    await store.getState().answer(id, turn, "c1", { allow: true });
    expect(core.calls).toContain('answer c1 {"allow":true}');
    expect(isBusy(store.getState().chats[id])).toBe(true);
    expect(store.getState().sessions[0]?.asking).toBe(false);

    core.ask();
    store.getState().open(id);
    await settled();
    expect(await store.getState().send(id, "never mind").sent).toBeNull();
  });

  test("a message that cannot be sent is taken back and says why", async () => {
    const core = server();
    const store = setup({ ...core.api, send: async () => { throw new TaraError(402, "Insufficient credit"); } });
    const { id, sent } = store.getState().send(null, "hello");
    expect(await sent).toBe("Insufficient credit");
    expect(store.getState().chats[id]).toBeUndefined();
    expect(store.getState().sessions).toEqual([]);
  });

  test("a lost answer is sent again with the same id", async () => {
    const core = server();
    const ids: string[] = [];
    const store = setup({
      ...core.api,
      async send(chat, body) {
        ids.push(body.id);
        if (ids.length === 1) throw new TypeError("network");
        await core.api.send(chat, body);
      },
    });
    expect(await store.getState().send(null, "hello").sent).toBeNull();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  test("a chat that is not theirs is marked missing, and a guest sees nothing", async () => {
    const core = server();
    const store = setup(core.api);
    store.getState().open("someone-elses");
    await settled();
    expect(store.getState().missing["someone-elses"]).toBe(true);
    await store.getState().send(null, "hello").sent;
    store.getState().setViewer({ status: "guest" });
    expect(store.getState().sessions).toEqual([]);
    expect(store.getState().chats).toEqual({});
  });
});

describe("stopping a reply", () => {
  /** A reply being streamed, whose Stop is answered only when the test says so. */
  async function streaming(stop: "waits" | "fails") {
    const core = server();
    let say: (event: ChatEvent | null) => void = () => {};
    let accept: () => void = () => {};
    const asked: string[] = [];
    const sent: { text: string; steer?: boolean }[] = [];
    const queue: (ChatEvent | null)[] = [];
    const api: TaraChat = {
      ...core.api,
      send: async (id, message) => { sent.push(message); await core.api.send(id, message); },
      async stop(turn) {
        asked.push(turn);
        if (stop === "fails") throw new TaraError(502, "No connection.");
        await new Promise<void>((resolve) => { accept = resolve; });
        await core.api.stop(turn);
      },
      async *events() {
        for (;;) {
          if (!queue.length) await new Promise<void>((resolve) => { say = (event) => { queue.push(event); resolve(); }; });
          const event = queue.shift();
          if (!event) return;
          yield event;
        }
      },
    };
    const store = setup(api);
    const { id, sent: gone } = store.getState().send(null, "write a lot");
    await gone;
    const close = store.getState().open(id);
    await settled();
    const word = async (text: string) => { say({ type: "text", text }); await new Promise((resolve) => setTimeout(resolve, 40)); };
    await word("one ");
    const stopped = () => isStopping(store.getState().chats[id], store.getState().stopping[id]);
    return { store, id, asked, sent, word, stopped, close, accept: () => accept() };
  }

  test("the press shows at once, freezes the words and is sent once", async () => {
    const chat = await streaming("waits");
    const pressed = chat.store.getState().stop(chat.id);
    expect(chat.stopped()).toBe(true);
    void chat.store.getState().stop(chat.id);
    await chat.word("two ");
    expect(chat.store.getState().live[chat.id]?.text).toBe("one ");
    expect(chat.asked).toHaveLength(1);
    chat.accept();
    await pressed;
    await settled();
    expect(chat.stopped()).toBe(false);
    expect(chat.store.getState().stopping[chat.id]).toBeUndefined();
    expect(isWorking(chat.store.getState().chats[chat.id])).toBe(false);
    expect(chat.store.getState().live[chat.id]?.text ?? "").toBe("");
    chat.close();
  });

  test("a message sent while it stops does not steer it", async () => {
    const chat = await streaming("waits");
    const pressed = chat.store.getState().stop(chat.id);
    const next = chat.store.getState().send(chat.id, "something else");
    await next.sent;
    expect(chat.sent.at(-1)).toMatchObject({ text: "something else" });
    expect(chat.sent.at(-1)?.steer).toBeUndefined();
    chat.accept();
    await pressed;
    chat.close();
  });

  test("a stop that fails says so, brings the words up to date and can be pressed again", async () => {
    const chat = await streaming("fails");
    const pressed = chat.store.getState().stop(chat.id);
    await chat.word("two ");
    await pressed;
    await settled();
    expect(chat.stopped()).toBe(false);
    expect(chat.store.getState().stopFailed[chat.id]).toBe(true);
    expect(chat.store.getState().errors[chat.id]).toBe("Could not stop: No connection. Press Stop to try again.");
    expect(chat.store.getState().live[chat.id]?.text).toBe("one two ");
    expect(isWorking(chat.store.getState().chats[chat.id])).toBe(true);
    await chat.store.getState().stop(chat.id);
    expect(chat.asked).toHaveLength(2);
    chat.close();
  });
});

describe("chat client", () => {
  test("joins events cut anywhere and carries the token", async () => {
    const bytes = new TextEncoder().encode(`id: 1-0\ndata: ${JSON.stringify({ type: "text", text: "မင်္ဂလာပါ" })}\n\n: ping\n\ndata: {"type":"end","status":"done","error":null}\n\n`);
    let header: string | null = null;
    const client = createTaraChat({
      baseUrl: "",
      token: async () => "t",
      fetch: async (_url, init) => {
        header = new Headers(init?.headers).get("authorization");
        return new Response(new ReadableStream({
          start(controller) {
            for (let at = 0; at < bytes.length; at += 5) controller.enqueue(bytes.slice(at, at + 5));
            controller.close();
          },
        }));
      },
    });
    const events: ChatEvent[] = [];
    for await (const event of client.events("turn")) events.push(event);
    expect(events).toEqual([{ type: "text", text: "မင်္ဂလာပါ" }, { type: "end", status: "done", error: null }]);
    expect(header as string | null).toBe("Bearer t");
  });

  test("says what the core said", async () => {
    const client = createTaraChat({ baseUrl: "", token: async () => "t", fetch: async () => Response.json({ error: { message: "No such model" } }, { status: 400 }) });
    await expect(client.list()).rejects.toThrow("No such model");
  });
});

describe("pictures", () => {
  const picture = { id: "p1", url: "data:image/png;base64,AAAA", name: "a.png" };

  test("a message of pictures alone uploads each and sends their keys", async () => {
    const core = server();
    const bodies: Parameters<TaraChat["send"]>[1][] = [];
    const budgets: number[] = [];
    const store = createWorkspaceStore({
      api: { ...core.api, send: async (_chat, sent) => void bodies.push(sent) },
      models: async () => [{ id: "m", owned_by: "x" }],
      storage: () => undefined,
      upload: async (url, budget) => {
        budgets.push(budget);
        return { key: "chat/u1/a.png", url };
      },
    });
    store.getState().setViewer({ status: "user", user });
    const { id, sent } = store.getState().send(null, "", [picture]);
    expect(store.getState().chats[id]?.messages[0]?.images).toEqual([picture.url]);
    expect(store.getState().sessions[0]?.title).toBe("New session");
    expect(await sent).toBeNull();
    expect(bodies[0]?.images).toEqual([{ key: "chat/u1/a.png", url: picture.url }]);
    expect(budgets).toEqual([300_000]);
  });

  test("a failed upload sends nothing and says why", async () => {
    const core = server();
    const store = createWorkspaceStore({
      api: core.api,
      models: async () => [{ id: "m", owned_by: "x" }],
      storage: () => undefined,
      upload: async () => { throw new Error("The upload failed. Try again."); },
    });
    store.getState().setViewer({ status: "user", user });
    expect(await store.getState().send(null, "look", [picture]).sent).toBe("The upload failed. Try again.");
    expect(core.calls).toEqual([]);
    expect(store.getState().sessions).toEqual([]);
  });
});

describe("thinking levels", () => {
  test("a saved level is sent only to a model that takes it", async () => {
    const { api } = server();
    const sent: (string | undefined)[] = [];
    const send = api.send;
    api.send = async (id, message) => { sent.push(message.effort); await send(id, message); };
    const store = createWorkspaceStore({
      api,
      models: async () => [{ id: "k", owned_by: "x", efforts: ["none", "low", "high"] }, { id: "g", owned_by: "x", efforts: [] }],
      storage: () => undefined,
      retryMs: 1,
    });
    store.getState().setViewer({ status: "user", user });
    store.getState().setEffort("high");

    store.getState().setModel("g");
    await store.getState().send(null, "plain").sent;
    store.getState().setModel("k");
    await store.getState().send(null, "think").sent;
    store.getState().setEffort("minimal");
    await store.getState().send(null, "not offered").sent;

    expect(sent).toEqual([undefined, "high", undefined]);
    expect(store.getState().levels).toEqual({ k: ["none", "low", "high"], g: [] });
  });

  test("a message waiting behind another keeps the model and level it was sent with", async () => {
    const { api } = server();
    const sent: string[] = [];
    const send = api.send;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    api.send = async (id, message) => { if (!sent.length) await held; sent.push(`${message.text} ${message.model} ${message.effort}`); await send(id, message); };
    const store = createWorkspaceStore({
      api,
      models: async () => [{ id: "a", owned_by: "x", efforts: ["low", "high"] }, { id: "b", owned_by: "x", efforts: ["low", "high"] }],
      storage: () => undefined,
      retryMs: 1,
    });
    store.getState().setViewer({ status: "user", user });
    store.getState().setModel("a");
    store.getState().setEffort("low");
    const first = store.getState().send(null, "one");
    const second = store.getState().send(first.id, "two");
    store.getState().setModel("b");
    store.getState().setEffort("high");
    const third = store.getState().send(first.id, "three");
    release();
    await Promise.all([first.sent, second.sent, third.sent]);
    expect(sent).toEqual(["one a low", "two a low", "three b high"]);
  });

  test("a read that brings nothing new changes nothing on screen", async () => {
    const core = server();
    const store = createWorkspaceStore({ api: core.api, models: core.api.models as never, storage: () => undefined });
    store.getState().setViewer({ status: "user", user });
    const { id, sent } = store.getState().send(null, "Hello");
    await sent;
    await store.getState().refresh();
    const before = store.getState().sessions;
    expect(before[0]?.id).toBe(id);
    await store.getState().refresh();
    expect(store.getState().sessions).toBe(before);
  });
});
