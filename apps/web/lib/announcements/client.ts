/** Announcements are posted from HQ and kept by the core (`crates/platform`); every signed-in member reads them. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type Announcement = { id: string; kind: "news" | "release" | "maintenance"; title: string; body: string; created: string; expires: string | null };

/** The ones showing now, newest first. Signed out, or the core unreachable: none. */
export async function currentAnnouncements(): Promise<Announcement[]> {
  try {
    const list = (await apps.run("announcements", "list", {})).result as Announcement[];
    const now = Date.now();
    // Members get only current ones; admins get ended ones too, so those are dropped here.
    return list.filter((item) => !item.expires || !(ends(item.expires) <= now));
  } catch {
    return [];
  }
}

/** Postgres text (`2026-12-13 14:00:00.1+00`) as milliseconds; NaN when unreadable. */
export const ends = (stamp: string) => Date.parse(stamp.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));

const KEY = "tara.announcements.closed";

/** Closed in this browser, by id. */
export function closedAnnouncements(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function closeAnnouncement(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...closedAnnouncements(), id].slice(-50)));
  } catch {
    // Private mode: it shows again next time.
  }
}
