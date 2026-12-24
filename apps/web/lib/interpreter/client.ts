import { createTaraApps, TaraError } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The interpreter is a core app (`crates/interpreter`): the screen runs its actions and sends sound to its own route. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

/** English with an Indian language, heard and translated by Sarvam. */
const INDIAN = [["hi", "Hindi"], ["bn", "Bengali"], ["ta", "Tamil"], ["te", "Telugu"], ["mr", "Marathi"], ["gu", "Gujarati"], ["kn", "Kannada"], ["ml", "Malayalam"], ["pa", "Punjabi"], ["od", "Odia"]] as const;
export type Indian = (typeof INDIAN)[number][0];
export type Pair = "th-en" | "th-my" | "en-my" | "my" | `en-${Indian}`;
export const PAIRS: [Pair, string][] = [["th-en", "Thai ⇄ English"], ["th-my", "Thai ⇄ Burmese"], ["en-my", "English ⇄ Burmese"], ["my", "Burmese only"],
  ...INDIAN.map(([code, name]): [Pair, string] => [`en-${code}`, `English ⇄ ${name}`])];
export type Turn = { speaker: string; transcript: string; translation: string; start?: number | null; end?: number | null };
export type Piece = { id: string; source: "audio" | "text"; language: "th" | "en" | "my" | Indian | "none"; transcript: string; translation: string; turns: Turn[]; createdAt: string };
export type ProjectSummary = { id: string; title: string; pair: Pair; archived: boolean; pieces: number; updatedAt: string };
export type Project = Omit<ProjectSummary, "pieces"> & { pieces: Piece[] };

/** Sound larger than this is refused by the core. */
export const MAX_SOUND = 3 * 1024 * 1024;

const run = async <T,>(action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
  (await apps.run("interpreter", action, args, options)).result as T;

export const interpreterClient = {
  projects: async (archived = false) => (await run<{ projects: ProjectSummary[] }>("projects", { archived })).projects,
  project: (projectId: string) => run<Project>("project", { projectId }),
  /** `key` makes a second try make no second project. */
  create: async (title: string, pair: Pair, key: string) => (await run<{ projectId: string }>("create", { title, pair }, { key })).projectId,
  /** Pressing the button is the person's yes. */
  change: (projectId: string, change: { title?: string; archived?: boolean }) => run("change", { projectId, ...change }, { yes: true }),
  /** Pressing the button is the person's yes for each of these. */
  correct: (pieceId: string, words: { transcript?: string; translation?: string }) => run("correct_piece", { pieceId, ...words }, { yes: true }),
  remove: (pieceId: string) => run("remove_piece", { pieceId }, { yes: true }),
  undo: (pieceId: string) => run("undo_piece", { pieceId }, { yes: true }),
  /** Names a project still called Untitled; a title the person wrote stays. */
  name: (projectId: string) => run<{ title: string; renamed: boolean }>("name_project", { projectId }),
  /** `key` makes a second try keep one piece. */
  text: (projectId: string, text: string, key: string) => run("translate_text", { projectId, text }, { key }),
  /** Sends one WAV; the core has a model hear it on the member's credit. */
  sound: async (projectId: string, wav: Blob, key: string) => {
    const { authorization: header } = await authorization();
    const response = await fetch(`/v1/interpreter/projects/${encodeURIComponent(projectId)}/sound?once=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { authorization: header, "content-type": "audio/wav" },
      body: wav,
    });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Upload failed (${response.status})`);
    }
  },
};

/** 16 kHz mono 16-bit WAV from recorded samples. */
export function wav(samples: Float32Array[], rate: number): Blob {
  const length = samples.reduce((sum, part) => sum + part.length, 0);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (at: number, value: string) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, length * 2, true);
  let at = 44;
  for (const part of samples) for (const sample of part) {
    view.setInt16(at, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
    at += 2;
  }
  return new Blob([view], { type: "audio/wav" });
}
