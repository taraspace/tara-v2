"use client";

import { lazy, memo, Suspense, type ComponentType } from "react";
import { LoaderCircle } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { AppBoundary } from "@/components/panel/app-boundary";
import { ACTION_APPS, type AppId } from "@/lib/orbit/apps";
import type { Picture } from "@/lib/pictures";

/** An app's code could not be fetched: no connection, or this tab is older than the last deploy. */
function NotLoaded() {
  return <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <p className="text-sm text-muted-foreground">This app could not be loaded. Tara may have been updated since you opened this page.</p>
    <Button type="button" variant="outline" className="h-10" onClick={() => window.location.reload()}>Reload the page</Button>
  </div>;
}

/** An app downloaded when it is first opened, not with the chat. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each app keeps its own props; `any` only says "some component"
const lazyApp = <T extends ComponentType<any>>(load: () => Promise<T>) =>
  lazy(() => load().then((app) => ({ default: app }), () => ({ default: NotLoaded as unknown as T })));

const ActionsApp = lazyApp(() => import("@/components/panel/actions-app").then((module) => module.ActionsApp));
const AdsApp = lazyApp(() => import("@/components/panel/ads-app").then((module) => module.AdsApp));
const ArcadeApp = lazyApp(() => import("@/components/panel/arcade-app").then((module) => module.ArcadeApp));
const ArgusApp = lazyApp(() => import("@/components/panel/argus-app").then((module) => module.ArgusApp));
const ArtifactsApp = lazyApp(() => import("@/components/panel/artifacts-app").then((module) => module.ArtifactsApp));
const AuditApp = lazyApp(() => import("@/components/panel/audit-app").then((module) => module.AuditApp));
const BagApp = lazyApp(() => import("@/components/panel/bag-app").then((module) => module.BagApp));
const BrainApp = lazyApp(() => import("@/components/panel/brain-app").then((module) => module.BrainApp));
const CalendarApp = lazyApp(() => import("@/components/panel/calendar-app").then((module) => module.CalendarApp));
const CodeApp = lazyApp(() => import("@/components/panel/code-app").then((module) => module.CodeApp));
const ConnectorsApp = lazyApp(() => import("@/components/panel/connectors-app").then((module) => module.ConnectorsApp));
const DeploymentsApp = lazyApp(() => import("@/components/panel/deployments-app").then((module) => module.DeploymentsApp));
const DistributorApp = lazyApp(() => import("@/components/panel/distributor-app").then((module) => module.DistributorApp));
const EditorApp = lazyApp(() => import("@/components/panel/code-app").then((module) => module.EditorApp));
const GatherApp = lazyApp(() => import("@/components/panel/gather-app").then((module) => module.GatherApp));
const HostedAppFrame = lazyApp(() => import("@/components/panel/hosted-app-frame").then((module) => module.HostedAppFrame));
const ImagesApp = lazyApp(() => import("@/components/panel/images-app").then((module) => module.ImagesApp));
const InterpreterApp = lazyApp(() => import("@/components/panel/interpreter-app").then((module) => module.InterpreterApp));
const LeaderboardApp = lazyApp(() => import("@/components/panel/leaderboard-app").then((module) => module.LeaderboardApp));
const LinuxApp = lazyApp(() => import("@/components/panel/linux-app").then((module) => module.LinuxApp));
const LiveApp = lazyApp(() => import("@/components/panel/live-app").then((module) => module.LiveApp));
const LocalAiApp = lazyApp(() => import("@/components/panel/local-ai-app").then((module) => module.LocalAiApp));
const LsiApp = lazyApp(() => import("@/components/panel/lsi-app").then((module) => module.LsiApp));
const MarketsApp = lazyApp(() => import("@/components/panel/markets-app").then((module) => module.MarketsApp));
const MessagesApp = lazyApp(() => import("@/components/panel/messages-app").then((module) => module.MessagesApp));
const ModelsApp = lazyApp(() => import("@/components/panel/models-app").then((module) => module.ModelsApp));
const NexteditorApp = lazyApp(() => import("@/components/panel/nexteditor-app").then((module) => module.NexteditorApp));
const NoiseApp = lazyApp(() => import("@/components/panel/noise-app").then((module) => module.NoiseApp));
const NotesApp = lazyApp(() => import("@/components/panel/notes-app").then((module) => module.NotesApp));
const NotMovedApp = lazyApp(() => import("@/components/panel/not-moved-app").then((module) => module.NotMovedApp));
const PaintApp = lazyApp(() => import("@/components/panel/paint-app").then((module) => module.PaintApp));
const PicturesApp = lazyApp(() => import("@/components/panel/pictures-app").then((module) => module.PicturesApp));
const ProjectsApp = lazyApp(() => import("@/components/panel/projects-app").then((module) => module.ProjectsApp));
const ReviewsApp = lazyApp(() => import("@/components/panel/reviews-app").then((module) => module.ReviewsApp));
const SecretsApp = lazyApp(() => import("@/components/panel/secrets-app").then((module) => module.SecretsApp));
const SettingsApp = lazyApp(() => import("@/components/panel/settings-app").then((module) => module.SettingsApp));
const SkillsApp = lazyApp(() => import("@/components/panel/skills-app").then((module) => module.SkillsApp));
const SpacesApp = lazyApp(() => import("@/components/panel/spaces-app").then((module) => module.SpacesApp));
const TipitakaApp = lazyApp(() => import("@/components/panel/tipitaka-app").then((module) => module.TipitakaApp));
const UnslopApp = lazyApp(() => import("@/components/panel/unslop-app").then((module) => module.UnslopApp));

function Loading() {
  return <div role="status" aria-label="Opening the app" className="flex flex-1 items-center justify-center p-6 text-muted-foreground">
    <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
  </div>;
}

/** One open Orbit app. Drawn again only when what it is given changes, so moving the panel's edge leaves it alone. */
export const OrbitAppView = memo(function OrbitAppView({ app, shown, bar, onText, onAdd }: { app: AppId; shown: boolean; bar: HTMLElement | null; onText: (text: string) => void; onAdd: (picture: Picture) => string | null }) {
  return <AppBoundary>
    <Suspense fallback={<Loading />}>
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
        : app === "connectors" ? <ConnectorsApp />
        : app === "models" ? <ModelsApp />
        : app === "code" ? <CodeApp onText={onText} />
        : app === "editor" ? <EditorApp onText={onText} />
        : app === "secrets" ? <SecretsApp />
        : app === "distributor" ? <DistributorApp bar={bar} />
        : ACTION_APPS.includes(app) ? <ActionsApp app={app} />
        : <ArtifactsApp bar={bar} onText={onText} />}
    </Suspense>
  </AppBoundary>;
});
