"use client";

import { memo, useMemo } from "react";
import { ChevronRight, NotebookPen, Play } from "lucide-react";
import { asksForMessage, callWords, createTaraSandboxes, isOpen, liveParts, parseScheduledRun, threadParts, type ChatMessage, type ChatTurn, type ChatView, type ThreadStyle } from "@tara/sdk";

import { AgentList } from "@tara/ui/chat/agent-list";
import { AskCard } from "@tara/ui/chat/ask-card";
import { LinkOpener } from "@tara/ui/chat/message";
import { Conversation, ConversationContent, ConversationScrollButton } from "@tara/ui/chat/conversation";
import { ThinkingStatus } from "@tara/ui/chat/thinking-status";
import { LiveReply, THREAD_CONTINUES, THREAD_SPACING, THREAD_WIDTH, ThreadMessage } from "@tara/ui/chat/thread-message";
import { EditedPicture } from "@/components/chat/edited-picture";
import { FellowUpdateCard } from "@/components/chat/fellow-update";
import { SavedFile } from "@/components/chat/saved-file";
import { ScheduledRunCard } from "@/components/chat/scheduled-run";
import { preloadApp } from "@/components/panel/orbit-app-view";
import { authorization } from "@/lib/core";
import { ORBIT_APPS } from "@/lib/orbit/apps";
import { ownPage } from "@/lib/orbit/preview-link";
import { filesOf, linksOf, type OpenLink } from "@/lib/orbit/opens";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { isStopping, useWorkspaceStore } from "@/stores/workspace-store";

// The note the editor puts before a message (see `submit` in `chat-conversation.tsx`) is for Tara; the thread shows only the person's words.
const stripEditorNote = (text: string) => text.replace(/^(?:\[(?:My Images editor has the design|On my screen in |Spoken: )[^\]]*\]\n\n)+/, "");
const wasSpoken = (text: string) => /^(?:\[[^\]]*\]\n\n)*\[Spoken: /.test(text);

/**
 * The reply being made. Only this listens to the stream, so a new piece redraws the reply and not the thread,
 * the composer or every earlier message's Markdown. What shows is the style's choice (`live`).
 */
function LiveTail({ id, look, working, movable }: { id: string; look: ThreadStyle; working: boolean; movable: boolean }) {
  const live = useWorkspaceStore((state) => state.live[id]);
  const stopping = useWorkspaceStore((state) => Boolean(live?.turn && state.stopping[id]?.includes(live.turn)) || isStopping(state.chats[id], state.stopping[id]));
  const shown = live ? liveParts(live, look) : undefined;
  return <>
    {shown ? <LiveReply parts={shown} look={look} still={stopping} turn={movable && !stopping ? live?.turn : undefined} /> : null}
    <ThinkingStatus label={stopping ? "Stopping…" : shown ? shown.status : "Tuning in…"} active={working} progress={live ? `${live.text.length}:${live.reasoning.length}:${live.steps.map((step) => step.state).join()}` : ""} />
  </>;
}

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

/** A page on the person's own machine opens beside the chat (over it on a phone). In a team Orbit is not theirs alone. */
async function openPage(address: string) {
  if (useTeamStore.getState().place) return false;
  const page = await ownPage(address, sandboxes).catch(() => undefined);
  if (!page) return false;
  usePanelStore.getState().reveal({ app: "code", id: `preview:${page.sandboxId}:${page.port}`, action: "open" }, isWide());
  return true;
}

const JOB_END = { running: "is running in the background", done: "finished in the background", failed: "failed in the background", stopped: "was stopped", interrupted: "was interrupted" } as const;

/** Opens what a reply made. For small screens: a wide one has already opened it beside the chat. */
function OpenCard({ link }: { link: OpenLink }) {
  const { name, icon: Icon } = link.app === "team-notes" ? { name: "Team notes", icon: NotebookPen } : ORBIT_APPS[link.app];
  const open = () => {
    const panel = usePanelStore.getState();
    if (link.app === "team-notes") useTeamStore.getState().showNote(link.id);
    else if (link.id) panel.reveal({ app: link.app, id: link.id, action: "open" }, isWide());
    else panel.launch(link.app);
    panel.setOpen(true, isWide());
  };
  return <button type="button" onPointerDown={() => { if (link.app !== "team-notes") preloadApp(link.app); }} onClick={open} className="flex min-h-14 w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-left outline-none transition-[border-color,scale] hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.98] lg:hidden">
    <Icon className="size-5 shrink-0 text-accent" aria-hidden="true" />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{link.title}</span>
      <span className="block text-xs text-muted-foreground">{link.title === name ? "Tap to open" : `Tap to open in ${name}`}</span>
    </span>
    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </button>;
}

type ItemProps = {
  chatId: string;
  message: ChatMessage;
  turn: ChatTurn | undefined;
  /** Every message of this one's turn: what a message shows depends on those and nothing else in the chat. */
  siblings: ChatMessage[];
  /** Carries on the reply above it. */
  continues: boolean;
  /** Not read yet: the reply above is still being made. */
  queued: boolean;
  look: ThreadStyle;
  onOpenSession?: (sessionId: string, title: string) => void;
};

/** The same message under the same style. `siblings` is a new list each time, so what is in it is compared. */
function sameItem(before: ItemProps, next: ItemProps) {
  return before.message === next.message && before.turn === next.turn && before.look === next.look && before.chatId === next.chatId
    && before.continues === next.continues && before.queued === next.queued && before.onOpenSession === next.onOpenSession
    && before.siblings.length === next.siblings.length && before.siblings.every((message, at) => message === next.siblings[at]);
}

const ThreadItem = memo(function ThreadItem({ chatId, message, turn, siblings, continues, queued, look, onOpenSession }: ItemProps) {
  const answer = useWorkspaceStore((state) => state.answer);
  const scheduled = message.role === "user" ? parseScheduledRun(message.text) : null;
  const fellowUpdate = message.role === "assistant" ? message.fellowUpdate : undefined;
  if (fellowUpdate) return <FellowUpdateCard update={fellowUpdate} at={message.at} text={message.text} showTime={look.time} onOpen={onOpenSession} />;
  if (scheduled) return <ScheduledRunCard run={scheduled} at={message.at} showTime={look.time} />;
  // The speaker button is under every reply, whatever the chat style says about it.
  const parts = threadParts({ messages: siblings, turns: turn ? [turn] : [] }, siblings.indexOf(message), { ...look, speak: true });
  if (message.role === "user" && wasSpoken(message.text)) parts.meta.unshift("Spoken");
  if (message.by) parts.meta.unshift(message.by);
  // A question or approval stays at the step that asked it, not at the end of the turn.
  const asks = asksForMessage(message, siblings, turn);
  const files = turn && isOpen(turn.status) ? [] : filesOf(message, siblings);
  // On the message Tara wrote right after she read them.
  const ended = message.after;
  return <>{ended ? <p className="text-xs text-muted-foreground">{ended.map((job) => `${callWords(job.tool).label} ${JOB_END[job.status]}`).join(" · ")}</p> : null}<ThreadMessage message={message.role === "user" ? { ...message, text: stripEditorNote(message.text) } : message} parts={parts} look={look} continues={continues}>
    {message.role === "assistant" && message.artifacts?.map((artifact) => <button
      key={artifact.id}
      type="button"
      onClick={() => { const panel = usePanelStore.getState(); panel.showArtifact(artifact.id); panel.setOpen(true, isWide()); }}
      className="flex w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-accent/60"
    >
      <Play className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{artifact.title}</span>
        <span className="block text-xs text-muted-foreground">Version {artifact.version} · Click to open</span>
      </span>
    </button>)}
    {message.role === "assistant" && linksOf(message, siblings).filter((link) => !(link.app === "spaces" && siblings.some((other) => other.files?.some((file) => file.space === link.id)))).map((link) => <OpenCard key={`${link.app}:${link.id}`} link={link} />)}
    {message.role === "assistant" && message.pictures?.map((picture) => <EditedPicture
      key={picture.id}
      picture={picture}
      onOpen={(source) => { const panel = usePanelStore.getState(); panel.showPicture(source); panel.setOpen(true, isWide()); }}
    />)}
    {files.map((file) => <SavedFile key={file.id} file={file} />)}
    {queued ? <p className="-mt-1 self-end text-xs text-muted-foreground" role="status">{message.steer ? "Tara reads this after the current step" : "Queued · sent when the reply above ends"}</p> : null}
    {parts.agents && turn ? <AgentList agents={turn.agents} onOpen={(agent) => {
      const panel = usePanelStore.getState();
      panel.watch({ chat: chatId, turn: turn.id, agent: agent.id });
      panel.setOpen(true, isWide());
    }} /> : null}
    {/* In the team's shared Fellow a question is for whoever asked it something. */}
    {turn?.mine === false ? asks.filter((ask) => ask.state === "open").map((ask) => <p key={ask.call} className="text-sm text-muted-foreground">Waiting for {siblings.find((other) => other.by)?.by ?? "someone else"} to answer.</p>)
      : asks.map((ask) => <AskCard key={ask.call} ask={ask} onReply={(reply) => answer(chatId, message.turn, ask.call, reply)} />)}
  </ThreadMessage></>;
}, sameItem);

/** The words of the chat. Apart from the message box, so typing does not redraw them; a message is drawn again only
 * when it, its turn or the style changed (`keepSame` in the store keeps the rest the same objects). */
export const Thread = memo(function Thread({ chat, look, working, notice, onOpenSession }: { chat: ChatView; look: ThreadStyle; working: boolean; notice?: string; onOpenSession?: (sessionId: string, title: string) => void }) {
  const { messages, turns } = chat;
  // A message sent after Stop is not "queued behind" the reply that is ending.
  const held = useWorkspaceStore((state) => state.stopping[chat.id]);
  const byTurn = useMemo(() => {
    const siblings = new Map<string, ChatMessage[]>();
    for (const message of messages) {
      const list = siblings.get(message.turn);
      if (list) list.push(message);
      else siblings.set(message.turn, [message]);
    }
    return { siblings, turns: new Map(turns.map((turn) => [turn.id, turn])) };
  }, [messages, turns]);
  return <LinkOpener value={openPage}><Conversation className="min-h-0 flex-1">
    <ConversationContent className={`mx-auto w-full px-4 py-6 sm:px-8 ${THREAD_WIDTH[look.width]} ${THREAD_SPACING[look.spacing]}`}>
      {messages.map((message, at) => {
        const turn = byTurn.turns.get(message.turn);
        const above = messages[at - 1];
        // The words just sent are shown before the server has numbered them, so they are known by their turn.
        // That keeps the bubble in place when the server's copy arrives.
        return <ThreadItem
          key={message.role === "user" ? message.turn : message.id}
          chatId={chat.id}
          message={message}
          turn={turn}
          siblings={byTurn.siblings.get(message.turn) ?? [message]}
          continues={message.role === "assistant" && above?.role === "assistant" && above.turn === message.turn}
          queued={message.role === "user" && turn?.status === "queued" && turns.some((other) => other !== turn && isOpen(other.status) && !held?.includes(other.id) && other.created_at <= turn.created_at)}
          look={look}
          onOpenSession={onOpenSession}
        />;
      })}
      <div className={`flex flex-col gap-2 empty:hidden ${messages.at(-1)?.role === "assistant" && working ? THREAD_CONTINUES[look.spacing] : ""}`}>
        <LiveTail id={chat.id} look={look} working={working} movable={!chat.team} />
      </div>
      <span aria-live="polite" className="sr-only">{working ? "Tara is responding" : "Tara finished responding"}</span>
      {notice ? <Notice text={notice} /> : null}
    </ConversationContent>
    <ConversationScrollButton />
  </Conversation></LinkOpener>;
});

export function Notice({ text }: { text: string }) {
  return <p role="status" className="animate-in rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground duration-200 fade-in slide-in-from-bottom-1">{text}</p>;
}
