import { PanelLeft } from "lucide-react";

import { TaraLogo } from "./tara-logo";

/**
 * The Tara mark on the button that opens or closes the sidebar. The sidebar icon always stands beside it: a logo alone
 * does not look like a button, and people did not find it.
 * The button needs the `group/mark` class.
 */
export function SidebarMark() {
  return <span className="inline-flex items-center gap-1.5">
    <TaraLogo showWordmark={false} markClassName="size-6" />
    <PanelLeft aria-hidden="true" className="size-[18px] text-muted-foreground transition-colors group-hover/mark:text-foreground group-focus-visible/mark:text-foreground" />
  </span>;
}
