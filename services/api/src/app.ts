import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { Auth } from "./auth.ts";
import { bookSchema, pageSchema } from "./booking/schema.ts";
import * as bookings from "./booking/store.ts";
import * as connections from "./connections.ts";
import type { Db } from "./db/index.ts";
import type { HqAuth } from "./hq-auth.ts";
import type { Kv } from "./kv.ts";
import { eq } from "drizzle-orm";

import { user as userTable } from "./db/schema.ts";
import { sentToMyTeam } from "./uploads/shared.ts";
import { avatarPath, imageType, MAX_UPLOAD_BYTES, newAvatarKey, newKey, UPLOAD_TYPES, type Storage } from "./uploads/r2.ts";

export type AppConfig = { webOrigin: string; appOrigins: string[]; adminKey?: string };
type Person = { id: string; name: string; email: string; image?: string | null };

const WRITES_PER_MINUTE = 30;
const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });
const error = (message: string, status: number) => json({ error: message }, status);
const reply = <T>(result: bookings.Result<T>, wrap: (value: T) => unknown, status = 200) =>
  result.ok ? json(wrap(result.value), status) : error(result.error, result.status);

function sameKey(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The whole body, or null once it passes `limit`: a larger one is never held in memory. */
/** What any request may carry, except a picture upload. */
export const MAX_BODY_BYTES = 64 * 1024;

async function readUpTo(request: Request, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** Counts per route since this copy started. Never request bodies, names or addresses. */
function observer() {
  const started = Date.now();
  const routes = new Map<string, { requests: number; refused: number; failed: number; totalMs: number }>();
  return {
    record(route: string, status: number, ms: number) {
      const entry = routes.get(route) ?? { requests: 0, refused: 0, failed: 0, totalMs: 0 };
      entry.requests += 1;
      entry.totalMs += ms;
      if (status === 401 || status === 403 || status === 429) entry.refused += 1;
      if (status >= 500) entry.failed += 1;
      routes.set(route, entry);
    },
    snapshot: () => ({ uptime_seconds: Math.round((Date.now() - started) / 1000), routes: Object.fromEntries(routes) }),
  };
}

export function createApp({ db, auth, hqAuth, kv, storage, config, log = console.log }: { db: Db; auth: Auth; hqAuth?: HqAuth; kv: Kv; storage?: Storage; config: AppConfig; log?: (line: string) => void }) {
  const observed = observer();
  // Where other agents look first to learn how to sign in.
  const oauthMetadata = oauthProviderAuthServerMetadata(auth);
  const openidMetadata = oauthProviderOpenIdConfigMetadata(auth);

  async function person(request: Request): Promise<Person | null> {
    const headers = new Headers(request.headers);
    // A program that sends a token is judged on the token alone, never on a cookie that came along.
    if (headers.get("authorization")) headers.delete("cookie");
    return (await auth.api.getSession({ headers }))?.user ?? null;
  }

  async function route(request: Request, url: URL): Promise<{ name: string; response: Response }> {
    const { method } = request;
    const path = url.pathname;
    const named = (name: string, response: Response) => ({ name, response });

    // The server lets a picture through, so every other body is held to the small limit here.
    if (request.body && path !== "/v1/uploads" && path !== "/v1/me/avatar") {
      const bytes = await readUpTo(request, MAX_BODY_BYTES);
      if (!bytes) return named("too_large", error("That request is too large.", 413));
      request = new Request(request.url, { method, headers: request.headers, body: bytes });
    }

    if (path === "/health") return named("health", json({ ok: true }));
    if (path === "/.well-known/oauth-authorization-server/api/auth") return named("oauth_metadata", await oauthMetadata(request));
    if (path === "/.well-known/openid-configuration/api/auth") return named("openid_metadata", await openidMetadata(request));
    if (path.startsWith("/api/auth/")) return named("auth", await auth.handler(request));
    if (hqAuth && path.startsWith("/api/hq-auth/")) return named("hq_auth", await hqAuth(request));

    if (path === "/v1/admin/stats" && method === "GET") {
      const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      if (!config.adminKey || !sameKey(given, config.adminKey)) return named("admin", error("Not allowed.", 401));
      return named("admin", json(observed.snapshot()));
    }
    if (!path.startsWith("/v1/")) return named("unknown", error("Not found.", 404));

    // Every other /v1 route needs a signed-in person.
    const me = await person(request);
    if (!me) return named("signed_out", error("Sign in first.", 401));

    if (method !== "GET") {
      // Browsers send cookies on their own, so a cookie-signed write must come from our own site.
      if (!request.headers.get("authorization") && request.headers.get("origin") !== config.webOrigin) return named("cross_site", error("Not allowed.", 403));
      if ((await kv.increment(`writes:${me.id}`, 60)) > WRITES_PER_MINUTE) return named("rate_limited", error("Too many changes. Wait a minute.", 429));
    }
    const body = async <T>(schema: z.ZodType<T>) => schema.safeParse(await request.json().catch(() => null));
    const invalid = (problem: z.ZodError) => json({ error: "Check the fields.", errors: z.flattenError(problem).fieldErrors }, 400);

    // The picture is read from the table, not the session: a session keeps the person as they were when it was made.
    if (path === "/v1/me" && method === "GET") {
      const [row] = await db.select({ image: userTable.image }).from(userTable).where(eq(userTable.id, me.id)).limit(1);
      return named("me", json({ user: { id: me.id, name: me.name, email: me.email, image: row?.image ?? null } }));
    }

    if (path === "/v1/connections" && method === "GET") return named("connection.list", json({ connections: await connections.list(db, me.id) }));
    if (path === "/v1/connections/remove" && method === "POST") {
      const parsed = await body(z.object({ client_id: z.string().min(1).max(500) }));
      if (!parsed.success) return named("connection.remove", invalid(parsed.error));
      await connections.remove(db, me.id, parsed.data.client_id);
      return named("connection.remove", json({ ok: true }));
    }

    if (path === "/v1/booking/page") {
      if (method === "GET") return named("page.read", json({ page: await bookings.getPage(db, me.id) }));
      if (method === "PUT") {
        const parsed = await body(pageSchema);
        if (!parsed.success) return named("page.save", invalid(parsed.error));
        return named("page.save", reply(await bookings.savePage(db, me.id, parsed.data), (page) => ({ page })));
      }
    }

    const hostPath = /^\/v1\/booking\/pages\/([a-z0-9-]{1,40})(\/slots|\/bookings)?$/.exec(path);
    if (hostPath) {
      const handle = hostPath[1]!;
      const rest = hostPath[2];
      if (!rest && method === "GET") {
        const host = await bookings.host(db, handle);
        return named("host.read", host ? json({ host }) : error("This booking page is not open.", 404));
      }
      if (rest === "/slots" && method === "GET") {
        const from = new Date(url.searchParams.get("from") ?? Date.now());
        const minutes = Number(url.searchParams.get("minutes"));
        const days = Number(url.searchParams.get("days") ?? 7);
        if (Number.isNaN(from.getTime()) || !Number.isInteger(minutes) || !Number.isInteger(days)) return named("host.slots", error("Check minutes, from and days.", 400));
        return named("host.slots", reply(await bookings.slots(db, handle, minutes, from, days), (value) => value));
      }
      if (rest === "/bookings" && method === "POST") {
        const parsed = await body(bookSchema);
        if (!parsed.success) return named("booking.create", invalid(parsed.error));
        return named("booking.create", reply(await bookings.book(db, me, handle, parsed.data), (created) => ({ booking: created }), 201));
      }
    }

    if (path === "/v1/bookings" && method === "GET") return named("booking.list", json({ bookings: await bookings.listBookings(db, me.id) }));
    const cancelPath = /^\/v1\/bookings\/([^/]+)\/cancel$/.exec(path);
    if (cancelPath && method === "POST") {
      if (!z.uuid().safeParse(cancelPath[1]).success) return named("booking.cancel", error("Booking not found.", 404));
      return named("booking.cancel", reply(await bookings.cancel(db, me.id, cancelPath[1]!), (value) => value));
    }

    // The picture itself is the body. It goes through the API, so no bucket has to allow browsers in.
    if (path === "/v1/uploads" && method === "POST") {
      if (!storage) return named("upload.create", error("File uploads are not set up.", 503));
      const bytes = await readUpTo(request, MAX_UPLOAD_BYTES);
      if (!bytes) return named("upload.create", error("That picture is too large.", 413));
      const type = imageType(bytes);
      if (!type) return named("upload.create", error("Send a JPEG, PNG, WebP or GIF picture.", 400));
      const key = newKey(me.id, type);
      try {
        await storage.put(key, bytes, type);
      } catch {
        return named("upload.create", error("The upload failed. Try again.", 502));
      }
      return named("upload.create", json({ key }, 201));
    }

    // A profile picture: stored in the bucket, and its address is kept as the person's `image`, so every screen shows it.
    if (path === "/v1/me/avatar" && method === "POST") {
      if (!storage) return named("avatar.set", error("File uploads are not set up.", 503));
      const bytes = await readUpTo(request, MAX_UPLOAD_BYTES);
      if (!bytes) return named("avatar.set", error("That picture is too large.", 413));
      const type = imageType(bytes);
      if (!type) return named("avatar.set", error("Send a JPEG, PNG, WebP or GIF picture.", 400));
      const key = newAvatarKey(me.id, type);
      try {
        await storage.put(key, bytes, type);
      } catch {
        return named("avatar.set", error("The upload failed. Try again.", 502));
      }
      const image = avatarPath(key);
      await db.update(userTable).set({ image, updatedAt: new Date() }).where(eq(userTable.id, me.id));
      return named("avatar.set", json({ image }, 201));
    }
    if (path === "/v1/me/avatar" && method === "DELETE") {
      await db.update(userTable).set({ image: null, updatedAt: new Date() }).where(eq(userTable.id, me.id));
      return named("avatar.remove", json({ ok: true }));
    }
    const avatarRead = /^\/v1\/avatars\/([0-9a-f-]{36})\/([0-9a-f-]{36}\.(?:jpeg|png|webp|gif))$/.exec(path);
    if (avatarRead && method === "GET") {
      if (!storage) return named("avatar.read", error("Not found.", 404));
      try {
        const object = await storage.getObject(`avatar/${avatarRead[1]}/${avatarRead[2]}`);
        if (!object.body || !UPLOAD_TYPES.some((type) => type === object.contentType)) return named("avatar.read", error("Not found.", 404));
        return named("avatar.read", new Response(object.body, {
          headers: { ...Object.fromEntries(new Headers(HEADERS)), "content-type": object.contentType!, "cache-control": "private, max-age=86400, immutable" },
        }));
      } catch {
        return named("avatar.read", error("Not found.", 404));
      }
    }

    const attachmentPath = "/v1/attachments/";
    if (path.startsWith(attachmentPath) && method === "GET") {
      const key = path.slice(attachmentPath.length).split("/").map(decodeURIComponent).join("/");
      // The uploader's own files, and what was sent to the shared Fellow of the person's team; never anything else in the bucket.
      if (!storage || key.includes("..") || !(key.startsWith(`chat/${me.id}/`) || await sentToMyTeam(db, me.id, key))) return named("attachment.read", error("Not found.", 404));
      try {
        const object = await storage.getObject(key);
        if (!object.body || !UPLOAD_TYPES.some((type) => type === object.contentType)) {
          return named("attachment.read", error("Not found.", 404));
        }
        return named("attachment.read", new Response(object.body, {
          headers: { ...Object.fromEntries(new Headers(HEADERS)), "content-type": object.contentType!, "cache-control": "private, max-age=86400" },
        }));
      } catch {
        return named("attachment.read", error("Not found.", 404));
      }
    }
    return named("unknown", error("Not found.", 404));
  }

  /** CORS for the desktop app only. It signs in with tokens, so cookies are never allowed across origins. */
  function cors(request: Request, response: Response) {
    const origin = request.headers.get("origin");
    if (!origin || !config.appOrigins.includes(origin)) return;
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-headers", "authorization, content-type");
    response.headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE");
    response.headers.set("vary", "origin");
  }

  return async function handle(request: Request): Promise<Response> {
    const started = performance.now();
    const id = crypto.randomUUID();
    const url = new URL(request.url);
    let name = "error";
    let response: Response;
    try {
      if (request.method === "OPTIONS") {
        name = "preflight";
        response = new Response(null, { status: 204 });
      } else ({ name, response } = await route(request, url));
    } catch (problem) {
      // The first line only: database errors can carry the values of a query further down.
      log(JSON.stringify({ level: "error", request_id: id, path: url.pathname, message: problem instanceof Error ? problem.name : "unknown" }));
      response = error("Something went wrong.", 500);
    }
    // Copy: Better Auth's responses can have frozen headers.
    response = new Response(response.body, response);
    response.headers.set("x-request-id", id);
    cors(request, response);
    const ms = Math.round(performance.now() - started);
    observed.record(name, response.status, ms);
    if (name !== "health") log(JSON.stringify({ request_id: id, route: name, method: request.method, status: response.status, ms }));
    return response;
  };
}
