import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { Orbit } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { ChatView } from "./chat-view";
// Orbit loads when first opened, so the app starts without it.
const OrbitPanel = lazy(() => import("./orbit").then((module) => ({ default: module.OrbitPanel })));
import { SignIn } from "./sign-in";
import { Sidebar } from "./sidebar";
import { useStore } from "./store";

export function App() {
  const viewer = useStore((state) => state.viewer);
  const [orbit, setOrbit] = useState(false);
  useEffect(() => void useStore.getState().boot(), []);

  if (viewer.status === "loading") return <main className="flex h-full items-center justify-center"><TaraLogo showWordmark={false} markClassName="size-10 animate-pulse" /></main>;
  if (viewer.status === "error") return <main className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
    <p role="alert" className="text-sm text-destructive">Cannot reach Tara: {viewer.message}</p>
    <Button type="button" variant="outline" onClick={() => void useStore.getState().boot()}>Try again</Button>
  </main>;
  if (viewer.status === "guest") return <SignIn />;
  return <div className="flex h-full bg-background text-foreground">
    <Sidebar user={viewer.user} />
    <ChatView />
    {orbit ? <Suspense fallback={null}><OrbitPanel onClose={() => setOrbit(false)} /></Suspense> : null}
    <Button type="button" variant="outline" size="sm" className="fixed right-3 top-2 z-10 gap-1.5" aria-pressed={orbit} onClick={() => setOrbit(!orbit)}><Orbit aria-hidden="true" />Orbit</Button>
  </div>;
}
