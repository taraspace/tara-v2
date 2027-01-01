"use client";

/** A server the person already has, from any company: say where it is, run one command on it, and Tara is in. */
import { useState, type FormEvent } from "react";
import { Plug } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";

import { confirmAction } from "@/components/confirm-host";
import { card, CopyText, quiet } from "@/components/panel/servers-parts";
import type { useAct } from "@/components/panel/use-act";
import { errorText } from "@/lib/api";
import { serversClient as client, signIn, type Server } from "@/lib/servers/client";
import { cn } from "@/lib/utils";

export function ConnectServer({ taken, onMade }: { taken: string[]; onMade: (server: Server) => void }) {
  const [where, setWhere] = useState("");
  const [name, setName] = useState(() => { let n = 1; while (taken.includes(n === 1 ? "My VPS" : `My VPS ${n}`)) n += 1; return n === 1 ? "My VPS" : `My VPS ${n}`; });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const found = signIn(where);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!found) return;
    setBusy(true);
    setProblem(null);
    try { onMade(await client.connect({ name: name.trim(), ...found })); }
    catch (failure) { setProblem(errorText(failure)); }
    finally { setBusy(false); }
  };
  return <form onSubmit={submit} className={cn(card, "mx-auto max-w-xl space-y-5 p-6")}>
    <div className="space-y-1"><h3 className="text-xl font-medium">Connect a server you have</h3>
      <p className="text-sm text-muted-foreground">From any company. Tara can then work on it and use its power. It costs nothing here.</p></div>
    <label className="block space-y-1.5"><span className="text-sm font-medium">How do you sign in to it?</span>
      <Input required autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="root@203.0.113.5" value={where} onChange={(event) => setWhere(event.target.value)} className="font-mono" />
      <span className={cn(quiet, "block")}>{where.trim() && !found ? "Write it like root@203.0.113.5, or paste the whole ssh command." : found ? `Signs in as ${found.user}${found.port === 22 ? "" : `, on port ${found.port}`}.` : "The address is in your provider's panel. No password is needed."}</span></label>
    <label className="block space-y-1.5"><span className="text-sm font-medium">Name</span><Input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <Button type="submit" variant="accent" disabled={busy || !found || !name.trim()}><Plug aria-hidden="true" />{busy ? "Making a key…" : "Next"}</Button>
  </form>;
}

/** The one thing left to do on the server itself. */
export function NotYet({ server, onDone }: { server: Server; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setProblem(null);
    try { await client.live(server.id); onDone(); }
    // The core repeats the command, which is already on the screen.
    catch (failure) { setProblem(errorText(failure).split(". Not connected yet")[0]); }
    finally { setBusy(false); }
  };
  return <section className={cn(card, "space-y-4 p-6")}>
    <div className="space-y-1"><h3 className="text-xl font-medium">Let Tara in</h3>
      <p className="text-sm text-muted-foreground">Sign in to the server as <code>{server.sshUser}</code> the way you always do, and run this once. It adds a key that is only Tara&apos;s, and you can take it back any time.</p></div>
    <p className="flex items-start gap-1 rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all"><span className="min-w-0 flex-1">{server.setup}</span><CopyText text={server.setup ?? ""} label="Copy the command" /></p>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <Button type="button" variant="accent" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "I ran it, check now"}</Button>
  </section>;
}

export function Disconnect({ server, busy, act, onGone }: { server: Server; busy: boolean; act: ReturnType<typeof useAct>["act"]; onGone: () => void }) {
  return <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: `Disconnect ${server.name}?`, description: "Tara can no longer work on it. Everything on the server stays.", confirm: "Disconnect" })
    .then((yes) => { if (yes) void act(async () => { await client.disconnect(server.id); onGone(); }); })}>Disconnect</Button>;
}
