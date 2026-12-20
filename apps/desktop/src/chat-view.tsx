import { isOpen, liveParts, replyParts, type ThreadStyle } from "@tara/sdk";
import { AgentList } from "@tara/ui/chat/agent-list";
import { AskCard } from "@tara/ui/chat/ask-card";
import { Conversation, ConversationContent, ConversationScrollButton } from "@tara/ui/chat/conversation";
import { PromptInput, PromptInputActions, PromptInputSubmit, PromptInputTextarea } from "@tara/ui/chat/prompt-input";
import { ThinkingStatus } from "@tara/ui/chat/thinking-status";
import { LiveReply, THREAD_CONTINUES, THREAD_SPACING, THREAD_WIDTH, ThreadMessage } from "@tara/ui/chat/thread-message";
import { Button } from "@tara/ui/ui/button";
import { ArrowUp, Square } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { isBusy, useStore } from "./store";

const COMPOSER_WIDTH = { normal: "max-w-2xl", wide: "max-w-4xl" } as const;

/** The reply being made. Only this listens to the stream, so a new piece redraws the reply and not the thread. */
function LiveTail({ id, look, working }: { id: string; look: ThreadStyle; working: boolean }) {
  const live = useStore((state) => state.live[id]);
  const shown = live ? liveParts(live, look) : undefined;
  return <>
    {shown ? <LiveReply parts={shown} look={look} /> : null}
    <ThinkingStatus label={shown ? shown.status : "Tuning in…"} active={working} progress={live ? `${live.text.length}:${live.reasoning.length}:${live.steps.map((step) => step.state).join()}` : ""} />
  </>;
}

function Composer({ id, working, centered, look }: { id: string | null; working: boolean; centered: boolean; look: ThreadStyle }) {
  const [input, setInput] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const models = useStore((state) => state.models);
  const model = useStore((state) => state.model);
  const setModel = useStore((state) => state.setModel);

  // Grow with the text, up to the box's own limit; then it scrolls.
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 1}px`;
  }, [input]);
  // A new chat, or another one, starts with the cursor in the box.
  useEffect(() => field.current?.focus({ preventScroll: true }), [id]);

  const submit = () => {
    const text = input.trim();
    if (!text) return;
    setInput("");
    useStore.getState().send(text);
  };

  return <div className={`mx-auto w-full ${COMPOSER_WIDTH[look.width]}`}>
    <PromptInput className={`rounded-2xl border-border/70 bg-card/85 shadow-none transition-[border-color] duration-300 focus-within:border-accent/60 ${centered ? "p-1.5" : "p-2"}`} onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <PromptInputTextarea
        ref={field}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
        aria-label="Message"
        placeholder="What are you exploring?"
        autoComplete="off"
        rows={1}
        className="max-h-64 min-h-8 overflow-y-auto px-3 text-sm leading-normal"
      />
      <PromptInputActions className="items-center justify-end gap-2 px-1">
        {models.length ? <select aria-label="Model" value={model} disabled={working} onChange={(event) => setModel(event.target.value)} className="h-8 max-w-48 truncate rounded-lg border border-border bg-background px-2 text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
          {models.map((name) => <option key={name} value={name}>{name}</option>)}
        </select> : null}
        {working && id && !input.trim()
          ? <Button type="button" size="icon" variant="outline" className="size-9 rounded-full" aria-label="Stop response" onClick={() => void useStore.getState().stop(id)}><Square /></Button>
          : <PromptInputSubmit size="icon" className="size-9 rounded-full p-0 [&_svg]:size-3.5" aria-label={working ? "Queue message" : "Send message"} title={working ? "Queue: sent when this reply ends" : "Send message"} disabled={!input.trim()}><ArrowUp aria-hidden="true" strokeWidth={1.75} /></PromptInputSubmit>}
      </PromptInputActions>
    </PromptInput>
  </div>;
}

/** One conversation, or the new-chat screen when none is open. */
export function ChatView() {
  const id = useStore((state) => state.current);
  const look = useStore((state) => state.style);
  const chat = useStore((state) => (state.current ? state.chats[state.current] : undefined));
  const error = useStore((state) => (state.current ? state.errors[state.current] : undefined));
  const answer = useStore((state) => state.answer);
  const working = isBusy(chat);
  // What each message shows is worked out when the chat or the style changes, not on every keystroke in the box.
  const rows = useMemo(() => (chat ? chat.messages.map((message, at) => ({ message, at, parts: replyParts(chat, at, look) })) : []), [chat, look]);
  const last = chat?.turns.at(-1);
  const notice = error ?? (last?.status === "failed" ? last.error ?? "Tara could not answer. Try again." : undefined);
  const noticeBox = notice ? <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{notice}</p> : null;

  if (!chat) {
    return <section className="flex min-w-0 flex-1 flex-col px-8">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="w-full max-w-2xl animate-in duration-700 fade-in slide-in-from-bottom-3">
          <h1 className="mb-6 text-center text-3xl leading-snug font-normal">Where should we start?</h1>
          <div className="mb-3 empty:hidden">{noticeBox}</div>
          <Composer id={id} working={false} centered look={look} />
        </div>
      </div>
    </section>;
  }

  return <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
    <header className="flex h-12 shrink-0 items-center px-4"><h1 className="truncate text-sm font-medium">{chat.title}</h1></header>
    <Conversation className="min-h-0 flex-1">
      <ConversationContent className={`mx-auto w-full px-8 py-6 ${THREAD_WIDTH[look.width]} ${THREAD_SPACING[look.spacing]}`}>
        {rows.map(({ message, at, parts }) => {
          const turn = chat.turns.find((other) => other.id === message.turn);
          // What a reply asked sits after what it has said so far.
          const asks = chat.messages[at + 1]?.turn === message.turn ? [] : turn?.asks ?? [];
          return <Fragment key={message.role === "user" ? message.turn : message.id}>
            <ThreadMessage message={message} parts={parts} look={look} continues={message.role === "assistant" && chat.messages[at - 1]?.role === "assistant" && chat.messages[at - 1].turn === message.turn}>
              {message.role === "user" && turn?.status === "queued" && chat.turns.some((other) => other !== turn && isOpen(other.status) && other.created_at <= turn.created_at)
                ? <p className="-mt-1 self-end text-xs text-muted-foreground" role="status">Queued · sent when the reply above ends</p> : null}
              {parts.agents && turn ? <AgentList agents={turn.agents} /> : null}
              {asks.map((ask) => <AskCard key={ask.call} ask={ask} onReply={(reply) => answer(chat.id, message.turn, ask.call, reply)} />)}
            </ThreadMessage>
          </Fragment>;
        })}
        <div className={`flex flex-col gap-2 empty:hidden ${chat.messages.at(-1)?.role === "assistant" && working ? THREAD_CONTINUES[look.spacing] : ""}`}>
          {id ? <LiveTail id={id} look={look} working={working} /> : null}
        </div>
        {noticeBox}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
    <div className="w-full shrink-0 px-8 pb-6"><Composer id={id} working={working} centered={false} look={look} /></div>
  </section>;
}
