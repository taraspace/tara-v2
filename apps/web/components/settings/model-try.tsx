"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { ModelCard, SearchAnswer } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { imageFields, modelsClient } from "@/lib/models";

type Outcome =
  | { text: string }
  | { image: string }
  | { audio: string }
  | { results: SearchAnswer["results"] };

const LABELS: Partial<Record<ModelCard["kind"], string>> = { chat: "Message", embedding: "Text", rerank: "Question", image: "", speech: "What to say", search: "Search for" };

/** A file's bytes as base64, which is how the image tools take pictures. */
const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });

/** One real, billed call to a model that is not a chat. */
export function ModelTry({ model }: { model: ModelCard }) {
  const [input, setInput] = useState("");
  const [documents, setDocuments] = useState("");
  const [fields, setFields] = useState<Record<string, string | File>>({});
  const wanted = model.kind === "image" ? imageFields(model.id) : [];
  const [voice, setVoice] = useState(model.voices?.[0] ?? "");
  const [outcome, setOutcome] = useState<Outcome>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // Audio is held by the browser until let go.
  useEffect(() => {
    if (outcome && "audio" in outcome) return () => URL.revokeObjectURL(outcome.audio);
  }, [outcome]);

  const call = async (): Promise<Outcome> => {
    switch (model.kind) {
      case "embedding": {
        const [vector = []] = await modelsClient.embed(model.id, [input]);
        return { text: `${vector.length} numbers: ${vector.slice(0, 6).map((n) => n.toFixed(4)).join(", ")}…` };
      }
      case "rerank": {
        const list = documents.split("\n").map((line) => line.trim()).filter(Boolean);
        const ranked = await modelsClient.rerank(model.id, input, list);
        return { text: ranked.map((item) => `${item.relevance_score.toFixed(3)}  ${list[item.index]}`).join("\n") };
      }
      case "image": {
        const body: Record<string, string | number> = {};
        for (const { name, type } of wanted) {
          const value = fields[name];
          if (value instanceof File) body[name] = await base64(value);
          else if (value) body[name] = type === "number" ? Number(value) : value;
        }
        const made = await modelsClient.image(model.id, body);
        return { image: `data:image/${made.output_format};base64,${made.data[0]?.b64_json}` };
      }
      case "speech":
        return { audio: URL.createObjectURL(await modelsClient.speech(model.id, input, voice || undefined)) };
      default:
        return { results: (await modelsClient.search(input, { provider: model.id === "exa-search" ? "exa" : "tara", limit: 5 })).results };
    }
  };

  const run = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    call()
      .then(setOutcome, (problem) => setError(errorText(problem)))
      .finally(() => setBusy(false));
  };

  const ready = model.kind === "image"
    ? wanted.every(({ name, optional }) => optional || fields[name])
    : input.trim() && (model.kind !== "rerank" || documents.trim());

  return <form onSubmit={run} className="space-y-2">
    {model.kind === "image"
      ? wanted.map(({ name, label, type, optional }) => <label key={name} className="block space-y-1 text-sm">
          <span>{label}{optional ? " (optional)" : ""}</span>
          <Input
            type={type}
            min={type === "number" ? 0 : undefined}
            accept={type === "file" ? "image/png,image/jpeg,image/webp" : undefined}
            onChange={(event) => {
              const value = type === "file" ? (event.target.files?.[0] ?? "") : event.target.value;
              setFields((now) => ({ ...now, [name]: value }));
            }}
          />
        </label>)
      : <Input aria-label={LABELS[model.kind]} placeholder={LABELS[model.kind]} value={input} onChange={(event) => setInput(event.target.value)} />}
    {model.kind === "rerank" ? <Textarea aria-label="Documents, one on each line" placeholder="Documents, one on each line" value={documents} onChange={(event) => setDocuments(event.target.value)} /> : null}
    {model.voices?.length ? <label className="flex items-center gap-2 text-sm">
      Voice
      <select value={voice} onChange={(event) => setVoice(event.target.value)} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground">
        {model.voices.map((name) => <option key={name}>{name}</option>)}
      </select>
    </label> : null}
    <Button type="submit" variant="accent" disabled={busy || !ready}>{busy ? "Working…" : "Run"}</Button>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {outcome && "text" in outcome ? <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{outcome.text}</pre> : null}
    {outcome && "image" in outcome
      // eslint-disable-next-line @next/next/no-img-element -- a data URL made just now
      ? <img src={outcome.image} alt="What the model made" className="w-full rounded-lg" />
      : null}
    {outcome && "audio" in outcome ? <audio controls src={outcome.audio} className="w-full" /> : null}
    {outcome && "results" in outcome ? <ul className="space-y-2 text-sm">
      {outcome.results.length ? outcome.results.map((result, index) => <li key={index}>
        {result.url?.startsWith("https://") || result.url?.startsWith("http://")
          ? <a href={result.url} target="_blank" rel="noreferrer noopener" className="font-medium underline underline-offset-4">{result.title || result.url}</a>
          : <span className="font-medium">{result.title}</span>}
        <p className="line-clamp-2 text-muted-foreground">{result.content}</p>
      </li>) : <li className="text-muted-foreground">Nothing found.</li>}
    </ul> : null}
  </form>;
}
