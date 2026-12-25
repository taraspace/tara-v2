"use client";

import { useState, type FormEvent } from "react";

import { useAct } from "@/components/panel/use-act";
import { Problem, TAP } from "@/components/teams/shared";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { teamsClient } from "@/lib/teams/client";

export function InviteForm({ team, onInvited, autoFocus }: { team: string; onInvited: () => void; autoFocus?: boolean }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const { busy, problem, act } = useAct(onInvited);
  const invite = (event: FormEvent) => {
    event.preventDefault();
    const to = email.trim();
    if (!to) return;
    setSent(null);
    void act(async () => {
      await teamsClient.invite(team, to);
      setSent(to);
      setEmail("");
    });
  };
  return <form onSubmit={invite} className="space-y-2">
    <div className="flex gap-2">
      <Input type="email" autoFocus={autoFocus} required maxLength={254} aria-label="Email to invite" placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11 min-w-0 flex-1" />
      <Button type="submit" variant="accent" className={TAP} disabled={busy || !email.trim()}>Invite</Button>
    </div>
    <p className="text-xs text-muted-foreground">They see the invitation when they sign in to Tara with this email. We do not send an email, so tell them.</p>
    {sent ? <p role="status" className="text-sm break-words">Invited {sent}.</p> : null}
    <Problem text={problem} />
  </form>;
}
