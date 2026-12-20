"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { ArtifactCard } from "@/components/artifact-card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { FeedArtifact, FeedUser } from "@/lib/feed";
import type { Persona } from "@/lib/profile";
import { inOrbit, orbitPost } from "@/lib/orbit-bridge";
import { createClient } from "@/lib/supabase/client";

const vibeOptions = [
  "bold",
  "calm",
  "futuristic",
  "cozy",
  "sharp",
  "warm",
];

const toneOptions = [
  "playful",
  "minimal",
  "poetic",
  "technical",
  "cinematic",
  "friendly",
];

const kindOptions = [
  { value: "orbit", label: "Orbit" },
  { value: "liquid", label: "Liquid" },
  { value: "signal", label: "Signal" },
  { value: "pulse", label: "Pulse" },
  { value: "type", label: "Type" },
];

export function ProfileExperience({
  user,
  persona: initialPersona,
  artifacts,
  linked,
}: {
  user: NonNullable<FeedUser>;
  persona: Persona | null;
  artifacts: FeedArtifact[];
  linked: boolean;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [displayName, setDisplayName] = useState(
    initialPersona?.display_name ?? user.name ?? "You",
  );
  const [handle, setHandle] = useState(
    initialPersona?.handle ?? user.email?.split("@")[0] ?? "you",
  );
  const [bio, setBio] = useState(initialPersona?.bio ?? "");
  const [vibe, setVibe] = useState(initialPersona?.vibe ?? "bold");
  const [tone, setTone] = useState(initialPersona?.tone ?? "playful");
  const [interests, setInterests] = useState(
    (initialPersona?.interests ?? []).join(", "),
  );
  const [artifactKinds, setArtifactKinds] = useState<string[]>(
    initialPersona?.artifact_kinds ?? [],
  );
  const [busy, setBusy] = useState<"save" | "generate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [items, setItems] = useState(artifacts);
  const [taraLinked, setTaraLinked] = useState(linked);
  const [embedded, setEmbedded] = useState(false);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setEmbedded(inOrbit());
    const onLinkResult = (event: Event) => {
      const detail = (event as CustomEvent<{ ok: boolean; error?: string }>).detail;
      if (detail?.ok) {
        setTaraLinked(true);
        setLinkNote("Connected to Tara.");
      } else {
        setLinkNote(detail?.error ?? "Linking did not finish.");
      }
    };
    window.addEventListener("swarm:link-result", onLinkResult);
    return () => window.removeEventListener("swarm:link-result", onLinkResult);
  }, []);

  async function changeAudience(artifactId: string, audience: string) {
    const { error: audienceError } = await supabase
      .from("artifacts")
      .update({ audience })
      .eq("id", artifactId);
    if (audienceError) {
      showToast(audienceError.message);
      return;
    }
    setItems((current) => current.map((item) => (item.id === artifactId ? { ...item, audience: audience as FeedArtifact["audience"] } : item)));
    showToast(audience === "followers" ? "Only your followers can see this" : audience === "private" ? "Only you can see this" : "Anyone can see this");
  }

  function showToast(message: string) {
    setToast(message);

    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
    }

    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }

  async function savePersona() {
    setBusy("save");
    setError(null);

    const parsedInterests = interests
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const { error: profileError } = await supabase
      .from("profiles")
      .update({
        display_name: displayName.trim(),
        handle: handle.trim(),
      })
      .eq("id", user.id);

    if (profileError) {
      setError(profileError.message);
      setBusy(null);
      return;
    }

    const { error: personaError } = await supabase
      .from("personas")
      .upsert(
        {
          profile_id: user.id,
          display_name: displayName.trim(),
          handle: handle.trim(),
          bio: bio.trim(),
          vibe,
          tone,
          interests: parsedInterests,
          artifact_kinds: artifactKinds,
        },
        { onConflict: "profile_id" },
      );

    if (personaError) {
      setError(personaError.message);
      setBusy(null);
      return;
    }

    setBusy(null);
    router.refresh();
  }

  function toggleKind(kind: string) {
    setArtifactKinds((current) =>
      current.includes(kind)
        ? current.filter((item) => item !== kind)
        : [...current, kind],
    );
  }

  return (
    <main className="reel-app">
      <AppNav onNotify={showToast} />

      <div className="page-shell">
        <header className="page-topbar">
          <Link className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </Link>

          <div className="page-heading">
            <span>Profile</span>
          </div>

          <div className="topbar-actions">
            <AccountControl user={user} onNotify={showToast} />
          </div>
        </header>

        <div className="page-content profile-page-content">
          <div className="profile-layout">
            <form
              className="profile-form"
              onSubmit={(event) => {
                event.preventDefault();
                void savePersona();
              }}
            >
              <div className="form-row">
                <label htmlFor="display-name">Display name</label>
                <Input
                  id="display-name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  autoComplete="name"
                  className="h-10 rounded-none border-0 border-b border-white/12 bg-transparent px-0 focus-visible:ring-0"
                />
              </div>

              <div className="form-row">
                <label htmlFor="handle">Handle</label>
                <Input
                  id="handle"
                  value={handle}
                  onChange={(event) => setHandle(event.target.value)}
                  autoComplete="username"
                  className="h-10 rounded-none border-0 border-b border-white/12 bg-transparent px-0 focus-visible:ring-0"
                />
              </div>

              <div className="form-row">
                <label htmlFor="bio">How do you want to be seen?</label>
                <Textarea
                  id="bio"
                  value={bio}
                  onChange={(event) => setBio(event.target.value)}
                  rows={4}
                  placeholder="One sentence is enough."
                  className="min-h-24 rounded-none border-0 border-b border-white/12 bg-transparent px-0 focus-visible:ring-0"
                />
              </div>

              <div className="form-row">
                <label htmlFor="interests">
                  What should your artifacts orbit around?
                </label>
                <Input
                  id="interests"
                  value={interests}
                  onChange={(event) => setInterests(event.target.value)}
                  placeholder="music, motion, color"
                  className="h-10 rounded-none border-0 border-b border-white/12 bg-transparent px-0 focus-visible:ring-0"
                />
              </div>

              <div className="form-grid">
                <div className="form-row">
                  <label htmlFor="vibe">Vibe</label>
                  <select
                    id="vibe"
                    value={vibe}
                    onChange={(event) => setVibe(event.target.value)}
                  >
                    {vibeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-row">
                  <label htmlFor="tone">Tone</label>
                  <select
                    id="tone"
                    value={tone}
                    onChange={(event) => setTone(event.target.value)}
                  >
                    {toneOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

              </div>

              <fieldset className="kind-picker">
                <legend>Preferred kinds</legend>
                <div className="kind-grid">
                  {kindOptions.map((option) => (
                    <label key={option.value} className="kind-chip">
                      <input
                        type="checkbox"
                        checked={artifactKinds.includes(option.value)}
                        onChange={() => toggleKind(option.value)}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>

              {error ? (
                <div className="page-error" role="alert">
                  <span>{error}</span>
                </div>
              ) : null}

              <button
                className="primary-button"
                type="submit"
                disabled={busy !== null}
              >
                {busy === "save" ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Saving...
                  </>
                ) : (
                  "Save profile"
                )}
              </button>
            </form>

            <aside className="profile-summary">
              <div className="profile-count">
                <strong>{items.length}</strong>
                <span>
                  artifact{items.length === 1 ? "" : "s"} in your orbit
                </span>
              </div>

              <p>
                No uploads. No code. Followers turn your profile into their
                feed while they scroll.
              </p>

              {embedded ? (
                <div className="mt-4 rounded-2xl border border-white/10 p-3 text-xs">
                  <p className="font-semibold text-white">Tara</p>
                  {taraLinked ? (
                    <p className="mt-1 text-white/55">
                      Connected. Ask Tara to change your profile or say “let only my followers see …”.
                    </p>
                  ) : (
                    <>
                      <p className="mt-1 text-white/55">
                        Connect your Tara account so Tara can change your profile and who sees each artifact.
                      </p>
                      <button
                        type="button"
                        className="mt-2 rounded-full bg-[#f4f4f1] px-3 py-1.5 text-[11px] font-bold text-[#0a0a0a]"
                        onClick={() => {
                          setLinkNote("Asking Tara…");
                          orbitPost("link-request");
                        }}
                      >
                        Connect Tara
                      </button>
                    </>
                  )}
                  {linkNote ? <p className="mt-1 text-white/45">{linkNote}</p> : null}
                </div>
              ) : null}
            </aside>
          </div>

          <section className="search-section">
            <div className="section-heading">
              <h2>Artifacts from your profile</h2>
              <span>{items.length}</span>
            </div>

            {items.length === 0 ? (
              <div className="page-empty">
                <Sparkles size={22} />
                <h2>Nothing generated yet</h2>
                <p>Save your profile once and the first artifacts appear.</p>
              </div>
            ) : (
              <div className="artifact-grid">
                {items.map((artifact) => (
                  <div key={artifact.id} className="flex min-w-0 flex-col gap-2">
                    <ArtifactCard
                      artifact={artifact}
                      user={user}
                      onNotify={showToast}
                    />
                    <label className="flex items-center justify-between gap-2 text-[11px] text-white/55">
                      Who can see this
                      <select
                        aria-label={`Who can see ${artifact.title}`}
                        value={artifact.audience ?? "public"}
                        onChange={(event) => void changeAudience(artifact.id, event.target.value)}
                        className="rounded-lg border border-white/12 bg-[#121212] px-2 py-1 text-[11px] text-white"
                      >
                        <option value="public">Anyone</option>
                        <option value="followers">My followers</option>
                        <option value="private">Only me</option>
                      </select>
                    </label>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </main>
  );
}
