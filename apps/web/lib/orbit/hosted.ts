/**
 * Hosted Orbit apps: whole stacks with their own origin, their own sign-in and their own database, shown in a
 * sandboxed frame inside Orbit. The frame's origin is never Tara's: that difference is what keeps the app's code
 * away from Tara's cookies, storage and API. See `docs/hosted-apps.md`.
 */
import type { AppId } from "@/lib/orbit/apps";

export type HostedAppId = "inswarmgen";

export type HostedApp = {
  /** The app's own origin, without a trailing slash. */
  origin: string;
  /** What the Orbit header calls it when the app itself has not said. */
  name: string;
};

/**
 * Where Swarm lives: its own deployment, `https://swarmgg.vercel.app`. Its cookies and database are its own; the
 * origin is separate from Tara's. To run the app locally instead (`bun run dev:swarm`, port 3001), set
 * `NEXT_PUBLIC_SWARM_ORIGIN=http://localhost:3001` in `apps/web/.env.local`.
 */
const SWARM_ORIGIN = (process.env.NEXT_PUBLIC_SWARM_ORIGIN ?? "https://swarmgg.vercel.app").replace(/\/+$/, "");

export const HOSTED_APPS: Record<HostedAppId, HostedApp> = {
  inswarmgen: { origin: SWARM_ORIGIN, name: "Swarm" },
};

export const isHostedApp = (id: AppId): id is HostedAppId => Object.hasOwn(HOSTED_APPS, id);

/** The address the frame opens: the app's own origin, the path inside it, and `embed=orbit` so it can adapt. */
export function hostedFrameSrc(id: HostedAppId, path = ""): string {
  const clean = path.replace(/^\/+/, "");
  const url = new URL(clean ? `/${clean}` : "/", HOSTED_APPS[id].origin);
  url.searchParams.set("embed", "orbit");
  return url.toString();
}

/** A message the hosted app may send to Orbit. Anything else is dropped. */
export type HostedMessage =
  | { source: "swarmgg"; type: "ready"; title?: unknown }
  | { source: "swarmgg"; type: "say"; text?: unknown }
  | { source: "swarmgg"; type: "openExternal"; url?: unknown }
  | { source: "swarmgg"; type: "link-request" };

/** A command Orbit sends into the hosted app. */
export type OrbitCommand =
  | { type: "orbit:init"; app: HostedAppId; theme: "dark" | "light" }
  | { type: "orbit:navigate"; path: string }
  | { type: "orbit:link"; code?: string; error?: string };

/** What actually crosses the window boundary: the command plus who sent it. */
export type OrbitMessage = OrbitCommand & { source: "tara-orbit" };

/** Only https links open, or http on this computer while developing. */
export function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    return url.protocol === "https:" || local ? url.toString() : null;
  } catch {
    return null;
  }
}
