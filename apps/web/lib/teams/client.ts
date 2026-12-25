import { createTaraTeams } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const teamsClient = createTaraTeams({ baseUrl: "", token: async () => (await authorization()).authorization.slice("Bearer ".length) });
