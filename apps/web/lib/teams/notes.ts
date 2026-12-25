import type { TeamNote } from "@tara/sdk";

import type { NoteDraft } from "@/stores/team-store";

/** What the note holds now, when it moved on since the writing began; null while the draft is still on top of it. */
export function theirs(draft: Pick<NoteDraft, "base">, ...seen: (TeamNote | null | undefined)[]): TeamNote | null {
  const latest = newest(...seen);
  return latest && draft.base > 0 && latest.version > draft.base ? latest : null;
}

/** An older answer landing late never wins over a newer one. */
export function newest(...seen: (TeamNote | null | undefined)[]): TeamNote | null {
  return seen.reduce<TeamNote | null>((best, note) => (note && (!best || note.version > best.version) ? note : best), null);
}

export const changedBy = (note: { by: { name: string } | null; byTara: boolean }) =>
  `${note.by?.name ?? "Someone who left"}${note.byTara ? " with Tara" : ""}`;
