import { createTaraTeams } from "@tara/sdk";

import { token } from "@/lib/core";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const teamsClient = createTaraTeams({ baseUrl: "", token });
