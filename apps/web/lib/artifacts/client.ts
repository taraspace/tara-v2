import { createTaraArtifacts, type Artifact, type ArtifactSummary } from "@tara/sdk";

import { authorization } from "@/lib/core";
import { warmRunnerScripts } from "@/lib/artifacts/runner";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const artifactsClient = createTaraArtifacts({ baseUrl: "", token: async () => (await authorization()).authorization.slice("Bearer ".length) });

/** The tools that leave an artifact different (`crates/artifacts/src/tools.rs`). */
export const changesArtifacts = (tool: string) =>
  tool === "create_artifact" || tool === "create_artifact_file" || tool === "edit_artifact" || tool === "delete_artifact_file";

/**
 * The newest copy of each artifact read on this visit, so opening one again shows it at once while a fresh
 * read runs. Pointing at a row reads it ahead. Only ever a copy: the screen always reads again on open.
 */
const newest = new Map<string, Artifact>();
const reading = new Map<string, Promise<Artifact>>();

export const cachedArtifact = (id: string) => newest.get(id);

export function readArtifact(id: string): Promise<Artifact> {
  // While the artifact's files travel, its runner scripts can be warming in the browser cache.
  warmRunnerScripts();
  const now = reading.get(id);
  if (now) return now;
  const read = artifactsClient.read(id).then((artifact) => {
    // Not when it was deleted while this read was on its way.
    if (reading.get(id) === read) newest.set(id, artifact);
    return artifact;
  }).finally(() => { if (reading.get(id) === read) reading.delete(id); });
  reading.set(id, read);
  return read;
}

export function prefetchArtifact(id: string) {
  if (!newest.has(id)) readArtifact(id).catch(() => {});
}

/** One was deleted: no copy of it stays, so it cannot flash up again. */
export function forgetArtifact(id: string) {
  newest.delete(id);
  reading.delete(id);
  for (const [archived, artifacts] of listed) listed.set(archived, artifacts.filter((artifact) => artifact.id !== id));
}

/** Lists by archived or not, for the same reason. */
export const listed = new Map<boolean, ArtifactSummary[]>();

/** Another person (or nobody) is signed in: nothing of the last one's may show. */
export function forgetArtifacts() {
  newest.clear();
  reading.clear();
  listed.clear();
}
