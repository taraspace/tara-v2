import { ReelFeed } from "@/components/reel-feed";
import type { FeedArtifact } from "@/lib/feed";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  // Supabase sends the sign-in code to the Site URL ("/") when the callback address is not in its Redirect URLs.
  // Hand it to the callback route, which knows how to exchange it and finish (or close the popup).
  const { code } = await searchParams;
  if (typeof code === "string" && code) redirect(`/auth/callback?code=${encodeURIComponent(code)}`);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: initialFeed } = await supabase.rpc("get_feed", {
    p_mode: "for_you",
    p_limit: 20,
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
    <ReelFeed
      user={userSummary}
      initialFeed={(initialFeed ?? []) as FeedArtifact[]}
    />
  );
}
