import type { Metadata } from "next";
import { SearchExperience } from "@/components/search-experience";
import type {
  FeedArtifact,
  SearchCreator,
} from "@/lib/feed";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Search — swarmgg",
  description: "Search creators, artifacts, and tags.",
};

export const dynamic = "force-dynamic";

export default async function SearchPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [artifactResult, creatorResult] = await Promise.all([
    supabase.rpc("search_feed", { p_query: "", p_limit: 24 }),
    supabase.rpc("search_creators", { p_query: "", p_limit: 12 }),
  ]);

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
    <SearchExperience
      user={userSummary}
      initialArtifacts={(artifactResult.data ?? []) as FeedArtifact[]}
      initialCreators={(creatorResult.data ?? []) as SearchCreator[]}
    />
  );
}
