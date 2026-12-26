"use client";

import { useEffect, useState, type FormEvent } from "react";

import { confirmAction } from "@/components/confirm-host";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Skeleton } from "@tara/ui/ui/skeleton";
import { errorText } from "@/lib/api";
import { messagesClient, type Profile } from "@/lib/messages/client";

/** What is typed, as the core keeps it (`crates/people`): lower case, no `@`, no spaces. */
const cleaned = (text: string) => text.replace(/[@\s]/g, "").toLowerCase();

/** The person's own @tag: one owner each. It is the handle Messages, Calendar and the leaderboard already use. */
export function TagSetting() {
  const [own, setOwn] = useState<Profile["profile"]>();
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let stale = false;
    messagesClient.me().then(
      ({ profile }) => { if (!stale) { setOwn(profile); setTag(profile.handle ?? ""); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [round]);

  const save = async (change: { handle?: string; listed?: boolean }, done: (profile: Profile["profile"]) => string) => {
    setBusy(true);
    setProblem(null);
    setNote(null);
    try {
      const { profile } = await messagesClient.save(change);
      setOwn(profile);
      if (change.handle) setTag(profile.handle ?? "");
      setNote(done(profile));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  const claim = async (event: FormEvent) => {
    event.preventDefault();
    if (own?.handle && !await confirmAction({
      title: `Change to @${tag}?`,
      description: `@${own.handle} becomes free, and anyone can claim it.`,
      confirm: "Change tag",
    })) return;
    await save({ handle: tag }, (profile) => `@${profile.handle} is yours.`);
  };

  return <div className="space-y-3 border-t border-border pt-5">
    <div>
      <label htmlFor="account-tag" className="text-sm font-medium">Your tag</label>
      <p id="account-tag-note" className="mt-1 text-sm text-muted-foreground">One name that is only yours, like @aungkomyint. 3 to 30 letters, digits, - or _.</p>
    </div>
    {own ? <>
      <form onSubmit={(event) => void claim(event)} className="flex gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center pb-0.5 text-base text-muted-foreground md:text-sm">@</span>
          <Input id="account-tag" aria-describedby="account-tag-note" className="pl-7" placeholder="yourname" maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false} value={tag} onChange={(event) => { setTag(cleaned(event.target.value)); setNote(null); setProblem(null); }} />
        </div>
        <Button type="submit" variant="accent" disabled={busy || tag.length < 3 || tag === own.handle}>{busy ? "Saving…" : own.handle ? "Change" : "Claim"}</Button>
      </form>
      {own.handle ? <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-accent" checked={own.listed} disabled={busy} onChange={(event) => void save({ listed: event.target.checked }, (profile) => profile.listed ? "Members can find you now." : "Members can no longer find you.")} />
        <span>Let members see my tag, find me and write to me</span>
      </label> : null}
      {own.handle && own.listed ? <p className="text-sm text-muted-foreground">Anyone here can now tell Tara “say hi to @{own.handle}”, and you can do the same with their tag.</p> : null}
    </> : problem ? <Button variant="outline" size="sm" onClick={() => setRound((now) => now + 1)}>Try again</Button> : <Skeleton className="h-10 w-full sm:max-w-xs" />}
    {note ? <p role="status" className="text-sm text-muted-foreground">{note}</p> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </div>;
}
