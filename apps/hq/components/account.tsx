"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { Badge, Button, Field, Input, Notice, Panel, Stat, Table } from "@/components/ui";
import { hq, type AccountDetail } from "@/lib/api";
import { count, dollars, millis, units, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

function AddCredit({ account, onClose, onDone }: { account: AccountDetail; onClose: () => void; onDone: (message: string) => void }) {
  const [amount, setAmount] = useState("");
  // One key per opening, so pressing again after a lost answer cannot add the credit twice.
  const [key] = useState(() => crypto.randomUUID());
  const value = units(amount);
  const ready = value !== null && value <= 100_000;
  return (
    <ChangeDialog
      title="Add paid credit"
      action={ready ? `Add ${dollars(value)} to ${account.email}` : "Add credit"}
      ready={ready}
      onClose={onClose}
      save={async (reason) => {
        const result = await hq<{ added: boolean; paid: number }>(`/accounts/${account.id}/credit`, { amount: value, reason, key });
        onDone(result.added ? `Added. Paid credit is now ${dollars(result.paid)}.` : `This grant was already added before. Paid credit is ${dollars(result.paid)}.`);
      }}
    >
      <Field label="Dollars" hint="Up to $100 at a time, and $1,000 in 24 hours.">
        <Input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="10.00" autoFocus required />
      </Field>
    </ChangeDialog>
  );
}

export function AccountPage({ id }: { id: string }) {
  const me = useMe();
  const { data: account, error, reload } = useLoad<AccountDetail>(`/accounts/${encodeURIComponent(id)}`);
  const [open, setOpen] = useState<"credit" | "active">();
  const [done, setDone] = useState<string>();

  if (!account) return <Loading error={error} retry={reload} />;
  const finish = (message: string) => {
    setOpen(undefined);
    setDone(message);
    reload();
  };
  const own = account.id === me.id;

  return (
    <>
      <Link href="/accounts" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> Accounts
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            {account.name} {!account.active && <Badge tone="bad">Off</Badge>}
          </h2>
          <p className="text-xs break-all text-muted-foreground">
            {account.email} · {account.id} · joined {when(account.created_at)}
          </p>
        </div>
        {me.can("credit.add") && (!own || me.owner) && <Button onClick={() => setOpen("credit")}>Add paid credit</Button>}
        {me.can("accounts.disable") && !own && (
          <Button variant="outline" onClick={() => setOpen("active")}>
            {account.active ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>
      {done && <Notice tone="good">{done}</Notice>}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Paid credit" value={dollars(account.balance.paid)} />
        <Stat label="API keys in use" value={count(account.api_keys)} />
      </div>

      <Panel title="Credit movements">
        <Table head={["When", "Kind", "State", "Charged", "Held"]} rows={account.operations.length} empty="Nothing yet.">
          {account.operations.map((operation, index) => (
            <tr key={index}>
              <td className="whitespace-nowrap">{when(operation.at)}</td>
              <td>{operation.kind}</td>
              <td>{operation.status}</td>
              <td>{dollars(operation.charged)}</td>
              <td>{dollars(operation.held)}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Recent requests">
        <Table head={["When", "Model", "Result", "Time", "Cost"]} rows={account.requests.length} empty="No requests yet.">
          {account.requests.map((request, index) => (
            <tr key={index}>
              <td className="whitespace-nowrap">{when(request.at)}</td>
              <td className="font-mono">{request.model}</td>
              <td>
                <Badge tone={request.status < 400 ? "good" : "bad"}>{request.status}</Badge>
              </td>
              <td>{millis(request.latency_ms)}</td>
              <td>{request.cost === null ? "—" : dollars(request.cost)}</td>
            </tr>
          ))}
        </Table>
      </Panel>

      {open === "credit" && <AddCredit account={account} onClose={() => setOpen(undefined)} onDone={finish} />}
      {open === "active" && (
        <ChangeDialog
          title={account.active ? "Turn this account off" : "Turn this account on"}
          action={`${account.active ? "Turn off" : "Turn on"} ${account.email}`}
          danger={account.active}
          onClose={() => setOpen(undefined)}
          save={async (reason) => {
            await hq(`/accounts/${account.id}/active`, { active: !account.active, reason });
            finish(account.active ? "The account is off." : "The account is on.");
          }}
        />
      )}
    </>
  );
}
