"use client";

import { Menu } from "@base-ui/react/menu";

import { cn } from "../utils";

const DropdownMenu = Menu.Root;
const DropdownMenuTrigger = Menu.Trigger;

/** `anchor`: what the menu opens beside when it has no trigger of its own (one menu shared by a long list). */
function DropdownMenuContent({ className, align = "start", side = "bottom", anchor, ...props }: Menu.Popup.Props & { align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right"; anchor?: Element | null }) {
  return <Menu.Portal>
    {/* Above the sheet Orbit becomes on small screens. */}
    <Menu.Positioner className="z-[70] outline-none" align={align} side={side} anchor={anchor ?? undefined} sideOffset={4}>
      <Menu.Popup data-slot="dropdown-menu-content" className={cn("min-w-44 rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg outline-none", className)} {...props} />
    </Menu.Positioner>
  </Menu.Portal>;
}

function DropdownMenuItem({ className, ...props }: Menu.Item.Props) {
  return <Menu.Item data-slot="dropdown-menu-item" className={cn("flex min-h-8 cursor-default select-none items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-muted data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0", className)} {...props} />;
}

const DropdownMenuRadioGroup = Menu.RadioGroup;

/** One choice of several, shown as a square tile such as a colour. */
function DropdownMenuRadioTile({ className, ...props }: Menu.RadioItem.Props) {
  return <Menu.RadioItem closeOnClick data-slot="dropdown-menu-radio-tile" className={cn("grid size-8 cursor-default place-items-center rounded-md outline-none data-[checked]:bg-muted data-[highlighted]:ring-2 data-[highlighted]:ring-ring", className)} {...props} />;
}

function DropdownMenuSeparator({ className = "" }: { className?: string }) {
  return <Menu.Separator className={`my-1 h-px bg-border ${className}`} />;
}

export { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioTile, DropdownMenuSeparator, DropdownMenuTrigger };
