import { beforeAll, describe, expect, test } from "bun:test";

import type { Storage } from "../src/uploads/r2.ts";
import { testApp, testServer, WEB } from "./harness.ts";

function fakeStorage(files: Map<string, { bytes: Uint8Array; contentType: string }>): Storage {
  return {
    async put(key, bytes, contentType) {
      files.set(key, { bytes, contentType });
    },
    async getObject(key) {
      const found = files.get(key);
      if (!found) throw new Error("NoSuchKey");
      return { body: new ReadableStream({ start: (controller) => { controller.enqueue(found.bytes); controller.close(); } }), contentType: found.contentType };
    },
  };
}

type Init = { method?: string; body?: unknown; token?: string; cookie?: string; origin?: string };
let address = 0;

function caller(app: (request: Request) => Promise<Response>) {
  return (path: string, { method = "GET", body, token, cookie, origin }: Init = {}) => {
    const headers = new Headers({ "content-type": "application/json", "x-tara-ip": `10.1.0.${(address = (address + 1) % 250)}` });
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (cookie) headers.set("cookie", cookie);
    if (origin) headers.set("origin", origin);
    return app(new Request(`${WEB}${path}`, { method, headers, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }));
  };
}

async function signUp(call: ReturnType<typeof caller>, name: string) {
  const response = await call("/api/auth/sign-up/email", { method: "POST", origin: WEB, body: { name, email: `${name}-up@example.test`, password: "password-123456" } });
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return { cookie, token: response.headers.get("set-auth-token")! };
}

const good = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("uploads", () => {
  let plain: ReturnType<typeof caller>;
  let stored: ReturnType<typeof caller>;
  let files: Map<string, { bytes: Uint8Array; contentType: string }>;
  let me: { cookie: string; token: string };
  let other: { cookie: string; token: string };

  beforeAll(async () => {
    plain = caller(await testApp());
    files = new Map();
    stored = caller(await testApp(fakeStorage(files)));
    me = await signUp(stored, "uploader");
    other = await signUp(stored, "uploader-other");
  }, 30_000);

  test("nothing opens without sign-in", async () => {
    expect((await plain("/v1/uploads", { method: "POST", body: good })).status).toBe(401);
    expect((await plain("/v1/attachments/chat/someone/photo.jpg")).status).toBe(401);
  });

  test("a cookie write from another site is refused", async () => {
    expect((await stored("/v1/uploads", { method: "POST", cookie: me.cookie, origin: "https://evil.example", body: good })).status).toBe(403);
  });

  test("without storage an upload answers 503 and the rest stays up", async () => {
    // Each test server has its own database, so this one needs its own person.
    const local = await signUp(plain, "plain-uploader");
    expect((await plain("/v1/uploads", { method: "POST", cookie: local.cookie, origin: WEB, body: good })).status).toBe(503);
    expect((await plain("/v1/me", { cookie: me.cookie })).status).toBe(401);
  });

  test("only real pictures of a small size are taken", async () => {
    const send = async (body: Uint8Array) => (await stored("/v1/uploads", { method: "POST", token: me.token, body })).status;
    expect(await send(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe(400);
    expect(await send(new Uint8Array())).toBe(400);
    const large = new Uint8Array(1024 * 1024 + 1);
    large.set(good);
    expect(await send(large)).toBe(413);
    expect(files.size).toBe(0);
  });

  test("a picture may be bigger than any other request", async () => {
    const picture = new Uint8Array(300 * 1024);
    picture.set(good);
    expect((await stored("/v1/uploads", { method: "POST", token: me.token, body: picture })).status).toBe(201);
    // Signed out too: every other body stops at the small limit.
    expect((await stored("/api/auth/sign-in/email", { method: "POST", origin: WEB, body: picture })).status).toBe(413);
    expect((await stored("/v1/booking/page", { method: "PUT", token: me.token, body: picture })).status).toBe(413);
  });

  test("uploading, serving, and someone else's key", async () => {
    const response = await stored("/v1/uploads", { method: "POST", token: me.token, body: good });
    expect(response.status).toBe(201);
    const { key } = (await response.json()) as { key: string };
    expect(key).toMatch(/^chat\/[0-9a-f-]+\/[0-9a-f-]+\.jpeg$/);

    const served = await stored(`/v1/attachments/${key}`, { token: me.token });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(good);

    // Someone else's key, a forged prefix, and a missing key are all 404.
    expect((await stored(`/v1/attachments/${key}`, { token: other.token })).status).toBe(404);
    expect((await stored("/v1/attachments/lastwagon/someone/photo.jpg", { token: me.token })).status).toBe(404);
    expect((await stored("/v1/attachments/chat/missing/photo.jpg", { token: me.token })).status).toBe(404);
  });

  test("a picture sent to a team's shared Fellow opens for the team, for as long as they are in it", async () => {
    const kept = new Map<string, { bytes: Uint8Array; contentType: string }>();
    const { app, pglite } = await testServer(fakeStorage(kept));
    const call = caller(app);
    const [sender, mate, stranger] = [await signUp(call, "sender"), await signUp(call, "mate"), await signUp(call, "stranger")];
    const id = async (who: { token: string }) => ((await (await call("/v1/me", { token: who.token })).json()) as { user: { id: string } }).user.id;
    const [senderId, mateId] = [await id(sender), await id(mate)];
    const upload = async () => ((await (await call("/v1/uploads", { method: "POST", token: sender.token, body: good })).json()) as { key: string }).key;
    const [shared, own, personal, unsent] = [await upload(), await upload(), await upload(), await upload()];
    const team = crypto.randomUUID();
    await pglite.exec(`
      INSERT INTO core.account (id) VALUES ('${senderId}'), ('${mateId}'), ('${team}') ON CONFLICT DO NOTHING;
      INSERT INTO core.team (id, name, colour, created_by) VALUES ('${team}', 'Rocket', 'blue', '${senderId}');
      INSERT INTO core.team_member (team_id, account_id, role) VALUES ('${team}', '${senderId}', 'owner'), ('${team}', '${mateId}', 'member');`);
    const sent = async (key: string, account: string, member: string | null, kind: string) => {
      const [chat, turn] = [crypto.randomUUID(), crypto.randomUUID()];
      await pglite.query("INSERT INTO core.chat (id, account_id, title, kind, member_id) VALUES ($1, $2, 'x', $3, $4)", [chat, account, kind, member]);
      await pglite.query("INSERT INTO core.turn (id, chat_id, account_id, model) VALUES ($1, $2, $3, 'm')", [turn, chat, senderId]);
      await pglite.query("INSERT INTO core.message (turn_id, body) VALUES ($1, $2)", [turn, { role: "user", content: "x", tara_attachments: [key] }]);
      return chat;
    };
    const channel = await sent(shared, team, null, "fellow");
    await sent(own, team, senderId, "session");
    await sent(personal, senderId, null, "session");
    const status = async (who: { token: string }, key: string) => (await call(`/v1/attachments/${key}`, { token: who.token })).status;

    expect(await status(mate, shared)).toBe(200);
    expect(await status(stranger, shared)).toBe(404);
    expect((await call(`/v1/attachments/${shared}`)).status).toBe(401);
    // Only what was sent there: not the sender's own team session, their Personal chat, or a picture never sent.
    for (const key of [own, personal, unsent, `chat/${senderId}/../${shared}`, `chat/x' OR true--/a.jpeg`]) expect(await status(mate, key)).toBe(404);
    for (const [close, open] of [
      [`UPDATE core.chat SET archived_at = now() WHERE id = '${channel}'`, `UPDATE core.chat SET archived_at = NULL WHERE id = '${channel}'`],
      [`UPDATE core.team SET closed_at = now()`, `UPDATE core.team SET closed_at = NULL`],
      [`UPDATE core.team_member SET removed_at = now() WHERE role = 'member'`, `UPDATE core.team_member SET removed_at = NULL`],
    ]) {
      await pglite.exec(close!);
      expect(await status(mate, shared)).toBe(404);
      expect(await status(sender, shared)).toBe(200);
      await pglite.exec(open!);
      expect(await status(mate, shared)).toBe(200);
    }
  });

  test("non-image content is never served as an attachment", async () => {
    const { key } = (await (await stored("/v1/uploads", { method: "POST", token: me.token, body: good })).json()) as { key: string };
    files.set(key, { bytes: new TextEncoder().encode("x"), contentType: "text/html" });
    expect((await stored(`/v1/attachments/${key}`, { token: me.token })).status).toBe(404);
  });
  test("a profile picture: signed in to set it, any member may look, and it becomes the person's image", async () => {
    expect((await plain("/v1/me/avatar", { method: "POST", body: good })).status).toBe(401);
    expect((await plain("/v1/me/avatar", { method: "DELETE" })).status).toBe(401);
    expect((await plain("/v1/avatars/x/y.jpeg")).status).toBe(401);
    expect((await stored("/v1/me/avatar", { method: "POST", cookie: me.cookie, origin: "https://evil.example", body: good })).status).toBe(403);
    expect((await stored("/v1/me/avatar", { method: "POST", token: me.token, body: new TextEncoder().encode("<svg onload=alert(1)>") })).status).toBe(400);

    const set = await stored("/v1/me/avatar", { method: "POST", token: me.token, body: good });
    expect(set.status).toBe(201);
    const { image } = (await set.json()) as { image: string };
    expect(image).toMatch(/^\/v1\/avatars\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpeg$/);
    expect(((await (await stored("/v1/me", { token: me.token })).json()) as { user: { image: string } }).user.image).toBe(image);

    // Another member can look at it; a made-up path cannot reach anything else in the bucket.
    const seen = await stored(image, { token: other.token });
    expect(seen.status).toBe(200);
    expect(new Uint8Array(await seen.arrayBuffer())).toEqual(good);
    expect((await stored("/v1/avatars/../chat/x/y.jpeg", { token: other.token })).status).toBe(404);

    expect((await stored("/v1/me/avatar", { method: "DELETE", token: me.token })).status).toBe(200);
    expect(((await (await stored("/v1/me", { token: me.token })).json()) as { user: { image: string | null } }).user.image).toBeNull();
  });
});
