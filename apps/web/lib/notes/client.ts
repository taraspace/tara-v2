/** Notes is a core app (`crates/notes`): the screen runs its actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type NoteSummary = { id: string; title: string; preview: string; archived: boolean; updatedAt: string };
export type Note = { id: string; title: string; markdown: string; archived: boolean; updatedAt: string };

export const MAX_TITLE = 120;
export const MAX_BODY = 40_000;

export const notesClient = {
  list: async (query: string, archived: boolean) => ((await apps.run("notes", "list", { query, archived })).result as { notes: NoteSummary[] }).notes,
  read: async (noteId: string) => (await apps.run("notes", "read", { noteId })).result as Note,
  /** `key` makes a second try save nothing twice. */
  write: async (title: string, markdown: string, key: string) =>
    ((await apps.run("notes", "write", { title, markdown }, { key })).result as { noteId: string }).noteId,
  /** Pressing the button is the person's yes. */
  update: async (noteId: string, change: { title?: string; markdown?: string; archived?: boolean }) => {
    await apps.run("notes", "update", { noteId, ...change }, { yes: true });
  },
};

/** Tara's tools after which an open list of notes is out of date. */
export const changesNotes = (tool: string) => tool === "write_note" || tool === "update_note";

/** A title for text that has none: its first line without Markdown marks. */
export function titleFrom(text: string) {
  const line = text.split("\n").find((part) => part.trim()) ?? "";
  // Control characters are not allowed in a title.
  const clean = line.replace(/^[#>\-*\s]+/, "").replace(/\p{Cc}/gu, " ").trim();
  return Array.from(clean).slice(0, MAX_TITLE).join("") || "Untitled note";
}
