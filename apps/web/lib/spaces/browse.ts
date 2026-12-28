import type { SpaceFile } from "@tara/sdk";

/** How a Space's files are found and ordered on the screen. Nothing here changes a file. */
export type FileKind = "picture" | "video" | "sound" | "document" | "model" | "other";
export type FileSort = "newest" | "oldest" | "name" | "size";
export type FileLook = "grid" | "list";

export const KINDS: readonly (readonly [FileKind, string])[] = [["picture", "Pictures"], ["document", "Documents"], ["video", "Videos"], ["sound", "Sound"], ["model", "3D"], ["other", "Other"]];
export const SORTS: readonly (readonly [FileSort, string])[] = [["newest", "Newest"], ["oldest", "Oldest"], ["name", "Name"], ["size", "Largest"]];

/** The core keeps a 3D model as "any other file", so its name says it. */
export function kindOf({ type, name }: Pick<SpaceFile, "type" | "name">): FileKind {
  if (type.startsWith("image/")) return "picture";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "sound";
  if (type !== "application/octet-stream") return "document";
  return /\.glb$/i.test(name) ? "model" : "other";
}

/** The kinds there are, in a fixed order, so a filter that finds nothing is not offered. */
export const kindsIn = (files: readonly SpaceFile[]) => {
  const there = new Set(files.map(kindOf));
  return KINDS.filter(([kind]) => there.has(kind));
};

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every word asked for must be in the name, in any order. */
export function arrange(files: readonly SpaceFile[], { words, kind, sort }: { words: string; kind: FileKind | null; sort: FileSort }): SpaceFile[] {
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const found = files.filter((file) => (!kind || kindOf(file) === kind) && asked.every((word) => file.name.toLowerCase().includes(word)));
  if (sort === "name") return found.sort((a, b) => byName.compare(a.name, b.name));
  if (sort === "size") return found.sort((a, b) => b.size - a.size);
  return found.sort((a, b) => (sort === "oldest" ? 1 : -1) * (Date.parse(a.created_at) - Date.parse(b.created_at)));
}

/** "14:05" today, "12 Dec" this year, "12 Dec 2025" before. */
export function when(at: string, now = new Date()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
