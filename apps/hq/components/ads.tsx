"use client";

import Link from "next/link";
import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { Badge, Button, Field, Input, Notice, Panel, Table } from "@/components/ui";
import { hq, type AdsBoard } from "@/lib/api";
import { dollars, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

type Profile = AdsBoard["profiles"][number];
type Payout = AdsBoard["payouts"][number];

type Acting = { kind: "profile"; approve: boolean; item: Profile } | { kind: "payout"; approve: boolean; item: Payout };

function Who({ account, email }: { account: string; email: string }) {
  return (
    <Link className="underline-offset-4 hover:underline" href={`/accounts/${account}`}>
      {email}
    </Link>
  );
}

export function Ads() {
  const { data, error, reload } = useLoad<AdsBoard>("/ads");
  const [acting, setActing] = useState<Acting>();
  const [done, setDone] = useState<string>();
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");

  if (!data) return <Loading error={error} retry={reload} />;
  const waitingProfiles = data.profiles.length;
  const waitingPayouts = data.payouts.filter((p) => p.status === "pending").length;
  const needsReference = acting?.kind === "payout" && acting.approve;
  const needsNote = acting !== undefined && !acting.approve;

  function open(next: Acting) {
    setNote("");
    setReference("");
    setActing(next);
  }

  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel title="Totals">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div>
            Advertisers spent <div className="text-lg font-medium">{dollars(data.spent)}</div>
          </div>
          <div>
            Creators earned <div className="text-lg font-medium">{dollars(data.earned)}</div>
          </div>
          <div>
            Paid out <div className="text-lg font-medium">{dollars(data.paid)}</div>
          </div>
          <div>
            Waiting in payouts <div className="text-lg font-medium">{dollars(data.held)}</div>
          </div>
        </div>
      </Panel>

      <Panel title={`Payment profiles${waitingProfiles ? ` (${waitingProfiles} waiting)` : ""}`}>
        <p className="mb-3 text-sm text-muted-foreground">
          Check that the holder and details are real and belong to the creator. An approved profile lets them ask for payouts; changing it sends it back here.
        </p>
        <Table head={["Creator", "Method", "Holder", "Details", "Earned", "Sent", ""]} rows={data.profiles.length} empty="No profiles waiting.">
          {data.profiles.map((item) => (
            <tr key={item.account}>
              <td>
                <Who account={item.account} email={item.email} />
              </td>
              <td>{item.method}</td>
              <td>{item.holder}</td>
              <td className="max-w-xs whitespace-pre-wrap break-all font-mono text-xs">{item.details}</td>
              <td>{dollars(item.earned)}</td>
              <td className="whitespace-nowrap text-sm text-muted-foreground">{when(item.at)}</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="outline" className="ml-1" onClick={() => open({ kind: "profile", approve: false, item })}>
                  Reject
                </Button>
                <Button size="sm" className="ml-1" onClick={() => open({ kind: "profile", approve: true, item })}>
                  Approve
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title={`Payouts${waitingPayouts ? ` (${waitingPayouts} waiting)` : ""}`}>
        <p className="mb-3 text-sm text-muted-foreground">
          Pay it outside Tara first, then press Paid with the payment&apos;s reference (one reference pays once). Reject gives the money back to the creator&apos;s balance.
        </p>
        <Table head={["Creator", "Amount", "Pay to", "Status", "Sent", ""]} rows={data.payouts.length} empty="No payouts yet.">
          {data.payouts.map((item) => (
            <tr key={item.id}>
              <td>
                <Who account={item.account} email={item.email} />
              </td>
              <td>{dollars(item.amount)}</td>
              <td className="text-sm">
                <div>
                  {item.method} · {item.holder}
                </div>
                <div className="max-w-xs whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">{item.details}</div>
              </td>
              <td>
                <Badge tone={item.status === "paid" ? "good" : item.status === "pending" ? "plain" : "bad"}>{item.status}</Badge>
                {item.reference && <div className="font-mono text-xs text-muted-foreground">{item.reference}</div>}
              </td>
              <td className="whitespace-nowrap text-sm text-muted-foreground">{when(item.at)}</td>
              <td className="whitespace-nowrap text-right">
                {item.status === "pending" && (
                  <>
                    <Button size="sm" variant="outline" className="ml-1" onClick={() => open({ kind: "payout", approve: false, item })}>
                      Reject
                    </Button>
                    <Button size="sm" className="ml-1" onClick={() => open({ kind: "payout", approve: true, item })}>
                      Paid
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      {acting && (
        <ChangeDialog
          title={
            acting.kind === "profile"
              ? `${acting.approve ? "Approve" : "Reject"} the payment profile of ${acting.item.email}`
              : `${acting.approve ? "Mark paid" : "Reject"} ${dollars(acting.item.amount)} for ${acting.item.email}`
          }
          action={acting.approve ? (acting.kind === "payout" ? "Mark paid" : "Approve") : "Reject"}
          danger={!acting.approve}
          ready={(!needsReference || reference.trim().length >= 3) && (!needsNote || note.trim().length >= 5)}
          onClose={() => setActing(undefined)}
          save={async (reason) => {
            const path = acting.kind === "profile" ? `/ads/profiles/${acting.item.account}` : `/ads/payouts/${acting.item.id}`;
            await hq(path, { approve: acting.approve, note: note.trim(), reference: reference.trim(), reason });
            setDone(acting.kind === "payout" && acting.approve ? "Marked paid." : acting.approve ? "Approved." : "Rejected.");
            setActing(undefined);
            reload();
          }}
        >
          {needsReference && acting.kind === "payout" && (
            <Field label="Payment reference" hint={`What ${acting.item.method} gave you for the ${dollars(acting.item.amount)} sent to ${acting.item.holder}.`}>
              <Input value={reference} maxLength={200} onChange={(event) => setReference(event.target.value)} />
            </Field>
          )}
          <Field label="Note to them" hint={needsNote ? "Required: they see why." : "Optional. They see it."}>
            <Input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </ChangeDialog>
      )}
    </>
  );
}
