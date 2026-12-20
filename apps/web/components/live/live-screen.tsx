"use client";

import Link from "next/link";
import { Room, RoomEvent, Track } from "livekit-client";
import { Camera, MonitorUp, Radio, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { useViewer } from "@/hooks/use-viewer";
import { errorText } from "@/lib/api";
import { AiCrowd } from "@/components/live/ai-crowd";
import { liveClient, megabytes, minutes, type Replay, type Stream } from "@/lib/live/client";

/** A stream's page: the owner broadcasts from a phone camera or the screen; members watch live, then replay. */
export function LiveScreen({ id }: { id: string }) {
  const viewer = useViewer();
  return <main className="h-dvh overflow-auto bg-background text-foreground">
    {viewer.status === "user" ? <Stream id={id} />
      : <div className="flex h-full flex-col items-center justify-center gap-4 px-4 text-center">
        {viewer.status === "guest" ? <>
          <h1 className="text-2xl">Sign in to watch</h1>
          <Button variant="accent" nativeButton={false} render={<Link href={`/login?next=${encodeURIComponent(`/live/${id}`)}`} />}>Sign in</Button>
        </> : <p role="status" className="text-sm text-muted-foreground">{viewer.status === "error" ? viewer.message : "Loading…"}</p>}
      </div>}
  </main>;
}

function Stream({ id }: { id: string }) {
  const [stream, setStream] = useState<Stream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [onAir, setOnAir] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const room = useRef<Room | null>(null);

  const load = useCallback(() => liveClient.get(id).then((next) => { setStream(next); return next; }, (error) => { setProblem(errorText(error)); return null; }), [id]);
  useEffect(() => { void load(); }, [load]);
  // While it is live or the recording is finishing, look again.
  useEffect(() => {
    if (!stream || !["live", "ending", "created"].includes(stream.status)) return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [stream, load]);
  useEffect(() => {
    if (stream?.status !== "ready" || replay) return;
    liveClient.replay(id).then(setReplay, (error) => setProblem(errorText(error)));
  }, [stream?.status, replay, id]);
  useEffect(() => () => { void room.current?.disconnect(); }, []);

  const attach = (target: Room) => {
    const show = () => {
      for (const participant of target.remoteParticipants.values()) {
        const publication = participant.getTrackPublication(Track.Source.Camera) ?? participant.getTrackPublication(Track.Source.ScreenShare);
        if (publication?.track && video.current) { publication.track.attach(video.current); void video.current.play().catch(() => {}); }
      }
    };
    target.on(RoomEvent.TrackSubscribed, show).on(RoomEvent.Disconnected, () => setOnAir(false));
    show();
  };

  const go = async (source: "camera" | "screen") => {
    setBusy(true); setProblem(null);
    try {
      const pass = await liveClient.publish(id);
      const next = new Room();
      await next.connect(pass.url, pass.token);
      room.current = next;
      await next.localParticipant.setMicrophoneEnabled(true).catch(() => {});
      if (source === "camera") await next.localParticipant.setCameraEnabled(true, { facingMode: "user", resolution: { width: 960, height: 540, frameRate: 24 } });
      else await next.localParticipant.setScreenShareEnabled(true);
      const local = next.localParticipant.getTrackPublication(source === "camera" ? Track.Source.Camera : Track.Source.ScreenShare)?.track;
      if (local && video.current) local.attach(video.current);
      setOnAir(true);
      void load();
    } catch (error) { setProblem(errorText(error)); void room.current?.disconnect(); }
    finally { setBusy(false); }
  };

  const stop = async () => {
    setBusy(true);
    try { await room.current?.disconnect(); setOnAir(false); setStream(await liveClient.end(id)); }
    catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };

  const watch = async () => {
    setBusy(true); setProblem(null);
    try {
      const pass = await liveClient.watch(id);
      const next = new Room();
      await next.connect(pass.url, pass.token);
      room.current = next; attach(next); setOnAir(true);
    } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };

  if (!stream) return <p role={problem ? "alert" : "status"} className="p-6 text-sm text-muted-foreground">{problem ?? "Loading…"}</p>;
  const live = stream.status === "live";
  return <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4">
    <header className="flex items-center justify-between gap-3">
      <div className="min-w-0"><h1 className="truncate text-xl">{stream.title}</h1><p className="text-sm text-muted-foreground">{stream.mine ? "You" : stream.by} · {stream.status}</p></div>
      <Button variant="outline" nativeButton={false} render={<Link href="/chat" />}>Back</Button>
    </header>
    <div className="flex flex-col gap-4 md:flex-row-reverse md:items-start">
    <div className="flex min-w-0 flex-1 flex-col gap-4">
    {stream.status === "ready" ? (replay
      ? <video src={replay.url} controls playsInline className="aspect-video w-full rounded-lg bg-black" />
      : <p role="status" className="text-sm text-muted-foreground">Getting the replay…</p>)
      : <video ref={video} autoPlay playsInline muted={stream.mine} className="aspect-video w-full rounded-lg bg-black" />}
    {stream.status === "ready" ? <p className="text-sm text-muted-foreground">{minutes(stream.duration_ms)} · {megabytes(stream.size_bytes)}</p> : null}
    <div className="flex flex-wrap gap-2">
      {stream.mine && ["created", "live"].includes(stream.status) && !onAir ? <>
        <Button variant="accent" disabled={busy} onClick={() => void go("camera")}><Camera /> Go live with camera</Button>
        <Button variant="outline" disabled={busy} onClick={() => void go("screen")}><MonitorUp /> Share screen</Button>
      </> : null}
      {stream.mine && (onAir || live) ? <Button variant="outline" disabled={busy} onClick={() => void stop()}><Square /> End stream</Button> : null}
      {!stream.mine && live && !onAir ? <Button variant="accent" disabled={busy} onClick={() => void watch()}><Radio /> Watch live</Button> : null}
    </div>
    </div>
    {stream.mine && ["created", "live"].includes(stream.status) ? <div className="md:w-80 md:shrink-0"><AiCrowd streamId={id} video={video} active={onAir} /></div> : null}
    </div>
    {stream.status === "ending" ? <p role="status" className="text-sm text-muted-foreground">Saving the recording…</p> : null}
    {stream.status === "failed" ? <p role="alert" className="text-sm text-destructive">This stream did not record.</p> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </div>;
}
