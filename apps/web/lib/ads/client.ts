import { createTaraApps, TaraError } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Tara Ads is a core app (`crates/ads`): campaigns are actions, payment details and ad serving have their own routes. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type AdModel = "cpc" | "cpm" | "cpa";
export type Campaign = {
  id: string; name: string; title: string; body: string; url: string; model: AdModel;
  bid: number; budget: number; spent: number; remaining: number; refunded: number;
  impressions: number; clicks: number; actions: number; ctrBps: number; status: string; created: string;
};
export type Payout = { id: string; amount: number; status: string; reference: string; note: string; created: string };
export type Creator = {
  profile: "none" | "pending" | "approved" | "rejected"; note?: string; placement: string; method?: string; holder?: string; detailsEnd?: string;
  earned: number; available: number; held: number; paid: number; minPayout: number; creatorBps: number; payouts: Payout[];
};
export type ShownAd = { label: string; id: string; title: string; body: string; host: string; click: string };
export type NewCampaign = { name: string; title: string; body: string; url: string; model: AdModel; bid: number; budget: number };

const run = async <T,>(action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
  (await apps.run("ads", action, args, options)).result as T;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { authorization: header } = await authorization();
  const response = await fetch(path, { method, headers: { authorization: header, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = (await response.json().catch(() => null)) as (T & { error?: string | { message?: string } }) | null;
  if (!response.ok) {
    const message = typeof data?.error === "string" ? data.error : data?.error?.message;
    throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
  }
  return data as T;
}

export const adsClient = {
  campaigns: async () => (await run<{ campaigns: Campaign[] }>("campaigns", {})).campaigns,
  /** Pressing the button is the person's yes; the budget is charged now and the unspent part comes back on end. */
  create: (input: NewCampaign, key: string) => run<Campaign>("create_campaign", input, { yes: true, key }),
  pause: (campaignId: string) => run("pause", { campaignId }),
  resume: (campaignId: string) => run("resume", { campaignId }),
  end: (campaignId: string) => run("end", { campaignId }, { yes: true }),
  action: (clickId: string) => run("report_action", { clickId }, { yes: true }),
  creator: () => call<Creator>("GET", "/v1/ads/creator"),
  saveProfile: (method: string, holder: string, details: string) => call<Creator>("PUT", "/v1/ads/profile", { method, holder, details }),
  payout: (amount: number, key: string) => run("request_payout", { amount }, { yes: true, key }),
  /** An ad for this person; `creator` is the placement that should earn from it. */
  serve: (creator?: string) => call<{ ad: ShownAd | null }>("POST", "/v1/ads/serve", creator ? { creator } : {}),
};
