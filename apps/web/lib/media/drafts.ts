import type { SpaceFile } from "@tara/sdk";

import { EMPTY, type Project } from "@/lib/media/project";

/** What is being made, kept in this browser: one for each file edited, and one for the new video of a Space. Once it is
 * saved as a file it is put aside as the last one, so the next new video begins empty and nothing is lost. */

const keyOf = (space: string, file?: string) => `tara-draft:${space}:${file ?? "new"}`;
const lastOf = (space: string, file?: string) => `tara-edited:${space}:${file ?? "new"}`;
/** Drafts were kept here before 2026-12-28, saved or not. They are offered, not opened. */
const oldOf = (space: string, file?: string) => `tara-edit:${space}:${file ?? "new"}`;

function read(key: string, files: readonly Pick<SpaceFile, "id">[]): Project | null {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "null") as Project | null;
    if (!kept) return null;
    const used = [...kept.scenes, ...kept.sounds, ...kept.layers.filter((one) => one.kind === "picture")].map((one) => one.file);
    return used.length && used.every((id) => files.some((file) => file.id === id)) ? { ...EMPTY, ...kept } : null;
  } catch { return null; }
}

/** What was being made here before and never saved, if every file of it is still in the Space. */
export const draftOf = (space: string, file: string | undefined, files: readonly Pick<SpaceFile, "id">[]) => read(keyOf(space, file), files);
/** The one saved last, to go on with. */
export const lastSaved = (space: string, file: string | undefined, files: readonly Pick<SpaceFile, "id">[]) => read(lastOf(space, file), files) ?? read(oldOf(space, file), files);

export function keepDraft(space: string, file: string | undefined, project: Project) {
  try { localStorage.setItem(keyOf(space, file), JSON.stringify(project)); } catch { /* full or not allowed: the edit goes on without a draft */ }
}
export function forgetDraft(space: string, file: string | undefined) {
  try { localStorage.removeItem(keyOf(space, file)); } catch { /* nothing kept */ }
}
/** It is a file now: no longer the draft, but the last one. The draft goes only once the other is kept. */
export function draftSaved(space: string, file: string | undefined, project: Project) {
  try {
    localStorage.setItem(lastOf(space, file), JSON.stringify(project));
    localStorage.removeItem(keyOf(space, file));
    localStorage.removeItem(oldOf(space, file));
  } catch { /* the draft stays */ }
}
