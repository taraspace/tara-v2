import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Swarm's actions for Orbit: Tara's core calls this endpoint server to server with `x-tara-secret` and the person's
 * Tara account id. Nothing here trusts the caller's account id by itself: the shared secret authenticates Tara, and
 * the owner functions in the database take a proof derived from the same secret (see the migration
 * `20261218000100_orbit_actions.sql`).
 */
const SLUG = /^[a-z0-9-]{1,80}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIENCES = ["public", "followers", "private"] as const;
const KINDS = ["orbit", "liquid", "signal", "pulse", "type"] as const;

type Row = Record<string, unknown>;

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function proofFor(secret: string, account: string): string {
  return createHmac("sha256", secret).update(`swarm:${account}`).digest("hex");
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function normalize(row: Row, origin: string) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    caption: row.caption,
    tags: Array.isArray(row.tags) ? row.tags : [],
    kind: row.kind,
    accent: row.accent,
    audio_enabled: Boolean(row.audio_enabled),
    audience: row.audience ?? "public",
    author: { handle: row.author_handle, name: row.author_name },
    like_count: Number(row.like_count ?? 0),
    comment_count: Number(row.comment_count ?? 0),
    created_at: row.created_at,
    url: `${origin}/p/${String(row.slug)}`,
  };
}

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const secret = process.env.SWARM_ACTION_SECRET;
  if (!secret) return fail(503, "Swarm actions are off: set SWARM_ACTION_SECRET");
  const given = request.headers.get("x-tara-secret") ?? "";
  if (!sameSecret(given, secret)) return fail(401, "Not allowed");

  const { action } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    account?: unknown;
    arguments?: unknown;
    once?: unknown;
  };
  const args = (body.arguments && typeof body.arguments === "object" ? body.arguments : {}) as Record<string, unknown>;
  const account = typeof body.account === "string" ? body.account : (request.headers.get("x-tara-account") ?? "");
  const owner = UUID.test(account);
  const proof = owner ? proofFor(secret, account) : "";
  const origin = (process.env.SWARM_PUBLIC_ORIGIN ?? new URL(request.url).origin).replace(/\/+$/, "");
  const supabase = await createClient();

  if (action === "feed") {
    const limit = clamp(args.limit, 20, 1, 50);
    const offset = clamp(args.offset, 0, 0, 10_000);
    const tag = typeof args.tag === "string" ? args.tag.trim().toLowerCase().slice(0, 40) : "";
    const { data, error } = await supabase.rpc("get_feed", {
      p_mode: "for_you",
      p_limit: tag ? 50 : limit,
      p_offset: tag ? 0 : offset,
    });
    if (error) return fail(500, error.message);
    let rows = (data ?? []) as Row[];
    if (tag) {
      rows = rows.filter((row) => (Array.isArray(row.tags) ? row.tags : []).some((item) => String(item).toLowerCase() === tag)).slice(0, limit);
    }
    return NextResponse.json({ items: rows.map((row) => normalize(row, origin)) });
  }

  if (action === "search") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 120) : "";
    if (!query) return fail(400, "Say what to search for.");
    const limit = clamp(args.limit, 12, 1, 30);
    const [artifacts, creators] = await Promise.all([
      supabase.rpc("search_feed", { p_query: query, p_limit: limit }),
      supabase.rpc("search_creators", { p_query: query, p_limit: 8 }),
    ]);
    if (artifacts.error) return fail(500, artifacts.error.message);
    if (creators.error) return fail(500, creators.error.message);
    return NextResponse.json({
      artifacts: ((artifacts.data ?? []) as Row[]).map((row) => normalize(row, origin)),
      creators: ((creators.data ?? []) as Row[]).map((row) => ({
        handle: row.handle,
        name: row.display_name,
        accent: row.accent,
        artifact_count: Number(row.artifact_count ?? 0),
        follower_count: Number(row.follower_count ?? 0),
      })),
    });
  }

  if (action === "artifact") {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!SLUG.test(slug)) return fail(400, "Give the artifact's address (slug).");
    const { data: artifact, error } = await supabase
      .from("artifacts")
      .select("id, slug, title, caption, tags, kind, accent, audio_enabled, audience, created_at, author_id")
      .eq("slug", slug)
      .maybeSingle();
    if (error) return fail(500, error.message);
    if (!artifact) return fail(404, "There is no artifact at that address that you can see.");
    const { data: profile } = await supabase.from("profiles").select("handle, display_name").eq("id", artifact.author_id).maybeSingle();
    const { count: likes } = await supabase.from("likes").select("*", { count: "exact", head: true }).eq("artifact_id", artifact.id);
    const { count: comments } = await supabase.from("comments").select("*", { count: "exact", head: true }).eq("artifact_id", artifact.id);
    return NextResponse.json({
      artifact: normalize(
        { ...artifact, author_handle: profile?.handle ?? "creator", author_name: profile?.display_name ?? "Creator", like_count: likes ?? 0, comment_count: comments ?? 0 },
        origin,
      ),
    });
  }

  if (!owner) return fail(400, "This action needs the person's Tara account.");

  if (action === "profile") {
    const { data, error } = await supabase.rpc("swarm_my_profile", { p_account: account, p_proof: proof });
    if (error) return fail(500, error.message);
    return NextResponse.json(data ?? { linked: false });
  }

  if (action === "mine") {
    const profile = await supabase.rpc("swarm_my_profile", { p_account: account, p_proof: proof });
    if (profile.error) return fail(500, profile.error.message);
    if (!(profile.data as { linked?: boolean } | null)?.linked) return NextResponse.json({ linked: false, items: [] });
    const limit = clamp(args.limit, 50, 1, 100);
    const { data, error } = await supabase.rpc("swarm_my_artifacts", { p_account: account, p_proof: proof, p_limit: limit });
    if (error) return fail(500, error.message);
    return NextResponse.json({
      linked: true,
      items: ((data ?? []) as Row[]).map((row) => ({
        slug: row.slug,
        title: row.title,
        caption: row.caption,
        tags: row.tags ?? [],
        kind: row.kind,
        audience: row.audience,
        created_at: row.created_at,
        like_count: Number(row.like_count ?? 0),
        comment_count: Number(row.comment_count ?? 0),
        url: `${origin}/p/${String(row.slug)}`,
      })),
    });
  }

  if (action === "set_audience") {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    const audience = typeof args.audience === "string" ? args.audience.trim().toLowerCase() : "";
    if (!SLUG.test(slug)) return fail(400, "Give the artifact's address (slug).");
    if (!(AUDIENCES as readonly string[]).includes(audience)) return fail(400, "Audience must be public, followers or private.");
    const { data, error } = await supabase.rpc("swarm_set_audience", { p_account: account, p_proof: proof, p_slug: slug, p_audience: audience });
    if (error) {
      const message = error.message || "Swarm refused the change.";
      const status = message.includes("not linked") ? 409 : message.includes("No artifact") ? 404 : 400;
      return fail(status, message);
    }
    return NextResponse.json({ artifact: data });
  }

  if (action === "update_persona") {
    const bio = typeof args.bio === "string" ? args.bio.trim().slice(0, 280) : null;
    const vibe = typeof args.vibe === "string" ? args.vibe.trim().slice(0, 40) : null;
    const tone = typeof args.tone === "string" ? args.tone.trim().slice(0, 40) : null;
    const interests = Array.isArray(args.interests)
      ? args.interests.filter((item): item is string => typeof item === "string").map((item) => item.trim().slice(0, 40)).filter(Boolean).slice(0, 20)
      : null;
    const kinds = Array.isArray(args.artifact_kinds)
      ? args.artifact_kinds.filter((item): item is string => typeof item === "string" && (KINDS as readonly string[]).includes(item)).slice(0, 5)
      : null;
    if (bio === null && vibe === null && tone === null && interests === null && kinds === null) {
      return fail(400, "Give at least one of bio, vibe, tone, interests or artifact_kinds.");
    }
    const { data, error } = await supabase.rpc("swarm_update_persona", {
      p_account: account,
      p_proof: proof,
      ...(bio !== null ? { p_bio: bio } : {}),
      ...(vibe !== null ? { p_vibe: vibe } : {}),
      ...(tone !== null ? { p_tone: tone } : {}),
      ...(interests !== null ? { p_interests: interests } : {}),
      ...(kinds !== null ? { p_artifact_kinds: kinds } : {}),
    });
    if (error) {
      const message = error.message || "Swarm refused the change.";
      return fail(message.includes("not linked") ? 409 : 400, message);
    }
    return NextResponse.json({ profile: data });
  }

  return fail(404, "There is no such Swarm action.");
}
