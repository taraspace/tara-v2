/**
 * The small bridge between Swarm and Orbit, when this app is shown inside Orbit's frame.
 *
 * Orbit is on another origin (taraspace.space; localhost:3000 in development), so the two windows can only talk
 * with `postMessage`. Nothing here carries a secret: the app keeps its own sign-in and database, and Orbit only
 * receives UI intents (put this text in the chat composer, open this https link). Messages from Orbit are checked
 * against the allowed origins in `components/orbit-bridge.tsx`.
 */

/** Marks every message this app sends to Orbit. */
export const ORBIT_SOURCE = "swarmgg";

/** True while the app is drawn inside Orbit's frame rather than as a top-level page. */
export function inOrbit(): boolean {
  return typeof window !== "undefined" && window.self !== window.top;
}

/** Sends one message to the Orbit window that frames this app. */
export function orbitPost(type: string, payload: Record<string, unknown> = {}): void {
  if (!inOrbit()) return;
  window.parent.postMessage({ source: ORBIT_SOURCE, type, ...payload }, "*");
}

/** Puts words into Tara's chat composer and shows the chat beside the app. */
export function orbitSay(text: string): void {
  const clean = text.trim().slice(0, 4000);
  if (clean) orbitPost("say", { text: clean });
}

/** Asks Orbit to open a link in a real browser tab (sign-in fallback, external links). */
export function orbitOpenExternal(url: string): void {
  orbitPost("openExternal", { url });
}
