"use client";

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { TeamDetail, TeamRef } from "@tara/sdk";

import { confirmAction } from "@/components/confirm-host";
import { useAct } from "@/components/panel/use-act";
import { ColourPick } from "@/components/teams/colour-pick";
import { InviteForm } from "@/components/teams/invite-form";
import { Loading, Problem, SELECT, TAP, useTeamRead } from "@/components/teams/shared";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { UserAvatar } from "@tara/ui/ui/user-avatar";
import { teamsClient } from "@/lib/teams/client";
import { day } from "@/lib/teams/words";
import { useTeamStore } from "@/stores/team-store";

const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;

export function TeamPeopleScreen({ team }: { team: TeamRef }) {
  const { data, problem, reload } = useTeamRead(`team:${team.id}`, () => teamsClient.read(team.id));
  if (!data) return problem ? <div className="space-y-2 p-4"><Problem text={problem} /><Button type="button" variant="outline" className={TAP} onClick={reload}>Try again</Button></div> : <Loading />;
  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-6 p-4">
      <Problem text={problem} />
      <People team={data} reload={reload} />
    </div>
  </ScrollArea>;
}

function People({ team, reload }: { team: TeamDetail; reload: () => void }) {
  const { busy, problem, act } = useAct(() => {
    reload();
    void useTeamStore.getState().load();
  });
  const [heir, setHeir] = useState("");
  const owner = team.role === "owner";
  const manages = team.role !== "member";
  const others = team.members.filter((member) => member.id !== team.me);
  const handover = team.handover;
  // `from` is always the owner now and `to` the next one; who asked and who answers depends on the kind.
  const asker = handover ? (handover.kind === "give" ? handover.from : handover.to) : null;
  const answers = handover ? (handover.kind === "give" ? handover.to : handover.from) : null;

  const ask = async (title: string, description: string, confirm: string, work: () => Promise<unknown>, destructive = false) => {
    if (await confirmAction({ title, description, confirm, destructive })) await act(work);
  };

  return <>
    <section className="space-y-1">
      <ul>{team.members.map((member) => <li key={member.id} className="flex min-h-14 flex-wrap items-center gap-2 border-b border-border py-1">
        <UserAvatar name={member.name} image={member.image} className="size-8 text-xs" />
        <span className="min-w-24 flex-1 truncate text-sm">{member.name}{member.id === team.me ? " (you)" : ""}</span>
        {owner && member.role !== "owner" ? <select aria-label={`Role of ${member.name}`} className={SELECT} value={member.role} disabled={busy} onChange={(event) => void act(() => teamsClient.setRole(team.id, member.id, event.target.value === "admin" ? "admin" : "member"))}>
          <option value="admin">Admin</option>
          <option value="member">Member</option>
        </select> : <span className="text-xs text-muted-foreground">{ROLE[member.role]}</span>}
        {member.id !== team.me && (owner ? member.role !== "owner" : team.role === "admin" && member.role === "member")
          ? <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={`Remove ${member.name}`} title={`Remove ${member.name}`} disabled={busy} onClick={() => void ask(`Remove ${member.name}?`, `They lose ${team.name} at once. What they added stays.`, "Remove", () => teamsClient.remove(team.id, member.id), true)}><X aria-hidden="true" /></Button>
          : null}
      </li>)}</ul>
    </section>

    {manages ? <section className="space-y-2">
      <h3 className="text-sm font-medium">Invite</h3>
      <InviteForm team={team.id} onInvited={reload} />
      {team.invites.length ? <ul>{team.invites.map((invite) => <li key={invite.id} className="flex min-h-14 items-center gap-2 border-b border-border">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{invite.email}</span>
          <span className="block text-xs text-muted-foreground">Invited, until {day(invite.expiresAt)}</span>
        </span>
        <Button type="button" variant="ghost" className={TAP} disabled={busy} onClick={() => void act(() => teamsClient.cancelInvite(team.id, invite.id))}>Cancel</Button>
      </li>)}</ul> : null}
    </section> : null}

    {handover ? <section className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm">{handover.kind === "give"
        ? `${handover.from.name} asked ${handover.to.name} to take the team, until ${day(handover.endsAt)}.`
        : `${handover.to.name} asked to take over. ${handover.paused ? "It waits for the owner’s answer." : `The owner can refuse until ${day(handover.endsAt)}.`}`}</p>
      {asker?.id === team.me ? <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => void act(() => teamsClient.cancelHandover(team.id))}>Cancel the request</Button>
        : answers?.id === team.me ? <div className="flex gap-2">
          <Button type="button" variant="accent" className={TAP} disabled={busy} onClick={() => void act(() => teamsClient.answerHandover(team.id, true))}>Accept</Button>
          <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => void act(() => teamsClient.answerHandover(team.id, false))}>Refuse</Button>
        </div> : null}
    </section> : null}

    <Problem text={problem} />

    {owner ? <>
      <Looks team={team} reload={reload} />
      {others.length && !handover ? <section className="space-y-2">
        <h3 className="text-sm font-medium">Hand over</h3>
        <div className="flex flex-wrap gap-2">
          <select aria-label="New owner" className={`${SELECT} min-w-0 flex-1`} value={heir} onChange={(event) => setHeir(event.target.value)}>
            <option value="">Choose a member</option>
            {others.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
          <Button type="button" variant="outline" className={TAP} disabled={busy || !heir} onClick={() => void ask("Hand the team over?", "They must accept. Then you become an admin.", "Ask them", () => teamsClient.handOver(team.id, heir))}>Hand over</Button>
        </div>
      </section> : null}
      <CloseTeam team={team} />
    </> : <section className="flex flex-wrap gap-2">
      {team.role === "admin" && !handover ? <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => void ask("Ask to take over?", "The owner has 30 days to refuse. Everyone sees the request.", "Ask", () => teamsClient.takeOver(team.id))}>Ask to take over</Button> : null}
      <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => void ask(`Leave ${team.name}?`, "You lose the team at once. What you added stays.", "Leave", () => teamsClient.leave(team.id), true)}>Leave the team</Button>
    </section>}
  </>;
}

function Looks({ team, reload }: { team: TeamDetail; reload: () => void }) {
  const [name, setName] = useState(team.name);
  const { busy, problem, act } = useAct(() => {
    reload();
    void useTeamStore.getState().load();
  });
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void act(() => teamsClient.change(team.id, { name: name.trim() }));
  };
  return <section className="space-y-2">
    <h3 className="text-sm font-medium">Name and colour</h3>
    <form onSubmit={rename} className="flex gap-2">
      <Input aria-label="Team name" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} className="h-11 min-w-0 flex-1" />
      <Button type="submit" variant="outline" className={TAP} disabled={busy || !name.trim() || name.trim() === team.name}>Save</Button>
    </form>
    <ColourPick value={team.colour} onChange={(colour) => void act(() => teamsClient.change(team.id, { colour }))} />
    <Problem text={problem} />
  </section>;
}

function CloseTeam({ team }: { team: TeamDetail }) {
  const [typed, setTyped] = useState("");
  const { busy, problem, act } = useAct(() => void useTeamStore.getState().load());
  const close = (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim() === team.name) void act(() => teamsClient.close(team.id));
  };
  return <form onSubmit={close} className="space-y-2">
    <h3 className="text-sm font-medium">Close the team</h3>
    <p className="text-xs text-muted-foreground">Everyone loses access. Its records and credit are kept, and you can open it again. Type “{team.name}” to close it.</p>
    <div className="flex gap-2">
      <Input aria-label="Team name, to close it" value={typed} onChange={(event) => setTyped(event.target.value)} className="h-11 min-w-0 flex-1" />
      <Button type="submit" variant="destructive" className={TAP} disabled={busy || typed.trim() !== team.name}>Close</Button>
    </div>
    <Problem text={problem} />
  </form>;
}
