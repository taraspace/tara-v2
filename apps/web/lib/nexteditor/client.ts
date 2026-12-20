import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** NextEditor's course catalog is a core app (`crates/nexteditor`), read-only: the screen runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type Course = {
  kind: "course" | "lesson";
  course?: { slug: string; title: string; url: string };
  position?: number;
  slug: string;
  title: string;
  description: string;
  author: string;
  thumbnail: string | null;
  url: string;
  lessonCount?: number;
  duration?: string;
  tags?: string[];
  playerUrl?: string | null;
};
export type Found = { query?: string; playlists?: Course[]; lessons?: Course[]; items?: Course[]; nextPage: number | null };
export type Playlist = Course & { lessons: Course[] };

const run = async <T>(action: string, input: Record<string, unknown> = {}) => (await apps.run("nexteditor", action, input)).result as T;

export const nexteditorClient = {
  search: (query: string) => run<Found>("search", { query }),
  browse: (page = 0) => run<Found>("browse", { page }),
  playlist: (slug: string) => run<Playlist>("playlist", { slug }),
};
