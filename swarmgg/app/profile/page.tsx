import type { Metadata } from "next";
import Link from "next/link";
import { AccountControl } from "@/components/account-control";
import { AppNav } from "@/components/app-nav";
import { ProfileExperience } from "@/components/profile-experience";
import type { FeedArtifact } from "@/lib/feed";
import type { Persona } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Profile — swarmgg",
  description: "Shape how people see you and let the artifacts follow.",
};

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <main className="reel-app">
        <AppNav />
        <div className="page-shell">
          <header className="page-topbar">
            <Link className="topbar-brand" href="/home">
              swarmgg<span>.</span>
            </Link>
            <div className="page-heading">
              <span>Profile</span>
            </div>
            <div className="topbar-actions">
              <AccountControl user={null} />
            </div>
          </header>
          <div className="page-content">
            <div className="page-empty">
              <h1>Sign in to build your profile.</h1>
              <p>
                Your profile is your selling point. Sign in to shape how people
                see you.
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const [personaResult, feedResult] = await Promise.all([
    supabase
      .from("personas")
      .select(
        "id, profile_id, display_name, handle, bio, vibe, tone, interests, artifact_kinds",
      )
      .eq("profile_id", user.id)
      .maybeSingle(),
    supabase.rpc("get_feed", {
      p_mode: "for_you",
      p_limit: 50,
      p_offset: 0,
    }),
  ]);
  const { data: link } = await supabase
    .from("tara_links")
    .select("tara_account")
    .eq("profile_id", user.id)
    .maybeSingle();

  const artifacts = ((feedResult.data ?? []) as FeedArtifact[]).filter(
    (artifact) => artifact.author_id === user.id,
  );

  return (
    <ProfileExperience
      user={{
        id: user.id,
        email: user.email ?? null,
        name:
          (user.user_metadata.full_name as string | undefined) ??
          (user.user_metadata.name as string | undefined) ??
          null,
      }}
      persona={(personaResult.data as Persona | null) ?? null}
      artifacts={artifacts}
      linked={Boolean(link)}
    />
  );
}
