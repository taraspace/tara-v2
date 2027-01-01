/** Yangon's buses and the Burmese library: the core's `myanmar` app (`crates/myanmar`), the same actions Tara uses. */
import { appsClient } from "@/lib/orbit/apps-client";

export type Stop = { id: string; name: string; sounds_like: string };
export type Place = Stop & { township: string | null; buses: string[]; away_m?: number; card_shops?: { name: string; away_m: number }[] };
/** Where a journey starts or ends: a place, a landmark or a point, which have a name only. */
export type End = { name: string; id?: string; sounds_like?: string; township?: string | null; guessed_from?: string };
export type Ride = {
  bus: string;
  or_bus?: string[];
  towards: Stop;
  takes_card: boolean;
  walk_to_stop_m: number;
  get_on: Stop;
  get_off: Stop;
  stops: number;
  km: number;
  check?: string;
  way?: Stop[];
};
export type Option = { changes: number; stops: number; rides: Ride[]; walk_at_end_m: number };
export type About = { source: string; updated?: string; note: string };
type Side<T> = { from?: T; to?: T };
export type Journey = { from?: End; to?: End; options?: Option[]; note?: string; choose?: Side<Place[]>; not_found?: Side<{ closest: Place[] }>; about: About };
export type Stops = { stops: Place[]; more: boolean; closest?: Place[]; about: About };
export type Way = { bus: string; back: boolean; from: Stop | null; to: Stop | null; stops: number };
export type Line = { bus: string; back: boolean; takes_card: boolean; km: number; stops: (Stop & { township: string | null; check?: string })[]; ways: Way[]; note?: string; about: About };
export type Entry = { id: string; title: string; text?: string };
export type Entries = { total: number; more: boolean; entries: Entry[]; about: About };
export type Reading = { id: string; title: string; text: string; by: string | null; part: number; parts: number; about: About };

export const TOPICS = [["proverbs", "Proverbs"], ["recipes", "Recipes"], ["farming", "Farming"], ["months", "Months and festivals"], ["prayers", "Prayers"], ["holidays", "Public holidays"]] as const;
export type Topic = (typeof TOPICS)[number][0];

export const run = async <T>(action: string, args: Record<string, unknown>) => (await appsClient.run("myanmar", action, args)).result as T;

/** "36", "36 or 37", "36, 37 or 104". */
export function buses(ride: Pick<Ride, "bus" | "or_bus">): string {
  const all = [ride.bus, ...(ride.or_bus ?? [])];
  return all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} or ${all.at(-1)}`;
}

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/** A journey in one line. */
export function summary({ changes, stops, rides }: Option): string {
  const km = rides.reduce((sum, ride) => sum + ride.km, 0);
  return [changes ? count(changes, "change") : "No change", count(stops, "stop"), `about ${km < 10 ? km.toFixed(1) : Math.round(km)} km`].join(" · ");
}

/** "2026-11-20" as "20 Nov 2026"; what is not a date is not shown. */
export function day(date: string | undefined): string | null {
  const at = new Date(`${date ?? ""}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? null : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Today's and later holidays, or all of them when the year is over. `today` is a date such as 2027-01-01. */
export const coming = (entries: Entry[], today: string): Entry[] => {
  const later = entries.filter((entry) => entry.id >= today);
  return later.length ? later : entries;
};
