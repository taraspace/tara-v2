import { describe, expect, test } from "bun:test";

import { changesArtifacts } from "@/lib/artifacts/client";
import { parseView } from "@/lib/orbit/apps";
import { createOrbitSync } from "@/lib/orbit/sync";
import { BUILDERSTACK_PATH, PROP_TYPES, RECHARTS, SRI, buildRunnerHtml } from "@/lib/artifacts/runner";
import { MAX_PICTURES, pictureBudget, sizeWithin } from "@/lib/pictures";
import { createPanelStore } from "@/stores/panel-store";

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
const picture = (id: string) => ({ id, url: `data:image/png;base64,${id}`, name: id });

describe("Orbit", () => {
  test("is open on a wide screen until shut there, and shut on a small one", () => {
    const local = memory();
    const first = createPanelStore(() => local, () => undefined);
    first.getState().init(true);
    expect(first.getState().open).toBe(true);
    first.getState().setOpen(false, false);
    first.getState().init(true);
    expect(first.getState().open).toBe(true);
    first.getState().setOpen(false, true);
    const next = createPanelStore(() => local, () => undefined);
    next.getState().init(true);
    expect(next.getState().open).toBe(false);
    next.getState().init(false);
    expect(next.getState().open).toBe(false);
  });

  test("pictures waiting to be sent survive a reload and go on sign-out", () => {
    const local = memory();
    const session = memory();
    const make = () => createPanelStore(() => local, () => session);
    const store = make();
    for (let at = 0; at < MAX_PICTURES; at++) expect(store.getState().attach(picture(`p${at}`))).toBe(true);
    expect(store.getState().attach(picture("one-more"))).toBe(false);
    const reloaded = make();
    reloaded.getState().init(true);
    expect(reloaded.getState().attached).toHaveLength(MAX_PICTURES);
    reloaded.getState().reset();
    const after = make();
    after.getState().init(true);
    expect(after.getState().attached).toEqual([]);
  });

  test("closing the shown app goes to another", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("paint");
    store.getState().launch("notes");
    store.getState().closeTab("notes");
    expect(store.getState().active).toBe("paint");
    store.getState().closeTab("paint");
    expect(store.getState().active).toBeNull();
  });

  test("an artifact Tara made gets its tab and a dot, without taking over", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().artifactsChanged();
    expect(store.getState()).toMatchObject({ active: "notes", tabs: ["notes", "artifacts"], unseen: true, changed: 1 });
    store.getState().launch("artifacts");
    expect(store.getState().unseen).toBe(false);
    store.getState().setOpen(false, false);
    store.getState().artifactsChanged();
    expect(store.getState().unseen).toBe(true);
    store.getState().setOpen(true, false);
    expect(store.getState().unseen).toBe(false);
    store.getState().showArtifact("a1");
    expect(store.getState().artifact).toBe("a1");
    store.getState().reset();
    expect(store.getState()).toMatchObject({ artifact: null, unseen: false, tabs: [] });
  });

  test("each session keeps its own apps, and a new one starts clean", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("paint");
    // The first message makes the session: what is open stays.
    store.getState().adopt("one");
    expect(store.getState()).toMatchObject({ session: "one", tabs: ["paint"] });
    store.getState().enter(null);
    expect(store.getState()).toMatchObject({ session: null, tabs: [], active: null });
    store.getState().showArtifact("a1");
    store.getState().enter("one");
    store.getState().enter(null);
    expect(store.getState()).toMatchObject({ tabs: [], artifact: null });
    store.getState().showArtifact("a1");
    store.getState().adopt("two");
    store.getState().enter("one");
    expect(store.getState()).toMatchObject({ tabs: ["paint"], active: "paint", artifact: null, space: null, thread: null, item: null, note: null });
    store.getState().enter("two");
    expect(store.getState()).toMatchObject({ tabs: ["artifacts"], artifact: "a1" });
    // A call goes on, out of the way.
    store.getState().launch("gather");
    store.getState().setCall("abc-defg-hij");
    store.getState().enter(null);
    expect(store.getState()).toMatchObject({ tabs: ["gather"], active: null });
    store.getState().reset();
    expect(store.getState()).toMatchObject({ session: null, kept: {}, tabs: [] });
  });

  test("pictures waiting in the message box stay with their session", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    const picture = { id: "p1" } as Parameters<ReturnType<typeof store.getState>["attach"]>[0];
    store.getState().init(true);
    store.getState().adopt("one");
    store.getState().attach(picture);
    store.getState().showPicture({ space: "abc", id: "f1" });
    store.getState().enter(null);
    expect(store.getState()).toMatchObject({ attached: [], imageAsk: null, screen: null });
    store.getState().enter("one");
    expect(store.getState().attached).toEqual([picture]);
    store.getState().enter("two");
    expect(store.getState().attached).toEqual([]);
  });

  test("an action's show opens that conversation, and Tara writing leaves what is shown alone", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().messagesChanged();
    expect(store.getState()).toMatchObject({ active: "notes", tabs: ["notes", "messages"], changed: 1 });
    store.getState().home();
    store.getState().reveal({ app: "messages", id: "t1" }, true);
    expect(store.getState()).toMatchObject({ active: "messages", thread: "t1", open: true });
    store.getState().reveal({ app: "later-app", id: "x" }, true);
    store.getState().reveal({ app: "messages", id: "x".repeat(37) }, true);
    expect(store.getState()).toMatchObject({ active: "messages", thread: "t1" });
    store.getState().reset();
    expect(store.getState().thread).toBeNull();
  });

  test("a saved view drops what this version does not know", () => {
    expect(parseView(null)).toEqual({ tabs: [], active: null, artifact: null, space: null, thread: null, item: null, note: null });
    expect(parseView({ tabs: ["notes", "later-app", "notes", "toString"], active: "bag", artifact: 3 })).toEqual({ tabs: ["notes"], active: null, artifact: null, space: null, thread: null, item: null, note: null });
  });

  test("a session's view is saved as it changes and read back on return", async () => {
    const server = new Map<string, unknown>([["old", { tabs: ["bag"], active: "bag" }]]);
    const saves: string[] = [];
    const store = createPanelStore(() => undefined, () => undefined);
    const sync = createOrbitSync({
      api: {
        orbit: async (id) => server.get(id) ?? null,
        saveOrbit: async (id, view) => {
          saves.push(id);
          server.set(id, view);
        },
      },
      store,
      delayMs: 1,
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    await sync.open("old", true);
    expect(store.getState()).toMatchObject({ tabs: ["bag"], active: "bag" });
    await settle();
    // Reading is not a change.
    expect(saves).toEqual([]);
    store.getState().launch("notes");
    store.getState().launch("paint");
    await settle();
    expect(saves).toEqual(["old"]);
    expect(server.get("old")).toEqual({ tabs: ["bag", "notes", "paint"], active: "paint", artifact: null, space: null, thread: null, item: null, note: null });

    await sync.open(null, true);
    store.getState().launch("notes");
    await settle();
    expect(saves).toEqual(["old"]);
    store.getState().adopt("new");
    await settle();
    // The new session has only what was opened in it.
    expect(server.get("new")).toEqual({ tabs: ["notes"], active: "notes", artifact: null, space: null, thread: null, item: null, note: null });
  });

  test("only the tools that change artifacts refresh them", () => {
    expect(["create_artifact", "create_artifact_file", "edit_artifact", "delete_artifact_file"].every(changesArtifacts)).toBe(true);
    expect(["read_artifact", "list_artifacts", "web_search"].some(changesArtifacts)).toBe(false);
  });

  test("an artifact runs shut in: no network, and its code cannot close the script it travels in", () => {
    const html = buildRunnerHtml({ "App.jsx": 'export default () => "</script><b>"', "styles.css": "a{}</style><b>" });
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toContain("</script><b>");
    expect(html).not.toContain("</style><b>");
  });

  test("the Tailwind CDN ships only to artifacts that write a class", () => {
    expect(buildRunnerHtml({ "App.jsx": "export default () => null" })).not.toContain('<script src="https://cdn.tailwindcss.com');
    expect(buildRunnerHtml({ "App.jsx": 'export default () => <div className="p-4" />' })).toContain('<script src="https://cdn.tailwindcss.com');
  });

  test("Tailwind comes from our own site first, the CDN only if that fails", () => {
    const html = buildRunnerHtml({ "App.jsx": 'export default () => <div className="p-4" />' }, "https://taraspace.space");
    expect(html).toContain('<script src="https://taraspace.space/runner/tailwind-3.4.17.js" onerror=');
    expect(html).toContain("s.src='https://cdn.tailwindcss.com/3.4.17'");
    expect(html).toContain("https://cdn.tailwindcss.com https://taraspace.space ");
    const odd = buildRunnerHtml({ "App.jsx": 'export default () => <div className="p-4" />' }, 'https://x.test"><script>');
    expect(odd).not.toContain("x.test");
  });

  test("the mic bridge ships only to artifacts that import it", () => {
    const plain = buildRunnerHtml({ "App.jsx": "export default () => null" });
    expect(plain).not.toContain("tara-mic-data");
    const listening = buildRunnerHtml({ "App.jsx": 'import { startMic } from "tara/mic"; export default () => null' });
    expect(listening).toContain("tara-mic-data");
    expect(listening).toContain("tara-artifact-mic");
  });

  test("a page Tara started opens the Code app on it", () => {
    const store = createPanelStore(() => memory(), () => undefined);
    store.getState().reveal({ app: "code", id: "preview:0b1c:8080" }, true);
    expect(store.getState().preview).toEqual({ sandboxId: "0b1c", port: 8080 });
    expect(store.getState().active).toBe("code");
    store.getState().setPreview(null);
    store.getState().reveal({ app: "code", id: "preview:0b1c:99999" }, true);
    expect(store.getState().preview).toBeNull();
  });

  test("a page Tara started shows even when another app is open; her other changes stay behind it", () => {
    const store = createPanelStore(() => memory(), () => undefined);
    store.getState().launch("connectors");
    store.getState().reveal({ app: "code", id: "p1" }, true);
    expect(store.getState().active).toBe("connectors");
    store.getState().reveal({ app: "code", id: "preview:0b1c:3000" }, true);
    expect(store.getState().active).toBe("code");
    expect(store.getState().preview).toEqual({ sandboxId: "0b1c", port: 3000 });
  });

  test("builderstack icons load from our site only when imported", () => {
    const plain = buildRunnerHtml({ "App.jsx": "export default () => null" }, "https://taraspace.space");
    expect(plain).not.toContain(BUILDERSTACK_PATH);
    const html = buildRunnerHtml({ "App.jsx": 'import { Bell, IconProvider, IconDefs } from "@builderstack/react"; export default () => null' }, "https://taraspace.space");
    expect(html).toContain(`https://taraspace.space${BUILDERSTACK_PATH}`);
    expect(html).toContain("Only react, react-dom, recharts, tone, tara/beat, tara/mic, @builderstack/react");
  });

  test("Recharts loads from the same host as React, and only when imported", () => {
    const html = buildRunnerHtml({ "App.jsx": 'import { LineChart } from "recharts"; export default () => null' });
    expect(html).toContain(RECHARTS);
    expect(html).toContain(PROP_TYPES);
    expect(html).toContain("Only react, react-dom, recharts,");
    expect(html).toContain("script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com");
    expect(RECHARTS.startsWith("https://cdnjs.cloudflare.com/")).toBe(true);
  });

  test("every pinned script carries an integrity hash", () => {
    const html = buildRunnerHtml({ "App.jsx": 'import { LineChart } from "recharts"; import * as Tone from "tone"; export default () => null' });
    for (const hash of Object.values(SRI)) {
      expect(hash).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
      expect(html).toContain(hash);
    }
  });

  test("one message's pictures fit in what the core remembers", () => {
    for (let count = 1; count <= MAX_PICTURES; count++) expect(pictureBudget(count) * count).toBeLessThan(600_000);
    expect(sizeWithin(4000, 3000, 1568)).toEqual({ width: 1568, height: 1176 });
    expect(sizeWithin(100, 50, 1568)).toEqual({ width: 100, height: 50 });
  });

  test("a picture tapped in the chat opens in Images", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().showPicture({ space: "abc", id: "f1" });
    expect(store.getState()).toMatchObject({ active: "images", tabs: ["images"], imageAsk: { file: { space: "abc", id: "f1" } } });
    // What the chat has already is handed over, not downloaded again: on a phone that took long enough to look broken.
    const blob = new Blob(["x"]);
    store.getState().showPicture({ blob });
    expect(store.getState().imageAsk?.file).toEqual({ blob });
  });
});
