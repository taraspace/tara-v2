"use client";

/** A code project's environment variables (`.env`). Names are listed; a value is typed once and never shown again. The
 * core seals it in the member's vault and writes the machine's `.env` when it opens; it is never in the project's
 * files, a commit, or Tara's reach (`crates/code`, `services/core/src/code_env_routes.rs`). */
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { KeyRound, Plus, Trash2 } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { errorText } from "@/lib/api";
import { authorization, failure } from "@/lib/core";

type Variable = { name: string; updatedAt: string };

export function CodeEnv({ projectId, running }: { projectId: string; running: boolean }) {
  const [variables, setVariables] = useState<Variable[] | null>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const base = `/v1/code/${encodeURIComponent(projectId)}/env`;

  const call = useCallback(async (path: string, init: RequestInit = {}) => {
    const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
    const response = await fetch(path, { ...init, headers });
    if (!response.ok) throw await failure(response);
    return response;
  }, []);

  const load = useCallback(async () => {
    try {
      setVariables(((await (await call(base)).json()) as { variables: Variable[] }).variables);
      setProblem(undefined);
    } catch (caught) {
      setProblem(errorText(caught));
      setVariables([]);
    }
  }, [base, call]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await call(base, { method: "PUT", body: JSON.stringify({ name: name.trim().toUpperCase(), value }) });
      setName("");
      setValue("");
      await load();
    } catch (caught) {
      setProblem(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (each: string) => {
    setBusy(true);
    try {
      await call(`${base}/${encodeURIComponent(each)}`, { method: "DELETE" });
      await load();
    } catch (caught) {
      setProblem(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return <section aria-label="Environment" className="space-y-2">
    <h3 className="px-1 text-sm font-medium">Environment</h3>
    <p className="px-1 text-xs text-muted-foreground">Secrets for this project&apos;s <code>.env</code>. A value is hidden once saved, never goes to GitHub or to Tara, and is written to the machine when it opens{running ? " (now, since it is running)" : ""}. Type a name again to replace its value.</p>
    {problem ? <p role="alert" className="px-1 text-xs text-destructive">{problem}</p> : null}
    <ul className="divide-y divide-border rounded-md border border-border">
      {variables === null ? <li className="px-3 py-2 text-xs text-muted-foreground">Loading…</li> : null}
      {variables?.length === 0 ? <li className="px-3 py-2 text-xs text-muted-foreground">No variables yet.</li> : null}
      {variables?.map((each) => <li key={each.name} className="flex items-center gap-2 px-3 py-1.5">
        <KeyRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <code className="min-w-0 flex-1 truncate text-xs">{each.name}</code>
        <span className="text-xs text-muted-foreground" aria-hidden="true">••••••••</span>
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${each.name}`} disabled={busy} onClick={() => void remove(each.name)}><Trash2 aria-hidden="true" /></Button>
      </li>)}
    </ul>
    <form onSubmit={add} className="flex flex-wrap gap-2">
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="NAME" aria-label="Variable name" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 basis-32 font-mono text-xs" />
      <Input value={value} onChange={(e) => setValue(e.target.value)} type="password" placeholder="Value" aria-label="Variable value" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 basis-40 text-xs" />
      <Button type="submit" variant="outline" disabled={busy || !name.trim() || !value}><Plus aria-hidden="true" />Add</Button>
    </form>
  </section>;
}
