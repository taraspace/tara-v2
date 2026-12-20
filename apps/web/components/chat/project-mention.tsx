"use client";

import { useEffect, useState } from "react";
import { FolderGit2 } from "lucide-react";
import { appsClient } from "@/lib/orbit/apps-client";

export type Mention = { id: string; name: string };

/** The `@word` being typed at the end of the message, if any. */
export const mentionQuery = (text: string) => /(?:^|\s)@([\w.-]{0,40})$/.exec(text)?.[1];

/** Words added to a message for the projects it names with @, so Tara knows which project is meant. */
export const withMentions = (text: string, mentions: Mention[]) => {
  const named = mentions.filter((m) => text.includes(`@${m.name.replace(/\s+/g, "-")}`));
  return named.length ? `${text}\n\n${named.map((m) => `(@${m.name.replace(/\s+/g, "-")} is the code project "${m.name}", projectId ${m.id}: work in its files with the code file tools)`).join("\n")}` : text;
};

/** Code projects, offered when the person types @. Loaded once, when first needed. */
export function useProjects(wanted: boolean) {
  const [projects, setProjects] = useState<Mention[]>();
  useEffect(() => {
    if (!wanted || projects) return;
    let stale = false;
    appsClient.run("code", "list", {}, { key: crypto.randomUUID() }).then(
      (answer) => { if (!stale) setProjects(((answer.result as { projects: Mention[] }).projects ?? []).map(({ id, name }) => ({ id, name }))); },
      () => { if (!stale) setProjects([]); },
    );
    return () => { stale = true; };
  }, [wanted, projects]);
  return projects;
}

export const matches = (projects: Mention[] | undefined, query: string) =>
  (projects ?? []).filter((p) => p.name.toLowerCase().replace(/\s+/g, "-").includes(query.toLowerCase())).slice(0, 6);

export function MentionMenu({ found, loading, onPick }: { found: Mention[]; loading: boolean; onPick: (mention: Mention) => void }) {
  return <ul role="listbox" aria-label="Add context" className="mb-2 animate-in overflow-hidden rounded-2xl border border-border/70 bg-card/95 p-1.5 text-sm shadow-lg backdrop-blur-xl duration-150 fade-in slide-in-from-bottom-1">
    <li className="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">Code projects</li>
    {found.length ? found.map((p, index) => <li key={p.id} role="option" aria-selected={index === 0}>
      <button type="button" onMouseDown={(event) => { event.preventDefault(); onPick(p); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-muted ${index === 0 ? "bg-muted/60" : ""}`}>
        <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="min-w-0 truncate">{p.name}</span>
      </button>
    </li>) : <li className="px-2.5 py-2 text-muted-foreground">{loading ? "Loading projects…" : "No code project matches."}</li>}
  </ul>;
}
