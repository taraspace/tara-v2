"use client";

import { Loading } from "@/components/loading";
import { Badge, Button, Notice, Panel, Stat, Table } from "@/components/ui";
import type { TeamView } from "@/lib/api";
import { count } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const when = (iso: string) => new Date(iso).toLocaleString();
const wait = (secs: number) => (secs < 60 ? `${secs} s` : `${Math.round(secs / 60)} min`);

/** TaraTeam's scheduler: whether it keeps up, and the runs that failed or were skipped in the last day, with why. */
export function Team() {
  const { data, error, reload } = useLoad<TeamView>("/team");
  if (!data) return <Loading error={error} retry={reload} />;
  const hour = Object.entries(data.lastHour).map(([status, n]) => `${count(n)} ${status}`).join(", ") || "nothing finished";
  return (
    <>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={reload}>Refresh</Button>
      </div>
      {data.behind && <Notice>Runs have waited {wait(data.oldestWaitSecs)}: the scheduler is behind, or no core copy is running it.</Notice>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Waiting to start" value={count(data.waiting)} note={data.waiting ? `oldest ${wait(data.oldestWaitSecs)}` : "none"} />
        <Stat label="Running now" value={count(data.running)} note={`last hour: ${hour}`} />
        <Stat label="Agents" value={count(data.agents.live)} note={`${count(data.agents.on)} on, ${count(data.agents.paused)} paused by failures, ${count(data.agents.accounts)} members`} />
      </div>
      <Panel title="Failed or skipped, last day">
        <Table head={["When", "Outcome", "Why", "Kind", "Tries", "Account"]} rows={data.problems.length} empty="Nothing failed or was skipped.">
          {data.problems.map((problem) => (
            <tr key={problem.runId}>
              <td>{when(problem.at)}</td>
              <td><Badge tone={problem.status === "failed" ? "bad" : "warn"}>{problem.status}</Badge></td>
              <td>{problem.reason ?? "–"}</td>
              <td>{problem.kind}</td>
              <td>{problem.tries}</td>
              <td className="font-mono text-[11px]">{problem.accountId}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
