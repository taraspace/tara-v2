"use client";

import type { ComponentProps } from "react";

import { Button } from "../ui/button";
import { cn } from "../utils";

export type PromptInputProps = ComponentProps<"form">;

export function PromptInput({ className, ...props }: PromptInputProps) {
  return (
    <form
      className={cn(
        "rounded-lg border border-border bg-background p-2 shadow-sm",
        className,
      )}
      {...props}
    />
  );
}

export type PromptInputTextareaProps = ComponentProps<"textarea">;

export function PromptInputTextarea({
  className,
  ...props
}: PromptInputTextareaProps) {
  return (
    <textarea
      className={cn(
        "min-h-16 w-full resize-none bg-transparent px-2 py-2 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      rows={2}
      {...props}
    />
  );
}

export type PromptInputActionsProps = ComponentProps<"div">;

export function PromptInputActions({
  className,
  ...props
}: PromptInputActionsProps) {
  return (
    <div
      className={cn("flex items-center justify-between gap-2 px-1", className)}
      {...props}
    />
  );
}

export type PromptInputSubmitProps = ComponentProps<typeof Button> & {
  status?: "ready" | "submitted" | "streaming" | "error";
};

export function PromptInputSubmit({
  status = "ready",
  children,
  className,
  ...props
}: PromptInputSubmitProps) {
  const busy = status === "submitted" || status === "streaming";

  return (
    <Button
      className={cn("h-8 px-3 text-xs", className)}
      size="sm"
      type="submit"
      variant="accent"
      {...props}
    >
      {children ?? (busy ? "Thinking" : "Ask")}
    </Button>
  );
}
