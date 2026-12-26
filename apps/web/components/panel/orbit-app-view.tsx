"use client";

import { memo, Suspense, useEffect, useState, type ComponentProps, type ComponentType } from "react";
import { LoaderCircle } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { AppBoundary } from "@/components/panel/app-boundary";
import { ACTION_APPS, ORBIT_APPS, type AppId } from "@/lib/orbit/apps";
import type { Picture } from "@/lib/pictures";

/** An app's code could not be fetched: no connection, or this tab is older than the last deploy. */
function NotLoaded() {
  return <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <p className="text-sm text-muted-foreground">This app could not be loaded. Tara may have been updated since you opened this page.</p>
    <Button type="button" variant="outline" className="h-10" onClick={() => window.location.reload()}>Reload the page</Button>
  </div>;
}

const LOADERS = new Map<string, () => Promise<unknown>>();

/** Fetches an app's code before it is opened, so opening it does not wait for the network. Asking again costs nothing. */
export function preloadApp(app: AppId) {
  const load = LOADERS.get(app) ?? LOADERS.get(ACTION_APPS.includes(app) ? "actions" : "artifacts");
  // A failure is met, and told, when the app is really opened.
  void load?.().catch(() => {});
}

/**
 * An app downloaded apart from the chat: ahead of time if there is a moment (`preloadApp`), else when it is opened.
 * Not `React.lazy`: that shows its waiting screen even for code already here, and then keeps it up for 300 ms.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each app keeps its own props; `any` only says "some component"
function lazyApp<T extends ComponentType<any>>(id: AppId | "actions" | "team", load: () => Promise<T>) {
  let ready: T | undefined;
  let coming: Promise<void> | undefined;
  const fetchApp = () => (coming ??= load().then((app) => { ready = app; }, (problem) => { coming = undefined; throw problem; }));
  LOADERS.set(id, fetchApp);
  return function Opened(props: ComponentProps<T>) {
    const [App, setApp] = useState<ComponentType<ComponentProps<T>> | undefined>(() => ready);
    useEffect(() => {
      if (App) return;
      let closed = false;
      fetchApp().then(() => ready, () => NotLoaded).then((app) => { if (!closed) setApp(() => app); });
      return () => { closed = true; };
    }, [App]);
    return App ? <App {...props} /> : <Loading app={id === "actions" || id === "team" ? (props as { app: AppId }).app : id} />;
  };
}

const ActionsApp = lazyApp("actions", () => import("@/components/panel/actions-app").then((module) => module.ActionsApp));
const AdsApp = lazyApp("ads", () => import("@/components/panel/ads-app").then((module) => module.AdsApp));
const ArcadeApp = lazyApp("arcade", () => import("@/components/panel/arcade-app").then((module) => module.ArcadeApp));
const ArgusApp = lazyApp("argus", () => import("@/components/panel/argus-app").then((module) => module.ArgusApp));
const ArtifactsApp = lazyApp("artifacts", () => import("@/components/panel/artifacts-app").then((module) => module.ArtifactsApp));
const AuditApp = lazyApp("audit", () => import("@/components/panel/audit-app").then((module) => module.AuditApp));
const BagApp = lazyApp("bag", () => import("@/components/panel/bag-app").then((module) => module.BagApp));
const BrainApp = lazyApp("brain", () => import("@/components/panel/brain-app").then((module) => module.BrainApp));
const CalendarApp = lazyApp("calendar", () => import("@/components/panel/calendar-app").then((module) => module.CalendarApp));
const CodeApp = lazyApp("code", () => import("@/components/panel/code-app").then((module) => module.CodeApp));
const ConnectorsApp = lazyApp("connectors", () => import("@/components/panel/connectors-app").then((module) => module.ConnectorsApp));
const DeploymentsApp = lazyApp("deployments", () => import("@/components/panel/deployments-app").then((module) => module.DeploymentsApp));
const DistributorApp = lazyApp("distributor", () => import("@/components/panel/distributor-app").then((module) => module.DistributorApp));
const EditorApp = lazyApp("editor", () => import("@/components/panel/code-app").then((module) => module.EditorApp));
const GatherApp = lazyApp("gather", () => import("@/components/panel/gather-app").then((module) => module.GatherApp));
const HostedAppFrame = lazyApp("inswarmgen", () => import("@/components/panel/hosted-app-frame").then((module) => module.HostedAppFrame));
const ImagesApp = lazyApp("images", () => import("@/components/panel/images-app").then((module) => module.ImagesApp));
const InterpreterApp = lazyApp("interpreter", () => import("@/components/panel/interpreter-app").then((module) => module.InterpreterApp));
const LeaderboardApp = lazyApp("leaderboard", () => import("@/components/panel/leaderboard-app").then((module) => module.LeaderboardApp));
const LinuxApp = lazyApp("linux", () => import("@/components/panel/linux-app").then((module) => module.LinuxApp));
const LiveApp = lazyApp("live", () => import("@/components/panel/live-app").then((module) => module.LiveApp));
const LocalAiApp = lazyApp("local-ai", () => import("@/components/panel/local-ai-app").then((module) => module.LocalAiApp));
const LsiApp = lazyApp("lsi", () => import("@/components/panel/lsi-app").then((module) => module.LsiApp));
const MarketsApp = lazyApp("markets", () => import("@/components/panel/markets-app").then((module) => module.MarketsApp));
const MessagesApp = lazyApp("messages", () => import("@/components/panel/messages-app").then((module) => module.MessagesApp));
const ModelsApp = lazyApp("models", () => import("@/components/panel/models-app").then((module) => module.ModelsApp));
const NexteditorApp = lazyApp("nexteditor", () => import("@/components/panel/nexteditor-app").then((module) => module.NexteditorApp));
const NoiseApp = lazyApp("noise", () => import("@/components/panel/noise-app").then((module) => module.NoiseApp));
const NotesApp = lazyApp("notes", () => import("@/components/panel/notes-app").then((module) => module.NotesApp));
const NotMovedApp = lazyApp("shop", () => import("@/components/panel/not-moved-app").then((module) => module.NotMovedApp));
const PaintApp = lazyApp("paint", () => import("@/components/panel/paint-app").then((module) => module.PaintApp));
const PicturesApp = lazyApp("pictures", () => import("@/components/panel/pictures-app").then((module) => module.PicturesApp));
const ProjectsApp = lazyApp("projects", () => import("@/components/panel/projects-app").then((module) => module.ProjectsApp));
const ReviewsApp = lazyApp("reviews", () => import("@/components/panel/reviews-app").then((module) => module.ReviewsApp));
const SecretsApp = lazyApp("secrets", () => import("@/components/panel/secrets-app").then((module) => module.SecretsApp));
const SettingsApp = lazyApp("settings", () => import("@/components/panel/settings-app").then((module) => module.SettingsApp));
const SkillsApp = lazyApp("skills", () => import("@/components/panel/skills-app").then((module) => module.SkillsApp));
const SpacesApp = lazyApp("spaces", () => import("@/components/panel/spaces-app").then((module) => module.SpacesApp));
const TeamApp = lazyApp("team", () => import("@/components/teams/team-app").then((module) => module.TeamApp));
const TipitakaApp = lazyApp("tipitaka", () => import("@/components/panel/tipitaka-app").then((module) => module.TipitakaApp));
const UnslopApp = lazyApp("unslop", () => import("@/components/panel/unslop-app").then((module) => module.UnslopApp));

/** An app of the team the person is in. */
export const TeamAppView = memo(function TeamAppView({ app }: { app: AppId }) {
  return <AppBoundary><TeamApp app={app} /></AppBoundary>;
});

/** Which app is coming, at once, so a tap is never met with nothing. */
function Loading({ app }: { app: AppId }) {
  const { name, icon: Icon } = ORBIT_APPS[app];
  return <div role="status" aria-label="Opening the app" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
    <span className={`orbit-icon orbit-icon-${app} grid size-15 place-items-center`}><Icon className="size-7" strokeWidth={1.75} aria-hidden="true" /></span>
    <span className="flex items-center gap-2"><LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />Opening {name}</span>
  </div>;
}

/** One open Orbit app. Drawn again only when what it is given changes, so moving the panel's edge leaves it alone. */
export const OrbitAppView = memo(function OrbitAppView({ app, shown, bar, onText, onAdd }: { app: AppId; shown: boolean; bar: HTMLElement | null; onText: (text: string) => void; onAdd: (picture: Picture) => string | null }) {
  return <AppBoundary>
    <Suspense fallback={<Loading app={app} />}>
      {app === "paint" ? <PaintApp bar={bar} onAdd={onAdd} />
        : app === "pictures" ? <PicturesApp onAdd={onAdd} />
        : app === "notes" ? <NotesApp bar={bar} onText={onText} />
        : app === "noise" ? <NoiseApp bar={bar} onText={onText} />
        : app === "bag" ? <BagApp />
        : app === "gather" ? <GatherApp />
        : app === "live" ? <LiveApp bar={bar} />
        : app === "shop" ? <NotMovedApp path="/bag/store" />
        : app === "messages" ? <MessagesApp bar={bar} />
        : app === "calendar" ? <CalendarApp bar={bar} />
        : app === "reviews" ? <ReviewsApp bar={bar} />
        : app === "tipitaka" ? <TipitakaApp bar={bar} onText={onText} />
        : app === "projects" ? <ProjectsApp bar={bar} onText={onText} />
        : app === "brain" ? <BrainApp bar={bar} onText={onText} />
        : app === "markets" ? <MarketsApp bar={bar} />
        : app === "audit" ? <AuditApp bar={bar} onText={onText} />
        : app === "deployments" ? <DeploymentsApp bar={bar} onText={onText} />
        : app === "nexteditor" ? <NexteditorApp bar={bar} onText={onText} />
        : app === "leaderboard" ? <LeaderboardApp bar={bar} />
        : app === "spaces" ? <SpacesApp bar={bar} onText={onText} />
        : app === "settings" ? <SettingsApp />
        : app === "skills" ? <SkillsApp bar={bar} onText={onText} />
        : app === "arcade" ? <ArcadeApp bar={bar} />
        : app === "local-ai" ? <LocalAiApp bar={bar} />
        : app === "images" ? <ImagesApp bar={bar} />
        : app === "ads" ? <AdsApp bar={bar} />
        : app === "unslop" ? <UnslopApp bar={bar} />
        : app === "interpreter" ? <InterpreterApp bar={bar} />
        : app === "argus" ? <ArgusApp bar={bar} />
        : app === "lsi" ? <LsiApp bar={bar} onText={onText} />
        : app === "inswarmgen" ? <HostedAppFrame app={app} bar={bar} onText={onText} />
        : app === "linux" ? (shown ? <LinuxApp /> : null)
        : app === "connectors" ? <ConnectorsApp bar={bar} />
        : app === "models" ? <ModelsApp bar={bar} />
        : app === "code" ? <CodeApp onText={onText} />
        : app === "editor" ? <EditorApp onText={onText} />
        : app === "secrets" ? <SecretsApp />
        : app === "distributor" ? <DistributorApp bar={bar} />
        : ACTION_APPS.includes(app) ? <ActionsApp app={app} />
        : <ArtifactsApp bar={bar} onText={onText} />}
    </Suspense>
  </AppBoundary>;
});
