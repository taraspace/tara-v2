"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Spending, TeamControls, TeamCredit, TeamEvent, TeamRef, TeamRole } from "@tara/sdk";

import { useAct } from "@/components/panel/use-act";
import { Loading, Problem, TAP, useTeamRead } from "@/components/teams/shared";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { cachedModels, listModels, type Model } from "@/lib/chat/models";
import { coreApi, dollars } from "@/lib/core";
import { teamsClient } from "@/lib/teams/client";
import { ago, eventWords, units } from "@/lib/teams/words";
import { useTeamStore } from "@/stores/team-store";

const MAX_GIFT = 1_000_000;

export function TeamControlsScreen({ team, role }: { team: TeamRef; role: TeamRole }) {
  const credit = useTeamRead(`credit:${team.id}`, () => teamsClient.credit(team.id));
  const manages = role !== "member";
  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-6 p-4">
      <Problem text={credit.problem} />
      {!credit.data ? (credit.problem ? <Button type="button" variant="outline" className={TAP} onClick={credit.reload}>Try again</Button> : <Loading />) : <>
        <section className="space-y-2">
          <p className="text-sm text-muted-foreground">Team balance</p>
          <p className="text-3xl font-semibold tabular-nums">{dollars(credit.data.balance)}</p>
          <p className="text-sm text-muted-foreground">You spent {spentOf(credit.data.mine)} this month.</p>
          <AddCredit team={team.id} onAdded={credit.reload} />
        </section>
        {manages ? <Spend team={team.id} role={role} credit={credit.data} reload={credit.reload} /> : null}
      </>}
      {manages ? <>
        <Allowed team={team.id} />
        <Activity team={team.id} />
      </> : null}
    </div>
  </ScrollArea>;
}

const spentOf = (one: Spending) => (one.limit === null ? dollars(one.spent) : `${dollars(one.spent)} of ${dollars(one.limit)}`);

function AddCredit({ team, onAdded }: { team: string; onAdded: () => void }) {
  const [typed, setTyped] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const mine = useTeamRead(`wallet:${team}:${added}`, () => coreApi().wallet(), false);
  const { busy, problem, act } = useAct(onAdded);
  // One key for one press: a double click moves the credit once, and so does a try after a lost answer.
  const key = useRef("");
  const amount = units(typed);
  const good = amount !== null && amount >= 1 && amount <= MAX_GIFT;
  const give = (event: FormEvent) => {
    event.preventDefault();
    if (!good || busy) return;
    key.current ||= crypto.randomUUID();
    const sent = key.current;
    setAdded(null);
    void act(async () => {
      await teamsClient.addCredit(team, amount, sent);
      key.current = "";
      setTyped("");
      setAdded(dollars(amount));
    });
  };
  return <form onSubmit={give} className="space-y-2">
    <div className="flex gap-2">
      <Input inputMode="decimal" aria-label="Dollars to add from your credit" placeholder="Dollars, for example 5" value={typed} onChange={(event) => { key.current = ""; setTyped(event.target.value); }} className="h-11 min-w-0 flex-1" />
      <Button type="submit" variant="accent" className={TAP} disabled={busy || !good}>Add credit</Button>
    </div>
    <p className="text-xs text-muted-foreground">From your own credit{mine.data ? ` (${dollars(mine.data.paid)})` : ""}. It cannot be taken back.</p>
    {added ? <p role="status" className="text-sm">Added {added}.</p> : null}
    <Problem text={problem} />
  </form>;
}

function LimitRow({ name, note, limit, editable, save }: { name: string; note: string; limit: number | null; editable: boolean; save: (limit: number | null) => Promise<unknown> }) {
  const shown = limit === null ? "" : String(limit / 1000);
  const [typed, setTyped] = useState<string | null>(null);
  const { busy, problem, act } = useAct(() => setTyped(null));
  const value = typed ?? shown;
  const next = value.trim() === "" ? null : units(value);
  const bad = value.trim() !== "" && next === null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!bad && next !== limit) void act(() => save(next));
  };
  return <li className="space-y-1 border-b border-border py-2">
    <p className="flex items-baseline justify-between gap-2 text-sm">
      <span className="min-w-0 truncate">{name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
    </p>
    {editable ? <form onSubmit={submit} className="flex gap-2">
      <Input inputMode="decimal" aria-label={`Monthly limit in dollars: ${name}`} aria-invalid={bad} placeholder="No monthly limit" value={value} onChange={(event) => setTyped(event.target.value)} className="h-11 min-w-0 flex-1" />
      <Button type="submit" variant="outline" className={TAP} disabled={busy || bad || next === limit}>Save</Button>
    </form> : null}
    <Problem text={problem} />
  </li>;
}

function Spend({ team, role, credit, reload }: { team: string; role: TeamRole; credit: TeamCredit; reload: () => void }) {
  // Who is what decides whose limit this person may set.
  const detail = useTeamRead(`team:${team}`, () => teamsClient.read(team));
  const fellows = useTeamStore((state) => state.controls?.fellows ?? false);
  const roleOf = (account: string) => detail.data?.members.find((member) => member.id === account)?.role;
  return <section className="space-y-1">
    <h3 className="text-sm font-medium">Spending this month</h3>
    <p className="text-xs text-muted-foreground">A limit is in dollars a month. Leave it empty for no limit.</p>
    <ul>
      <LimitRow name="The whole team" note={spentOf(credit)} limit={credit.limit} editable save={async (limit) => { await teamsClient.setLimit(team, limit); reload(); }} />
      {fellows || credit.fellow.spent > 0 ? <LimitRow name="The team’s Fellow, by itself" note={spentOf(credit.fellow)} limit={credit.fellow.limit} editable save={async (limit) => { await teamsClient.setFellowLimit(team, limit); reload(); }} /> : null}
      {credit.members.map((member) => <LimitRow key={member.id} name={member.name} note={spentOf(member)} limit={member.limit}
        editable={role === "owner" || roleOf(member.id) === "member"}
        save={async (limit) => { await teamsClient.setMemberLimit(team, member.id, limit); reload(); }} />)}
    </ul>
  </section>;
}

function Allowed({ team }: { team: string }) {
  const controls = useTeamStore((state) => state.controls);
  const [models, setModels] = useState<Model[]>(cachedModels);
  const [listProblem, setListProblem] = useState<string | null>(null);
  const { busy, problem, act } = useAct(() => {});
  useEffect(() => {
    void useTeamStore.getState().readControls();
    let stale = false;
    listModels().then((list) => { if (!stale) setModels(list); }, (failure) => { if (!stale) setListProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [team]);
  if (!controls) return <Loading />;
  const save = (next: TeamControls) => void act(async () => {
    await teamsClient.saveControls(team, next);
    useTeamStore.getState().setControls(next);
  });
  const on = (id: string) => controls.models === null || controls.models.includes(id);
  const toggle = (id: string, allow: boolean) => {
    const now = controls.models ?? models.map((model) => model.id);
    const next = allow ? [...new Set([...now, id])] : now.filter((other) => other !== id);
    // Every one of them is "all", so a new model is included too.
    save({ ...controls, models: models.every((model) => next.includes(model.id)) ? null : next });
  };
  const chosen = models.filter((model) => on(model.id)).length;
  const row = "flex min-h-11 items-center gap-3 text-sm";
  const pick = "h-11 min-w-0 max-w-[60%] rounded-lg border border-input bg-transparent px-2 text-sm";
  return <section className="space-y-1">
    <h3 className="text-sm font-medium">What the team may use</h3>
    <label className={row}>
      <input type="checkbox" className="size-5 accent-accent" checked={controls.webSearch} disabled={busy} onChange={(event) => save({ ...controls, webSearch: event.target.checked })} />
      <span className="flex-1">Web search <span className="text-xs text-muted-foreground">(each search uses team credit)</span></span>
    </label>
    <label className={row}>
      <input type="checkbox" className="size-5 accent-accent" checked={controls.fellows} disabled={busy} onChange={(event) => save({ ...controls, fellows: event.target.checked })} />
      <span className="flex-1">Fellows <span className="text-xs text-muted-foreground">(work on a schedule, on team credit)</span></span>
    </label>
    {controls.fellows ? <div className="space-y-1 pl-8">
      <label className={row}>
        <span className="flex-1">Each member’s own</span>
        <select className={pick} value={controls.fellowsEach} disabled={busy} onChange={(event) => save({ ...controls, fellowsEach: Number(event.target.value) })}>
          <option value={0}>None, only the shared one</option>
          {[1, 2, 3].map((count) => <option key={count} value={count}>Up to {count}</option>)}
        </select>
      </label>
      <label className={row}>
        <span className="flex-1">A task runs at most</span>
        <select className={pick} value={controls.fellowsEvery} disabled={busy} onChange={(event) => save({ ...controls, fellowsEvery: Number(event.target.value) })}>
          <option value={15}>Every 15 minutes</option>
          <option value={60}>Every hour</option>
          <option value={1440}>Once a day</option>
        </select>
      </label>
    </div> : null}
    <p className="pt-2 text-xs text-muted-foreground">Models</p>
    <Problem text={problem ?? listProblem} />
    <ul>{models.map((model) => <li key={model.id}>
      <label className={row}>
        {/* The last one stays: a team with no model could not talk to Tara. */}
        <input type="checkbox" className="size-5 accent-accent" checked={on(model.id)} disabled={busy || (chosen <= 1 && on(model.id))} onChange={(event) => toggle(model.id, event.target.checked)} />
        <span className="min-w-0 flex-1 truncate">{model.id}</span>
      </label>
    </li>)}</ul>
  </section>;
}

function Activity({ team }: { team: string }) {
  const first = useTeamRead(`activity:${team}`, () => teamsClient.activity(team));
  const [older, setOlder] = useState<{ events: TeamEvent[]; more: boolean } | null>(null);
  const { busy, problem, act } = useAct(() => {});
  const events = [...(first.data?.events ?? []), ...(older?.events ?? []).filter((event) => !first.data?.events.some((other) => other.id === event.id))];
  const more = older ? older.more : first.data?.more;
  const next = () => void act(async () => {
    const page = await teamsClient.activity(team, events.at(-1)?.id);
    setOlder({ events: [...events, ...page.events], more: page.more });
  });
  return <section className="space-y-1">
    <h3 className="text-sm font-medium">Activity</h3>
    <Problem text={first.problem ?? problem} />
    {!first.data ? (first.problem ? null : <Loading />) : events.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : <ul>{events.map((event) => <li key={event.id} className="border-b border-border py-2 text-sm break-words">
      {eventWords(event)} <span className="text-xs text-muted-foreground">· {ago(event.at)}</span>
    </li>)}</ul>}
    {more ? <Button type="button" variant="outline" className={TAP} disabled={busy} onClick={next}>Show older</Button> : null}
  </section>;
}
