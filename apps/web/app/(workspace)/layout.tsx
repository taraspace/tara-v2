import { cookies } from "next/headers";
import { Suspense } from "react";

import { SettingsDialogHost } from "@/components/settings/settings-dialog-host";
import { WorkspaceRootScrollLock } from "@/components/workspace/workspace-root-scroll-lock";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";

/** The sidebar opens as it was left, read before the page is drawn so it never slides in on load. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  // Open until they close it: someone new has to see that their sessions are there.
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <>
      <WorkspaceRootScrollLock />
      <WorkspaceShell sidebarOpen={sidebarOpen}>{children}</WorkspaceShell>
      <Suspense fallback={null}>
        <SettingsDialogHost />
      </Suspense>
    </>
  );
}
