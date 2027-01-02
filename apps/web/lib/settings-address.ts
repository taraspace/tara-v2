/**
 * The settings window is open while the address carries `?settings=<section>`. The address is changed here, in the
 * browser: a router link or push asks the server for the page again first, and the window would wait for that.
 * The state is null on purpose, as Next.js passes the change on to `useSearchParams` only then.
 */
type Place = Pick<Location, "pathname" | "search" | "hash">;

/** The same page with settings open at `section`, or closed. Everything else in the address stays. */
export function settingsAddress(at: Place, section: string | null): string {
  const params = new URLSearchParams(at.search);
  if (section) params.set("settings", section);
  else params.delete("settings");
  const query = params.toString();
  return `${at.pathname}${query ? `?${query}` : ""}${at.hash}`;
}

const watching = new Set<() => void>();
const tell = () => watching.forEach((look) => look());

export function openSettings(section: string) {
  window.history.pushState(null, "", settingsAddress(window.location, section));
  tell();
}

export function closeSettings() {
  window.history.replaceState(null, "", settingsAddress(window.location, null));
  tell();
}

/** For `useSyncExternalStore`: Next.js passes an address on only after drawing the whole page again, so the window does not wait for it. */
export function watchSettings(look: () => void): () => void {
  watching.add(look);
  window.addEventListener("popstate", look);
  return () => {
    watching.delete(look);
    window.removeEventListener("popstate", look);
  };
}

export const settingsNow = () => new URLSearchParams(window.location.search).get("settings");
