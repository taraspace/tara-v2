import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Finishes linking the signed-in Swarm profile to the person's Tara account. Orbit hands the frame a short-lived
 * code made by Tara's core (`swarm_link`); only Swarm's server can check it, because only it shares the secret.
 * The link row is then written with the person's own Supabase session, so RLS proves the profile is theirs.
 */
function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`link:${payload}`).digest("hex");
}

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request) {
  const secret = process.env.SWARM_ACTION_SECRET;
  if (!secret) return bad("Linking is off: set SWARM_ACTION_SECRET", 503);
  const body = (await request.json().catch(() => ({}))) as { code?: unknown };
  const code = typeof body.code === "string" ? body.code : "";
  const [account, expires, signature] = code.split(":");
  if (!account || !expires || !signature || !/^[0-9a-f-]{36}$/i.test(account) || !/^\d{1,12}$/.test(expires)) {
    return bad("That linking code is not valid.");
  }
  const expected = sign(secret, `${account}:${expires}`);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return bad("That linking code is not valid.");
  if (Number(expires) * 1000 < Date.now()) return bad("That linking code has expired. Press Connect Tara again.");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return bad("Sign in to Swarm first, then press Connect Tara again.", 401);

  // A profile row normally comes from the sign-up trigger; make sure it exists.
  const { data: profile } = await supabase.from("profiles").select("id, handle").eq("id", user.id).maybeSingle();
  if (!profile) {
    const base = ((user.email ?? "user").split("@")[0] || "user").toLowerCase().replace(/[^a-z0-9]+/g, "") || "user";
    const handle = `${base}_${user.id.slice(0, 6)}`;
    const display = (user.user_metadata?.full_name as string | undefined) ?? (user.user_metadata?.name as string | undefined) ?? base;
    const { error: createError } = await supabase.from("profiles").insert({ id: user.id, handle, display_name: display, accent: "#ff6b35" });
    if (createError) return bad(createError.message, 500);
  }

  const { error } = await supabase.from("tara_links").upsert({ profile_id: user.id, tara_account: account }, { onConflict: "profile_id" });
  if (error) {
    const taken = error.code === "23505" || error.message.includes("duplicate key");
    return bad(taken ? "That Tara account is already linked to another Swarm profile." : error.message, 409);
  }
  return NextResponse.json({ ok: true });
}
