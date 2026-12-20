import type { Metadata } from "next";
import { HomeFeed } from "@/components/home-feed";
import type { FeedArtifact } from "@/lib/feed";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Home — swarmgg",
  description: "A live feed of interfaces from creators you follow.",
};

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: initialFeed } = await supabase.rpc("get_feed", {
    p_mode: "for_you",
    p_limit: 24,
    p_offset: 0,
  });

  const userSummary = user
    ? {
        id: user.id,
        email: user.email ?? null,
        name:
          (user.user_metadata.full_name as string | undefined) ??
          (user.user_metadata.name as string | undefined) ??
          null,
      }
    : null;

  return (
    <HomeFeed
      user={userSummary}
      initialFeed={(initialFeed ?? []) as FeedArtifact[]}
    />
  );
}
