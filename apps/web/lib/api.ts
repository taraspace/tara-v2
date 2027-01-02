import { createTaraApi } from "@tara/sdk";

/** The website calls its own address; `next.config.ts` passes it on to the API with the sign-in cookie. */
export const api = createTaraApi({ baseUrl: "" });

/** Why it failed, in words to show; `fallback` when the problem has none of its own. */
export const errorText = (problem: unknown, fallback = "Something went wrong.") => (problem instanceof Error ? problem.message : fallback);
