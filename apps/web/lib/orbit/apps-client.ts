import { createTaraApps } from "@tara/sdk";

import { token } from "@/lib/core";

/** Any core app's actions, for screens that run them directly. */
export const appsClient = createTaraApps({
  baseUrl: "",
  token,
});
