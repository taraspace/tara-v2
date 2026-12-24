import { createTaraAccount, createTaraModels, type ModelCard, type ModelKind, type Usage } from "@tara/sdk";

import { authorization } from "@/lib/core";

const token = () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length));

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const modelsClient = createTaraModels({
  baseUrl: "",
  token,
});
export const accountClient = createTaraAccount({ baseUrl: "", token });

/** What a model is for, in the order they are shown. `path` is where its API is; without one only Tara's own apps use it. */
export const KINDS: { kind: ModelKind; title: string; group: ModelGroup; path?: string }[] = [
  { kind: "chat", title: "Chat", group: "chat", path: "chat/completions" },
  { kind: "image", title: "Make and edit pictures", group: "images", path: "images" },
  { kind: "segment", title: "Find things in pictures", group: "images", path: "images/segment" },
  { kind: "speech", title: "Text to speech", group: "voice", path: "audio/speech" },
  { kind: "transcribe", title: "Speech to text", group: "voice", path: "audio/transcriptions" },
  { kind: "search", title: "Web search", group: "search", path: "search" },
  { kind: "embedding", title: "Embeddings", group: "search", path: "embeddings" },
  { kind: "rerank", title: "Rerank", group: "search", path: "rerank" },
  { kind: "translate", title: "Translate", group: "text" },
  { kind: "document", title: "Read documents", group: "text" },
];
export const GROUPS = [["all", "All"], ["chat", "Chat"], ["images", "Images"], ["voice", "Voice"], ["search", "Search"], ["text", "Language"]] as const;
export type ModelGroup = Exclude<(typeof GROUPS)[number][0], "all">;

/** A price as short as it can be said: $2.00, $0.0375. */
export const usd = (amount: string) => {
  const [whole, part = ""] = amount.split(".");
  return `$${whole}.${part.replace(/0+$/, "").padEnd(2, "0")}`;
};

/** A price with what it is for, when it is one price; chat models have two (in and out). */
export const onePrice = ({ pricing }: ModelCard): { amount: string; unit: string } =>
  pricing.per === "request"
    ? { amount: usd(pricing.usd), unit: `per ${pricing.unit}` }
    : { amount: usd(pricing.input_usd), unit: `per 1M ${pricing.unit}` };

/** The models that match, by kind, in the order kinds are shown. A kind this version does not know comes last under its own name. */
export function sorted(models: readonly ModelCard[], group: ModelGroup | "all", find: string) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const named = [...KINDS, ...[...new Set(models.map((model) => model.kind))].filter((kind) => !KINDS.some((known) => known.kind === kind)).map((kind) => ({ kind, title: kind, group: "text" as ModelGroup }))];
  return named
    .filter((kind) => group === "all" || kind.group === group)
    .map(({ kind, title }) => ({ kind, title, models: models.filter((model) => model.kind === kind && words.every((word) => `${model.id} ${model.owned_by} ${title}`.toLowerCase().includes(word))) }))
    .filter((section) => section.models.length);
}

/** Use by what the models are for, in the order categories are shown, each with its own total. */
export function usageByGroup(rows: Usage["models"]) {
  // Tara's live voice, transcribing and interpreting are recorded under names of their own, with no route to give a kind.
  const of = (row: Usage["models"][number]) =>
    KINDS.find((known) => known.kind === row.kind)?.group ?? (/voice|transcribe|interpreter/.test(row.model) ? "voice" : undefined);
  return [...GROUPS.filter(([id]) => id !== "all"), [undefined, "Other"] as const]
    .map(([id, title]) => ({ title, rows: rows.filter((row) => of(row) === id) }))
    .filter((group) => group.rows.length)
    .map((group) => ({ ...group, cost: group.rows.reduce((sum, row) => sum + row.cost, 0), tokens: group.title === "Chat" }));
}

/** Every day of the window, so a day without use is a gap in the chart and not left out. Days are UTC, as the core counts them. */
export function everyDay(daily: Usage["daily"], days: number, today = new Date()) {
  const found = new Map(daily.map((day) => [day.day, day]));
  return Array.from({ length: days }, (_, at) => {
    const day = new Date(today.getTime() - (days - 1 - at) * 86_400_000).toISOString().slice(0, 10);
    return found.get(day) ?? { day, requests: 0, cost: 0 };
  });
}

export type ImageField = { name: string; label: string; type: "file" | "text" | "number"; optional?: boolean };

const picture: ImageField = { name: "image", label: "Picture", type: "file" };
const prompt: ImageField = { name: "prompt", label: "What you want", type: "text" };

/** What each image tool works from. None of them draws from words alone: they all change a picture. */
export function imageFields(id: string): ImageField[] {
  if (id.endsWith("remove-background") || id.endsWith("fast-upscale")) return [picture];
  if (id.endsWith("erase-object")) return [picture, { name: "mask", label: "Mask (white is erased)", type: "file" }];
  if (id.endsWith("inpaint")) return [picture, { name: "mask", label: "Mask (white is repainted)", type: "file", optional: true }, prompt];
  if (id.endsWith("outpaint")) return [picture, ...["left", "right", "up", "down"].map((name): ImageField => ({ name, label: `Pixels to add ${name}`, type: "number", optional: true }))];
  if (id.endsWith("search-replace")) return [picture, { name: "search_prompt", label: "What to replace", type: "text" }, prompt];
  if (id.endsWith("search-recolor")) return [picture, { name: "select_prompt", label: "What to recolour", type: "text" }, prompt];
  if (id.endsWith("style-transfer")) return [{ name: "init_image", label: "Picture", type: "file" }, { name: "style_image", label: "Style to copy", type: "file" }];
  return [picture, prompt];
}

/** A command that calls this model, with the person's own key in `$TARA_API_KEY`. None for a kind shown without one. */
export function example(model: ModelCard, base: string): string | undefined {
  const auth = `-H "Authorization: Bearer $TARA_API_KEY"`;
  if (model.kind === "search") {
    const provider = model.id.replace(/-search$/, "");
    return `curl "${base}/search?q=rust&provider=${provider}" ${auth}`;
  }
  const bodies: Partial<Record<ModelKind, object>> = {
    // A model with thinking levels shows the strongest one it takes, so the example shows the switch working.
    chat: { model: model.id, ...(model.efforts?.length ? { reasoning_effort: model.efforts.at(-1) } : {}), messages: [{ role: "user", content: "Hello" }] },
    embedding: { model: model.id, input: ["Hello"] },
    rerank: { model: model.id, query: "fruit", documents: ["apple", "chair"] },
    image: { model: model.id, ...Object.fromEntries(imageFields(model.id).filter((field) => !field.optional).map((field) => [field.name, field.type === "file" ? "<base64 of a picture>" : "a quiet hill"])) },
    speech: { model: model.id, input: "Hello" },
  };
  if (!bodies[model.kind]) return undefined;
  const path = KINDS.find(({ kind }) => kind === model.kind)?.path;
  const out = model.kind === "speech" ? " \\\n  -o speech.mp3" : "";
  return `curl ${base}/${path} \\\n  ${auth} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(bodies[model.kind])}'${out}`;
}
