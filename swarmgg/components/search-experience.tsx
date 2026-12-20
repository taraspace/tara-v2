"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  Loader2,
  Search,
  X,
} from "lucide-react";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { ArtifactCard } from "@/components/artifact-card";
import { Input } from "@/components/ui/input";
import type {
  FeedArtifact,
  FeedUser,
  SearchCreator,
} from "@/lib/feed";
import { createClient } from "@/lib/supabase/client";

function getInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "S"
  );
}

function CreatorCard({
  creator: initialCreator,
  user,
  onNotify,
  onSelect,
}: {
  creator: SearchCreator;
  user: FeedUser;
  onNotify: (message: string) => void;
  onSelect: (handle: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [creator, setCreator] = useState(initialCreator);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCreator(initialCreator);
  }, [initialCreator]);

  async function toggleFollow() {
    if (!user) {
      onNotify("Sign in to follow creators");
      return;
    }

    if (creator.id === user.id) {
      onNotify("That is your profile");
      return;
    }

    const nextFollowing = !creator.following;
    setBusy(true);
    setCreator((current) => ({
      ...current,
      following: nextFollowing,
      follower_count: Math.max(
        0,
        current.follower_count + (nextFollowing ? 1 : -1),
      ),
    }));

    const { error } = nextFollowing
      ? await supabase.from("follows").insert({
          follower_id: user.id,
          following_id: creator.id,
        })
      : await supabase
          .from("follows")
          .delete()
          .eq("follower_id", user.id)
          .eq("following_id", creator.id);

    setBusy(false);

    if (error) {
      onNotify(error.message);
      setCreator(initialCreator);
    }
  }

  return (
    <article className="creator-card">
      <button
        className="creator-card-main"
        type="button"
        onClick={() => onSelect(creator.handle)}
      >
        <span
          className="creator-card-avatar"
          style={{ background: creator.accent }}
          aria-hidden="true"
        >
          {getInitials(creator.display_name)}
        </span>
        <span className="creator-card-copy">
          <strong>{creator.display_name}</strong>
          <span>@{creator.handle}</span>
          <small>
            {creator.artifact_count} artifact
            {creator.artifact_count === 1 ? "" : "s"} ·{" "}
            {creator.follower_count} follower
            {creator.follower_count === 1 ? "" : "s"}
          </small>
        </span>
      </button>

      <button
        className={`creator-follow ${creator.following ? "is-following" : ""}`}
        type="button"
        aria-pressed={creator.following}
        disabled={busy}
        onClick={() => void toggleFollow()}
      >
        {creator.following ? "Following" : "Follow"}
      </button>
    </article>
  );
}

export function SearchExperience({
  user,
  initialArtifacts,
  initialCreators,
}: {
  user: FeedUser;
  initialArtifacts: FeedArtifact[];
  initialCreators: SearchCreator[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipInitialSearch = useRef(true);
  const [query, setQuery] = useState("");
  const [artifacts, setArtifacts] = useState<FeedArtifact[]>(initialArtifacts);
  const [creators, setCreators] = useState<SearchCreator[]>(initialCreators);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);

    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
    }

    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) {
        clearTimeout(toastTimer.current);
      }
    };
  }, []);

  const runSearch = useCallback(
    async (term: string) => {
      setLoading(true);
      setError(null);

      const [artifactResult, creatorResult] = await Promise.all([
        supabase.rpc("search_feed", {
          p_query: term,
          p_limit: 24,
        }),
        supabase.rpc("search_creators", {
          p_query: term,
          p_limit: 12,
        }),
      ]);

      if (artifactResult.error || creatorResult.error) {
        setError(
          artifactResult.error?.message ??
            creatorResult.error?.message ??
            "Search failed.",
        );
        setLoading(false);
        return;
      }

      setArtifacts((artifactResult.data ?? []) as FeedArtifact[]);
      setCreators((creatorResult.data ?? []) as SearchCreator[]);
      setLoading(false);
    },
    [supabase],
  );

  useEffect(() => {
    if (skipInitialSearch.current) {
      skipInitialSearch.current = false;
      return;
    }

    const timer = setTimeout(() => {
      void runSearch(query.trim());
    }, 250);

    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const hasResults = artifacts.length > 0 || creators.length > 0;

  return (
    <main className="reel-app">
      <AppNav onNotify={showToast} />

      <div className="page-shell">
        <header className="page-topbar">
          <Link className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </Link>

          <div className="page-heading">
            <span>Search</span>
          </div>

          <div className="topbar-actions">
            <AccountControl user={user} onNotify={showToast} />
          </div>
        </header>

        <div className="page-content search-page-content">
          <section className="search-hero">
            <div className="search-input-wrap">
              <Search size={19} aria-hidden="true" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search artifacts, creators, tags..."
                aria-label="Search artifacts, creators, and tags"
                autoComplete="off"
                className="h-12 rounded-none border-0 bg-transparent px-0 text-sm focus-visible:ring-0"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X size={16} />
                </button>
              ) : null}
            </div>
          </section>

          {error ? (
            <div className="page-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => void runSearch(query.trim())}>
                Retry
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className="search-loading">
              <Loader2 size={18} className="spin" />
              Searching...
            </div>
          ) : null}

          {!loading && !hasResults ? (
            <div className="page-empty">
              <Search size={24} />
              <h2>No matches yet</h2>
              <p>Try a creator handle, a tag like motion, or a title.</p>
            </div>
          ) : null}

          {creators.length > 0 ? (
            <section className="search-section">
              <div className="section-heading">
                <h2>Creators</h2>
                <span>{creators.length}</span>
              </div>
              <div className="creator-grid">
                {creators.map((creator) => (
                  <CreatorCard
                    key={creator.id}
                    creator={creator}
                    user={user}
                    onNotify={showToast}
                    onSelect={(handle) => setQuery(handle)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {artifacts.length > 0 ? (
            <section className="search-section">
              <div className="section-heading">
                <h2>Artifacts</h2>
                <span>{artifacts.length}</span>
              </div>
              <div className="artifact-grid">
                {artifacts.map((artifact) => (
                  <ArtifactCard
                    key={artifact.id}
                    artifact={artifact}
                    user={user}
                    onNotify={showToast}
                  />
                ))}
              </div>
            </section>
          ) : null}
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
