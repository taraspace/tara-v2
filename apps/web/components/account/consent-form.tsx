"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { errorText } from "@/lib/api";
import { Button } from "@tara/ui/ui/button";

const subscribe = () => () => {};
const MEANS: Record<string, string> = {
  tara: "Use your Tara apps: spaces, people, messages, calendar, reviews, Gather, leaderboard and notes",
  openid: "Know which account is yours",
  profile: "See your name and picture",
  offline_access: "Stay connected until you remove it",
};

function host(uri: string | null) {
  try {
    const url = new URL(uri ?? "");
    return url.host || url.protocol;
  } catch {
    return "an unknown address";
  }
}

/** Asked once for each app. Its name is whatever it calls itself, so where it sends you back is shown too. */
export function ConsentForm() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const clientId = params.get("client_id");
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  const [name, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!clientId) return;
    void fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`)
      .then((response) => (response.ok ? response.json() : undefined))
      .then((client: { client_name?: string } | undefined) => setName(client?.client_name), () => {});
  }, [clientId]);

  async function answer(accept: boolean) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ accept, oauth_query: search.slice(1) }),
      });
      const body = (await response.json().catch(() => ({}))) as { url?: string; redirect_uri?: string; error_description?: string };
      const to = body.url ?? body.redirect_uri;
      if (!response.ok || !to) throw new Error(body.error_description ?? "That did not work. Start again from the app.");
      window.location.assign(to);
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  }

  if (!clientId) return <p className="text-sm text-muted-foreground">Nothing to allow. Start from the app you want to connect.</p>;
  return (
    <div className="space-y-5">
      <p className="text-sm leading-6">
        <span className="font-medium">{name ?? "An app"}</span> wants to act for you. It sends you back to <code>{host(params.get("redirect_uri"))}</code>.
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {scopes.map((scope) => <li key={scope}>{MEANS[scope] ?? scope}</li>)}
      </ul>
      <p className="text-sm text-muted-foreground">Allow only an app you started yourself.</p>
      <div className="flex gap-2">
        <Button variant="accent" disabled={busy} onClick={() => void answer(true)}>Allow</Button>
        <Button variant="outline" disabled={busy} onClick={() => void answer(false)}>Deny</Button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
