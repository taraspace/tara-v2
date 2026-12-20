"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bookmark, Heart, MessageCircle, Send } from "lucide-react";
import { getArtifactComponent } from "@/components/artifact-registry";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { FeedArtifact, FeedUser } from "@/lib/feed";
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

export function ArtifactCard({
  artifact: initialArtifact,
  user,
  onNotify,
}: {
  artifact: FeedArtifact;
  user: FeedUser;
  onNotify: (message: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [artifact, setArtifact] = useState(initialArtifact);
  const ArtifactComponent = getArtifactComponent(artifact.kind);

  useEffect(() => {
    setArtifact(initialArtifact);
  }, [initialArtifact]);

  async function toggleLike() {
    if (!user) {
      onNotify("Sign in to like artifacts");
      return;
    }

    const nextLiked = !artifact.liked;
    setArtifact((current) => ({
      ...current,
      liked: nextLiked,
      like_count: Math.max(0, current.like_count + (nextLiked ? 1 : -1)),
    }));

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
      onNotify(error.message);
      setArtifact(initialArtifact);
    }
  }

  async function toggleSave() {
    if (!user) {
      onNotify("Sign in to save artifacts");
      return;
    }

    const nextSaved = !artifact.saved;
    setArtifact((current) => ({ ...current, saved: nextSaved }));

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
      onNotify(error.message);
      setArtifact(initialArtifact);
    }
  }

  async function toggleFollow() {
    if (!user) {
      onNotify("Sign in to follow creators");
      return;
    }

    if (artifact.author_id === user.id) {
      onNotify("That is your artifact");
      return;
    }

    const nextFollowing = !artifact.following;
    setArtifact((current) => ({ ...current, following: nextFollowing }));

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
      onNotify(error.message);
      setArtifact(initialArtifact);
    }
  }

  async function shareArtifact() {
    const url = `${window.location.origin}/p/${artifact.slug}`;

    try {
      await navigator.clipboard.writeText(url);
      onNotify("Artifact link copied");
    } catch {
      onNotify("Could not copy link");
    }
  }

  return (
    <Card className="flex min-w-0 flex-col overflow-hidden rounded-none border-0 bg-transparent shadow-none">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl border border-white/8 bg-[#0b0b0b]">
        <ArtifactComponent active={false} />
      </div>

      <CardContent className="flex flex-1 flex-col gap-3 p-0 pt-3">
        <div className="flex items-center gap-2.5">
          <span
            className="grid size-8.5 flex-none place-items-center rounded-full border border-white/20 text-[10px] font-extrabold text-[#0d0d0d]"
            style={{ background: artifact.author_accent }}
            aria-hidden="true"
          >
            {getInitials(artifact.author_name)}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] leading-4 font-bold">
              {artifact.author_name}
            </span>
            <span className="block truncate text-[10px] text-white/54">
              @{artifact.author_handle}
            </span>
          </span>

          <Button
            variant="ghost"
            className={`h-7 rounded-full px-3 text-[10px] font-bold ${
              artifact.following
                ? "bg-white/13 text-white/68 hover:bg-white/13"
                : "border-white/26 bg-white/7 text-white hover:bg-white/8"
            }`}
            type="button"
            aria-pressed={artifact.following}
            onClick={() => void toggleFollow()}
          >
            {artifact.following ? "Following" : "Follow"}
          </Button>
        </div>

        <div className="flex flex-1 flex-col">
          <h2 className="text-[17px] leading-5 font-extrabold tracking-[-0.04em]">
            <Link
              href={`/#${artifact.slug}`}
              className="text-white no-underline hover:underline hover:underline-offset-4"
            >
              {artifact.title}
            </Link>
          </h2>
          <p className="mt-1.5 mb-2.5 line-clamp-2 text-[11px] leading-5 text-white/64">
            {artifact.caption}
          </p>

        </div>

        <div className="mt-auto flex items-center gap-1 pt-2">
          <Button
            variant="ghost"
            className={`h-8 gap-1.5 rounded-full px-2 font-mono text-[9px] ${
              artifact.liked ? "text-[#ff4d6d]" : "text-white/62"
            }`}
            type="button"
            aria-pressed={artifact.liked}
            aria-label={artifact.liked ? "Unlike artifact" : "Like artifact"}
            onClick={() => void toggleLike()}
          >
            <Heart size={18} fill={artifact.liked ? "currentColor" : "none"} />
          </Button>

          <Link
            href={`/#${artifact.slug}`}
            aria-label="Open comments in reel"
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 font-mono text-[9px] text-white/62 transition hover:bg-white/6 hover:text-white"
          >
            <MessageCircle size={18} />
          </Link>

          <Button
            variant="ghost"
            size="icon"
            className={`size-8 rounded-full ${
              artifact.saved ? "text-[#ffd166]" : "text-white/62"
            }`}
            type="button"
            aria-pressed={artifact.saved}
            aria-label={artifact.saved ? "Remove from saved" : "Save artifact"}
            onClick={() => void toggleSave()}
          >
            <Bookmark size={18} fill={artifact.saved ? "currentColor" : "none"} />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="size-8 rounded-full text-white/62"
            type="button"
            aria-label="Share artifact"
            onClick={() => void shareArtifact()}
          >
            <Send size={18} />
          </Button>

        </div>
      </CardContent>
    </Card>
  );
}
