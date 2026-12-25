// Calls to the core's HQ routes. The core decides what is allowed; the pages only show its answer.

export class HqError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly type?: string,
  ) {
    super(message);
  }

  /** The sign-in is too old for a change. */
  get needsPasskey() {
    return this.type === "confirm_passkey";
  }
}

export async function hq<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/hq${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (data as { error?: { message?: string; type?: string } } | null)?.error;
    throw new HqError(error?.message ?? "HQ could not be reached.", response.status, error?.type);
  }
  return data as T;
}

export type Permission = "accounts.see" | "accounts.disable" | "credit.add" | "traffic.see" | "audit.money" | "audit.all" | "staff.manage" | "announce" | "content.moderate" | "distributors.manage" | "promotions.manage" | "ads.manage";

export type Promotion = {
  id: string;
  name: string;
  message: string;
  amount: number;
  max_claims: number;
  claims: number;
  claims_today: number;
  paused: boolean;
  state: "open" | "paused" | "scheduled" | "spent" | "ended";
  starts_at: string;
  ends_at: string;
  credit_ends_at: string | null;
  ended_at: string | null;
  created_at: string;
  taken_back: number;
};

export type Me = { id: string; email: string; owner: boolean; title: string; permissions: Permission[]; fresh: boolean };

export type Overview = {
  accounts?: { total: number; new_7d: number; off: number };
  paid_outstanding?: number;
  day?: { requests: number; failed: number; spend: number; p95_ms: number; open_holds: number };
};

export type Account = { id: string; name: string; email: string; role: string; active: boolean; paid: number; created_at: string };

export type AccountDetail = Omit<Account, "paid"> & {
  api_keys: number;
  balance: { paid: number; free: number; free_limit: number; free_resets_in: number | null };
  operations: { kind: string; status: string; charged: number; held: number; at: string }[];
  requests: { model: string; status: number; latency_ms: number; cost: number | null; at: string }[];
};

export type Traffic = {
  models: { model: string; provider: string; requests: number; failed: number; fell_back: number; p95_ms: number; cost: number }[];
  tools: { uptime_seconds?: number; unauthorized?: number; busy?: number; tools?: Record<string, { calls: number; failures: number; total_ms: number }> };
};

/** A person in a usage list. Name and email only for staff who may see accounts. */
export type UsagePerson = { id: string; name?: string | null; email?: string | null };

export type Usage = {
  days: number;
  ai: { requests: number; people: number; failed: number; input_tokens: number; output_tokens: number; reasoning_tokens: number; cost: number };
  daily: { day: string; requests: number; people: number; cost: number }[];
  models: { model: string; source: string; requests: number; people: number; input_tokens: number; output_tokens: number; cost: number }[];
  top_ai: (UsagePerson & { requests: number; tokens: number; cost: number })[];
  /** Only for staff who may see the money log. */
  credit?: {
    added: number;
    spent: number;
    kinds: { kind: string; status: string; operations: number; people: number; charged: number }[];
    top: (UsagePerson & { spent: number; balance: number })[];
  };
};

export type Announcement = { id: string; kind: "news" | "release" | "maintenance"; title: string; body: string; created: string; expires: string | null; live: boolean };

export type AuditEntry = {
  id: number;
  at: string;
  actor: string;
  role: string;
  category: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
  reason: string;
  request_id: string | null;
  address: string | null;
};

export type StaffMember = { email: string; owner: boolean; roles: string[]; active: boolean; enrolled: boolean; passkeys: number };
export type Role = { id: string; name: string; permissions: Permission[] };
export type Roles = { roles: Role[]; permissions: { key: Permission; label: string; sensitive: boolean }[] };
export type Invite = { email: string; link: string; expires_in_minutes: number };

export type ModelRoute = { alias: string; provider: string; upstream_model: string; kind: string; priority: number; enabled: boolean };
export type ModelPrice = { input_usd_per_million: string | null; output_usd_per_million: string | null; request_units: number | null };

export type ModelSettings = {
  routes: ModelRoute[];
  prices: ({ alias: string } & ModelPrice)[];
};

/** One change of a model's price. No actor: it was not changed in HQ. */
export type PriceEntry = {
  id: number;
  at: string;
  alias: string;
  change: "start" | "added" | "changed" | "removed";
  before: ModelPrice | null;
  after: ModelPrice | null;
  actor: string | null;
  reason: string | null;
};

export type MatchTally = {
  matches: number; confirmed: number; cancelled: number; open: number; confirmRate: number | null;
  answers: { accepted: number; declined: number; noAnswer: number };
  medianAnswerSeconds: number | null;
  meetAgain: { yes: number; no: number };
};
export type GatherView = {
  pool: { name: string; topic: string; status: "matched" | "waiting"; joinedAt: string; languages: string[] }[];
  pairs: { a: string; b: string; score: number; bar: number; verdict: "match" | "below_bar" | "no_language" | "avoided"; shared: string[]; language: string | null }[];
  recent: { id: string; kind: "live" | "round"; createdAt: string; reason: string; status: string; people: { name: string; response: string }[] | null }[];
  stats: {
    days: number; live: MatchTally; round: MatchTally;
    perDay: { day: string; matches: number; confirmed: number }[];
    byHour: number[];
    people: { profiles: number; optedIn: number; withTags: number };
  };
};

export type Flagged = {
  kind: "review" | "project";
  id: string;
  title: string;
  text: string;
  url: string | null;
  status: "live" | "hidden";
  author: { id: string; name?: string | null; email?: string | null };
  updated: string;
  reports: number;
  reasons: string[];
};

export type PolarOrder = {
  order_id: string;
  account: string;
  name?: string | null;
  email?: string | null;
  product_id: string;
  units: number;
  tara_units: number;
  amount_cents: number;
  currency: string;
  status: string;
  checkout_id: string | null;
  paid_at: string;
  created_at: string;
};

export type PolarBoard = {
  configured: { checkout: boolean; webhook: boolean; product_id: string | null };
  totals: { orders: number; tara_units: number; usd_cents: number; orders_30d: number; tara_units_30d: number };
  orders: PolarOrder[];
};

export type AdsBoard = {
  profiles: { account: string; email: string; method: string; holder: string; details: string; earned: number; paid: number; at: string }[];
  payouts: { id: string; account: string; email: string; amount: number; method: string; holder: string; details: string; status: string; reference: string; note: string; at: string }[];
  spent: number;
  earned: number;
  paid: number;
  held: number;
};

export type DistributorBoard = {
  maxDiscountBps: number;
  applications: { id: string; account: string; email: string | null; name: string; contact: string; business: string; volume: string; status: string; note: string; created: string }[];
  distributors: { account: string; email: string | null; name: string; discountBps: number; active: boolean; stock: number; bought: number; sent: number; redeemed: number; inVouchers: number; created: string }[];
  purchases: { id: string; account: string; name: string; amount: number; price: number; discountBps: number; method: string; reference: string; status: string; note: string; created: string }[];
};

export type CloudKind = {
  key: string;
  label: string;
  total: number;
  live: number;
  working: number;
  new7d: number;
  holders: number;
  byStatus: { status: string; count: number }[];
  daily: { day: string; made: number }[];
  top: { account: string; count: number; name: string | null; email: string | null }[];
};
export type CloudView = {
  kinds: CloudKind[];
  alerts: { severity: "bad" | "warn"; kind: string; label: string; what: string; count: number; since: string | null }[];
};
