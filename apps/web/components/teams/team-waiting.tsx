"use client";

import type { Waiting } from "@tara/sdk";

import { useAct } from "@/components/panel/use-act";
import { Problem, TAP } from "@/components/teams/shared";
import { Crest } from "@/components/teams/team-switcher";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { teamsClient } from "@/lib/teams/client";
import { handoverWords, noticeWords } from "@/lib/teams/words";
import { useTeamStore } from "@/stores/team-store";

const reload = () => void useTeamStore.getState().load();

function Item({ item, onDone }: { item: Waiting; onDone: () => void }) {
  const { busy, problem, act } = useAct(reload);
  const answer = (work: () => Promise<unknown>) => void act(work);
  return <li className="space-y-2 rounded-xl border border-border p-3">
    <div className="flex gap-2.5">
      <Crest team={item.team} name={item.team.name} />
      <p className="min-w-0 flex-1 self-center text-sm break-words">
        {item.type === "invite" ? <><b>{item.from}</b> invites you to the team <b>{item.team.name}</b>.</>
          : item.type === "handover" ? handoverWords(item)
            : noticeWords(item)}
      </p>
    </div>
    {item.type === "invite" ? <div className="flex gap-2">
      <Button type="button" variant="accent" className={TAP} disabled={busy} data-team-colour={item.team.colour} onClick={() => answer(async () => {
        const team = await teamsClient.accept(item.id);
        await useTeamStore.getState().load();
        onDone();
        useTeamStore.getState().go(team);
      })}>Join</Button>
      <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => answer(() => teamsClient.decline(item.id))}>No, thanks</Button>
    </div> : null}
    {item.type === "handover" ? <div className="flex gap-2">
      <Button type="button" variant="accent" className={TAP} disabled={busy} onClick={() => answer(() => teamsClient.answerHandover(item.team.id, true))}>Accept</Button>
      <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={() => answer(() => teamsClient.answerHandover(item.team.id, false))}>Refuse</Button>
    </div> : null}
    <Problem text={problem} />
  </li>;
}

export function WaitingDialog() {
  const open = useTeamStore((state) => state.dialog === "waiting");
  const waiting = useTeamStore((state) => state.waiting);
  const close = () => {
    useTeamStore.getState().openDialog(null);
    // Notices go once seen; what needs an answer stays.
    const seen = waiting.flatMap((item) => (item.type === "notice" ? [item.id] : []));
    if (seen.length) void teamsClient.seen(seen).then(reload, () => {});
  };
  return <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Waiting for you</DialogTitle></DialogHeader>
      {waiting.length ? <ScrollArea viewportProps={{ className: "max-h-[60dvh]" }}>
        <ul className="space-y-2">{waiting.map((item) => <Item key={item.type === "handover" ? `handover:${item.team.id}` : `${item.type}:${item.id}`} item={item} onDone={close} />)}</ul>
      </ScrollArea> : <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>}
    </DialogContent>
  </Dialog>;
}
