"use client";

import "@livekit/components-styles";

import Link from "next/link";
import {
  ConnectionStateToast, isTrackReference, LiveKitRoom, MediaDeviceMenu, ParticipantTile, RoomAudioRenderer,
  useChat, useLocalParticipant, useParticipants, usePreviewTracks, useRoomContext, useTrackToggle, useTracks,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import { LocalVideoTrack, MediaDeviceFailure, ScreenSharePresets, Track, VideoPresets, type LocalAudioTrack, type RoomOptions } from "livekit-client";
import { ChevronUp, Copy, Info, LoaderCircle, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, Send, Users, Video, VideoOff, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AfterCall, GatherStrip } from "@/components/meet/gather-call";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { gatherClient, MAX_PEOPLE, type GatherRoom, type Pass } from "@/lib/gather/client";

type Choices = { audio: boolean; video: boolean };
type Joined = Pass & { choices: Choices };

/** Video costs the server bandwidth: 540p cameras, and each person is sent only what their screen shows. */
const ROOM_OPTIONS: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  videoCaptureDefaults: { resolution: VideoPresets.h540.resolution },
  publishDefaults: { screenShareEncoding: ScreenSharePresets.h720fps15.encoding },
};

const CHOICES_KEY = "tara:v2:meet-choices";

/** The camera and mic choice from the last pre-join screen, so a one-tap join keeps it. */
function savedChoices(): Choices {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(CHOICES_KEY) ?? "null");
    if (value && typeof value === "object" && "audio" in value && "video" in value && typeof value.audio === "boolean" && typeof value.video === "boolean") return { audio: value.audio, video: value.video };
  } catch { /* storage blocked or empty */ }
  return { audio: true, video: true };
}
function saveChoices(choices: Choices) {
  try { window.localStorage.setItem(CHOICES_KEY, JSON.stringify(choices)); } catch { /* storage blocked */ }
}

/** Why the camera or mic did not open, in words the person can act on. */
function deviceProblem(failure: MediaDeviceFailure | undefined) {
  if (failure === MediaDeviceFailure.PermissionDenied) return "The camera or mic is not allowed. Allow both for this site (the icon left of the address) and in Windows or macOS privacy settings, then reload.";
  if (failure === MediaDeviceFailure.NotFound) return "No camera or mic was found. Plug one in and reload, or join with it off.";
  if (failure === MediaDeviceFailure.DeviceInUse) return "Another app or tab is using the camera or mic. Close it and reload, or join with it off.";
  return "The camera or mic did not start. Reload, or join with both off.";
}

/** Round control button, like Meet: grey when on, red when off. */
function RoundButton({ on = true, danger = false, label, onClick, disabled, children, pressed }: {
  on?: boolean; danger?: boolean; label: string; onClick?: () => void; disabled?: boolean; children: React.ReactNode; pressed?: boolean;
}) {
  const tone = danger ? "bg-destructive text-foreground hover:bg-destructive/90" : on ? "bg-muted text-foreground hover:bg-muted/80" : "bg-destructive text-foreground hover:bg-destructive/90";
  return <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}
    className={`flex size-12 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 [&_svg]:size-5 ${tone}`}>{children}</button>;
}

/**
 * A meeting, styled like Google Meet: a preview screen with camera and mic toggles, then a dark stage with a tile grid
 * (a shared screen takes the big tile), a bottom bar of round controls and side panels for people and chat.
 */
export function MeetRoom({ code, name }: { code: string; name: string }) {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [left, setLeft] = useState<{ at: number; minutes: number } | null>(null);
  const [gather, setGather] = useState<GatherRoom | null>(null);
  const since = useRef(0);
  const [error, setError] = useState<string | null>(null);

  const enter = useCallback((next: Joined) => {
    setError(null); setLeft(null); setJoined(next);
    since.current = Date.now();
    void gatherClient.seat(code, false).catch(() => {});
    gatherClient.room(code).then(setGather, () => {});
  }, [code]);
  const onDisconnected = useCallback(() => {
    setLeft({ at: Date.now(), minutes: Math.round((Date.now() - since.current) / 60_000) });
    void gatherClient.seat(code, true).catch(() => {});
  }, [code]);
  const onRoomError = useCallback((cause: Error) => setError(cause.message), []);
  const onDeviceFailure = useCallback((failure?: MediaDeviceFailure) => setError(deviceProblem(failure)), []);
  const onDismissError = useCallback(() => setError(null), []);
  // Closing the tab also gives up the seat, after the hold.
  useEffect(() => {
    if (!joined || left) return;
    const leave = () => void gatherClient.seat(code, true).catch(() => {});
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [code, joined, left]);
  const rejoin = useCallback(async (seatGone: boolean) => {
    if (seatGone && gather?.kind === "open") await gatherClient.changeDropIn(gather.openId, "join");
    const pass = await gatherClient.join(code);
    enter({ ...pass, choices: savedChoices() });
  }, [code, enter, gather]);

  if (joined && !left) {
    return <div className="dark h-full bg-background text-foreground">
      <LiveKitRoom
        serverUrl={joined.url}
        token={joined.token}
        options={ROOM_OPTIONS}
        connect
        video={joined.choices.video}
        audio={joined.choices.audio}
        onDisconnected={onDisconnected}
        onError={onRoomError}
        onMediaDeviceFailure={onDeviceFailure}
        className="h-full"
        data-lk-theme="default"
      >
        <div className="flex h-full flex-col">
          {gather ? <GatherStrip gather={gather} /> : null}
          <div className="min-h-0 flex-1"><Stage code={code} error={error} onDismissError={onDismissError} /></div>
        </div>
        <RoomAudioRenderer />
        <ConnectionStateToast />
      </LiveKitRoom>
    </div>;
  }

  if (left && gather) return <AfterCall gather={gather} leftAt={left.at} talkedMinutes={left.minutes} error={error} onRejoin={rejoin} />;
  return <PreJoin code={code} name={name} left={Boolean(left)} initialError={error} onJoined={enter} />;
}

/** "Ready to join?": camera preview with mic and camera toggles, then Join now. */
function PreJoin({ code, name, left, initialError = null, onJoined }: { code: string; name: string; left: boolean; initialError?: string | null; onJoined: (joined: Joined) => void }) {
  const [choices, setChoices] = useState<Choices>(savedChoices);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // The hook restarts the camera and mic whenever its options or error callback change, so both must stay the same
  // object between renders; otherwise the camera blinks and the mic keeps turning on and off.
  const previewOptions = useMemo(() => ({ audio: choices.audio, video: choices.video }), [choices.audio, choices.video]);
  const onPreviewError = useCallback((cause: Error) => {
    setBlocked(deviceProblem(MediaDeviceFailure.getFailure(cause)));
  }, []);
  const tracks = usePreviewTracks(previewOptions, onPreviewError);
  const videoTrack = useMemo(() => tracks?.find((track): track is LocalVideoTrack => track instanceof LocalVideoTrack), [tracks]);
  const audioTrack = useMemo(() => tracks?.find((track): track is LocalAudioTrack => track.kind === Track.Kind.Audio), [tracks]);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = videoRef.current;
    if (!element || !videoTrack) return;
    videoTrack.attach(element);
    return () => { videoTrack.detach(element); };
  }, [videoTrack]);

  async function join() {
    setBusy(true); setError(null);
    try {
      const pass = await gatherClient.join(code);
      // Release the preview so the room can open the same camera and mic.
      tracks?.forEach((track) => track.stop());
      saveChoices(choices);
      onJoined({ ...pass, choices: { audio: choices.audio && !blocked, video: choices.video && !blocked } });
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyLink = () => void navigator.clipboard.writeText(`${window.location.origin}/meet/${code}`).then(() => setCopied(true)).catch(() => setCopied(false));
  const showVideo = choices.video && Boolean(videoTrack) && !blocked;

  return <div className="flex min-h-full flex-col items-center justify-center gap-8 px-4 py-8 lg:flex-row lg:gap-16">
    <div className="dark w-full max-w-2xl">
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-muted text-foreground">
        {/* Mirrored like a mirror, as Meet does; others see the real image. */}
        <video ref={videoRef} muted playsInline autoPlay className={`size-full -scale-x-100 object-cover ${showVideo ? "" : "hidden"}`} />
        {showVideo ? null : <div className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-24 items-center justify-center rounded-full bg-background text-3xl font-medium">{(name || "?").charAt(0).toUpperCase()}</span>
        </div>}
        <p className="absolute left-4 top-3 text-sm font-medium drop-shadow">{name || "You"}</p>
        {blocked ? <p role="alert" className="absolute inset-x-4 top-10 rounded-lg bg-background/90 p-3 text-sm">{blocked}</p> : null}
        <div className="absolute inset-x-0 bottom-4 flex justify-center gap-3">
          <RoundButton on={choices.audio} label={choices.audio ? "Turn off microphone" : "Turn on microphone"} pressed={!choices.audio} onClick={() => { setBlocked(null); setChoices((current) => ({ ...current, audio: !current.audio })); }}>{choices.audio ? <Mic /> : <MicOff />}</RoundButton>
          <RoundButton on={choices.video} label={choices.video ? "Turn off camera" : "Turn on camera"} pressed={!choices.video} onClick={() => { setBlocked(null); setChoices((current) => ({ ...current, video: !current.video })); }}>{choices.video ? <Video /> : <VideoOff />}</RoundButton>
        </div>
      </div>
      {audioTrack && choices.audio && !blocked ? <p className="mt-2 text-center text-xs text-muted-foreground">Mic is on. Others will hear you when you join.</p> : null}
    </div>

    <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
      <h1 className="text-3xl font-normal tracking-tight">{left ? "You left the meeting" : "Ready to join?"}</h1>
      <p className="text-sm text-muted-foreground">Up to {MAX_PEOPLE} people. Anyone signed in with the link can join.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="accent" size="lg" className="min-h-12 rounded-full px-8" disabled={busy} onClick={() => void join()}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : null}{left ? "Rejoin" : "Join now"}</Button>
        <Button type="button" variant="outline" size="lg" className="min-h-12 rounded-full" onClick={copyLink}><Copy className="size-4" />{copied ? "Link copied" : "Copy link"}</Button>
      </div>
      <p className="font-mono text-sm text-muted-foreground">{code}</p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Link href="/gather" className="text-sm text-muted-foreground underline-offset-2 hover:underline">Back to Gather</Link>
    </div>
  </div>;
}

type Panel = "people" | "chat" | "info" | null;

/** Everything inside the room. */
function Stage({ code, error, onDismissError }: { code: string; error: string | null; onDismissError: () => void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const [chatSeenAt, setChatSeenAt] = useState(0);
  const { chatMessages, send, isSending } = useChat();
  const participants = useParticipants();
  const { localParticipant } = useLocalParticipant();
  const unread = panel === "chat" ? 0 : chatMessages.filter((message) => message.timestamp > chatSeenAt && message.from?.identity !== localParticipant.identity).length;
  const toggle = (next: Exclude<Panel, null>) => setPanel((current) => {
    if (current === "chat" || next === "chat") setChatSeenAt(Date.now());
    return current === next ? null : next;
  });

  return <div className="flex h-full flex-col">
    <div className="flex min-h-0 flex-1 gap-3 p-3">
      <div className="min-w-0 flex-1"><Tiles /></div>
      {panel ? <aside aria-label={panel === "chat" ? "In-call messages" : panel === "people" ? "People" : "Meeting details"} className="flex w-full max-w-sm shrink-0 flex-col rounded-2xl bg-card text-card-foreground max-sm:fixed max-sm:inset-2 max-sm:z-10 max-sm:max-w-none">
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="text-lg">{panel === "chat" ? "In-call messages" : panel === "people" ? `People (${participants.length})` : "Meeting details"}</h2>
          <button type="button" aria-label="Close" className="rounded-full p-2 hover:bg-muted" onClick={() => toggle(panel)}><X className="size-5" /></button>
        </div>
        {panel === "chat" ? <ChatPanel messages={chatMessages} send={send} isSending={isSending} selfId={localParticipant.identity} /> : null}
        {panel === "people" ? <ScrollArea className="min-h-0 flex-1"><ul className="space-y-1 px-3 pb-3">{participants.map((person) => <li key={person.identity} className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span className="flex size-9 items-center justify-center rounded-full bg-muted text-sm font-medium">{(person.name || "?").charAt(0).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate text-sm">{person.name || "Someone"}{person.identity === localParticipant.identity ? " (You)" : ""}</span>
          {person.isMicrophoneEnabled ? <Mic className="size-4 text-muted-foreground" aria-label="Mic on" /> : <MicOff className="size-4 text-muted-foreground" aria-label="Muted" />}
        </li>)}</ul></ScrollArea> : null}
        {panel === "info" ? <InfoPanel code={code} /> : null}
      </aside> : null}
    </div>

    {error ? <div role="alert" className="mx-3 mb-2 flex items-start gap-3 rounded-xl bg-card px-4 py-3 text-sm">
      <span className="flex-1">{error}</span>
      <button type="button" aria-label="Dismiss" onClick={onDismissError}><X className="size-4" /></button>
    </div> : null}

    <ControlBar code={code} panel={panel} unread={unread} people={participants.length} onToggle={toggle} />
  </div>;
}

/** The video grid. A shared screen takes the big tile; cameras go in a column beside it. */
function Tiles() {
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }], { onlySubscribed: false });
  const screen = tracks.find((track) => track.source === Track.Source.ScreenShare && isTrackReference(track));
  const cameras = tracks.filter((track) => track.source === Track.Source.Camera);
  const tile = (track: TrackReferenceOrPlaceholder, className = "") => <ParticipantTile key={`${track.participant.identity}-${track.source}`} trackRef={track}
    className={`overflow-hidden rounded-2xl bg-muted ring-accent transition-shadow data-[lk-speaking=true]:ring-4 ${className}`} />;

  if (screen) {
    return <div className="flex h-full gap-3 max-md:flex-col">
      <div className="min-h-0 min-w-0 flex-1">{tile(screen, "h-full")}</div>
      <div className="flex shrink-0 gap-3 overflow-auto md:w-56 md:flex-col max-md:h-28">{cameras.map((track) => tile(track, "aspect-video md:w-full max-md:h-full"))}</div>
    </div>;
  }
  const columns = cameras.length <= 1 ? "grid-cols-1" : cameras.length === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2";
  return <div className={`grid h-full auto-rows-fr gap-3 ${columns}`}>{cameras.map((track) => tile(track, "h-full min-h-0"))}</div>;
}

/** Bottom bar: time and code on the left, controls in the middle, panels on the right. Ctrl+D mutes, Ctrl+E toggles the camera, as in Meet. */
function ControlBar({ code, panel, unread, people, onToggle }: { code: string; panel: Panel; unread: number; people: number; onToggle: (panel: Exclude<Panel, null>) => void }) {
  const room = useRoomContext();
  const mic = useTrackToggle({ source: Track.Source.Microphone });
  const camera = useTrackToggle({ source: Track.Source.Camera });
  const screen = useTrackToggle({ source: Track.Source.ScreenShare, captureOptions: { audio: true, selfBrowserSurface: "exclude" } });
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const toggles = useRef({ mic: mic.toggle, camera: camera.toggle });
  useEffect(() => { toggles.current = { mic: mic.toggle, camera: camera.toggle }; }, [mic.toggle, camera.toggle]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.repeat) return;
      if (event.key.toLowerCase() === "d") { event.preventDefault(); void toggles.current.mic(); }
      if (event.key.toLowerCase() === "e") { event.preventDefault(); void toggles.current.camera(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <div className="flex h-20 shrink-0 items-center gap-3 px-4">
    <p className="hidden min-w-0 flex-1 truncate text-sm md:block">{now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}<span className="mx-2 text-muted-foreground">|</span><span className="font-mono">{code}</span></p>
    <div className="flex flex-1 items-center justify-center gap-3 md:flex-none">
      <div className="flex items-center rounded-full bg-muted">
        <RoundButton on={mic.enabled} label={mic.enabled ? "Turn off microphone (Ctrl+D)" : "Turn on microphone (Ctrl+D)"} pressed={!mic.enabled} disabled={mic.pending} onClick={() => void mic.toggle()}>{mic.enabled ? <Mic /> : <MicOff />}</RoundButton>
        <MediaDeviceMenu kind="audioinput" aria-label="Choose microphone" className="!h-12 !rounded-full !bg-transparent !px-2"><ChevronUp className="size-4" /></MediaDeviceMenu>
      </div>
      <div className="flex items-center rounded-full bg-muted">
        <RoundButton on={camera.enabled} label={camera.enabled ? "Turn off camera (Ctrl+E)" : "Turn on camera (Ctrl+E)"} pressed={!camera.enabled} disabled={camera.pending} onClick={() => void camera.toggle()}>{camera.enabled ? <Video /> : <VideoOff />}</RoundButton>
        <MediaDeviceMenu kind="videoinput" aria-label="Choose camera" className="!h-12 !rounded-full !bg-transparent !px-2"><ChevronUp className="size-4" /></MediaDeviceMenu>
      </div>
      <RoundButton on label={screen.enabled ? "Stop presenting" : "Present your screen"} pressed={screen.enabled} disabled={screen.pending} onClick={() => void screen.toggle()}>
        <MonitorUp className={screen.enabled ? "text-accent" : ""} />
      </RoundButton>
      <button type="button" aria-label="Leave call" title="Leave call" onClick={() => void room.disconnect()} className="flex h-12 w-16 items-center justify-center rounded-full bg-destructive text-foreground hover:bg-destructive/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><PhoneOff className="size-5" /></button>
    </div>
    <div className="flex flex-1 items-center justify-end gap-1">
      <PanelButton label="Meeting details" active={panel === "info"} onClick={() => onToggle("info")}><Info /></PanelButton>
      <PanelButton label={`People (${people})`} active={panel === "people"} onClick={() => onToggle("people")}><Users /><span className="absolute -right-0.5 -top-0.5 rounded-full bg-muted px-1.5 text-[11px] tabular-nums">{people}</span></PanelButton>
      <PanelButton label="Chat with everyone" active={panel === "chat"} onClick={() => onToggle("chat")}><MessageSquare />{unread ? <span className="absolute right-1 top-1 size-2.5 rounded-full bg-accent" aria-label={`${unread} unread`} /> : null}</PanelButton>
    </div>
  </div>;
}

function PanelButton({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={active} onClick={onClick}
    className={`relative flex size-12 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-5 ${active ? "bg-accent/20 text-accent" : "hover:bg-muted"}`}>{children}</button>;
}

type ChatMessage = ReturnType<typeof useChat>["chatMessages"][number];

function ChatPanel({ messages, send, isSending, selfId }: { messages: ChatMessage[]; send: (text: string) => Promise<unknown>; isSending: boolean; selfId: string }) {
  const [text, setText] = useState("");
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);
  const submit = async () => {
    const message = text.trim();
    if (!message) return;
    setText("");
    await send(message);
  };
  return <>
    <p className="mx-4 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">Messages are only seen by people in the call and are not saved when the call ends.</p>
    <ScrollArea className="min-h-0 flex-1"><ul className="space-y-3 px-5 py-3">
      {messages.map((message) => <li key={message.id}>
        <p className="text-xs"><span className="font-medium">{message.from?.identity === selfId ? "You" : message.from?.name || "Someone"}</span> <span className="text-muted-foreground">{new Date(message.timestamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span></p>
        <p className="whitespace-pre-wrap break-words text-sm">{message.message}</p>
      </li>)}
      <li ref={end} aria-hidden="true" />
    </ul></ScrollArea>
    <form className="m-3 flex items-center gap-2 rounded-full bg-muted px-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <input aria-label="Send a message to everyone" placeholder="Send a message" maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" />
      <button type="submit" aria-label="Send" disabled={!text.trim() || isSending} className="rounded-full p-2 text-accent disabled:text-muted-foreground"><Send className="size-4" /></button>
    </form>
  </>;
}

function InfoPanel({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const [link] = useState(() => `${window.location.origin}/meet/${code}`);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return <div className="space-y-3 px-5 pb-5 text-sm">
    <p className="font-medium">Joining info</p>
    <p className="break-all text-muted-foreground">{link}</p>
    <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setCopied(false))}><Copy className="size-4" />{copied ? "Copied" : "Copy joining info"}</Button>
    <p className="text-xs text-muted-foreground">People sign in to join. Up to {MAX_PEOPLE} people.</p>
  </div>;
}
