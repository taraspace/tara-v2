"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { WaveArtifact } from "@/components/artifacts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { enableAudio } from "@/lib/audio-engine";
import type { FeedUser } from "@/lib/feed";

export function SignalProject({ user }: { user: FeedUser }) {
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  async function toggleSound() {
    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }

    await enableAudio();
    setSoundEnabled(true);
  }

  function resetProject() {
    setSoundEnabled(false);
    setResetKey((current) => current + 1);
  }

  return (
    <main className="reel-app">
      <AppNav />

      <div className="page-shell">
        <header className="page-topbar">
          <Link className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </Link>
          <div className="page-heading">
            <span>Project</span>
          </div>
          <div className="topbar-actions">
            <AccountControl user={user} />
          </div>
        </header>

        <div className="mx-auto w-full max-w-6xl px-5 pt-8 pb-24">
          <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
            <div>
              <Link
                href="/"
                className="mb-5 inline-flex items-center gap-2 text-xs text-white/45 transition hover:text-white"
              >
                <ArrowLeft size={14} />
                Back to reels
              </Link>
              <p className="font-mono text-[9px] tracking-[0.2em] text-white/35 uppercase">
                Project 03
              </p>
              <h1 className="mt-2 text-3xl font-semibold tracking-[-0.05em]">
                Signal / 03
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-white/50">
                An ambient interface that generates its own sound in the
                browser. No video, no audio file, no upload.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="h-9 rounded-full border-white/12 bg-transparent text-xs"
                type="button"
                onClick={() => void toggleSound()}
              >
                {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                {soundEnabled ? "Sound on" : "Enable sound"}
              </Button>
              <Button
                variant="ghost"
                className="h-9 rounded-full text-xs text-white/55"
                type="button"
                onClick={resetProject}
              >
                <RotateCcw size={15} />
                Reset
              </Button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
            <Card className="overflow-hidden rounded-3xl border-white/10 bg-[#0b0b0b] p-0">
              <div className="mx-auto aspect-[4/5] max-h-[720px] w-full">
                <WaveArtifact
                  key={resetKey}
                  active
                  soundEnabled={soundEnabled}
                  onRequestSound={() => void toggleSound()}
                />
              </div>
            </Card>

            <div className="flex flex-col gap-4">
              <Card className="rounded-2xl border-white/10 bg-transparent">
                <CardContent className="p-4">
                  <h2 className="text-sm font-semibold">Interactions</h2>
                  <ul className="mt-3 space-y-3 text-xs leading-5 text-white/50">
                    <li>
                      <span className="text-white">Center control</span> —
                      pause or play the waveform.
                    </li>
                    <li>
                      <span className="text-white">Enable sound</span> —
                      starts the generated synth.
                    </li>
                    <li>
                      <span className="text-white">Reset</span> — restarts the
                      artifact state.
                    </li>
                  </ul>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-white/10 bg-transparent">
                <CardContent className="p-4">
                  <h2 className="text-sm font-semibold">Project notes</h2>
                  <p className="mt-3 text-xs leading-5 text-white/50">
                    The waveform is React. The sound is generated with the Web
                    Audio API. The project is the interaction, not the code.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
