"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { Volume2, VolumeX } from "lucide-react";

import { getArtifactComponent } from "@/components/artifact-registry";

export type PublicArtifactData = {
  id: string;
  slug: string;
  title: string;
  caption: string;
  tags: string[];
  kind: string;
  accent: string;
  audio_enabled: boolean;
  author_handle: string;
  author_name: string;
  author_accent: string;
};

/** One artifact as a public, shareable page: signed out, no account needed to watch it. */
export function PublicArtifact({ artifact }: { artifact: PublicArtifactData }) {
  const [sound, setSound] = useState(false);
  const ArtifactComponent = getArtifactComponent(artifact.kind);

  return (
    <main className="min-h-dvh bg-[#070707] text-white" style={{ "--accent": artifact.accent } as CSSProperties}>
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col items-center justify-center gap-8 px-4 py-8 md:flex-row md:items-center md:gap-12 md:px-8">
        <div className="relative aspect-[9/16] w-full max-w-[400px] shrink-0 overflow-hidden rounded-[30px] border border-white/10 bg-[#0b0b0b] shadow-[0_30px_90px_rgb(0_0_0_/_50%)]">
          <div className="artifact-stage">
            <ArtifactComponent active soundEnabled={sound && artifact.audio_enabled} onRequestSound={() => setSound((value) => !value)} />
          </div>
        </div>

        <section className="w-full max-w-sm">
          <Link className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </Link>
          <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/45">
            {artifact.kind} · live interface
          </p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-[-0.05em] text-white">
            {artifact.title}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-white/70">{artifact.caption}</p>

          {artifact.tags.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {artifact.tags.slice(0, 8).map((tag) => (
                <span key={tag} className="rounded-full border border-white/10 px-2.5 py-1 text-[11px] text-white/60">
                  #{tag}
                </span>
              ))}
            </div>
          ) : null}

          <div className="mt-6 flex items-center gap-3">
            <span
              className="grid size-9 place-items-center rounded-full text-xs font-extrabold text-[#0a0a0a]"
              style={{ background: artifact.author_accent }}
              aria-hidden="true"
            >
              {(artifact.author_name || "S").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{artifact.author_name}</p>
              <p className="truncate text-xs text-white/45">@{artifact.author_handle}</p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Link
              href={`/#${artifact.slug}`}
              className="rounded-full bg-[#f4f4f1] px-4 py-2 text-sm font-bold text-[#0a0a0a] transition hover:bg-white"
            >
              Open in Swarm
            </Link>
            {artifact.audio_enabled ? (
              <button
                type="button"
                onClick={() => setSound((value) => !value)}
                aria-pressed={sound}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white/80 transition hover:bg-white/10"
              >
                {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
                {sound ? "Sound on" : "Sound off"}
              </button>
            ) : null}
          </div>

          <p className="mt-6 text-xs text-white/35">A live interface from Swarm, an app inside Orbit.</p>
        </section>
      </div>
    </main>
  );
}
