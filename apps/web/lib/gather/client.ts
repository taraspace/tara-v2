/** Gather is a core app (`crates/gather`): the screen runs its actions. */
import { authorization, browserFetch, failure, type Fetch } from "@/lib/core";
import { appsClient as apps } from "@/lib/orbit/apps-client";
import type { SocialSlot } from "@/lib/gather/week-grid";

export const MAX_PEOPLE = 4;
export const MAX_TOPIC = 200;
export const MAX_LANGUAGES = 6;

export type Queue =
  | { status: "idle" }
  | { status: "waiting"; since: string; topic: string; others: number; check: Check }
  | { status: "found"; partner: { name: string; topic: string }; reason: string; readyBy: string; ready: boolean }
  | { status: "go"; code: string };

/** How the last look for a match went. No names. */
export type Check = { looked: number; best: number | null; bar: number; barDropsIn: number | null; belowBar: number; noLanguage: number; avoided: number };

export type Profile = {
  optedIn: boolean; workingOn: string; canHelp: string; lookingFor: string; languages: string[]; timezone: string;
  availability: SocialSlot[]; perWeek: number; groupPreference: "pair" | "group" | "any";
};
export type Meeting = {
  meetingId: string; startsAt: string; minutes: number; reason: string; agenda: string; status: "proposed" | "confirmed" | "cancelled";
  respondBy: string; code: string | null; myResponse: "pending" | "accepted" | "declined"; meetAgain: boolean | null; canSayAgain: boolean;
  people: { name: string; intro: string; workingOn: string }[];
};
export type LiveMeeting = { meetingId: string; at: string; name: string; reason: string; meetAgain: boolean | null };
export type CirclePerson = { name: string; workingOn: string; canHelp: string; metTimes: number; lastMet: string };
export type DropIn = {
  openId: string; title: string; about: string; language: string; startsAt: string; endsAt: string; state: "upcoming" | "live" | "over";
  host: string; people: string[]; spotsLeft: number; isHost: boolean; joined: boolean; inCall: number | null; code: string | null;
};
export type Answer = "accept" | "decline" | "again" | "not_again";
/** What a call is for, when it is a Gather meeting. */
export type GatherRoom =
  | { kind: "open"; openId: string; title: string; isHost: boolean; endsAt: string; people: string[] }
  | { kind: "now" | "planned"; meetingId: string; title: string; endsAt: string; meetAgain: boolean | null; people: string[] };

/** How long a drop-in seat is held after leaving the call. */
export const HOLD_SECONDS = 120;

/** What one person needs to be in one call. The token is a key: never keep or show it. */
export type Pass = { url: string; token: string };

const CODE = /^[a-hj-km-np-z2-9]{3}-[a-hj-km-np-z2-9]{3}-[a-hj-km-np-z2-9]{3}$/;

/** The code in what was typed or pasted: the code itself or a call's link. Null when there is none. */
export function codeFrom(typed: string) {
  const last = typed.trim().toLowerCase().split(/[?#]/)[0].replace(/\/+$/, "").split("/").pop() ?? "";
  return CODE.test(last) ? last : null;
}

/** "English, Burmese" as the core takes it. */
export const languagesFrom = (typed: string) =>
  [...new Set(typed.split(/[,;]/).map((language) => language.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_LANGUAGES);

async function run<T>(action: string, args: Record<string, unknown>, options?: { yes?: boolean; key?: string }) {
  return (await apps.run("gather", action, args, options)).result as T;
}

/** The queue's check-in and the way into a call: plain routes, signed-in session only. */
export function gatherApi(fetcher: Fetch = browserFetch) {
  const send = async <T>(path: string, method: "GET" | "POST", signal?: AbortSignal) => {
    const response = await fetcher(path, { method, headers: await authorization(fetcher, signal), signal });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as T;
  };
  return {
    /** Asking is also how a waiting person keeps their place. */
    queue: (signal?: AbortSignal) => send<Queue>("/v1/gather/queue", "GET", signal),
    join: (code: string) => send<Pass>(`/v1/meet/${encodeURIComponent(code)}/join`, "POST"),
    room: (code: string) => send<GatherRoom | null>(`/v1/gather/room/${encodeURIComponent(code)}`, "GET"),
    /** Holds or gives up a drop-in seat; sent with `keepalive` so it survives the page closing. */
    seat: async (code: string, left: boolean) => {
      const headers = { ...(await authorization(fetcher)), "content-type": "application/json" };
      await fetcher(`/v1/gather/room/${encodeURIComponent(code)}`, { method: "POST", headers, body: JSON.stringify({ left }), keepalive: true });
    },
  };
}

/** Pressing a button is the person's yes. */
const yes = { yes: true };

export const gatherClient = {
  ...gatherApi(),
  /** `key` is kept until the call is known to exist, so a second try starts no second one. */
  start: (key: string) => run<{ code: string }>("start", {}, { key }),
  meet: (topic: string, languages: string[]) => run<Queue>("meet", { topic, languages }, yes),
  ready: () => run<Queue>("ready", {}, yes),
  leave: () => run<Queue>("leave", {}),
  profile: () => run<{ profile: Profile; openToMeet: number }>("profile", {}),
  saveProfile: (change: Partial<Profile>) => run<{ profile: Profile }>("save_profile", change, yes),
  meetings: () => run<{ meetings: Meeting[]; live: LiveMeeting[] }>("meetings", {}),
  answer: (meetingId: string, answer: Answer) => run<unknown>("answer", { meetingId, answer }, yes),
  circle: () => run<{ people: CirclePerson[] }>("circle", {}),
  dropIns: () => run<{ dropIns: DropIn[] }>("open", {}),
  host: (input: { title: string; about: string; language: string; startsAt: string }, key: string) =>
    run<{ openId: string; code: string }>("host", input, { yes: true, key }),
  changeDropIn: (openId: string, change: "join" | "leave" | "cancel") => run<{ joined: boolean; code?: string }>("open_change", { openId, change }, yes),
};
