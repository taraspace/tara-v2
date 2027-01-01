"use client";

/** A project's files in the editor VS Code is built on (Monaco). The files are the project's own, kept by the core
 * (`crates/files`), so they open with no machine running; a machine, when there is one, only adds the page and the
 * terminal, and a save is written to it too so what runs is what you see. */
import { confirmAction } from "@/components/confirm-host";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import Editor from "@monaco-editor/react";
import { useTheme } from "next-themes";
import { ArrowLeft, Braces, ChevronDown, ChevronRight, ChevronsDownUp, FileCode2, FileText, Folder, FolderOpen, Image as ImageIcon, FilePlus2, RefreshCw, Settings2 } from "lucide-react";
import { createTaraApps, createTaraSandboxes } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { PreviewControls, PreviewFrame, usePreview } from "@/components/panel/code-preview";
import { CodeTerminal } from "@/components/panel/code-terminal";

const FOLDER = "/home/user/project";
/** Larger files are not opened in the editor. */

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});
const code = (action: string, args: Record<string, unknown>, yes?: boolean) => apps.run("code", action, args, { key: crypto.randomUUID(), ...(yes ? { yes } : {}) }).then((answer) => answer.result as Record<string, unknown>);

const LANGUAGES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", json: "json",
  css: "css", scss: "scss", html: "html", md: "markdown", py: "python", rs: "rust", go: "go", java: "java", rb: "ruby",
  php: "php", sh: "shell", yml: "yaml", yaml: "yaml", toml: "ini", sql: "sql", c: "c", h: "c", cpp: "cpp", cs: "csharp",
  swift: "swift", kt: "kotlin", xml: "xml", svg: "xml", vue: "html", dockerfile: "dockerfile",
};
const language = (path: string) => {
  const name = path.split("/").pop()!.toLowerCase();
  return LANGUAGES[name === "dockerfile" ? "dockerfile" : name.split(".").pop() ?? ""] ?? "plaintext";
};

type Node = { name: string; path: string; children?: Node[] };

function tree(paths: string[]): Node[] {
  const root: Node = { name: "", path: "", children: [] };
  for (const path of paths) {
    let at = root;
    path.split("/").forEach((part, index, parts) => {
      const here = parts.slice(0, index + 1).join("/");
      let next = at.children!.find((child) => child.name === part);
      if (!next) {
        next = { name: part, path: here, ...(index < parts.length - 1 ? { children: [] } : {}) };
        at.children!.push(next);
      }
      at = next;
    });
  }
  const sort = (nodes: Node[]): Node[] =>
    nodes.sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name)).map((node) => (node.children ? { ...node, children: sort(node.children) } : node));
  return sort(root.children!);
}

async function findFiles(projectId: string) {
  const answer = (await code("list_files", { projectId })) as { files: { path: string }[] };
  return answer.files.map((file) => file.path);
}

export function CodeEditor({ projectId, sandboxId, name, onBack, onAsk, startOnPage, embedded, extra, github, actionsSlot }: { /** Files tab: put the file buttons in this element (the page's tab row) instead of a bar of their own. */ actionsSlot?: HTMLElement | null; /** A project kept on GitHub: its repository can be loaded into the files. */ github?: boolean; projectId?: string; sandboxId?: string | null; name: string; onBack: () => void; onAsk: (text: string) => void; /** A port to show the page of at once. */ startOnPage?: number;
  /** Inside a project page, which already has the back arrow and name: `files` shows only the code, `run` starts on the page. */
  embedded?: "files" | "run"; /** Extra controls placed in the header. */ extra?: React.ReactNode }) {
  /** The terminal starts when first shown and then stays, so the shell is kept while switching views. */
  const [seen, setSeen] = useState(false);
  const [view, setView] = useState<"code" | "both" | "preview" | "terminal">(startOnPage || embedded === "run" ? "preview" : "code");
  const [saves, setSaves] = useState(0);
  const { resolvedTheme } = useTheme();
  const [files, setFiles] = useState<string[]>();
  const [open, setOpen] = useState<string>();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const preview = usePreview(sandboxId ?? "", saves, startOnPage);
  /** The page alone: one slim bar, and the other views wait in its menu. */
  const page = view === "preview" && !!sandboxId;
  const look = (choice: typeof view) => { if (choice === "terminal") setSeen(true); setView(choice); };

  const list = useCallback(async () => {
    setError(undefined);
    try {
      setFiles(projectId ? await findFiles(projectId) : []);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, [projectId]);
  useEffect(() => {
    let stale = false;
    (projectId ? findFiles(projectId) : Promise.resolve([])).then(
      (found) => { if (!stale) setFiles(found); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [projectId]);

  const importFiles = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await code("import_files", { projectId }, true);
      await list();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const choose = async (path: string) => {
    if (text !== saved && !(await confirmAction({ title: "Leave without saving?", description: "This file has changes you have not saved.", confirm: "Leave", destructive: true }))) return;
    setBusy(true);
    setError(undefined);
    try {
      const content = String((await code("read_file", { projectId, path })).content);
      setOpen(path);
      setText(content);
      setSaved(content);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const save = useCallback(async () => {
    if (!open || !projectId || text === saved) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("write_file", { projectId, path: open, content: text });
      if (sandboxId) await sandboxes.writeFile(sandboxId, `${FOLDER}/${open}`, text).catch(() => undefined);
      setSaved(text);
      setSaves((count) => count + 1);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  }, [open, text, saved, projectId, sandboxId]);

  const remove = async () => {
    if (!open || !projectId) return;
    if (!(await confirmAction({ title: `Delete ${open}?`, description: "Tara keeps no copy.", confirm: "Delete file", destructive: true }))) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("delete_file", { projectId, path: open });
      setOpen(undefined);
      setText("");
      setSaved("");
      await list();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const [fresh, setFresh] = useState("");
  const [adding, setAdding] = useState(false);
  const [collapse, setCollapse] = useState(0);
  const make = async () => {
    const path = fresh.trim();
    if (!path || !projectId) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("write_file", { projectId, path, content: "" });
      setFresh("");
      setAdding(false);
      await list();
      setOpen(path);
      setText("");
      setSaved("");
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const nodes = useMemo(() => tree(files ?? []), [files]);

  const fileActions = <>
        <Button size="sm" variant="ghost" aria-label="Reload files" onClick={() => void list()}><RefreshCw /></Button>
        <Button size="sm" variant="outline" disabled={!open || busy} onClick={() => onAsk(`In the project "${name}", work on the file ${open}: `)}>Ask Tara</Button>
        <Button size="sm" variant="ghost" disabled={!open || busy} onClick={() => void remove()}>Delete</Button>
        <Button size="sm" variant="accent" disabled={!open || text === saved || busy} onClick={() => void save()}>Save file{text !== saved ? " •" : ""}</Button>
  </>;

  return <div className="flex min-h-0 flex-1 flex-col">
    {embedded === "files" && actionsSlot && open ? createPortal(fileActions, actionsSlot) : null}
    <div className={`items-center border-b border-border px-2 ${page ? "h-10 gap-0.5" : "gap-2 py-1.5"} ${embedded === "files" && (!open || actionsSlot) ? "hidden" : "flex"}`}>
      {embedded ? null : <Button size="icon-sm" variant="ghost" aria-label="Back to projects" title="Back to projects" onClick={onBack}><ArrowLeft /></Button>}
      <p className={`min-w-0 flex-1 truncate text-sm ${page ? "text-muted-foreground" : ""} ${embedded === "run" ? "hidden" : ""}`} title={page ? preview.url : undefined}>{embedded ? null : name}{open ? <span className="text-muted-foreground">{embedded ? "" : " / "}{open}{text !== saved ? " •" : ""}</span> : null}</p>
      {embedded === "run" ? <span className="flex-1" /> : extra}
      {page ? <PreviewControls preview={preview} onAsk={onAsk} views={[
        ...(projectId && embedded !== "run" ? [{ label: "Code", show: () => look("code") }, { label: "Code and page", show: () => look("both") }] : []),
        { label: "Terminal", show: () => look("terminal") },
      ]} /> : <span role="group" aria-label="View" className={`flex rounded-md border border-border ${embedded === "files" ? "hidden" : ""}`}>
        {(sandboxId ? (embedded === "run" || !projectId ? (["preview", "terminal"] as const) : (["code", "both", "preview", "terminal"] as const)) : (["code"] as const)).map((choice) => <Button key={choice} size="xs" variant={view === choice ? "accent" : "ghost"} aria-pressed={view === choice} onClick={() => look(choice)}>{choice === "code" ? "Code" : choice === "both" ? "Both" : choice === "preview" ? "Page" : "Terminal"}</Button>)}
      </span>}
      {embedded === "run" ? extra : null}
      {embedded === "run" || (embedded === "files" && actionsSlot) || page || view === "terminal" ? null : fileActions}
    </div>
    {error ? <p role="alert" className="px-3 py-1 text-sm text-destructive">{error}</p> : null}
    <div className={`flex min-h-0 flex-1 ${view === "preview" || view === "terminal" ? "hidden" : ""}`}>
      <ScrollArea className="w-52 shrink-0 border-r border-border">
        <div className="py-1 text-sm">
          <div className="flex h-8 items-center justify-between pr-1 pl-3">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Explorer</span>
            <span className="flex items-center">
              <Button size="icon-xs" variant="ghost" type="button" title="New file" aria-label="New file" onClick={() => setAdding(true)}><FilePlus2 /></Button>
              <Button size="icon-xs" variant="ghost" type="button" title="Refresh" aria-label="Reload files" onClick={() => void list()}><RefreshCw /></Button>
              <Button size="icon-xs" variant="ghost" type="button" title="Collapse folders" aria-label="Collapse folders" onClick={() => setCollapse(collapse + 1)}><ChevronsDownUp /></Button>
            </span>
          </div>
          {adding ? <form className="px-2 pb-1" onSubmit={(event) => { event.preventDefault(); void make(); }}>
            <input autoFocus value={fresh} onChange={(event) => setFresh(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { setAdding(false); setFresh(""); } }} onBlur={() => { if (!fresh.trim()) setAdding(false); }}
              placeholder="src/app.js, then Enter" aria-label="New file path" maxLength={200} disabled={busy}
              className="w-full rounded-sm border border-accent bg-background px-2 py-0.5 text-[13px] outline-none" />
          </form> : null}
          {!files ? <p className="px-3 text-muted-foreground">Loading…</p> : !files.length ? <div className="flex flex-col items-start gap-2 px-3 text-muted-foreground"><p>No files yet.</p>{github ? <Button size="xs" variant="accent" disabled={busy} onClick={() => void importFiles()}>{busy ? "Importing…" : "Import from GitHub"}</Button> : null}</div> : null}
          {nodes.map((node) => <Branch key={`${node.path}:${collapse}`} node={node} depth={0} open={open} onChoose={(path) => void choose(path)} />)}
        </div>
      </ScrollArea>
      <div className="min-w-0 flex-1">
        {open
          ? <Editor
            path={open}
            language={language(open)}
            value={text}
            theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
            onChange={(value) => setText(value ?? "")}
            onMount={(editor, monaco) => editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => document.getElementById("code-save")?.click())}
            options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2 }}
          />
          : <p className="p-4 text-sm text-muted-foreground">Pick a file to read or change it.</p>}
        <button id="code-save" type="button" hidden onClick={() => void save()} />
      </div>
    </div>
    {sandboxId && seen ? <div className={`flex min-h-0 flex-1 flex-col ${view === "terminal" ? "" : "hidden"}`}><CodeTerminal sandboxId={sandboxId} visible={view === "terminal"} /></div> : null}
    {!sandboxId || view === "code" || view === "terminal" ? null : <div className={`flex min-h-0 flex-col ${view === "both" ? "h-1/2 border-t border-border" : "flex-1"}`}><PreviewFrame preview={preview} onAsk={onAsk} /></div>}
  </div>;
}

/** A small icon by file type, like an editor's explorer. */
function FileMark({ name }: { name: string }) {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const cls = "size-4 shrink-0";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "py", "go", "css", "html"].includes(ext)) return <FileCode2 className={`${cls} text-sky-500`} />;
  if (["json", "toml", "yaml", "yml", "lock"].includes(ext)) return <Braces className={`${cls} text-amber-500`} />;
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) return <ImageIcon className={`${cls} text-emerald-500`} />;
  if (name.startsWith(".") || name.includes("config") || ["env", "example"].includes(ext)) return <Settings2 className={`${cls} text-muted-foreground`} />;
  return <FileText className={`${cls} text-muted-foreground`} />;
}

function Branch({ node, depth, open, onChoose }: { node: Node; depth: number; open?: string; onChoose: (path: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const pad = { paddingLeft: 8 + depth * 12 };
  const row = "flex h-[22px] w-full items-center gap-1 pr-2 text-left text-[13px] leading-none outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset";
  if (!node.children) {
    // Files line up with folder names: the chevron's width is left empty.
    return <button type="button" style={pad} onClick={() => onChoose(node.path)}
      className={`${row} ${open === node.path ? "bg-accent/20 text-foreground" : "text-foreground/90 hover:bg-muted"}`}>
      <span className="size-4 shrink-0" aria-hidden="true" /><FileMark name={node.name} /><span className="truncate">{node.name}</span>
    </button>;
  }
  return <>
    <button type="button" style={pad} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={`${row} hover:bg-muted`}>
      {expanded ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
      {expanded ? <FolderOpen className="size-4 shrink-0 text-amber-500/90" /> : <Folder className="size-4 shrink-0 text-amber-500/90" />}<span className="truncate">{node.name}</span>
    </button>
    {expanded ? <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 w-px bg-border/70" style={{ left: 8 + depth * 12 + 8 }} aria-hidden="true" />
      {node.children.map((child) => <Branch key={child.path} node={child} depth={depth + 1} open={open} onChoose={onChoose} />)}
    </div> : null}
  </>;
}
