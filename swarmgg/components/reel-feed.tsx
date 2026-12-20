"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  Bookmark,
  Clapperboard,
  Heart,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { getArtifactComponent } from "@/components/artifact-registry";
import { enableAudio } from "@/lib/audio-engine";
import { inOrbit, orbitSay } from "@/lib/orbit-bridge";
import type {
  FeedArtifact,
  FeedComment,
  FeedMode,
  FeedUser,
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

export function ReelFeed({
  user,
  initialFeed,
}: {
  user: FeedUser;
  initialFeed: FeedArtifact[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const feedRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realtimeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generatedVariants = useRef<Set<string>>(new Set());
  const recordedInterests = useRef<Set<string>>(new Set());
  const skipInitialLoad = useRef(initialFeed.length > 0);
  const [feed, setFeed] = useState<FeedArtifact[]>(initialFeed);
  const [mode, setMode] = useState<FeedMode>("for_you");
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [comments, setComments] = useState<Record<string, FeedComment[]>>({});
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [openComments, setOpenComments] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [burst, setBurst] = useState<string | null>(null);
  const [expandedCaptions, setExpandedCaptions] = useState<Set<string>>(
    () => new Set(),
  );
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [audioContextState, setAudioContextState] = useState("uninitialized");
  // Inside Orbit's frame, "Ask Tara" hands this artifact to the chat beside the app.
  const [embedded, setEmbedded] = useState(false);

  useEffect(() => {
    setEmbedded(inOrbit());
  }, []);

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

  useEffect(() => {
    const artifact = feed[activeIndex];

    if (!artifact || !user) {
      return;
    }

    const interestKey = `${artifact.id}:${user.id}`;

    if (!recordedInterests.current.has(interestKey)) {
      recordedInterests.current.add(interestKey);

      void supabase.from("interest_events").insert(
        artifact.tags.map((tag) => ({
          viewer_id: user.id,
          tag,
          weight: 1,
        })),
      );
    }

    if (
      mode === "following" &&
      !artifact.variant_ready &&
      !generatedVariants.current.has(artifact.id)
    ) {
      generatedVariants.current.add(artifact.id);

      void (async () => {
        const response = await fetch("/api/feed/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ artifactId: artifact.id }),
        });

        if (!response.ok) {
          generatedVariants.current.delete(artifact.id);
          return;
        }

        const payload = (await response.json()) as {
          variant?: {
            title: string;
            caption: string;
            tags: string[];
            kind: string;
            accent: string;
            audio_enabled: boolean;
          };
        };

        if (!payload.variant) {
          generatedVariants.current.delete(artifact.id);
          return;
        }

        setFeed((current) =>
          current.map((item) =>
            item.id === artifact.id
              ? {
                  ...item,
                  ...payload.variant,
                  variant_ready: true,
                }
              : item,
          ),
        );
      })();
    }
  }, [activeIndex, feed, mode, supabase, user]);

  const loadFeed = useCallback(
    async (nextMode: FeedMode, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setFeedLoading(true);
        setFeed([]);
      }

      setFeedError(null);

      try {
        const limit = options?.silent ? 50 : 20;
        const { data, error } = await supabase.rpc("get_feed", {
          p_mode: nextMode,
          p_limit: limit,
          p_offset: 0,
        });

        if (error) {
          setFeedError(error.message);
          setFeedLoading(false);
          return;
        }

        const rows = (data ?? []) as FeedArtifact[];
        setFeed(rows);
        setHasMore(rows.length === limit && limit < 50);
        setFeedLoading(false);

        if (!options?.silent) {
          setActiveIndex(0);

          requestAnimationFrame(() => {
            if (feedRef.current) {
              feedRef.current.scrollTop = 0;
            }
          });
        }
      } catch (error) {
        setFeedError(
          error instanceof Error ? error.message : "Could not load feed.",
        );
        setFeedLoading(false);
      }
    },
    [supabase],
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) {
      return;
    }

    setLoadingMore(true);

    const { data, error } = await supabase.rpc("get_feed", {
      p_mode: mode,
      p_limit: 12,
      p_offset: feed.length,
    });

    if (error) {
      showToast(error.message);
      setLoadingMore(false);
      return;
    }

    const rows = (data ?? []) as FeedArtifact[];
    setFeed((current) => [...current, ...rows]);
    setHasMore(rows.length === 12);
    setLoadingMore(false);
  }, [feed.length, hasMore, loadingMore, mode, showToast, supabase]);

  useEffect(() => {
    if (skipInitialLoad.current) {
      skipInitialLoad.current = false;
      return;
    }

    void loadFeed(mode);
  }, [loadFeed, mode, user?.id]);

  useEffect(() => {
    const root = feedRef.current;

    if (!root) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];

        if (visible) {
          setActiveIndex(Number((visible.target as HTMLElement).dataset.index));
        }
      },
      {
        root,
        threshold: [0.55, 0.75],
      },
    );

    root
      .querySelectorAll<HTMLElement>("[data-reel]")
      .forEach((reel) => observer.observe(reel));

    return () => observer.disconnect();
  }, [feed.length]);

  useEffect(() => {
    const root = feedRef.current;

    if (!root) {
      return;
    }

    const feedElement = root;

    function handleScroll() {
      if (
        feedElement.scrollTop + feedElement.clientHeight >=
        feedElement.scrollHeight - feedElement.clientHeight * 0.8
      ) {
        void loadMore();
      }
    }

    feedElement.addEventListener("scroll", handleScroll, { passive: true });
    return () => feedElement.removeEventListener("scroll", handleScroll);
  }, [loadMore]);

  useEffect(() => {
    const root = feedRef.current;

    if (!root) {
      return;
    }

    root.style.overflowY = openComments ? "hidden" : "";

    return () => {
      root.style.overflowY = "";
    };
  }, [openComments]);

  useEffect(() => {
    const root = feedRef.current;

    if (!root) {
      return;
    }

    const hash = window.location.hash.replace("#", "");

    if (!hash) {
      root.scrollTop = 0;
      return;
    }

    const index = feed.findIndex(
      (artifact) => artifact.slug === hash || artifact.id === hash,
    );

    if (index >= 0) {
      requestAnimationFrame(() => scrollToIndex(index));
    }
  }, [feed.length, mode]);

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
      .channel(`artifact-feed:${mode}`)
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

  function scrollToIndex(index: number) {
    const bounded = Math.max(0, Math.min(feed.length - 1, index));
    const node = feedRef.current?.querySelector<HTMLElement>(
      `[data-index="${bounded}"]`,
    );
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    node?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  function requireUser(action: string) {
    if (!user) {
      showToast(`Sign in to ${action}`);
      return false;
    }

    return true;
  }

  async function toggleLike(artifact: FeedArtifact) {
    if (!user) {
      showToast("Sign in to like artifacts");
      return;
    }

    const nextLiked = !artifact.liked;

    setFeed((current) =>
      current.map((item) =>
        item.id === artifact.id
          ? {
              ...item,
              liked: nextLiked,
              like_count: Math.max(
                0,
                item.like_count + (nextLiked ? 1 : -1),
              ),
            }
          : item,
      ),
    );

    const { error } = nextLiked
      ? await supabase.from("likes").insert({
          user_id: user.id,
          artifact_id: artifact.id,
        })
      : await supabase
          .from("likes")
          .delete()
          .eq("user_id", user.id)
          .eq("artifact_id", artifact.id);

    if (error) {
      showToast(error.message);
      void loadFeed(mode, { silent: true });
    }
  }

  function burstLike(artifact: FeedArtifact) {
    if (!requireUser("like artifacts")) {
      return;
    }

    if (!artifact.liked) {
      void toggleLike(artifact);
    }

    setBurst(artifact.id);
    window.setTimeout(() => {
      setBurst((current) => (current === artifact.id ? null : current));
    }, 650);
  }

  async function toggleSave(artifact: FeedArtifact) {
    if (!user) {
      showToast("Sign in to save artifacts");
      return;
    }

    const nextSaved = !artifact.saved;

    setFeed((current) =>
      current.map((item) =>
        item.id === artifact.id ? { ...item, saved: nextSaved } : item,
      ),
    );

    const { error } = nextSaved
      ? await supabase.from("saves").insert({
          user_id: user.id,
          artifact_id: artifact.id,
        })
      : await supabase
          .from("saves")
          .delete()
          .eq("user_id", user.id)
          .eq("artifact_id", artifact.id);

    if (error) {
      showToast(error.message);
      void loadFeed(mode, { silent: true });
    }
  }

  async function toggleFollow(artifact: FeedArtifact) {
    if (!user) {
      showToast("Sign in to follow creators");
      return;
    }

    if (artifact.author_id === user.id) {
      showToast("That is your artifact");
      return;
    }

    const nextFollowing = !artifact.following;

    setFeed((current) =>
      current.map((item) =>
        item.author_id === artifact.author_id
          ? { ...item, following: nextFollowing }
          : item,
      ),
    );

    const { error } = nextFollowing
      ? await supabase.from("follows").insert({
          follower_id: user.id,
          following_id: artifact.author_id,
        })
      : await supabase
          .from("follows")
          .delete()
          .eq("follower_id", user.id)
          .eq("following_id", artifact.author_id);

    if (error) {
      showToast(error.message);
      void loadFeed(mode, { silent: true });
      return;
    }

    if (mode === "following" && !nextFollowing) {
      setFeed((current) =>
        current.filter((item) => item.author_id !== artifact.author_id),
      );
    }
  }

  async function shareArtifact(artifact: FeedArtifact) {
    const url = `${window.location.origin}/p/${artifact.slug}`;

    try {
      await navigator.clipboard.writeText(url);
      showToast("Artifact link copied");
    } catch {
      showToast("Could not copy link");
    }
  }

  const loadComments = useCallback(
    async (artifactId: string) => {
      setCommentsLoading(true);

      const { data, error } = await supabase.rpc("get_comments", {
        p_artifact_id: artifactId,
      });

      if (error) {
        showToast(error.message);
      } else {
        setComments((current) => ({
          ...current,
          [artifactId]: (data ?? []) as FeedComment[],
        }));
      }

      setCommentsLoading(false);
    },
    [showToast, supabase],
  );

  async function openCommentsFor(artifactId: string) {
    setOpenComments(artifactId);
    setCommentDraft("");
    await loadComments(artifactId);
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!openComments || !commentDraft.trim() || !user) {
      return;
    }

    const artifactId = openComments;
    const body = commentDraft.trim();

    setCommentDraft("");

    const { error } = await supabase.from("comments").insert({
      artifact_id: artifactId,
      author_id: user.id,
      body,
    });

    if (error) {
      showToast(error.message);
      setCommentDraft(body);
      return;
    }

    setFeed((current) =>
      current.map((item) =>
        item.id === artifactId
          ? { ...item, comment_count: item.comment_count + 1 }
          : item,
      ),
    );

    await loadComments(artifactId);
  }

  async function toggleSound() {
    if (soundEnabled) {
      setSoundEnabled(false);
      showToast("Sound off");
      return;
    }

    const context = await enableAudio();

    if (!context) {
      showToast("Audio is not supported in this browser");
      return;
    }

    setAudioContextState(context.state);
    setSoundEnabled(true);
    showToast("Sound on");
  }

  function toggleCaption(id: string) {
    setExpandedCaptions((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement;

      if (
        target.matches("input, textarea, [contenteditable='true']") ||
        target.closest("[role='dialog']")
      ) {
        if (event.key === "Escape") {
          setOpenComments(null);
        }
        return;
      }

      if (openComments) {
        if (event.key === "Escape") {
          setOpenComments(null);
        }
        return;
      }

      if (event.key === "ArrowDown" || event.key.toLowerCase() === "j") {
        event.preventDefault();
        scrollToIndex(activeIndex + 1);
      }

      if (event.key === "ArrowUp" || event.key.toLowerCase() === "k") {
        event.preventDefault();
        scrollToIndex(activeIndex - 1);
      }

      if (event.key.toLowerCase() === "l" && feed[activeIndex]) {
        void toggleLike(feed[activeIndex]);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeIndex, feed, openComments]);

  const commentArtifact = feed.find(
    (artifact) => artifact.id === openComments,
  );
  const commentItems = commentArtifact
    ? comments[commentArtifact.id] ?? []
    : [];

  return (
    <main className="reel-app">
      <AppNav onNotify={showToast} />

      <div className="feed-shell">
        <header className="topbar">
          <a className="topbar-brand" href="/home">
            swarmgg<span>.</span>
          </a>

          <div className="topbar-tabs" aria-label="Feed filter">
            <button
              className={`topbar-tab ${mode === "for_you" ? "is-active" : ""}`}
              type="button"
              aria-pressed={mode === "for_you"}
              onClick={() => setMode("for_you")}
            >
              For you
            </button>
            <button
              className={`topbar-tab ${mode === "following" ? "is-active" : ""}`}
              type="button"
              aria-pressed={mode === "following"}
              onClick={() => setMode("following")}
            >
              Following
            </button>
          </div>

          <div className="topbar-actions">
            <button
              className={`sound-toggle ${soundEnabled ? "is-on" : ""}`}
              type="button"
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? "Turn sound off" : "Turn sound on"}
              data-audio-context={
                soundEnabled ? audioContextState : "muted"
              }
              onClick={toggleSound}
            >
              {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
            <AccountControl user={user} onNotify={showToast} />
          </div>
        </header>

        {feedError ? (
          <div className="feed-error" role="alert">
            <span>{feedError}</span>
            <button type="button" onClick={() => void loadFeed(mode)}>
              Retry
            </button>
          </div>
        ) : null}

        <div className="feed" ref={feedRef} id="feed" aria-busy={feedLoading}>
          {feedLoading && feed.length === 0 ? (
            <div className="feed-state">
              <div className="feed-skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <p>Loading your feed...</p>
            </div>
          ) : feed.length === 0 ? (
            <div className="feed-state">
              <Clapperboard size={30} />
              <h2>
                {mode === "following"
                  ? "Your following feed is quiet"
                  : "No artifacts yet"}
              </h2>
              <p>
                {mode === "following"
                  ? "Follow a creator and their artifacts will show up here."
                  : "The first artifacts will show up here."}
              </p>
              {mode === "following" ? (
                <button type="button" onClick={() => setMode("for_you")}>
                  Discover artifacts
                </button>
              ) : null}
            </div>
          ) : (
            feed.map((artifact, index) => {
              const ArtifactComponent = getArtifactComponent(artifact.kind);
              const isActive = index === activeIndex;

              return (
                <section
                  key={artifact.id}
                  id={artifact.slug}
                  data-reel
                  data-index={index}
                  className={`reel ${isActive ? "is-active" : ""}`}
                  style={{ "--accent": artifact.accent } as CSSProperties}
                  onDoubleClick={(event) => {
                    if (
                      (event.target as HTMLElement).closest(
                        "button, a, input, textarea",
                      )
                    ) {
                      return;
                    }

                    burstLike(artifact);
                  }}
                >
                  <div className="reel-frame">
                    <div className="artifact-stage">
                      <ArtifactComponent
                        active={isActive}
                        soundEnabled={soundEnabled && artifact.audio_enabled}
                        onRequestSound={toggleSound}
                      />
                    </div>

                    <div className="reel-scrim" aria-hidden="true" />

                    {burst === artifact.id ? (
                      <div className="heart-burst" aria-hidden="true">
                        <Heart size={92} fill="currentColor" />
                      </div>
                    ) : null}

                    <div className="reel-copy">
                      <div className="creator-row">
                        <span
                          className="creator-avatar"
                          style={{ background: artifact.author_accent }}
                          aria-hidden="true"
                        >
                          {getInitials(artifact.author_name)}
                        </span>
                        <span>
                          <span className="creator-name">
                            {artifact.author_name}
                          </span>
                          <span className="creator-handle">
                            @{artifact.author_handle}
                          </span>
                        </span>
                        <button
                          className={`follow-button ${
                            artifact.following ? "is-following" : ""
                          }`}
                          type="button"
                          aria-pressed={artifact.following}
                          onClick={() => void toggleFollow(artifact)}
                        >
                          {artifact.following ? "Following" : "Follow"}
                        </button>
                      </div>

                      <h2 className="reel-title">{artifact.title}</h2>
                      <p
                        className={`reel-caption ${
                          artifact.caption.length > 80 &&
                          !expandedCaptions.has(artifact.id)
                            ? "is-collapsed"
                            : ""
                        }`}
                      >
                        {artifact.caption}
                      </p>

                      {artifact.caption.length > 80 ? (
                        <button
                          className="see-more-button"
                          type="button"
                          aria-expanded={expandedCaptions.has(artifact.id)}
                          onClick={() => toggleCaption(artifact.id)}
                        >
                          {expandedCaptions.has(artifact.id)
                            ? "See less"
                            : "See more"}
                        </button>
                      ) : null}

                    </div>

                    <div className="reel-actions">
                      <button
                        className={`action-button ${
                          artifact.liked ? "is-liked" : ""
                        }`}
                        type="button"
                        aria-pressed={artifact.liked}
                        aria-label={
                          artifact.liked
                            ? "Unlike artifact"
                            : "Like artifact"
                        }
                        onClick={() => void toggleLike(artifact)}
                      >
                        <Heart
                          size={25}
                          fill={artifact.liked ? "currentColor" : "none"}
                        />
                      </button>

                      <button
                        className="action-button"
                        type="button"
                        aria-label="Open comments"
                        onClick={() => void openCommentsFor(artifact.id)}
                      >
                        <MessageCircle size={25} />
                      </button>

                      <button
                        className="action-button"
                        type="button"
                        aria-label="Share artifact"
                        onClick={() => void shareArtifact(artifact)}
                      >
                        <Send size={24} />
                      </button>

                      <button
                        className={`action-button ${
                          artifact.saved ? "is-saved" : ""
                        }`}
                        type="button"
                        aria-pressed={artifact.saved}
                        aria-label={
                          artifact.saved
                            ? "Remove from saved"
                            : "Save artifact"
                        }
                        onClick={() => void toggleSave(artifact)}
                      >
                        <Bookmark
                          size={24}
                          fill={artifact.saved ? "currentColor" : "none"}
                        />
                      </button>

                      <button
                        className="action-button"
                        type="button"
                        aria-label="More actions"
                        onClick={() => showToast("More actions are next")}
                      >
                        <MoreHorizontal size={24} />
                      </button>

                      {embedded ? (
                        <button
                          className="action-button"
                          type="button"
                          aria-label="Ask Tara about this artifact"
                          title="Ask Tara about this"
                          onClick={() =>
                            orbitSay(
                              `Tell me about this artifact in Swarm: "${artifact.title}" by @${artifact.author_handle}. ${artifact.caption}`,
                            )
                          }
                        >
                          <Sparkles size={23} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </section>
              );
            })
          )}
        </div>

        {loadingMore ? (
          <div className="loading-more" role="status">
            <Loader2 size={14} className="spin" />
            Loading more
          </div>
        ) : null}

        {toast ? (
          <div className="toast" role="status">
            {toast}
          </div>
        ) : null}

        {commentArtifact ? (
          <div
            className="sheet-backdrop"
            role="presentation"
            onClick={() => setOpenComments(null)}
          >
            <div
              className="comments-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="comments-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="sheet-handle" aria-hidden="true" />

              <header className="comments-header">
                <div>
                  <h2 id="comments-title">Comments</h2>
                  <p>{commentArtifact.title}</p>
                </div>
                <button
                  type="button"
                  aria-label="Close comments"
                  onClick={() => setOpenComments(null)}
                >
                  <X size={18} />
                </button>
              </header>

              <div className="comments-list">
                {commentsLoading ? (
                  <div className="comments-loading">
                    <Loader2 size={18} className="spin" />
                    Loading comments...
                  </div>
                ) : commentItems.length ? (
                  commentItems.map((comment) => (
                    <div className="comment" key={comment.id}>
                      <span
                        className="comment-avatar"
                        style={{ background: comment.author_accent }}
                        aria-hidden="true"
                      >
                        {getInitials(comment.author_name)}
                      </span>
                      <div>
                        <strong>@{comment.author_handle}</strong>
                        <p>{comment.body}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="comments-empty">No comments yet. Start it.</p>
                )}
              </div>

              <form className="comment-form" onSubmit={addComment}>
                <input
                  value={commentDraft}
                  onChange={(event) => setCommentDraft(event.target.value)}
                  placeholder={user ? "Add a comment..." : "Sign in to comment"}
                  aria-label="Add a comment"
                  disabled={!user}
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={!user || !commentDraft.trim()}
                >
                  Post
                </button>
              </form>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
