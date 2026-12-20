import { createTaraApi, createTaraApps, createTaraArtifacts, createTaraChat } from "@tara/sdk";

import { send } from "./native";

declare const __TARA_URL__: string;

/** Tara's address, fixed when the app is built. The website's own address answers for the core and sign-in alike. */
export const baseUrl = __TARA_URL__;

let session: string | null = null;
export const setSession = (value: string | null) => {
  session = value;
  core = null;
};

export const api = createTaraApi({ baseUrl, token: () => session, fetch: send });

// The core takes a short token (ten minutes) bought with the sign-in; one is kept for four.
let core: { value: string; until: number } | null = null;
async function coreToken() {
  if (core && core.until > Date.now()) return core.value;
  const value = await api.coreToken();
  core = { value, until: Date.now() + 4 * 60_000 };
  return value;
}

export const chat = createTaraChat({ baseUrl, token: coreToken, fetch: send });
export const apps = createTaraApps({ baseUrl, token: coreToken, fetch: send });
export const artifacts = createTaraArtifacts({ baseUrl, token: coreToken, fetch: send });

export const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));
