"use client";

/** Branch, changes, commit, pull and pull request for a Code project kept on GitHub. Every rule is the core's
 * (`crates/code/src/git.rs`); this only asks and shows. Nothing here needs a running machine. */
import { confirmAction } from "@/components/confirm-host";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { ArrowDownToLine, GitBranch, GitCommitHorizontal, GitPullRequest } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";

export type Branches = { default: string; branches: string[]; current: string; currentOnGitHub: boolean };
export type Changes = { branch: string; onGitHub: boolean; empty: boolean; added: string[]; modified: string[]; deleted: string[] };
type Pr = { url: string; number: number; existing: boolean };

const run = (action: string, args: Record<string, unknown>) =>
  appsClient.run("code", action, args, { key: crypto.randomUUID(), yes: true }).then((answer) => answer.result as Record<string, unknown>);
const read = (action: string, args: Record<string, unknown>) =>
  appsClient.run("code", action, args, { key: crypto.randomUUID() }).then((answer) => answer.result as Record<string, unknown>);

export const total = (changes?: Changes) => (changes ? changes.added.length + changes.modified.length + changes.deleted.length : 0);

/** What a project's branch and changes are, and the things a person does with them. */
export function useGit(projectId: string, enabled: boolean, branch: string, onChanged: () => Promise<void>) {
  const [branches, setBranches] = useState<Branches>();
  const [changes, setChanges] = useState<Changes>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [pr, setPr] = useState<Pr>();

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const [b, c] = await Promise.all([read("branches", { projectId }), read("changes", { projectId })]);
      setBranches(b as unknown as Branches);
      setChanges(c as unknown as Changes);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, [projectId, enabled]);

  // The branch is part of the key: switching it reloads both.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPr(undefined);
    void load();
  }, [load, branch]);

  const act = async (name: string, action: string, args: Record<string, unknown>, after?: (answer: Record<string, unknown>) => void) => {
    setBusy(name);
    setError(undefined);
    try {
      const answer = await run(action, { projectId, ...args });
      after?.(answer);
      await onChanged();
      await load();
      return true;
    } catch (problem) {
      setError(errorText(problem));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  return {
    branches, changes, busy, error, pr, reload: load, clear: () => setError(undefined),
    commit: (message: string) => act("commit", "commit", { message }),
    pull: () => act("pull", "import_files", {}),
    switchTo: (name: string, discard = false) => act("switch", "switch_branch", { branch: name, discard }),
    create: (name: string) => act("switch", "switch_branch", { branch: name, create: true }),
    openPr: (title: string, body: string) => act("pr", "open_pr", { title, body }, (answer) => setPr(answer as unknown as Pr)),
  };
}
export type Git = ReturnType<typeof useGit>;

/** The branch the project is on, with the others to move to and a field for a new one. */
export function BranchMenu({ git, current }: { git: Git; current: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const pending = total(git.changes);

  const make = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && (await git.create(name.trim()))) {
      setName("");
      setOpen(false);
    }
  };
  const go = async (to: string) => {
    let discard = false;
    if (pending > 0) {
      if (!(await confirmAction({ title: `Switch to ${to}?`, description: `${pending} changed files are not committed and will be replaced.`, confirm: "Switch anyway", destructive: true }))) return;
      discard = true;
    }
    setOpen(false);
    await git.switchTo(to, discard);
  };

  return <div className="relative">
    <Button size="sm" variant="outline" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)} className="max-w-44">
      <GitBranch className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{git.busy === "switch" ? "Switching…" : current}</span><span aria-hidden>▾</span>
    </Button>
    {open
      ? <div className="absolute top-full right-0 z-20 mt-1 w-64 space-y-2 rounded-lg border border-border bg-popover p-2 shadow-md">
        <ul role="listbox" className="max-h-56 overflow-y-auto text-sm">
          {(git.branches?.branches ?? []).map((each) => <li key={each}>
            <button type="button" role="option" aria-selected={each === current} disabled={!!git.busy} onClick={() => each !== current && void go(each)}
              className={`flex min-h-10 w-full items-center gap-2 rounded px-2 text-left hover:bg-muted ${each === current ? "font-medium" : ""}`}>
              <span className="min-w-0 flex-1 truncate">{each}</span>
              {each === git.branches?.default ? <span className="text-xs text-muted-foreground">default</span> : null}
              {each === current ? <span aria-hidden>✓</span> : null}
            </button>
          </li>)}
          {git.branches && !git.branches.currentOnGitHub
            ? <li className="px-2 py-2 text-xs text-muted-foreground">{current} is not on GitHub yet. Your first commit makes it.</li>
            : null}
        </ul>
        <form onSubmit={make} className="flex gap-2 border-t border-border pt-2">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={`New branch from ${current}`} aria-label="New branch name" className="h-9" />
          <Button size="sm" variant="accent" type="submit" disabled={!name.trim() || !!git.busy}>Create</Button>
        </form>
      </div>
      : null}
  </div>;
}

const KIND = { added: "A", modified: "M", deleted: "D" } as const;

/** The changed files and the commit box, Pull, and the real pull request. */
export function ChangesPanel({ git, branch }: { git: Git; branch: string }) {
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [asking, setAsking] = useState(false);
  const { changes } = git;
  const count = total(changes);
  const rows = changes ? (["added", "modified", "deleted"] as const).flatMap((kind) => changes[kind].map((path) => ({ kind, path }))) : [];
  const isDefault = branch === git.branches?.default;

  const commit = async (event: FormEvent) => {
    event.preventDefault();
    if (await git.commit(message)) setMessage("");
  };
  const pull = async () => {
    if (count > 0 && !(await confirmAction({ title: "Pull from GitHub?", description: `Pulling replaces the project's files with ${branch} from GitHub, so ${count} uncommitted changes are lost.`, confirm: "Pull anyway", destructive: true }))) return;
    void git.pull();
  };

  return <section className="space-y-3 border-t border-border pt-3" aria-label="Changes">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-sm font-medium">Changes</h3>
      <span className="text-xs text-muted-foreground">
        {!changes ? "Checking…" : changes.empty ? "No files yet" : count > 0 ? `${count} not committed` : changes.onGitHub ? "Matches GitHub" : "Not on GitHub yet"}
      </span>
      <span className="flex-1" />
      <Button size="sm" variant="outline" disabled={!!git.busy} onClick={pull}><ArrowDownToLine aria-hidden="true" />{git.busy === "pull" ? "Pulling…" : "Pull"}</Button>
    </div>

    {rows.length
      ? <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border text-sm">
        {rows.map(({ kind, path }) => <li key={`${kind}:${path}`} className="flex items-center gap-2 px-2 py-1.5">
          <span className={`w-4 text-center font-mono text-xs ${kind === "deleted" ? "text-destructive" : kind === "added" ? "text-accent" : "text-muted-foreground"}`}>{KIND[kind]}</span>
          <span className="min-w-0 flex-1 truncate">{path}</span>
        </li>)}
      </ul>
      : null}

    {count > 0 || (changes && !changes.onGitHub && !changes.empty)
      ? <form onSubmit={commit} className="flex gap-2">
        <Input value={message} onChange={(event) => setMessage(event.target.value)} maxLength={200} placeholder="Commit message" aria-label="Commit message" />
        <Button variant="accent" type="submit" disabled={!!git.busy}><GitCommitHorizontal aria-hidden="true" />{git.busy === "commit" ? "Committing…" : `Commit to ${branch}`}</Button>
      </form>
      : null}

    {git.pr
      ? <p className="text-sm">
        {git.pr.existing ? "Pull request already open: " : "Pull request opened: "}
        <a href={git.pr.url} target="_blank" rel="noreferrer" className="text-accent underline">#{git.pr.number}</a>
      </p>
      : null}
    {!isDefault && count === 0 && changes?.onGitHub
      ? asking
        ? <form onSubmit={async (event) => { event.preventDefault(); if (await git.openPr(title, "")) setAsking(false); }} className="flex gap-2">
          <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} placeholder={`Title (optional) for ${branch} → ${git.branches?.default ?? "default"}`} aria-label="Pull request title" />
          <Button variant="accent" type="submit" disabled={!!git.busy}>{git.busy === "pr" ? "Opening…" : "Open"}</Button>
          <Button variant="ghost" type="button" onClick={() => setAsking(false)}>Cancel</Button>
        </form>
        : <Button size="sm" variant="outline" onClick={() => setAsking(true)}><GitPullRequest aria-hidden="true" />Open a pull request</Button>
      : null}
  </section>;
}
