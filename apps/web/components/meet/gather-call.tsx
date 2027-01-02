"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { gatherClient, HOLD_SECONDS, type GatherRoom } from "@/lib/gather/client";

/** Pieces of a Meet room that only show when the room is hosting a Gather call. */

const MINUTE = 60_000;
const WARN_MINUTES = 5;

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

const withWhom = (gather: GatherRoom) => gather.people;
const list = (names: string[]) => names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** One line above the video: what the call is about, who it is with, and the time left. The call never closes itself. */
export function GatherStrip({ gather }: { gather: GatherRoom }) {
  const now = useNow(15_000);
  const left = Math.ceil((Date.parse(gather.endsAt) - now) / MINUTE);
  const people = withWhom(gather);
  const time = left <= 0 ? "Time is up. Stay as long as you like." : `${left} min left`;
  return <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 text-sm">
    <p className="min-w-0 flex-1 truncate font-medium" title={gather.title}>{gather.title}</p>
    {people.length ? <p className="text-muted-foreground">with {list(people)}</p> : null}
    <p role={left <= WARN_MINUTES ? "status" : undefined} className={`inline-flex items-center gap-1 tabular-nums ${left <= WARN_MINUTES ? "font-medium text-accent" : "text-muted-foreground"}`}>
      <Clock className="size-4" aria-hidden="true" />{time}
    </p>
  </div>;
}

/**
 * After leaving a Gather call: how it went, Rejoin (a Drop-in seat is held for two minutes), "meet again" for a
 * Meet-now call, and the way back into Gather or straight into the queue for someone new.
 */
export function AfterCall({ gather, leftAt, talkedMinutes, error, onRejoin }: {
  gather: GatherRoom; leftAt: number; talkedMinutes: number; error: string | null; onRejoin: (seatGone: boolean) => Promise<void>;
}) {
  const now = useNow(1000);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState<"again" | "not_again" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const holds = gather.kind === "open" && !gather.isHost;
  const held = Math.max(0, HOLD_SECONDS - Math.floor((now - leftAt) / 1000));
  const people = withWhom(gather);

  const rejoin = async () => {
    setBusy(true); setProblem(null);
    try { await onRejoin(holds && held === 0); }
    catch (cause) { setProblem(errorText(cause, "Could not rejoin.")); setBusy(false); }
  };
  const answer = async (choice: "again" | "not_again") => {
    if (gather.kind === "open") return;
    setProblem(null);
    try { await gatherClient.answer(gather.meetingId, choice); setAgain(choice); }
    catch (cause) { setProblem(errorText(cause)); }
  };
  const leaveForGood = async () => {
    setBusy(true);
    if (gather.kind !== "open") return;
    try { await gatherClient.changeDropIn(gather.openId, "leave"); } catch { /* the seat frees itself in two minutes anyway */ }
    router.push("/gather");
  };

  return <div className="flex min-h-full items-center justify-center px-4 py-10">
    <div className="w-full max-w-md space-y-8 text-center">
      <div className="space-y-2">
        <h1 className="text-3xl font-normal tracking-tight">You left the call</h1>
        <p className="text-muted-foreground text-pretty">
          {people.length ? `You talked with ${list(people)}` : "You were in the call"}{talkedMinutes ? ` for ${talkedMinutes} min` : ""}.
        </p>
        <p className="text-sm text-muted-foreground text-pretty">{gather.title}</p>
      </div>

      <div className="space-y-2">
        <Button type="button" variant="accent" size="lg" className="min-h-12 rounded-full px-8" disabled={busy} onClick={() => void rejoin()}>
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : null}Rejoin
        </Button>
        {holds ? <p className="text-sm tabular-nums text-muted-foreground">{held ? `Your seat is held for ${clock(held)}.` : "Your seat was given back. Rejoin if there is still room."}</p> : null}
        {problem || error ? <p role="alert" className="text-sm text-destructive">{problem ?? error}</p> : null}
      </div>

      {gather.kind !== "open" && people.length ? <div className="space-y-3 border-y border-border py-6">
        <p className="font-medium">Would you meet {list(people)} again?</p>
        {again ? <p role="status" className="text-sm text-muted-foreground text-pretty">{again === "again" ? `Saved. If ${list(people)} says yes too, you will be in each other's circle.` : "Saved. Only you see this."}</p>
          : <div className="flex justify-center gap-2">
            <Button type="button" variant="outline" onClick={() => void answer("again")}>Yes</Button>
            <Button type="button" variant="ghost" onClick={() => void answer("not_again")}>Not really</Button>
          </div>}
      </div> : null}

      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" nativeButton={false} render={<Link href="/gather?meet=now" />}>Meet someone else now</Button>
        <Button variant="ghost" nativeButton={false} render={<Link href="/gather" />}>Back to Gather</Button>
        {holds && held ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void leaveForGood()}>Give my seat back</Button> : null}
      </div>
    </div>
  </div>;
}
