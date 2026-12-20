import { describe, expect, test } from "bun:test";

import { canonicalJson, compileApp, createAppHandler, defineApp, parseArtifact, showId, signRequest, verifyRequest, type AppDefinition } from "../src/index";

const app: AppDefinition = defineApp({
  manifest: {
    id: "bookmarks",
    name: "Bookmarks",
    description: "Save links and find them again.",
    keywords: ["link", "save", "reading"],
    group: "more",
    icon: "Bookmark",
    capabilities: ["identity", "storage"],
  },
  actions: [
    {
      action: "list",
      description: "List the person's saved links, newest first.",
      inputSchema: { type: "object", properties: { query: { type: "string" } } },
      askFirst: false,
      run: async (input) => ({ items: [], query: input.query ?? "" }),
    },
    {
      action: "save",
      description: "Save a link for the person to read later.",
      inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      askFirst: true,
      show: "item.id",
      run: async (input) => ({ item: { id: "b1", url: input.url } }),
    },
  ],
});

describe("Orbit app compiler", () => {
  test("compiles actions to native tool names, schemas, ask_first and show", () => {
    const artifact = compileApp(app);
    expect(artifact.format).toBe("tara.orbit.app/v1");
    expect(artifact.manifest.id).toBe("bookmarks");
    expect(artifact.manifest.needs_account).toBe(true);
    expect(artifact.actions.map((action) => action.name)).toEqual(["bookmarks_list", "bookmarks_save"]);
    expect(artifact.actions[1]).toMatchObject({ action: "save", ask_first: true, show: "item.id" });
    expect(artifact.capabilities).toEqual(["identity", "storage"]);
    expect(artifact.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(parseArtifact(JSON.parse(JSON.stringify(artifact)))).toEqual(artifact);
  });

  test("canonical JSON is deterministic and the hash detects tampering", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3] } })).toBe('{"a":{"c":[3],"d":2},"b":1}');
    const artifact = compileApp(app);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.actions[0].ask_first = true;
    expect(() => parseArtifact(tampered)).toThrow("hash does not match");
  });

  test("rejects missing askFirst, unknown capabilities and bad ids", () => {
    const bad = {
      manifest: { ...app.manifest, id: "Bad_ID", capabilities: ["root"] },
      actions: [{ ...app.actions[0], askFirst: undefined }],
    } as unknown as AppDefinition;
    expect(() => compileApp(bad)).toThrow(/id must be|unknown capability|askFirst/);
  });
});

describe("Hosted runtime security", () => {
  const secret = "test-secret";
  const body = JSON.stringify({ url: "https://example.com" });

  test("signatures match the Rust algorithm and expire", () => {
    const timestamp = 1_800_000_000;
    const signature = signRequest(secret, { appId: "bookmarks", account: "acct-1", action: "save", timestamp, body });
    expect(verifyRequest(secret, { appId: "bookmarks", account: "acct-1", action: "save", timestamp, body }, signature, timestamp + 10)).toBe(true);
    expect(verifyRequest(secret, { appId: "bookmarks", account: "acct-1", action: "save", timestamp, body }, signature, timestamp + 301)).toBe(false);
    expect(verifyRequest(secret, { appId: "bookmarks", account: "acct-2", action: "save", timestamp, body }, signature, timestamp)).toBe(false);
  });

  test("the handler runs an action only with a valid signature and returns show", async () => {
    const timestamp = 1_800_000_000;
    const handler = createAppHandler(app, { secret, now: () => timestamp });
    const request = (sig: string) =>
      new Request("https://app.example/v1/apps/bookmarks/save", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tara-app": "bookmarks",
          "x-tara-account": "acct-1",
          "x-tara-action": "save",
          "x-tara-timestamp": String(timestamp),
          "x-tara-signature": sig,
        },
        body,
      });
    const signature = signRequest(secret, { appId: "bookmarks", account: "acct-1", action: "save", timestamp, body });
    const answer = await handler(request(signature));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ result: { item: { id: "b1", url: "https://example.com" } }, show: { app: "bookmarks", id: "b1" } });

    expect((await handler(request("0".repeat(64)))).status).toBe(401);
    const unknown = await handler(
      new Request("https://app.example/x", {
        method: "POST",
        headers: {
          "x-tara-app": "bookmarks",
          "x-tara-account": "acct-1",
          "x-tara-action": "missing",
          "x-tara-timestamp": String(timestamp),
          "x-tara-signature": signRequest(secret, { appId: "bookmarks", account: "acct-1", action: "missing", timestamp, body }),
        },
        body,
      }),
    );
    expect(unknown.status).toBe(404);
  });

  test("show paths read only plain result fields", () => {
    expect(showId({ item: { id: "b1" } }, "item.id")).toBe("b1");
    expect(showId({ item: { id: { nested: 1 } } }, "item.id")).toBeUndefined();
    expect(showId(null, "id")).toBeUndefined();
  });
});
