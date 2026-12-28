"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Plus, Sparkles } from "lucide-react";
import type { BuddyNeed, BuddyRun } from "@tara/sdk";

import { friendlyTool } from "@tara/ui/chat/ask-card";
import { MessageResponse } from "@tara/ui/chat/message";
import { PromptInput, PromptInputActions, PromptInputSubmit, PromptInputTextarea } from "@tara/ui/chat/prompt-input";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { VoiceButton } from "@/components/chat/voice-button";
import { draftKey } from "@/lib/buddy";
import { useBuddyStore } from "@/stores/buddy-store";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

/** What the person is being asked, above the message box. On the empty page it takes the place of the greeting. */
export function BuddyAsk({ need, big }: { need: BuddyNeed; big: boolean }) {
  const text = need.kind === "approval" ? `${need.from} wants to use “${friendlyTool(need.text[0] ?? "")}”` : need.text.join("\n\n");
  const about = need.kind === "request" ? `${need.from} has never written to you before. They can’t see that you read this.`
    : need.kind === "approval" ? "Read the whole of it in its chat, then say yes or no there."
    : need.source === "fellows" ? [need.about ? `Task: ${need.about}` : "", need.more ? "There are earlier updates too. Open it to read them." : ""].filter(Boolean).join(" · ")
    : need.more ? "There is more. Open the conversation to read all of it." : need.about;
  // With no words to write, the keyboard starts at what is asked, not on an answer.
  const asked = useRef<HTMLHeadingElement & HTMLDivElement>(null);
  const place = draftKey(need);
  const reads = need.words === null;
  useEffect(() => { if (reads) asked.current?.focus({ preventScroll: true }); }, [place, reads]);
  return <section aria-label={`From ${need.from}`} className={big ? "mb-14 text-center" : "mr-24 mb-3 rounded-xl border border-border bg-card px-4 py-3"}>
    <p className="text-sm text-muted-foreground">{need.from}</p>
    <ScrollArea className={big ? "max-h-[30dvh]" : "max-h-40"}>
      {/* A Fellow writes like Tara, with headings and lists. */}
      {need.kind === "update" ? <div ref={asked} tabIndex={-1} aria-label={`From ${need.from}`} role="group" className="mt-1 text-sm break-words text-foreground outline-none"><MessageResponse>{text}</MessageResponse></div>
        : <h2 ref={asked} tabIndex={-1} className={`mt-1 outline-none break-words whitespace-pre-wrap text-foreground ${big ? `font-sans leading-snug font-normal tracking-normal ${text.length > 160 ? "text-base sm:text-lg" : "text-lg sm:text-2xl"}` : "text-sm font-medium"}`}>{text}</h2>}
    </ScrollArea>
    {about ? <p className="mt-2 text-xs text-muted-foreground">{about}</p> : null}
  </section>;
}

/**
 * The message box while it answers someone. Its tools stay where they are for Tara (add, who gets it, speak, send); only
 * the words are another's: they are kept apart from what was being written to Tara. Speaking fills the answer in and never
 * sends it.
 */
export function BuddyAnswer({ need, onProblem }: { need: BuddyNeed; onProblem: (problem: string | null) => void }) {
  const router = useRouter();
  const words = useBuddyStore((state) => state.drafts[draftKey(need)] ?? "");
  const { write, answer, stop } = useBuddyStore.getState();
  const inTeam = useTeamStore((state) => state.place !== null);
  const [recording, setRecording] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const place = draftKey(need);
  const canWrite = need.words !== null;

  // Only where words are wanted. A choice about a stranger or an action is not in reach of a quick Enter.
  useEffect(() => { if (canWrite && window.matchMedia("(pointer: fine)").matches) field.current?.focus({ preventScroll: true }); }, [place, canWrite]);
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 1}px`;
  }, [words, place]);

  const send = () => { if (need.words && words.trim() && !recording) answer(need.words, words.trim()); };
  const press = (run: BuddyRun, label: string) => answer(run, label, true);
  const open = () => {
    stop();
    if (need.source === "messages") {
      const panel = usePanelStore.getState();
      panel.setThread(need.place);
      panel.launch("messages");
      panel.setOpen(true, isWide());
    } else router.push(need.source === "fellows" ? `/fellows/${need.place}` : `/chat/${need.place}`);
  };
  const points = need.kind === "approval" || need.kind === "update" || need.source === "fellows";
  const opens = need.source === "messages" ? "Open in Messages" : need.source === "fellows" ? `Open ${need.from}` : "Open the chat";
  // A team has its own apps on screen; the person's messages are not among them.
  const canOpen = need.source !== "messages" || !inTeam;

  return <div className="min-w-0 flex-1" onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); stop(); } }}>
    <PromptInput data-composer aria-label={`Your answer to ${need.from}`} className="@container/box min-w-0 rounded-3xl border-accent/60 bg-card/85 p-1.5 shadow-none backdrop-blur-xl" onSubmit={(event) => { event.preventDefault(); send(); }}>
      {need.choices.length || (points && canOpen) ? <div className="flex flex-wrap gap-2 px-1.5 pt-1.5 pb-2">
        {need.choices.map((choice) => <Button key={choice.label} type="button" variant="outline" className="h-auto min-h-10 max-w-full rounded-pill px-4 py-2 text-left whitespace-normal" onClick={() => press(choice.run, choice.label)}>{choice.label}</Button>)}
        {points ? <Button type="button" variant="outline" className="h-auto min-h-10 max-w-full rounded-pill px-4 py-2 whitespace-normal" onClick={open}>{opens}</Button> : null}
      </div> : null}
      {need.words ? <PromptInputTextarea
        ref={field}
        value={words}
        readOnly={recording}
        onChange={(event) => write(need, event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          if (!window.matchMedia("(pointer: fine)").matches) return;
          event.preventDefault();
          send();
        }}
        aria-label={`Your answer to ${need.from}`}
        placeholder={recording ? "Listening… your words appear here" : need.choices.length && need.kind === "question" ? "Or say it your way…" : `Write to ${need.from}…`}
        maxLength={4000}
        autoComplete="off"
        rows={1}
        className={`max-h-[40dvh] min-h-9 overflow-y-auto px-2 py-2 text-base leading-normal sm:max-h-64 sm:text-sm ${recording ? "cursor-default text-muted-foreground" : ""}`}
      /> : null}
      <div data-composer-row className="flex items-center gap-x-1">
        {recording ? null : <button type="button" disabled aria-label="Files can’t go with this answer" title="Files can’t go with this answer" className="grid size-9 shrink-0 place-items-center rounded-pill text-muted-foreground opacity-50 pointer-coarse:size-10 [&_svg]:size-5"><Plus aria-hidden="true" /></button>}
        <PromptInputActions className="ml-auto min-w-0 flex-1 items-center justify-end gap-1 px-0">
          {recording ? null : <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" className="flex h-9 min-w-0 items-center gap-1 rounded-pill px-3 text-xs text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10" />}>
              <span className="truncate">To {need.from}</span><ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end">
              <DropdownMenuItem className="min-h-10" onClick={stop}><Sparkles aria-hidden="true" />{need.source === "messages" ? "Write to Tara instead" : "Back to my own message"}</DropdownMenuItem>
              {canOpen ? <DropdownMenuItem className="min-h-10" onClick={open}><ArrowUp className="rotate-45" aria-hidden="true" />{opens}</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>}
          {need.words ? <VoiceButton onProblem={onProblem} onRecording={setRecording} onWords={(said) => {
            const now = useBuddyStore.getState().drafts[place] ?? "";
            write(need, now.trim() ? `${now.trimEnd()} ${said}` : said);
          }} /> : null}
          {need.words && !recording ? <PromptInputSubmit size="icon" className="size-9 shrink-0 rounded-pill p-0 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 [&_svg]:size-4" aria-label={`Send to ${need.from}`} title={`Send to ${need.from}`} disabled={!words.trim()}><ArrowUp aria-hidden="true" strokeWidth={1.75} /></PromptInputSubmit> : null}
        </PromptInputActions>
      </div>
    </PromptInput>
  </div>;
}

/** Under the box: Later while answering, then what is about to go, with Undo, and what happened. */
export function BuddyNote() {
  const sending = useBuddyStore((state) => state.sending);
  const note = useBuddyStore((state) => state.note);
  const answering = useBuddyStore((state) => state.answering);
  const { undo, tell, later } = useBuddyStore.getState();
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => tell(null), 6000);
    return () => clearTimeout(timer);
  }, [note, tell]);
  if (answering && !note) return <div className="mt-1 flex justify-center"><Button type="button" variant="ghost" size="sm" className="h-10 text-muted-foreground" onClick={() => void later()}>Later</Button></div>;
  if (!sending && !note) return null;
  return <div className="mt-2 flex min-h-10 items-center justify-center gap-2 text-sm text-muted-foreground">
    <span role="status" className="min-w-0 truncate">{sending ? sending.pressed ? `“${sending.words}”, in a moment…` : `Sending to ${sending.need.from} in a moment…` : note}</span>
    {sending ? <Button type="button" variant="outline" size="sm" className="h-9 rounded-pill px-4" onClick={undo}>Undo</Button> : null}
  </div>;
}
