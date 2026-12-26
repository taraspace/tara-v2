"use client";

import { useEffect, useState } from "react";
import { FolderGit2 } from "lucide-react";
import { messagesClient, type Person } from "@/lib/messages/client";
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

/** Someone a message can name with their @tag. */
export type Member = { id: string; name: string; tag: string };

const members = (people: Person[]): Member[] => people.flatMap((p) => p.handle ? [{ id: p.id, name: p.name, tag: p.handle }] : []);

/** People for what is typed after @, whoever they already write with first. Someone whose tag is exactly that leads. */
export const peopleFor = (known: Member[], searched: Member[], query: string): Member[] => {
  const word = query.toLowerCase();
  const all = [...known, ...searched.filter((p) => !known.some((k) => k.id === p.id))];
  const fit = all.filter((p) => p.tag.includes(word) || p.name.toLowerCase().includes(word));
  return [...fit.filter((p) => p.tag === word), ...fit.filter((p) => p.tag !== word)].slice(0, 5);
};

/** Whether Enter sends the tag as it was typed instead of taking the first person: it is whole, or the search is not back. */
export const asTyped = (people: Member[], query: string, searching: boolean) => searching || people[0]?.tag === query.toLowerCase();

/** The people they write with, loaded once, and listed members whose name or tag fits, asked for when typing pauses. */
export function usePeople(query: string | undefined) {
  const [known, setKnown] = useState<Member[]>();
  const [searched, setSearched] = useState<{ word: string; people: Member[] }>({ word: "", people: [] });
  const wanted = query !== undefined;
  useEffect(() => {
    if (!wanted || known) return;
    let stale = false;
    messagesClient.list("inbox").then(
      ({ threads }) => { if (!stale) setKnown([...new Map(members(threads.filter((t) => t.kind === "direct").flatMap((t) => t.people)).map((p) => [p.id, p])).values()]); },
      () => { if (!stale) setKnown([]); },
    );
    return () => { stale = true; };
  }, [wanted, known]);
  const word = query && query.length >= 2 ? query : "";
  useEffect(() => {
    if (!word) return;
    let stale = false;
    const timer = setTimeout(() => void messagesClient.find(word).then(
      (people) => { if (!stale) setSearched({ word, people: members(people) }); },
      () => { if (!stale) setSearched({ word, people: [] }); },
    ), 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [word]);
  return { people: wanted ? peopleFor(known ?? [], searched.people, query) : [], loading: wanted && (!known || (!!word && searched.word !== word)) };
}

const ROW = "flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-muted";
const HEAD = "px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground";

/** What @ offers: people to write to, then code projects. The first one is what Enter takes. */
export function MentionMenu({ people, found, loading, onPerson, onPick }: { people: Member[]; found: Mention[]; loading: boolean; onPerson: (person: Member) => void; onPick: (mention: Mention) => void }) {
  return <div role="listbox" aria-label="People and code projects" className="mb-2 animate-in overflow-hidden rounded-2xl border border-border/70 bg-card/95 p-1.5 text-sm shadow-lg backdrop-blur-xl duration-150 fade-in slide-in-from-bottom-1">
    {people.length ? <div role="group" aria-label="People">
      <p aria-hidden="true" className={HEAD}>People</p>
      {people.map((p, index) => <button key={p.id} type="button" role="option" aria-selected={index === 0} onMouseDown={(event) => { event.preventDefault(); onPerson(p); }} className={`${ROW} ${index === 0 ? "bg-muted/60" : ""}`}>
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs">{[...p.name][0]?.toUpperCase()}</span>
        <span className="min-w-0 truncate">{p.name}</span><span className="min-w-0 truncate text-muted-foreground">@{p.tag}</span>
      </button>)}
    </div> : null}
    {found.length ? <div role="group" aria-label="Code projects">
      <p aria-hidden="true" className={HEAD}>Code projects</p>
      {found.map((p, index) => { const first = !people.length && index === 0; return <button key={p.id} type="button" role="option" aria-selected={first} onMouseDown={(event) => { event.preventDefault(); onPick(p); }} className={`${ROW} ${first ? "bg-muted/60" : ""}`}>
        <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="min-w-0 truncate">{p.name}</span>
      </button>; })}
    </div> : null}
    {people.length || found.length ? null : <p className="px-2.5 py-2 text-muted-foreground">{loading ? "Looking…" : "Nobody and no project found. People show here once they let members find them."}</p>}
    {people.length ? null : <p className="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">Write to someone by their tag, like “say hi to @koko”.</p>}
  </div>;
}
