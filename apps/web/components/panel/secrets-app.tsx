"use client";

/** Secrets: the member's vault. Values are pasted and read only here, sent straight to the core (`/v1/secrets`) and
 * never into a chat; Tara uses them by name as `{{secret.NAME}}`. When Tara asks for one (`ask_for_secret`), this
 * opens with the form filled in. Every rule is the core's (`crates/secrets`). */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createTaraSecrets, type Secret, type SecretEvent, type SecretKind } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Textarea } from "@tara/ui/ui/textarea";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { token } from "@/lib/core";
import { usePanelStore } from "@/stores/panel-store";

const secrets = createTaraSecrets({
  baseUrl: "",
  token,
});

const KINDS: [SecretKind, string][] = [["api_key", "API key"], ["token", "Token"], ["password", "Password"], ["ssh_key", "SSH key"], ["other", "Other"]];
const kindName = (kind: string) => KINDS.find(([value]) => value === kind)?.[1] ?? kind;
const DID: Record<SecretEvent["action"], string> = { set: "saved", generate: "made", reveal: "showed", use: "used", change: "changed", archive: "archived", restore: "brought back" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");
/** A shown value hides itself again after this long. */
const SHOWN_MS = 30_000;

export function SecretsApp() {
  const ask = usePanelStore((state) => state.secretAsk);
  const setAsk = usePanelStore((state) => state.setSecretAsk);
  const changed = usePanelStore((state) => state.changed);
  const [list, setList] = useState<{ available: boolean; secrets: Secret[] }>();
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState<{ name: string; kind: SecretKind; asked: boolean } | null>(null);
  const [making, setMaking] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await secrets.list(archived));
    } catch (problem) {
      setError(errorText(problem));
    }
  }, [archived]);
  useEffect(() => {
    let stale = false;
    secrets.list(archived).then(
      (found) => { if (!stale) setList(found); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [archived, changed]);

  // Tara asked for a secret: open the form with its name.
  useEffect(() => {
    if (!ask) return;
    // A one-time request from Tara (the panel store), taken and cleared here; not state derived from props.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAdding({ name: ask.name, kind: (KINDS.some(([value]) => value === ask.kind) ? ask.kind : "api_key") as SecretKind, asked: true });
    setMaking(false);
    setArchived(false);
    setAsk(null);
  }, [ask, setAsk]);

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        Keys, passwords and tokens kept sealed. Tara uses them by name for you and never sees them; anything that comes back holding one is hidden before Tara reads it. Never paste a secret into a chat.
      </p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {list && !list.available ? <p className="text-sm text-muted-foreground">The vault is off on this server.</p> : null}
      {adding
        ? <AddSecret start={adding} onDone={() => { setAdding(null); void load(); }} onCancel={() => setAdding(null)} />
        : making
          ? <MakeKey onDone={() => void load()} onClose={() => setMaking(false)} />
          : <div className="flex flex-wrap gap-2">
            <Button variant="accent" onClick={() => setAdding({ name: "", kind: "api_key", asked: false })}>Add a secret</Button>
            <Button variant="outline" onClick={() => setMaking(true)}>Make an SSH key</Button>
            <Button variant="ghost" onClick={() => setArchived(!archived)}>{archived ? "Show current" : "Show archived"}</Button>
          </div>}
      {!list && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      <ul className="space-y-2">
        {list?.secrets.map((secret) => <Row key={secret.id} secret={secret} onChanged={() => void load()}
          onReplace={() => setAdding({ name: secret.name, kind: secret.kind, asked: false })} />)}
      </ul>
      {list && !list.secrets.length ? <p className="text-sm text-muted-foreground">{archived ? "Nothing archived." : "Nothing here yet. Add one, or Tara will ask when a job needs one."}</p> : null}
    </div>
  </ScrollArea>;
}

function AddSecret({ start, onDone, onCancel }: { start: { name: string; kind: SecretKind; asked: boolean }; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(start.name);
  const [kind, setKind] = useState<SecretKind>(start.kind);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [taraMayUse, setTaraMayUse] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await secrets.set({ name: name.trim(), kind, value, note: note.trim(), taraMayUse });
      setValue("");
      onDone();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  return <form onSubmit={submit} autoComplete="off" className="space-y-3 rounded-xl border border-border p-3">
    {start.asked ? <p className="text-sm">Tara asked for <code>{start.name}</code>. Paste it here: it goes to your vault, not the chat. Then tell Tara it is saved.</p> : null}
    <label className="block space-y-1">
      <span className="text-sm font-medium">Name</span>
      <Input required value={name} placeholder="GITHUB_TOKEN" pattern="[A-Z][A-Z0-9_]{0,63}" title="Capital letters, digits and _, starting with a letter"
        onChange={(event) => setName(event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} />
    </label>
    <fieldset className="flex flex-wrap gap-3">
      <legend className="mb-1 text-sm font-medium">Kind</legend>
      {KINDS.map(([each, label]) => <label key={each} className="flex items-center gap-1.5 text-sm">
        <input type="radio" name="kind" checked={kind === each} onChange={() => setKind(each)} />{label}
      </label>)}
    </fieldset>
    <label className="block space-y-1">
      <span className="text-sm font-medium">Value</span>
      {kind === "ssh_key"
        ? <Textarea required rows={5} spellCheck={false} value={value} onChange={(event) => setValue(event.target.value)} className="font-mono text-xs" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
        : <Input required type="password" spellCheck={false} value={value} onChange={(event) => setValue(event.target.value)} />}
    </label>
    <label className="block space-y-1">
      <span className="text-sm font-medium">Note <span className="font-normal text-muted-foreground">(optional)</span></span>
      <Input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="What it is for" />
    </label>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={taraMayUse} onChange={(event) => setTaraMayUse(event.target.checked)} />
      Tara may use it for me
    </label>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex gap-2">
      <Button type="submit" variant="accent" disabled={busy}>{busy ? "Saving…" : "Save to vault"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function MakeKey({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState("SSH_KEY");
  const [publicKey, setPublicKey] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const make = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      setPublicKey((await secrets.makeSshKey(name.trim())).publicKey);
      onDone();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  if (publicKey) {
    return <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm">Made. Its private half stays in the vault. Put this public half on a server or GitHub:</p>
      <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">{publicKey}</pre>
      <div className="flex gap-2">
        <Button size="sm" variant="accent" onClick={() => void navigator.clipboard.writeText(publicKey)}>Copy</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Done</Button>
      </div>
    </div>;
  }
  return <form onSubmit={make} className="space-y-2 rounded-xl border border-border p-3">
    <label className="block space-y-1">
      <span className="text-sm font-medium">Name</span>
      <Input required value={name} onChange={(event) => setName(event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} />
    </label>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex gap-2">
      <Button type="submit" variant="accent" disabled={busy}>{busy ? "Making…" : "Make key"}</Button>
      <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}

function Row({ secret, onChanged, onReplace }: { secret: Secret; onChanged: () => void; onReplace: () => void }) {
  const [shown, setShown] = useState<string>();
  // A shown value hides itself, so it is not left on a screen someone walks away from.
  useEffect(() => {
    if (shown === undefined) return;
    const timer = setTimeout(() => setShown(undefined), 30_000);
    return () => clearTimeout(timer);
  }, [shown]);
  const [events, setEvents] = useState<SecretEvent[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (shown === undefined) return;
    const timer = window.setTimeout(() => setShown(undefined), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  const run = async (work: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await work();
    } catch (problem) {
      setError(errorText(problem));
    }
  };

  return <li className="space-y-2 rounded-xl border border-border bg-card p-3">
    <div className="flex items-baseline justify-between gap-2">
      <code className="truncate text-sm font-medium">{secret.name}</code>
      <span className="text-xs text-muted-foreground">{kindName(secret.kind)} · v{secret.version}</span>
    </div>
    {secret.note ? <p className="text-xs text-muted-foreground">{secret.note}</p> : null}
    <p className="text-xs text-muted-foreground">Changed {when(secret.updatedAt)} · used by Tara {when(secret.usedAt)}</p>
    {secret.publicKey ? <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">{secret.publicKey}</pre> : null}
    {shown !== undefined ? <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">{shown}</pre> : null}
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      {secret.archived
        ? <Button size="sm" variant="outline" onClick={() => void run(async () => { await secrets.change(secret.id, { archived: false }); onChanged(); })}>Bring back</Button>
        : <>
          {shown === undefined
            ? <Button size="sm" variant="outline" onClick={() => void run(async () => setShown(await secrets.reveal(secret.id)))}>Show</Button>
            : <>
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(shown)}>Copy</Button>
              <Button size="sm" variant="ghost" onClick={() => setShown(undefined)}>Hide</Button>
            </>}
          <Button size="sm" variant="ghost" onClick={onReplace}>Replace</Button>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={secret.taraMayUse} onChange={(event) => void run(async () => { await secrets.change(secret.id, { taraMayUse: event.target.checked }); onChanged(); })} />
            Tara may use
          </label>
          <Button size="sm" variant="ghost" onClick={() => void run(async () => { await secrets.change(secret.id, { archived: true }); onChanged(); })}>Archive</Button>
        </>}
      <Button size="sm" variant="ghost" onClick={() => void run(async () => setEvents(events ? undefined : await secrets.history(secret.id)))}>{events ? "Hide history" : "History"}</Button>
    </div>
    {events
      ? <ul className="space-y-0.5 text-xs text-muted-foreground">
        {events.map((event, index) => <li key={index}>{when(event.at)}: {event.by === "tara" ? "Tara" : "You"} {DID[event.action] ?? event.action}{event.tool ? ` (${event.tool})` : ""}</li>)}
        {!events.length ? <li>Nothing yet.</li> : null}
      </ul>
      : null}
  </li>;
}
