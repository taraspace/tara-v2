"use client";

import { Bell, ChevronDown, Plus, RotateCcw } from "lucide-react";
import type { TeamRef } from "@tara/sdk";

import { confirmAction } from "@/components/confirm-host";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { errorText } from "@/lib/api";
import { teamsClient } from "@/lib/teams/client";
import { useTeamStore } from "@/stores/team-store";
import { useState } from "react";

/** The team's first letter in its colour. Personal has no colour of its own. */
export function Crest({ team, name, className = "size-8" }: { team?: TeamRef | null; name: string; className?: string }) {
  return <span data-team-colour={team?.colour} aria-hidden="true" className={`grid shrink-0 place-items-center rounded-lg bg-accent text-sm font-semibold text-accent-foreground ${className}`}>
    {Array.from((team?.name ?? name).trim())[0]?.toUpperCase() ?? "?"}
  </span>;
}

export const people = (count: number) => (count === 1 ? "1 person" : `${count} people`);

/** At the top of the sidebar: where the person is, and the way to the other places. */
export function TeamSwitcher({ name, onNavigate }: { name: string; onNavigate: () => void }) {
  const teams = useTeamStore((state) => state.teams);
  const closed = useTeamStore((state) => state.closed);
  const place = useTeamStore((state) => state.place);
  const waiting = useTeamStore((state) => state.waiting.length);
  const go = useTeamStore((state) => state.go);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = (team: TeamRef | null) => {
    onNavigate();
    go(team);
  };
  const reopen = async (team: TeamRef) => {
    if (!await confirmAction({ title: `Open ${team.name} again?`, description: "Its members, notes and credit come back.", confirm: "Open it" })) return;
    setProblem(null);
    try {
      await teamsClient.reopen(team.id);
      await useTeamStore.getState().load();
      pick(team);
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };
  // The button already says where they are, so the list is only the other places, drawn like the sidebar under it.
  const others = teams.filter((team) => team.id !== place?.id);
  const row = "min-h-10 gap-2.5 px-1 data-[highlighted]:bg-sidebar-accent";
  const icon = "grid size-6 shrink-0 place-items-center text-muted-foreground";

  return <div className="px-3 pb-1">
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`You are in ${place ? place.name : "Personal"}${waiting ? `. ${waiting} waiting for you` : ""}. Switch`} className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent" />}>
        <span className="relative">
          <Crest team={place} name={name} className="size-6 text-xs" />
          {waiting ? <span className="absolute -top-1 -right-1 size-2.5 rounded-full border-2 border-sidebar bg-accent" /> : null}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{place ? place.name : "Personal"}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--anchor-width) border-sidebar-border bg-sidebar text-sidebar-foreground">
        {place ? <DropdownMenuItem className={row} onClick={() => pick(null)}>
          <Crest name={name} className="size-6 text-xs" />
          <span className="min-w-0 flex-1 truncate font-medium">Personal</span>
        </DropdownMenuItem> : null}
        {others.map((team) => <DropdownMenuItem key={team.id} className={row} onClick={() => pick(team)}>
          <Crest team={team} name={team.name} className="size-6 text-xs" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{team.name}</span>
            <span className="block text-xs text-muted-foreground">{people(team.members)}</span>
          </span>
        </DropdownMenuItem>)}
        {place || others.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem className={row} onClick={() => useTeamStore.getState().openDialog("new")}><span className={icon}><Plus aria-hidden="true" /></span>New team</DropdownMenuItem>
        {closed.map((team) => <DropdownMenuItem key={team.id} className={row} onClick={() => void reopen(team)}><span className={icon}><RotateCcw aria-hidden="true" /></span><span className="min-w-0 truncate">{team.name} (closed)</span></DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
    {problem ? <p role="alert" className="px-1 pt-1 text-xs text-destructive">{problem}</p> : null}
  </div>;
}

/** Only drawn when something waits. */
export function WaitingButton({ onNavigate }: { onNavigate: () => void }) {
  const count = useTeamStore((state) => state.waiting.length);
  if (!count) return null;
  return <button type="button" onClick={() => { onNavigate(); useTeamStore.getState().openDialog("waiting"); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
    <Bell className="size-4 text-accent" aria-hidden="true" />
    <span className="min-w-0 flex-1 truncate">Waiting for you</span>
    <span className="rounded-pill bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground">{count}</span>
  </button>;
}
