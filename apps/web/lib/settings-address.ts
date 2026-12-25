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

export const openSettings = (section: string) => window.history.pushState(null, "", settingsAddress(window.location, section));
export const closeSettings = () => window.history.replaceState(null, "", settingsAddress(window.location, null));
