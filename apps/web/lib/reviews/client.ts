/** Reviews is a core app (`crates/reviews`): the screen runs its actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export const KINDS = ["hotel", "food", "product", "place", "service", "app", "other", "crypto", "token", "protocol", "chain"] as const;
/** The seed list for autocomplete. The core accepts any tag in 1 to 30 lowercase letters, numbers and dashes. */
export type Kind = string;
export type Price = { amount: number; currency: string };
export type ReviewDimension = { id: string; score: number; note: string };
export type ReviewContext = { relationship: string; duration: string; firstHand: boolean | null };
export type Review = {
  id: string;
  kind: Kind;
  itemName: string;
  place: string | null;
  item: string;
  entityId: string | null;
  title: string;
  body: string;
  stars: number;
  pros: string[];
  cons: string[];
  price: Price | null;
  author: { name: string; image: string | null };
  status: "live" | "hidden" | "archived";
  mine: boolean;
  createdAt: string;
  edited: boolean;
  context: ReviewContext;
  recommendation: string | null;
  dimensions: ReviewDimension[];
  experienceDate: string | null;
};
export type Item = { item: string; kind: Kind; name: string; place: string | null; average: number; count: number };
export type RelatedEntity = { id: string; type: string; name: string; slug: string };
export type Entity = {
  id: string; type: string; name: string; slug: string; description: string;
  imageUrl: string; website: string; location: string | null; parentEntityId: string | null;
  status: string; reviewCount: number; average: number;
};
export type KindCount = { kind: string; count: number };
export type ReviewVersion = {
  kind: string; itemName: string; place: string | null; item: string; entityId: string | null;
  title: string; body: string; stars: number; pros: string[]; cons: string[];
  price: Price | null; anonymous: boolean; context: ReviewContext;
  recommendation: string | null; dimensions: ReviewDimension[];
  experienceDate: string | null; status: string; editedAt: string;
};
export type KindSuggestion = { kind: string; item: string; itemName: string; count: number };

/** An empty `place` and a null `price` clear them. */
export type ReviewFields = {
  kind: Kind;
  entityId?: string | null;
  itemName: string;
  place: string;
  title: string;
  body: string;
  stars: number;
  pros: string[];
  cons: string[];
  price: Price | null;
  anonymous: boolean;
  context?: ReviewContext;
  recommendation?: string | null;
  dimensions?: ReviewDimension[];
  experienceDate?: string | null;
};
export type ReviewDraft = {
  id: string; entityId: string | null; kind: string | null; itemName: string | null;
  place: string | null; title: string | null; body: string | null; stars: number | null;
  pros: string[]; cons: string[]; price: Price | null; anonymous: boolean;
  context: ReviewContext; recommendation: string | null; dimensions: ReviewDimension[];
  experienceDate: string | null;
  createdAt: string; updatedAt: string;
};

async function run<T>(action: string, args: Record<string, unknown>, options?: { yes?: boolean; key?: string }) {
  return (await apps.run("reviews", action, args, options)).result as T;
}

/** Pressing a button is the person's yes. */
const yes = { yes: true };

export const reviewsClient = {
  search: async (query: string, kind: Kind | "") => (await run<{ reviews: Review[] }>("search", { query, ...(kind ? { kind } : {}) })).reviews,
  read: (item: string) => run<{ item: Item; reviews: Review[] }>("read", { item }),
  mine: async () => (await run<{ reviews: Review[] }>("mine", {})).reviews,
  /** `key` is kept until the post is known to have worked, so a second try posts nothing twice. */
  post: (fields: ReviewFields, key: string) => run<{ item: string }>("post", { ...fields }, { yes: true, key }),
  update: (reviewId: string, fields: Partial<ReviewFields> & { archived?: boolean }) => run<{ item: string; status: Review["status"] }>("update", { reviewId, ...fields }, yes),
  report: (reviewId: string) => run<unknown>("report", { reviewId }, yes),
  entities: async (query: string, type?: string) =>
    (await run<{ entities: Entity[] }>("entities", { query, ...(type?.trim() ? { type: type.trim() } : {}) })).entities,
  entity: async (id: string) =>
    (await run<{ entity: Entity; reviews: Review[]; related: RelatedEntity[] }>("entity", { id })),
  entityBySlug: async (slug: string) =>
    (await run<{ entity: Entity; reviews: Review[]; related: RelatedEntity[] }>("entity", { slug })),
  updateEntity: (id: string, fields: { description?: string; website?: string; imageUrl?: string; location?: string; parentEntityId?: string | null }) =>
    run<{ entity: Entity }>("update-entity", { id, ...fields }, yes),
  kinds: async () => (await run<{ kinds: KindCount[] }>("kinds", {})).kinds,
  suggest: async (itemName: string, place?: string) =>
    (await run<{ suggestions: KindSuggestion[] }>("suggest", { itemName, ...(place?.trim() ? { place: place.trim() } : {}) })).suggestions,
  drafts: async () => (await run<{ drafts: ReviewDraft[] }>("list-drafts", {})).drafts,
  saveDraft: async (fields: Omit<Partial<ReviewFields>, "stars"> & { draftId?: string | null; stars?: number | null }) =>
    (await run<{ draft: ReviewDraft }>("save-draft", { ...fields })).draft,
  publishDraft: (draftId: string, key: string) => run<{ reviewId: string; item: string }>("publish-draft", { draftId }, { yes: true, key }),
  deleteDraft: (draftId: string) => run<unknown>("delete-draft", { draftId }, yes),
  history: async (reviewId: string) =>
    (await run<{ versions: ReviewVersion[] }>("history", { reviewId })).versions,
};

/** Tara's tools after which an open list of reviews is out of date. */
export const changesReviews = (tool: string) =>
  tool === "post_review" || tool === "update_review" || tool === "report_review" ||
  tool === "publish_draft" || tool === "delete_draft" || tool === "save_draft";

/** One point per line. */
export const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export const stars = (count: number) => "★".repeat(Math.round(count)) + "☆".repeat(5 - Math.round(count));
