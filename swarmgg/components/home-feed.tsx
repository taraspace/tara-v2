"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { Clapperboard, Search } from "lucide-react";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { ArtifactCard } from "@/components/artifact-card";
import type {
  FeedArtifact,
  FeedMode,
  FeedUser,
} from "@/lib/feed";
import { createClient } from "@/lib/supabase/client";

export function HomeFeed({
  user,
  initialFeed,
}: {
  user: FeedUser;
  initialFeed: FeedArtifact[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const skipInitialLoad = useRef(initialFeed.length > 0);
  const realtimeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [feed, setFeed] = useState<FeedArtifact[]>(initialFeed);
  const [mode, setMode] = useState<FeedMode>("for_you");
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

  const loadFeed = useCallback(
    async (nextMode: FeedMode, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
        setFeed([]);
      }

      setError(null);

      try {
        const { data, error: loadError } = await supabase.rpc("get_feed", {
          p_mode: nextMode,
          p_limit: 24,
          p_offset: 0,
        });

        if (loadError) {
          setError(loadError.message);
          setLoading(false);
          return;
        }

        setFeed((data ?? []) as FeedArtifact[]);
        setLoading(false);
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load the home feed.",
        );
        setLoading(false);
      }
    },
    [supabase],
  );

  useEffect(() => {
    if (skipInitialLoad.current) {
      skipInitialLoad.current = false;
      return;
    }

    void loadFeed(mode);
  }, [loadFeed, mode, user?.id]);

  useEffect(() => {
    const handleFocus = () => {
      void loadFeed(mode, { silent: true });
    };

    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [loadFeed, mode]);

  useEffect(() => {
    function scheduleRefresh() {
      if (realtimeTimer.current) {
        clearTimeout(realtimeTimer.current);
      }

      realtimeTimer.current = setTimeout(() => {
        void loadFeed(mode, { silent: true });
      }, 350);
    }

    const channel = supabase
      .channel(`home-feed:${mode}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "artifacts" },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "likes" },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "comments" },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "follows" },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "saves" },
        scheduleRefresh,
      )
      .subscribe();

    return () => {
      if (realtimeTimer.current) {
        clearTimeout(realtimeTimer.current);
      }

      void supabase.removeChannel(channel);
    };
  }, [loadFeed, mode, supabase]);

  return (
    <main className="reel-app">
      <AppNav onNotify={showToast} />

      <div className="page-shell">
        <header className="page-topbar">
          <Link className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </Link>

          <div className="page-heading">
            <span>Home</span>
          </div>

          <div className="topbar-actions">
            <Link className="icon-button" href="/search" aria-label="Search">
              <Search size={17} />
            </Link>
            <AccountControl user={user} onNotify={showToast} />
          </div>
        </header>

        <div className="page-content">
          <div className="mb-5 flex items-center justify-end">
            <div className="home-tabs" aria-label="Feed filter">
              <button
                className={mode === "for_you" ? "is-active" : ""}
                type="button"
                aria-pressed={mode === "for_you"}
                onClick={() => setMode("for_you")}
              >
                For you
              </button>
              <button
                className={mode === "following" ? "is-active" : ""}
                type="button"
                aria-pressed={mode === "following"}
                onClick={() => setMode("following")}
              >
                Following
              </button>
            </div>
          </div>

          {error ? (
            <div className="page-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => void loadFeed(mode)}>
                Retry
              </button>
            </div>
          ) : null}

          {loading && feed.length === 0 ? (
            <div className="artifact-grid" aria-label="Loading artifacts">
              {Array.from({ length: 6 }).map((_, index) => (
                <div className="artifact-card-skeleton" key={index}>
                  <span />
                  <span />
                  <span />
                </div>
              ))}
            </div>
          ) : feed.length === 0 ? (
            <div className="page-empty">
              <Clapperboard size={24} />
              <h2>
                {mode === "following"
                  ? "Your following feed is quiet"
                  : "Nothing here yet"}
              </h2>
              <p>
                {mode === "following"
                  ? "Follow a creator and their artifacts will appear here."
                  : "New artifacts will appear here as they are published."}
              </p>
              {mode === "following" ? (
                <button type="button" onClick={() => setMode("for_you")}>
                  Discover artifacts
                </button>
              ) : null}
            </div>
          ) : (
            <div className="artifact-grid">
              {feed.map((artifact) => (
                <ArtifactCard
                  key={artifact.id}
                  artifact={artifact}
                  user={user}
                  onNotify={showToast}
                />
              ))}
            </div>
          )}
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
