"use client";

import { useState, type FormEvent } from "react";
import type { Team, TeamColour } from "@tara/sdk";

import { useAct } from "@/components/panel/use-act";
import { ColourPick } from "@/components/teams/colour-pick";
import { InviteForm } from "@/components/teams/invite-form";
import { Problem, TAP } from "@/components/teams/shared";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { teamsClient } from "@/lib/teams/client";
import { useTeamStore } from "@/stores/team-store";

/** Name and colour, then invitations. */
function NewTeam({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [colour, setColour] = useState<TeamColour>("orange");
  const [made, setMade] = useState<Team | null>(null);
  const { busy, problem, act } = useAct(() => {});
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    void act(async () => {
      const team = await teamsClient.create(name.trim(), colour);
      await useTeamStore.getState().load();
      setMade(team);
    });
  };
  const done = () => {
    onClose();
    if (made) useTeamStore.getState().go(made);
  };
  if (made) return <>
    <DialogHeader><DialogTitle>Invite people to {made.name}</DialogTitle><DialogDescription>You can also do this later, under People.</DialogDescription></DialogHeader>
    <div data-team-colour={made.colour} className="space-y-3">
      <InviteForm autoFocus team={made.id} onInvited={() => {}} />
      <Button type="button" variant="outline" className={`${TAP} w-full`} onClick={done}>Done</Button>
    </div>
  </>;
  return <>
    <DialogHeader><DialogTitle>New team</DialogTitle><DialogDescription>A team shares notes and one credit balance. Each person’s sessions stay private.</DialogDescription></DialogHeader>
    <form onSubmit={create} className="space-y-4">
      <Input autoFocus aria-label="Team name" placeholder="Team name" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} className="h-11" />
      <ColourPick value={colour} onChange={setColour} />
      <Problem text={problem} />
      <Button type="submit" variant="accent" data-team-colour={colour} className={`${TAP} w-full`} disabled={busy || !name.trim()}>Make the team</Button>
    </form>
  </>;
}

export function NewTeamDialog() {
  const open = useTeamStore((state) => state.dialog === "new");
  const close = () => useTeamStore.getState().openDialog(null);
  return <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
    <DialogContent className="max-w-md"><NewTeam onClose={close} /></DialogContent>
  </Dialog>;
}
