import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublicArtifact, type PublicArtifactData } from "@/components/public-artifact";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

/** One artifact by its slug, read with the public key: RLS lets anyone read public artifacts and profiles. */
async function one(slug: string): Promise<PublicArtifactData | null> {
  if (!/^[a-z0-9-]{1,80}$/i.test(slug)) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("artifacts")
    .select("id, slug, title, caption, tags, kind, accent, audio_enabled, author_id")
    .eq("slug", slug)
    .maybeSingle();
  if (!data) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("handle, display_name, accent")
    .eq("id", data.author_id)
    .maybeSingle();
  return {
    id: data.id as string,
    slug: data.slug as string,
    title: data.title as string,
    caption: data.caption as string,
    tags: (data.tags ?? []) as string[],
    kind: data.kind as string,
    accent: (data.accent ?? "#ff6b35") as string,
    audio_enabled: Boolean(data.audio_enabled),
    author_handle: (profile?.handle ?? "creator") as string,
    author_name: (profile?.display_name ?? "Creator") as string,
    author_accent: (profile?.accent ?? "#ff6b35") as string,
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await one((await params).slug);
  if (!found) return { title: "Artifact not found — swarmgg", robots: { index: false } };
  const title = `${found.title} — swarmgg`;
  const description = `${found.caption} A live interface by @${found.author_handle}.`.slice(0, 200);
  return {
    title,
    description,
    openGraph: { title, description, type: "article" },
    twitter: { card: "summary", title, description },
  };
}

export default async function Page({ params }: Props) {
  const found = await one((await params).slug);
  if (!found) notFound();
  return <PublicArtifact artifact={found} />;
}
