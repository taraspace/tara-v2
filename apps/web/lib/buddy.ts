/** The buddy that brings what needs the person: words, and where the stars of a drawing go. No screen in here. */
import type { BuddyLook, BuddyNeed } from "@tara/sdk";

import type { Appearance } from "@/lib/appearance";
import { BUDDIES, type BuddyKind } from "@/lib/one-look";

/** What it can bring, by source (`SOURCES` in `crates/buddy`), as Settings lists them. */
export const BUDDY_SOURCES = [{ id: "messages", label: "Messages from people" }, { id: "chat", label: "Questions from Tara and your Fellows, and what ended in the background" }, { id: "fellows", label: "What your Fellows finished, or could not" }] as const;

/** As many as `STARS_IN_A_DRAWING` in the core. */
export const STARS = 7;
type Places = readonly (readonly [number, number])[];
const EVERYONE: Places = [[7, 31], [10, 17], [18, 8], [30, 8], [38, 17], [41, 31], [24, 23]];
const WHALE: Places = [[2, 25], [20, 8], [40, 20], [48, 10], [39, 34], [9.5, 12], [32.2, 14]];
/** In the 48 wide box a buddy is drawn in. */
export const starPlaces = (kind: BuddyKind): Places => (kind === "whale" ? WHALE : EVERYONE);

/** The line beside the buddy: who, never what they wrote. */
export function buddyLine({ kind, from }: BuddyNeed): string {
  if (kind === "request") return "Someone new says hi";
  if (kind === "question") return `${from} has a question`;
  if (kind === "approval") return `${from} needs your yes`;
  if (kind === "update") return `${from} finished something`;
  if (kind === "trouble") return `${from} needs a look`;
  return `${from} wrote to you`;
}

/** Words typed for one conversation or question are kept for it alone, so they can go nowhere else. */
export const draftKey = ({ source, item, place, kind }: BuddyNeed) => (source === "messages" || kind === "update" ? `${source}:${place}` : `${source}:${item}`);

/** Newer messages in one conversation, or newer updates of one Fellow, make a new item; to the person it is still the same thing. */
export const sameNeed = (a: BuddyNeed | null, b: BuddyNeed | null) => !!a && !!b && draftKey(a) === draftKey(b) && a.kind === b.kind;

const chosen = ({ buddy, buddyName, buddyThrows }: Appearance) => ({ choice: buddy, name: buddyName, throws: buddyThrows });
export const lookOf = (appearance: Appearance, quiet: string[]): BuddyLook => ({ ...chosen(appearance), quiet });
export const sameChoice = (appearance: Appearance, look: BuddyLook) => {
  const mine = chosen(appearance);
  return mine.choice === look.choice && mine.name === look.name && mine.throws === look.throws;
};
/** What the account says, put into this browser's appearance. A buddy this version does not know leaves it as it is. */
export function withLook(appearance: Appearance, look: BuddyLook): Appearance {
  if (!(["look", "off", ...BUDDIES] as string[]).includes(look.choice)) return appearance;
  return { ...appearance, buddy: look.choice as Appearance["buddy"], buddyName: look.name, buddyThrows: look.throws as Appearance["buddyThrows"] };
}
