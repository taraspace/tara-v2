"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Clock, ArrowUp, Eye, EyeOff, FileText, LoaderCircle, Lock, Orbit, Square, Users, X } from "lucide-react";
import { isOpen } from "@tara/sdk";

import { GoogleButton } from "@/components/account/google-button";
import { PromptInput, PromptInputActions, PromptInputSubmit, PromptInputTextarea } from "@tara/ui/chat/prompt-input";
import { AttachMenu } from "@/components/chat/attach-menu";
import { sendUpload, tableStart, withUploads, wantsUpload, type Upload } from "@/lib/chat/attachments";
import { isPicture, readTextFiles, withFiles, type TextFile } from "@/lib/chat/files";
import { ChatHeaderActions, ExportConversation } from "@/components/chat/chat-header-actions";
import { ContextPopover } from "@/components/chat/context-popover";
import { MentionMenu, asTyped, matches, mentionQuery, usePeople, useProjects, withMentions, type Member, type Mention } from "@/components/chat/project-mention";
import { BuddyAnswer, BuddyAsk, BuddyNote } from "@/components/chat/buddy-answer";
import { BuddySky } from "@/components/chat/buddy-sky";
import { LookBuddy } from "@/components/chat/look-buddy";
import { useIsMobile } from "@/hooks/use-mobile";
import { VoiceButton } from "@/components/chat/voice-button";
import { useVoicePrefs } from "@/lib/voice/client";
import { read, stopReading } from "@/lib/voice/speak";
import { Notice, Thread } from "@/components/chat/thread";
import { JobList } from "@tara/ui/chat/job-list";
import { chatClient } from "@/lib/chat/client";
import { useReadJobs } from "@/hooks/use-read-jobs";
import { ModelPicker } from "@/components/chat/model-picker";
import { SignInCard } from "@/components/chat/sign-in-card";
import { Bubble } from "@tara/ui/chat/thread-message";
import { addPictureFiles } from "@/components/panel/add-pictures";
import { AppsButton, AppsIconButton } from "@/components/panel/orbit-toggle";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMark } from "@tara/ui/brand/sidebar-mark";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { useSidebar } from "@tara/ui/ui/sidebar";
import { useChatStyle } from "@/hooks/use-chat-style";
import { orbitSync } from "@/lib/orbit/sync";
import { MAX_PICTURES } from "@/lib/pictures";
import { useBuddyStore } from "@/stores/buddy-store";
import { SEEN_KEY, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { isBusy, isStopping, useWorkspaceStore } from "@/stores/workspace-store";

/** A reply to a spoken message is expected: the last message when it was sent. Outside the component, because the
 * first message of a new chat rebuilds it. */
let awaitingReply: { after: string | number | undefined } | null = null;
/** Goes right before words that were said aloud, after any other note (the core looks for those at the very start). */
const SPOKEN_NOTE = "[Spoken: we are talking out loud, and your reply will be read to me by a voice. Talk back as a person would in conversation: one to three short sentences, plain words, no headings, lists, tables, code or links, and a short question back when it helps. Answer in the language I spoke. Speech to text wrote my words down, so one may be misheard. If I ask for something long or written, do it, and only say the short version.]\n\n";

// A little narrower than the thread, so the box lines up with the words above it.
const COMPOSER_WIDTH = { normal: "max-w-2xl", wide: "max-w-4xl" } as const;

function MessageSkeleton() {
  return <div className="mx-auto mt-14 w-full max-w-3xl space-y-6 px-[clamp(1rem,4%,2rem)] py-8" aria-busy="true">
    <div className="ml-auto h-12 w-2/5 animate-pulse rounded-xl bg-muted" />
    <div className="h-24 w-4/5 animate-pulse rounded-xl bg-muted" />
  </div>;
}

/** The chat while the account is being read, with Orbit's place held beside it. */
/** Whether Orbit was opened is read once; nothing else changes it while this screen is up. */
const noSubscribe = () => () => {};

export function ConversationSkeleton() {
  return <div className="min-h-0 min-w-0 flex-1"><MessageSkeleton /></div>;
}

/** One conversation. Without a `sessionId` it is the new-chat screen, and the first message makes the session. */
export function ChatConversation({ sessionId, initialPrompt = "", hideHeader = false, placeholder, refreshKey = 0, onOpenSession, shared = false, manages = true, readOnly = false }: { sessionId?: string; initialPrompt?: string; hideHeader?: boolean; placeholder?: string; refreshKey?: number; onOpenSession?: (sessionId: string, title: string) => void;
  /** The team's shared Fellow: everyone in the team reads and writes here. */
  shared?: boolean;
  /** May stop what someone else asked it. */
  manages?: boolean;
  readOnly?: boolean;
}) {
  const sidebar = useSidebar();
  const look = useChatStyle();
  const viewer = useWorkspaceStore((state) => state.viewer);
  const send = useWorkspaceStore((state) => state.send);
  const stop = useWorkspaceStore((state) => state.stop);
  const open = useWorkspaceStore((state) => state.open);
  const setStartedChat = useWorkspaceStore((state) => state.setStartedChat);
  const [createdId, setCreatedId] = useState<string>();
  const id = sessionId ?? createdId;
  const chat = useWorkspaceStore((state) => (id ? state.chats[id] : undefined));
  // Until it is read: its name from the list, and the message box where it will be, so nothing moves when it arrives.
  const listedTitle = useWorkspaceStore((state) => (id && !chat ? state.sessions.find((session) => session.id === id)?.title : undefined));
  const reading = Boolean(id) && !chat;
  const working = isBusy(chat);
  const stopping = useWorkspaceStore((state) => (id ? isStopping(state.chats[id], state.stopping[id]) : false));
  useReadJobs(chat);
  const mayStop = manages || !chat?.turns.some((turn) => turn.mine === false && isOpen(turn.status));
  const readAloud = useVoicePrefs().readAloud !== false;
  const signedIn = viewer.status === "user";
  const guest = viewer.status === "guest";
  useEffect(() => {
    if (id && signedIn) return open(id);
  }, [id, signedIn, open, refreshKey]);
  // A chat says where it belongs; until it is read, and on a new one, that is where the person is.
  const place = useTeamStore((state) => state.place);
  const team = chat?.team === undefined ? (chat ? null : place) : chat.team;
  // Opening a chat of another place moves the person there.
  const belongs = chat?.team === undefined ? undefined : (chat.team?.id ?? null);
  const teamsOpen = useTeamStore((state) => state.open);
  useEffect(() => {
    if (belongs !== undefined && teamsOpen) useTeamStore.getState().follow(useWorkspaceStore.getState().chats[id ?? ""]?.team ?? null);
  }, [id, belongs, teamsOpen]);
  const [unsent, setUnsent] = useState<string>();
  const error = useWorkspaceStore((state) => (id ? state.errors[id] : undefined));
  const [input, setInput] = useState(initialPrompt);
  // On a full page load the prompt from the address arrives one render late.
  const [seenPrompt, setSeenPrompt] = useState(initialPrompt);
  if (initialPrompt !== seenPrompt) {
    setSeenPrompt(initialPrompt);
    if (initialPrompt && !input) setInput(initialPrompt);
  }
  // What an Orbit app put into the message box; a remount does not take in what was said before it.
  const said = usePanelStore((state) => state.said);
  const [heard, setHeard] = useState(said);
  if (said !== heard) {
    setHeard(said);
    if (said) setInput((now) => (now.trim() ? `${now}
${said.text}` : said.text));
  }
  const [loginOpen, setLoginOpen] = useState(false);
  // What a guest tried to send: it is shown with the way to sign in under it.
  const [held, setHeld] = useState<string | null>(null);
  const browse = usePanelStore((state) => state.browse);
  // Phones only, until Orbit has been opened once: a line under the empty box says where the apps are.
  const unseenOrbit = useSyncExternalStore(noSubscribe, () => { try { return localStorage.getItem(SEEN_KEY) !== "yes"; } catch { return false; } }, () => false);
  const [dismissed, setDismissed] = useState(false);
  const hint = unseenOrbit && !dismissed;
  const openApps = () => {
    setDismissed(true);
    if (inTeam) {
      // Like `browse`: the home page first, the team's.
      useTeamStore.getState().home();
      usePanelStore.getState().setOpen(true, false);
    } else browse();
  };
  const appsButton = <AppsButton onOpen={openApps} title={team ? `Apps in ${team.name}` : undefined} />;
  const attached = usePanelStore((state) => state.attached);
  const detach = usePanelStore((state) => state.detach);
  const editorLive = usePanelStore((state) => !!state.designLive && state.active === "images");
  // The person may leave the editor's view out of the next messages; it comes back when a design is opened again.
  const [skipEditor, setSkipEditor] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!editorLive) setSkipEditor(false); }, [editorLive]);
  // What an app has open goes with the message too, unless the person takes it off for this file.
  const screen = usePanelStore((state) => (state.screen && state.active === state.screen.app ? state.screen : null));
  const [skippedScreen, setSkippedScreen] = useState<string | null>(null);
  const setAttached = usePanelStore((state) => state.setAttached);
  // Before the first paint, so another session's apps are not shown even for a moment.
  // A team session has no personal apps of its own to bring back.
  const inTeam = team !== null;
  useLayoutEffect(() => { if (!inTeam) void orbitSync.open(sessionId ?? null, signedIn); }, [sessionId, signedIn, inTeam]);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  // Files other than pictures go with the next message as text; they are not kept past a reload.
  const [files, setFiles] = useState<TextFile[]>([]);
  // Big files (a PDF book) go straight to storage and the message only names them.
  const [uploads, setUploads] = useState<Upload[]>([]);
  const addFiles = async (chosen: File[]) => {
    const pictures = chosen.filter(isPicture);
    const rest = chosen.filter((file) => !isPicture(file));
    const uploading = await Promise.all(rest.map((file) => wantsUpload(file, viewer.status === "user" && !inTeam)));
    const big = rest.filter((_, at) => uploading[at]);
    const others = rest.filter((_, at) => !uploading[at]);
    if (big.length && viewer.status !== "user") setPictureProblem("Sign in to attach this kind of file.");
    // Uploaded files are opened by a personal tool, which a team session does not have.
    else if (big.length && inTeam) setPictureProblem("Only pictures and short text files can be used in a team yet.");
    else for (const file of big) {
      const id = crypto.randomUUID();
      setUploads((now) => [...now, { id, name: file.name, size: file.size, progress: 0, state: "sending" }]);
      const update = (change: Partial<Upload>) => setUploads((now) => now.map((u) => (u.id === id ? { ...u, ...change } : u)));
      void tableStart(file).then((start) => { update({ start }); return sendUpload(file, update); });
    }
    void Promise.all([
      pictures.length ? addPictureFiles(pictures) : Promise.resolve(null),
      others.length ? readTextFiles(others, files).then(({ added, problem }) => { setFiles((now) => [...now, ...added]); return problem; }) : Promise.resolve(null),
    ]).then(([one, two]) => setPictureProblem(one ?? two));
  };
  const composer = useRef<HTMLTextAreaElement>(null);
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [menuOff, setMenuOff] = useState(false);
  const query = viewer.status === "user" && !menuOff && !inTeam ? mentionQuery(input) : undefined;
  const projects = useProjects(query !== undefined);
  const found = query === undefined ? [] : matches(projects, query);
  const { people, loading: findingPeople } = usePeople(query);
  const name = (tag: string) => {
    setInput((now) => now.replace(/@[\w.-]{0,40}$/, `@${tag} `));
    composer.current?.focus();
  };
  const pickPerson = (person: Member) => name(person.tag);
  const pick = (mention: Mention) => {
    setMentions((now) => [...now.filter((m) => m.id !== mention.id), mention]);
    setInput((now) => now.replace(/@[\w.-]{0,40}$/, `@${mention.name.replace(/\s+/g, "-")} `));
    composer.current?.focus();
  };
  const centered = !id;
  // What the buddy brought and is being answered: the box is for that until it is sent or put off.
  const answering = useBuddyStore((state) => state.answering);
  // Room for its words, so they never cover the greeting.
  const speaks = useBuddyStore((state) => state.open === true);

  // While the microphone is on the box is for reading: the words arrive by themselves, and nothing is sent by accident.
  const [recording, setRecording] = useState(false);
  // The message box is one slim row, which leaves the room to the chat. Words that need a second line get the whole
  // width above the buttons, and keep it until the box is empty: going back on the way would make the text jump.
  const [wrapped, setWrapped] = useState(false);
  const slim = !recording && !(wrapped && input);
  const narrow = useIsMobile();

  // Grow the composer with its text, up to its max height, then scroll.
  useLayoutEffect(() => {
    const field = composer.current;
    if (!field) return;
    field.style.height = "auto";
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(field);
    const lines = (field.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight);
    // How the words fall is only known once they are drawn.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!input) setWrapped(false); else if (slim && (lines > 1.6 || input.includes("\n"))) setWrapped(true);
    // One more than measured: line heights are fractions, and a rounded-down box shows a scrollbar.
    // In the slim row it stays one line, and the row's own height decides.
    if (!slim) field.style.height = `${field.scrollHeight + 1}px`;
  }, [input, centered, slim]);

  // Send from the recording bar: done after the render that has the last words and the box unlocked.
  const [sendSaid, setSendSaid] = useState(0);
  const sent = useRef(0);
  // `spoken`: sent from the recording bar, while the microphone stays on.
  // `after`: waits for the reply that is running instead of steering it.
  const submit = (spoken = false, after = false) => {
    if (reading || (recording && !spoken)) return;
    const typed = input.trim();
    const text = withUploads(withFiles(withMentions(typed, mentions), files), uploads);
    if (uploads.some((u) => u.state === "sending")) return;
    if ((!text && !attached.length) || viewer.status === "loading") return;
    if (viewer.status !== "user") {
      if (guest) setHeld(typed);
      else setLoginOpen(true);
      return;
    }
    setInput("");
    setMentions([]);
    setUnsent(undefined);
    setPictureProblem(null);
    setAttached([]);
    const sending = files;
    const sendingUploads = uploads;
    setFiles([]);
    setUploads([]);
    const dispatch = (words: string, pictures: typeof attached) => {
      const { id: used, sent } = send(id ?? null, words, pictures, after);
      // Not sent: the words go back into the box, and a session that never started is left.
      void sent.then((problem) => {
        if (!problem) return;
        setInput((now) => now || typed);
        setFiles((now) => (now.length ? now : sending));
        setUploads((now) => (now.length ? now : sendingUploads));
        if (!usePanelStore.getState().attached.length) setAttached(attached);
        setUnsent(problem);
        if (id) return;
        usePanelStore.getState().adopt(null);
        setCreatedId(undefined);
        setStartedChat(null);
        window.history.replaceState(window.history.state, "", "/chat");
      });
      if (!id) {
        setCreatedId(used);
        setStartedChat(used);
        usePanelStore.getState().adopt(used);
        // Next's patched pushState keeps the sidebar's active row in step without remounting this page.
        window.history.pushState(window.history.state, "", `/chat/${used}`);
      }
      composer.current?.focus({ preventScroll: true });
    };
    // A design shown in the Images editor goes with the message (not one left open behind another app or a new chat): Tara sees the picture as it is now, with no extra step.
    const panel = usePanelStore.getState();
    const live = panel.active === "images" ? panel.designLive : null;
    const said = spoken && text ? `${SPOKEN_NOTE}${text}` : text;
    if (text && screen && skippedScreen !== screen.label && (!live || skipEditor)) { dispatch(`${screen.note}\n\n${said}`, attached); return; }
    if (!live || !text || skipEditor) { dispatch(said, attached); return; }
    void live().then(
      ({ picture, note }) => dispatch(`${note}\n\n${said}`, picture && attached.length < MAX_PICTURES ? [...attached, picture] : attached),
      () => dispatch(said, attached),
    );
  };

  useEffect(() => {
    if (sendSaid === sent.current) return;
    sent.current = sendSaid;
    submit(true);
    // Only a new press starts it: `submit` is new on every render and reads the box as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendSaid]);

  // A spoken message gets its reply read aloud, if the microphone is still open when it is ready.
  useEffect(() => {
    const last = chat?.messages.at(-1);
    if (!awaitingReply || working || !chat || !last || last.role !== "assistant" || last.id === awaitingReply.after) return;
    awaitingReply = null;
    if (!recording || !readAloud) return;
    const reply = chat.messages.filter((message) => message.role === "assistant" && message.turn === last.turn).map((message) => message.text).join("\n");
    if (reply.trim()) read(reply, undefined, (problem) => queueMicrotask(() => setPictureProblem(problem)));
  }, [chat, working, recording, readAloud]);

  const title = chat?.title ?? "";
  const messages = chat?.messages;
  const exportInContext = useMemo(() => messages?.length ? <ExportConversation title={title} messages={messages} /> : null, [title, messages]);
  const header = <header className="@container relative flex h-12 shrink-0 items-center gap-1.5 px-3 sm:px-4">
    {guest ? <TaraLogo markClassName="size-6" className="shrink-0 [&>span]:hidden @md:[&>span]:inline" /> : <Button type="button" variant="ghost" size="icon-sm" className={`group/mark h-10 w-auto min-w-10 rounded-lg px-2 sm:h-8 sm:min-w-8 ${sidebar.open ? "md:hidden" : ""}`} aria-label="Open sidebar" title="Open sidebar" onClick={sidebar.toggleSidebar}>
      <SidebarMark />
    </Button>}
    {guest ? null : chat ? <h1 className="flex h-5 min-w-0 flex-1 items-center truncate text-sm leading-5 font-medium">{chat.title}</h1> : <h1 className={`flex h-5 min-w-0 flex-1 items-center truncate text-sm leading-5 font-medium ${id ? "" : "text-muted-foreground"}`}>{id ? listedTitle : "New chat"}</h1>}
    {/* An open Orbit has its own hide button. In a narrow column the names give way to the icons. */}
    {guest ? <div className="ml-auto flex shrink-0 items-center gap-2">
      <span className="lg:hidden"><AppsButton onOpen={openApps} /></span>
      <Button type="button" variant="outline" className="h-9 rounded-pill px-4" onClick={() => setLoginOpen(true)}>Sign in</Button>
      <Button type="button" variant="accent" className="h-9 rounded-pill px-4" onClick={() => setLoginOpen(true)}>Sign up</Button>
    </div> : <div className="ml-auto flex shrink-0 items-center gap-0.5">
      {chat ? <ContextPopover chatId={chat.id} actions={exportInContext} /> : null}
      {chat ? <ChatHeaderActions messages={chat.messages} /> : null}
      {/* Desktop opens Orbit from the always-present rail; small screens have no rail, so the planet lives here. */}
      <span className="lg:hidden">{appsButton}</span>
    </div>}
  </header>;

  const last = chat?.turns.at(-1);
  const notice = viewer.status === "error" ? viewer.message
    : unsent ?? error ?? (last?.status === "failed" ? last.error ?? "Tara could not answer. Try again." : undefined);
  // Signing in brings them back with what they had typed.
  const next = input.trim() ? `/chat?prompt=${encodeURIComponent(input.trim())}` : "/chat";
  // Members find this, and what replies cost, in Settings > Usage; a guest has no Settings.
  const disclaimer = guest ? <p className="mt-1 truncate text-center text-xs leading-4 text-muted-foreground"><Link href="/usage-policy" className="underline underline-offset-2 hover:text-foreground">Usage policy</Link></p> : null;
  // What is open beside the chat and goes with the message: only an eye in the box's row says so.
  const sight = editorLive ? "the open picture" : screen?.label;
  const sees = (editorLive && !skipEditor) || (!!screen && skippedScreen !== screen.label);
  const composerInput = <>
    <div className="flex items-end gap-2">
    <div className="min-w-0 flex-1">
    {answering && !centered ? <BuddyAsk need={answering} big={false} /> : null}
    {/* On the box alone, not the row: the Apps button beside it would push it off the edge. */}
    {query !== undefined ? <MentionMenu people={people} found={found} loading={!projects || findingPeople} onPerson={pickPerson} onPick={pick} /> : <LookBuddy quiet={recording || !!input.trim()} working={!centered} held={recording} />}
    {answering ? <BuddyAnswer need={answering} onProblem={setPictureProblem} /> : null}
    {/* Kept as it is while someone else is answered: what was being written to Tara is still there after. */}
    <PromptInput data-composer={answering ? undefined : true} hidden={!!answering} className="@container/box min-w-0 flex-1 rounded-3xl border-border/70 bg-card/85 p-1.5 shadow-none backdrop-blur-xl transition-[border-color,box-shadow] duration-300 focus-within:border-accent/60" onSubmit={(event) => { event.preventDefault(); submit(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      {attached.length ? <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Pictures to send">
        {attached.map((picture) => <li key={picture.id} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL held in the browser */}
          <img src={picture.url} alt={picture.name} className="size-16 rounded-lg border border-border object-cover" />
          <button type="button" aria-label={`Remove ${picture.name}`} onClick={() => detach(picture.id)} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-pill border border-border bg-background text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" aria-hidden="true" /></button>
        </li>)}
      </ul> : null}
      {uploads.length ? <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Files to send">
        {uploads.map((file) => <li key={file.id} className="flex max-w-full flex-wrap items-center gap-x-2 rounded-lg border border-border bg-background py-1.5 pr-1 pl-2 text-xs">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="max-w-44 min-w-0 truncate" title={file.name}>{file.name}</span>
          <span className={file.state === "failed" ? "order-last w-full pr-1 text-destructive" : "shrink-0 text-muted-foreground"}>{file.state === "sending" ? `${Math.round(file.progress * 100)}%` : file.state === "ready" ? "Ready" : file.error ?? "Failed"}</span>
          <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setUploads((now) => now.filter((other) => other.id !== file.id))} className="grid size-5 shrink-0 place-items-center rounded-pill text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" aria-hidden="true" /></button>
        </li>)}
      </ul> : null}
      {files.length ? <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Files to send">
        {files.map((file) => <li key={file.id} className="flex max-w-56 animate-in items-center gap-2 rounded-lg border border-border bg-background py-1.5 pr-1 pl-2 text-xs duration-150 fade-in zoom-in-95">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 truncate" title={file.name}>{file.name}</span>
          <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((now) => now.filter((other) => other.id !== file.id))} className="grid size-5 shrink-0 place-items-center rounded-pill text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" aria-hidden="true" /></button>
        </li>)}
      </ul> : null}
      {/* What to add on the left, who answers, speak and send on the right, the words between them (or above, see `slim`). */}
      <div data-composer-row data-slim={slim || undefined} className="group/box flex flex-wrap items-center gap-x-1">
      {recording ? null : <AttachMenu onFiles={(chosen) => void addFiles(chosen)} signedIn={viewer.status === "user" && !inTeam} />}
      <PromptInputTextarea
        ref={composer}
        value={input}
        readOnly={recording}
        onChange={(event) => { setMenuOff(false); setInput(event.target.value); }}
        onPaste={(event) => {
          if (!event.clipboardData.files.length) return;
          event.preventDefault();
          void addFiles([...event.clipboardData.files]);
        }}
        onKeyDown={(event) => {
          if (query !== undefined) {
            if (event.key === "Escape") { event.preventDefault(); setMenuOff(true); return; }
            // A whole tag already typed is meant as it is: Enter sends it. So does Enter before the search is back, or
            // someone with a similar tag could be taken for the one meant.
            const whole = event.key === "Enter" && asTyped(people, query, findingPeople);
            if ((event.key === "Enter" || event.key === "Tab") && !whole && (people[0] ?? found[0])) {
              event.preventDefault();
              if (people[0]) pickPerson(people[0]); else if (found[0]) pick(found[0]);
              return;
            }
          }
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          // On phones and tablets Enter adds a new line; the send button submits.
          if (!window.matchMedia("(pointer: fine)").matches) return;
          event.preventDefault();
          submit();
        }}
        aria-label="Message"
        placeholder={recording ? "Listening… your words appear here" : narrow && slim ? (placeholder ? "Message…" : "Ask Tara…") : placeholder ?? "What are you exploring?"}
        enterKeyHint="enter"
        autoComplete="off"
        rows={1}
        className={`max-h-[40dvh] min-h-9 w-auto min-w-0 overflow-y-auto px-2 py-2 text-base leading-normal placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap sm:max-h-64 sm:text-sm ${slim ? "-my-1 flex-1 basis-0" : "order-first basis-full"} ${recording ? "cursor-default text-muted-foreground" : ""}`}
      />
      <PromptInputActions className={`ml-auto min-w-0 items-center justify-end gap-1 px-0 ${slim ? "max-w-[60%] shrink-0" : "flex-1"}`}>
        {!recording && sight ? <Button type="button" variant="ghost" size="icon-xs" className={`shrink-0 rounded-pill ${sees ? "text-accent" : "text-muted-foreground"}`} aria-pressed={sees} aria-label={`Tara sees ${sight}`} title={sees ? `Tara sees ${sight}. Press to leave it out.` : `Tara does not see ${sight}. Press to show it.`}
          onClick={() => { setSkipEditor(sees); setSkippedScreen(sees ? screen?.label ?? null : null); }}>{sees ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}</Button> : null}
        {recording ? null : <ModelPicker />}
        {viewer.status === "user" ? <VoiceButton onProblem={setPictureProblem} onRecording={setRecording} onSend={() => {
          // Speaking again cuts off: a reply still being written stops, so this one is answered now.
          stopReading();
          void (working && id ? stop(id) : Promise.resolve()).then(() => {
            awaitingReply = { after: useWorkspaceStore.getState().chats[id ?? ""]?.messages.at(-1)?.id };
            setSendSaid((now) => now + 1);
          });
        }}
          onWords={(words) => setInput((now) => (now.trim() ? `${now.trimEnd()} ${words}` : words))} /> : null}
        {working && id && mayStop
          // Not `disabled`, which would drop the keyboard's place: the store ignores a second press.
          ? <Button key="stop" type="button" size="icon" variant="outline" className="size-9 shrink-0 animate-in rounded-pill duration-200 fade-in zoom-in transition-transform active:scale-95 aria-disabled:opacity-60" aria-label={stopping ? "Stopping…" : "Stop response"} title={stopping ? "Stopping…" : "Stop response"} aria-disabled={stopping} onClick={() => void stop(id)}>{stopping ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Square />}</Button>
          : null}
        {/* Stop stays while a reply runs; sending joins it only when there is something to say: now, or once this reply ends. */}
        {working && id && !stopping && !recording && (input.trim() || attached.length || files.length || uploads.length)
          ? <Button key="after" type="button" size="icon" variant="ghost" className="size-9 shrink-0 rounded-pill text-muted-foreground" aria-label="Send after this reply" title="Send after this reply" disabled={uploads.some((u) => u.state === "sending")} onClick={() => submit(false, true)}><Clock aria-hidden="true" /></Button>
          : null}
        {recording || (working && id && mayStop && !input.trim() && !attached.length && !files.length && !uploads.length)
          ? null
          : <PromptInputSubmit key="send" size="icon" className="size-9 shrink-0 animate-in rounded-pill p-0 duration-200 fade-in zoom-in transition-transform active:scale-95 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 [&_svg]:size-4" aria-label="Send message" title={working && !stopping ? "Send now: Tara reads it while she works" : "Send message"} disabled={uploads.some((u) => u.state === "sending") || (!input.trim() && !attached.length && !files.length && !uploads.length) || viewer.status === "loading"}><ArrowUp aria-hidden="true" strokeWidth={1.75} /></PromptInputSubmit>}
      </PromptInputActions>
      </div>
    </PromptInput>
    </div>
    <AppsIconButton onOpen={openApps} title={team ? `Apps in ${team.name}` : undefined} />
    </div>
    <BuddyNote />
    {pictureProblem ? <p role="status" className="mt-2 text-center text-xs text-muted-foreground">{pictureProblem}</p> : null}
  </>;
  const privacy = team ? <p className="mt-2 flex items-center justify-center gap-1.5 px-2 text-center text-xs text-muted-foreground">
    {shared ? <Users className="size-3.5 shrink-0" aria-hidden="true" /> : <Lock className="size-3.5 shrink-0" aria-hidden="true" />}
    <span className="min-w-0 break-words">{shared ? "Everyone in the team reads this" : "Only you can read this"}{team.name ? ` · ${team.name} pays` : ""}</span>
  </p> : null;
  const composerBox = readOnly ? privacy : <>{composerInput}{privacy ?? disclaimer}</>;

  const login = <Dialog open={loginOpen} onOpenChange={setLoginOpen}>
    <DialogContent>
      <DialogHeader><DialogTitle>Sign in to continue</DialogTitle></DialogHeader>
      <GoogleButton next={next} />
    </DialogContent>
  </Dialog>;

  let main;
  if (guest && held !== null) {
    main = <ScrollArea className="flex-1">
      <div className="mx-auto flex w-full max-w-3xl animate-in flex-col gap-4 px-[clamp(1rem,4%,2rem)] py-6 duration-500 fade-in slide-in-from-bottom-3">
        <Bubble role="user" text={held} images={attached.map((picture) => picture.url)} look={look} />
        <SignInCard next={next} />
      </div>
    </ScrollArea>;
  } else if (centered) {
    main = <div className="flex min-h-0 flex-1 flex-col px-[clamp(1rem,4%,2rem)]">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="w-full max-w-2xl animate-in duration-700 fade-in slide-in-from-bottom-3">
          {answering ? <BuddyAsk need={answering} big /> : <><BuddySky /><h1 className={`${speaks ? "mb-16" : "mb-6"} text-center font-sans text-lg leading-snug font-normal tracking-normal text-foreground sm:text-2xl`}>Where should we start?</h1></>}
          <div className="mb-3 empty:hidden">{notice ? <Notice text={notice} /> : null}</div>
          {composerInput}
          {privacy}
          {hint && !inTeam ? <button type="button" onClick={openApps} className="mx-auto mt-3 flex min-h-10 items-center gap-1.5 rounded-pill px-3 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <Orbit className="size-4" strokeWidth={2} aria-hidden="true" />
            <span>Paint, Notes, Calendar and more are in <span className="font-medium text-foreground">Apps</span></span>
          </button> : null}
        </div>
      </div>
      <div className="w-full shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-2xl">{team ? null : disclaimer}</div>
      </div>
    </div>;
  } else if (!chat) {
    main = <>
      <div className="min-h-0 flex-1"><MessageSkeleton /></div>
      <div className="w-full shrink-0 px-[clamp(1rem,4%,2rem)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className={`mx-auto ${COMPOSER_WIDTH[look.width]}`}>{composerBox}</div>
      </div>
    </>;
  } else {
    main = <>
        <Thread chat={chat} look={look} working={working} notice={notice} onOpenSession={onOpenSession} />
        <div className="w-full shrink-0 px-[clamp(1rem,4%,2rem)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className={`mx-auto ${COMPOSER_WIDTH[look.width]}`}><JobList jobs={chat.jobs} state={chat.turns.some((turn) => turn.status === "waiting") ? "waiting" : working ? "working" : "idle"} onStop={chatClient.stopJob} />{composerBox}</div>
        </div>
    </>;
  }

  return <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {hideHeader ? null : header}
    {main}
    {login}
  </div>;
}
