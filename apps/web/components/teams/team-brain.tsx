"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { TeamBrain, TeamRef } from "@tara/sdk";

import { ForceMap } from "@/components/brain/force-map";
import { Loading, Problem, TAP, useTeamRead } from "@/components/teams/shared";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { teamsClient } from "@/lib/teams/client";
import { teamWorld } from "@/lib/teams/map";
import { ago } from "@/lib/teams/words";
import { useTeamStore } from "@/stores/team-store";

export function TeamBrainScreen({ team, onChat }: { team: TeamRef; onChat: () => void }) {
  const { data, problem, reload } = useTeamRead(`brain:${team.id}`, () => teamsClient.brain(team.id));
  const [pick, setPick] = useState<string | null>(null);
  if (!data) return problem ? <div className="space-y-2 p-4"><Problem text={problem} /><Button type="button" variant="outline" className={TAP} onClick={reload}>Try again</Button></div> : <Loading />;
  return <div className="flex min-h-0 flex-1 flex-col">
    {problem ? <div className="px-4 py-2"><Problem text={problem} /></div> : null}
    {data.sessions.length === 0 ? <p className="px-4 pt-3 text-sm text-muted-foreground">Nothing here yet. Send Tara a message to start your first session in {team.name}. Others see its title and a short summary; the words stay private.</p> : null}
    <Picture brain={data} pick={pick} onPick={setPick} />
    <ScrollArea className="max-h-[40%] shrink-0 border-t border-border">
      <div className="p-4" aria-live="polite"><Details brain={data} pick={pick} onPick={setPick} onChat={onChat} /></div>
    </ScrollArea>
  </div>;
}

function Picture({ brain, pick, onPick }: { brain: TeamBrain; pick: string | null; onPick: (id: string | null) => void }) {
  const world = useMemo(() => teamWorld(brain), [brain]);
  return <div className="relative min-h-0 flex-1 overflow-hidden bg-card">
    <ForceMap world={world} picked={pick} onPick={onPick} label="Map of the team’s people, sessions, Fellows and notes" />
    <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-muted-foreground">● session · ⬢ Fellow · ■ note · ring: working now</p>
  </div>;
}

function Details({ brain, pick, onPick, onChat }: { brain: TeamBrain; pick: string | null; onPick: (id: string) => void; onChat: () => void }) {
  const name = (id: string) => brain.people.find((person) => person.id === id)?.name ?? "Someone who left";
  const person = brain.people.find((one) => one.id === pick);
  const session = brain.sessions.find((one) => one.id === pick);
  const note = brain.notes.find((one) => one.id === pick);
  const fellow = brain.fellows.find((one) => one.id === pick);
  const touched = (ids: string[]) => ids.length ? <ul className="flex flex-wrap gap-2">{brain.notes.filter((one) => ids.includes(one.id)).map((one) => <li key={one.id} className="max-w-full"><Button type="button" variant="outline" className={`${TAP} max-w-full`} onClick={() => onPick(one.id)}><span className="truncate">{one.title}</span></Button></li>)}</ul> : null;
  if (fellow) return <div className="space-y-2">
    <div>
      <h3 className="font-medium break-words">{fellow.name}</h3>
      <p className="text-sm text-muted-foreground">{fellow.who ? `${name(fellow.who)}’s Fellow` : "The team’s Fellow"} · {fellow.working ? "working now" : fellow.on ? "on" : "paused"}</p>
    </div>
    <p className="text-sm break-words">{fellow.summary}</p>
    {fellow.mine ? <Button nativeButton={false} variant="accent" className={TAP} render={<Link href={`/fellows/${fellow.id}`} onClick={onChat} />}>Open {fellow.name}</Button>
      : <p className="text-xs text-muted-foreground">You see what it is for. The conversation is private to {name(fellow.who ?? "")}.</p>}
    {touched(fellow.touched)}
  </div>;
  if (person) {
    const sessions = brain.sessions.filter((one) => one.who === person.id);
    const fellows = brain.fellows.filter((one) => one.who === person.id);
    const theirs = [...sessions.map(({ id, title }) => ({ id, title })), ...fellows.map((one) => ({ id: one.id, title: `Fellow · ${one.name}` }))];
    return <>
      <h3 className="font-medium">{person.name}</h3>
      <p className="text-sm text-muted-foreground">{sessions.length === 1 ? "1 session" : `${sessions.length} sessions`}</p>
      <ul>{theirs.map((one) => <li key={one.id}><button type="button" onClick={() => onPick(one.id)} className="min-h-11 w-full truncate rounded-lg text-left text-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{one.title}</button></li>)}</ul>
    </>;
  }
  if (session) return <div className="space-y-2">
    <div>
      <h3 className="font-medium break-words">{session.title}</h3>
      <p className="text-sm text-muted-foreground">{name(session.who)} · {session.working ? "working now" : ago(session.updatedAt)}</p>
    </div>
    {session.mine ? <Button nativeButton={false} variant="accent" className={TAP} render={<Link href={`/chat/${session.id}`} onClick={onChat} />}>Open my session</Button> : <>
      {session.summary ? <p className="text-sm break-words">{session.summary}</p> : null}
      <p className="text-xs text-muted-foreground">You see the title and a short summary. The conversation is private to {name(session.who)}.</p>
    </>}
    {touched(session.touched)}
  </div>;
  if (note) {
    const used = [...new Set([
      ...brain.sessions.filter((one) => one.touched.includes(note.id)).map((one) => name(one.who)),
      ...brain.fellows.filter((one) => one.touched.includes(note.id)).map((one) => one.name),
    ])];
    return <div className="space-y-2">
      <div>
        <h3 className="font-medium break-words">{note.title}</h3>
        {used.length ? <p className="text-sm text-muted-foreground">Used by {used.join(", ")}</p> : null}
      </div>
      <Button type="button" variant="accent" className={TAP} onClick={() => useTeamStore.getState().showNote(note.id)}>Open it</Button>
    </div>;
  }
  return <>
    <h3 className="font-medium">Everyone’s work, in one picture</h3>
    <p className="text-sm text-muted-foreground">Point at the map, drag it or zoom. Or choose one:</p>
    <ul className="mt-2 flex flex-wrap gap-2">{brain.people.map((one) => <li key={one.id}><Button type="button" variant="outline" className={TAP} onClick={() => onPick(one.id)}>{one.name}{one.role === "left" ? " (left)" : ""}</Button></li>)}
      {brain.fellows.map((one) => <li key={one.id}><Button type="button" variant="outline" className={TAP} onClick={() => onPick(one.id)}>⬢ {one.name}</Button></li>)}</ul>
  </>;
}
