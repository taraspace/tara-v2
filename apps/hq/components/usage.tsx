"use client";

import Link from "next/link";
import { useState } from "react";

import { Loading } from "@/components/loading";
import { Button, Panel, Stat, Table } from "@/components/ui";
import type { Usage as Numbers, UsagePerson } from "@/lib/api";
import { count, dollars } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const WINDOWS = [1, 7, 30, 90];

/** Who a row is about: a link to the account when HQ named them, else the start of the id. */
function Who({ person }: { person: UsagePerson }) {
  if (person.email === undefined) return <span className="font-mono text-muted-foreground">{person.id.slice(0, 8)}</span>;
  return (
    <Link href={`/accounts/${person.id}`} className="hover:underline">
      {person.name || person.email || person.id.slice(0, 8)}
      {person.name && person.email ? <span className="ml-2 text-muted-foreground">{person.email}</span> : null}
    </Link>
  );
}

export function Usage() {
  const [days, setDays] = useState(7);
  const { data, error, reload } = useLoad<Numbers>(`/usage?days=${days}`);
  const choose = (
    <div className="flex gap-1">
      {WINDOWS.map((value) => (
        <Button key={value} size="sm" variant={value === days ? "primary" : "outline"} aria-pressed={value === days} onClick={() => setDays(value)}>
          {value === 1 ? "24 hours" : `${value} days`}
        </Button>
      ))}
    </div>
  );
  if (!data) return <><div className="flex justify-end">{choose}</div><Loading error={error} retry={reload} /></>;
  const most = Math.max(1, ...data.daily.map((day) => day.cost));
  return (
    <>
      <div className="flex justify-end">{choose}</div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Model requests" value={count(data.ai.requests)} note={`${count(data.ai.failed)} failed`} />
        <Stat label="People using models" value={count(data.ai.people)} />
        <Stat label="Tokens" value={count(data.ai.input_tokens + data.ai.output_tokens)} note={`${count(data.ai.input_tokens)} in, ${count(data.ai.output_tokens)} out, ${count(data.ai.reasoning_tokens)} reasoning`} />
        <Stat label="Model cost charged" value={dollars(data.ai.cost)} />
      </div>
      {data.credit ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Stat label="Paid credit added" value={dollars(data.credit.added)} note="Bought, granted or redeemed; not refunds" />
          <Stat label="Paid credit spent" value={dollars(data.credit.spent)} note="What people were really charged, after refunds" />
        </div>
      ) : null}
      <Panel title="By day">
        <Table head={["Day", "Requests", "People", "Cost", ""]} rows={data.daily.length} empty="No model requests in this window.">
          {data.daily.map((day) => (
            <tr key={day.day}>
              <td>{day.day}</td>
              <td>{count(day.requests)}</td>
              <td>{count(day.people)}</td>
              <td>{dollars(day.cost)}</td>
              <td className="w-1/3">
                <div className="h-2 rounded-full bg-accent" style={{ width: `${Math.max(2, (day.cost / most) * 100)}%` }} aria-hidden />
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="By model and source">
        <Table head={["Model", "Source", "Requests", "People", "Tokens in", "Tokens out", "Cost"]} rows={data.models.length} empty="No model requests in this window.">
          {data.models.map((row) => (
            <tr key={`${row.model} ${row.source}`}>
              <td className="font-mono">{row.model}</td>
              <td>{row.source}</td>
              <td>{count(row.requests)}</td>
              <td>{count(row.people)}</td>
              <td>{count(row.input_tokens)}</td>
              <td>{count(row.output_tokens)}</td>
              <td>{dollars(row.cost)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Who uses models most">
        <Table head={["Person", "Requests", "Tokens", "Cost"]} rows={data.top_ai.length} empty="No model requests in this window.">
          {data.top_ai.map((row) => (
            <tr key={row.id}>
              <td><Who person={row} /></td>
              <td>{count(row.requests)}</td>
              <td>{count(row.tokens)}</td>
              <td>{dollars(row.cost)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      {data.credit ? (
        <>
          <Panel title="Credit by kind">
            <Table head={["Kind", "Status", "Operations", "People", "Charged"]} rows={data.credit.kinds.length} empty="No credit moved in this window.">
              {data.credit.kinds.map((row) => (
                <tr key={`${row.kind} ${row.status}`}>
                  <td className="font-mono">{row.kind}</td>
                  <td>{row.status}</td>
                  <td>{count(row.operations)}</td>
                  <td>{count(row.people)}</td>
                  <td>{dollars(row.charged)}</td>
                </tr>
              ))}
            </Table>
          </Panel>
          <Panel title="Who spends most credit">
            <Table head={["Person", "Spent", "Balance now"]} rows={data.credit.top.length} empty="No paid credit spent in this window.">
              {data.credit.top.map((row) => (
                <tr key={row.id}>
                  <td><Who person={row} /></td>
                  <td>{dollars(row.spent)}</td>
                  <td>{dollars(row.balance)}</td>
                </tr>
              ))}
            </Table>
          </Panel>
        </>
      ) : null}
    </>
  );
}
