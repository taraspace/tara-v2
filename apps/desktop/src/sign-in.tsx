import { waitForDevice, type DeviceLogin } from "@tara/sdk";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { useState } from "react";

import { api, errorText } from "./host";
import { openUrl } from "./native";
import { useStore } from "./store";

/** The app never sees a password: the person approves the code on the website. */
export function SignIn() {
  const [login, setLogin] = useState<DeviceLogin>();
  const [error, setError] = useState("");

  async function start() {
    setError("");
    try {
      const request = await api.device.start("tara-desktop");
      setLogin(request);
      // If the browser cannot be opened, the address and code on screen still work.
      await openUrl(request.verification_uri_complete).catch(() => {});
      await useStore.getState().signedIn(await waitForDevice(api, "tara-desktop", request));
    } catch (problem) {
      setError(errorText(problem));
      setLogin(undefined);
    }
  }

  return <main className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
    <TaraLogo markClassName="size-10" className="text-xl" />
    {login ? <>
      <p className="max-w-sm text-sm text-muted-foreground">Approve the sign-in in your browser. It must show this code:</p>
      <p className="select-text rounded-xl border border-border bg-card px-6 py-3 font-mono text-3xl tracking-[0.25em]">{login.user_code}</p>
      <p className="text-xs text-muted-foreground">If no page opened, go to {login.verification_uri}</p>
    </> : <>
      <h1 className="text-2xl font-normal">Where should we start?</h1>
      <Button type="button" variant="accent" className="h-10 rounded-full px-6" onClick={() => void start()}>Sign in</Button>
    </>}
    {error ? <p role="alert" className="max-w-sm text-sm text-destructive">{error}</p> : null}
  </main>;
}
