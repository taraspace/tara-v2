import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * When sign-in ran in the popup Orbit opens for it, tell the frame that started it and close. The frame is this
 * same origin, so `window.location.origin` is the right target for the message.
 */
function popupDone(ok: boolean, message = ""): NextResponse {
  const payload = JSON.stringify({ source: "swarmgg", type: "auth-complete", ok }).replace(/</g, "\\u003c");
  const note = ok ? "Signed in. You can close this window." : message || "Sign-in did not finish. Close this window and try again.";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${ok ? "Signed in" : "Sign-in failed"}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#0a0a0a;color:#f4f4f1;font:15px/1.5 system-ui,sans-serif;text-align:center;padding:24px}</style></head><body><p>${note}</p><script>(function(){var done=${payload};if(window.opener){window.opener.postMessage(done,window.location.origin);}window.close();})();</script></body></html>`;
  return new NextResponse(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const popup = searchParams.get("popup") === "1";
  const nextParam = searchParams.get("next");
  const next =
    nextParam?.startsWith("/") && !nextParam.startsWith("//")
      ? nextParam
      : "/";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return popup ? popupDone(true) : NextResponse.redirect(`${origin}${next}`);
    }
  }

  return popup ? popupDone(false) : NextResponse.redirect(`${origin}/?error=auth_callback_failed`);
}
