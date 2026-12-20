import { createClient } from "@/lib/supabase/client";
import { inOrbit, orbitOpenExternal } from "@/lib/orbit-bridge";

export type SignInResult = { error?: string; opened?: boolean };

/**
 * Google sign-in with Supabase. In a top-level page it redirects as before. Inside Orbit's frame Google refuses to
 * render in an iframe, so the OAuth page opens in a popup instead; the callback tells the frame it finished, and
 * the popup closes. If the popup is blocked, Orbit opens the sign-in page in a real tab — the session cookie is on
 * this app's origin, so the frame shares it on the next refresh.
 */
export async function signInWithGoogle(): Promise<SignInResult> {
  const embedded = inOrbit();
  const supabase = createClient();
  const redirectTo = `${window.location.origin}/auth/callback${embedded ? "?popup=1" : ""}`;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) return { error: error.message };
  if (!data?.url) return { error: "Could not start sign-in." };
  if (!embedded) {
    window.location.assign(data.url);
    return {};
  }
  const popup = window.open(data.url, "swarm-auth", "width=520,height=680,popup=yes");
  if (!popup) {
    orbitOpenExternal(data.url);
    return { opened: true };
  }
  return {};
}
