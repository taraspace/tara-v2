"use client";

/** A side chat with Tara for one code project, with its own model choice: it is a chat of its own (kept in the
 * person's chats, found again by project), so it never changes the main chat's model or history. Tara can use the
 * project's code file tools on it. Replies are made by the core; this only sends and watches (`chatClient`). */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { isOpen, type ChatMessage, type ChatView } from "@tara/sdk";
import { Send, Square } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { chatClient } from "@/lib/chat/client";
import { cachedModels, groupByMaker, listModels, type Model } from "@/lib/chat/models";

const chatKey = (projectId: string) => `tara:v2:code-side-chat:${projectId}`;
const modelKey = "tara:v2:code-side-chat-model";

export function CodeSideChat({ projectId, name }: { projectId: string; name: string }) {
  const [models, setModels] = useState<Model[]>(cachedModels);
  const [model, setModel] = useState("");
  const [chatId, setChatId] = useState<string | null>(null);
  const [view, setView] = useState<ChatView | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setChatId(window.localStorage.getItem(chatKey(projectId))); setModel(window.localStorage.getItem(modelKey) ?? ""); } catch { /* private mode */ }
    void listModels().then((list) => setModels(list)).catch(() => {});
  }, [projectId]);

  const chosen = model && models.some((each) => each.id === model) ? model : models[0]?.id ?? "";

  const read = useCallback(async (id: string) => {
    try {
      const next = await chatClient.read(id);
      setView(next);
      return next;
    } catch (caught) {
      setProblem(errorText(caught));
      return null;
    }
  }, []);

  // Opening an earlier side chat shows it; while a reply is open, read it again every second until it ends.
  useEffect(() => {
    if (!chatId) return;
    let stopped = false;
    const tick = async () => {
      const next = await read(chatId);
      if (stopped) return;
      const open = next?.turns.some((turn) => isOpen(turn.status));
      if (open) timer = setTimeout(() => void tick(), 1000);
    };
    let timer = setTimeout(() => void tick(), 0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [chatId, read, sending]);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [view?.messages.length, view?.messages.at(-1)?.text]);

  const working = view?.turns.some((turn) => isOpen(turn.status)) ?? false;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || !chosen || sending || working) return;
    const id = chatId ?? crypto.randomUUID();
    setSending(true);
    setProblem(undefined);
    try {
      // The project is named so Tara uses its code file tools on it (the same line the `@` picker adds).
      await chatClient.send(id, { id: crypto.randomUUID(), text: `${body}\n\n(Code project "${name}", projectId ${projectId})`, model: chosen, ask: false });
      if (!chatId) { setChatId(id); try { window.localStorage.setItem(chatKey(projectId), id); } catch { /* private mode */ } }
      setText("");
    } catch (caught) {
      setProblem(errorText(caught));
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    const open = view?.turns.find((turn) => isOpen(turn.status));
    if (open) await chatClient.stop(open.id).catch((caught) => setProblem(errorText(caught)));
  };

  const fresh = () => {
    setChatId(null);
    setView(null);
    try { window.localStorage.removeItem(chatKey(projectId)); } catch { /* private mode */ }
  };

  const shown = (view?.messages ?? []).filter((message: ChatMessage) => message.text.trim() !== "");

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-2 border-b border-border px-3 py-2">
      <label className="text-xs text-muted-foreground" htmlFor="side-chat-model">Model</label>
      <select id="side-chat-model" value={chosen} onChange={(event) => { setModel(event.target.value); try { window.localStorage.setItem(modelKey, event.target.value); } catch { /* private mode */ } }}
        className="min-w-0 flex-1 truncate rounded-md border border-border bg-background px-2 py-1 text-xs">
        {groupByMaker(models).map((group) => <optgroup key={group.maker} label={group.maker}>
          {group.models.map((each) => <option key={each.id} value={each.id}>{each.id}</option>)}
        </optgroup>)}
      </select>
      <Button variant="ghost" size="sm" onClick={fresh} disabled={!chatId || working}>New chat</Button>
    </div>
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-3 p-3 text-sm">
        {shown.length === 0 ? <p className="text-muted-foreground">Ask Tara about “{name}” on the side: read or change its files, explain code, plan a fix. Pick any model above; this chat is separate from your main one.</p> : null}
        {shown.map((message) => <div key={message.id} className={message.role === "user" ? "ml-8 rounded-lg bg-accent/15 px-3 py-2" : "mr-4 px-1"}>
          <p className="whitespace-pre-wrap break-words">{message.role === "user" ? message.text.replace(/\n\n\(Code project "[^]*", projectId [0-9a-f-]+\)$/, "") : message.text}</p>
          {message.role === "assistant" && message.model ? <p className="mt-1 text-[11px] text-muted-foreground">{message.model}</p> : null}
        </div>)}
        {working ? <p role="status" className="px-1 text-xs text-muted-foreground">Tara is working…</p> : null}
        <div ref={end} />
      </div>
    </ScrollArea>
    {problem ? <p role="alert" className="px-3 pb-1 text-xs text-destructive">{problem}</p> : null}
    <form onSubmit={submit} className="flex items-end gap-2 border-t border-border p-2">
      <textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} placeholder="Ask about this project…" aria-label="Message"
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(event); } }}
        className="min-h-10 min-w-0 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm" />
      {working
        ? <Button type="button" variant="outline" size="icon" aria-label="Stop" onClick={() => void stop()}><Square aria-hidden="true" /></Button>
        : <Button type="submit" variant="accent" size="icon" aria-label="Send" disabled={!text.trim() || !chosen || sending}><Send aria-hidden="true" /></Button>}
    </form>
  </div>;
}
