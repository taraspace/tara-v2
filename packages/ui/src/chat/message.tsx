"use client";

import { createContext, lazy, Suspense, useContext, useMemo, type ComponentProps } from "react";
import type { StreamdownProps } from "streamdown";

import { cn } from "../utils";

// Markdown rendering (shiki, mermaid, katex) is heavy, so load it as its own chunk.
const Streamdown = lazy(() => import("streamdown").then((module) => ({ default: module.Streamdown })));

export type MessageProps = ComponentProps<"div"> & {
  from: "user" | "assistant";
};

export function Message({ from, className, ...props }: MessageProps) {
  return (
    <div
      className={cn(
        "flex w-full",
        from === "user" ? "justify-end" : "justify-start",
        className,
      )}
      {...props}
    />
  );
}

export type MessageContentProps = ComponentProps<"div"> & {
  from: "user" | "assistant";
};

export function MessageContent({
  from,
  className,
  ...props
}: MessageContentProps) {
  return (
    <div
      className={cn(
        "max-w-[88%] rounded-lg px-3 py-2 text-sm leading-relaxed",
        from === "user"
          ? "bg-accent text-accent-foreground"
          : "bg-background text-foreground ring-1 ring-border/50",
        className,
      )}
      {...props}
    />
  );
}

/** Opens a link inside the app, where the app can: answers true when it did. Any other link asks before leaving. */
export const LinkOpener = createContext<((url: string) => Promise<boolean>) | undefined>(undefined);

export type MessageResponseProps = StreamdownProps & {
  isStreaming?: boolean;
};

// Markdown is read-only. GFM task lists (`- [ ]` / `- [x]`) and any raw HTML
// `<input>` in someone's writing render as real inputs; Streamdown can hand
// them `checked`/`value` as undefined on one parse and defined on the next,
// which React reports as uncontrolled -> controlled. Stabilize them here so
// every rendered input stays controlled and read-only for its whole lifetime.
function MarkdownInput(props: ComponentProps<"input"> & { node?: unknown }) {
  const { type, node, ...all } = props;
  void node;
  if (type === "checkbox" || type === "radio") {
    const { checked, disabled, ...rest } = all;
    return <input {...rest} type={type} checked={!!checked} disabled={disabled ?? true} readOnly />;
  }
  if (type === "file") return <input {...all} type={type} disabled readOnly />;
  const { value, defaultValue, ...rest } = all;
  if (value !== undefined || defaultValue !== undefined) {
    return <input {...rest} type={type} value={value ?? defaultValue ?? ""} readOnly />;
  }
  return <input {...rest} type={type} readOnly />;
}

export function MessageResponse({
  className,
  isStreaming,
  components,
  ...props
}: MessageResponseProps) {
  const openHere = useContext(LinkOpener);
  // Streamdown only knows "open outside" (true) and "ask first" (false). A link opened here needs neither, so it gets no answer.
  const linkSafety = useMemo(() => openHere && {
    enabled: true,
    onLinkCheck: async (url: string) => (await openHere(url)) ? new Promise<boolean>(() => undefined) : false,
  }, [openHere]);
  const style = cn(
    "prose prose-sm max-w-none text-sm leading-relaxed dark:prose-invert prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-pre:my-2",
    className,
  );
  // Until the renderer has arrived the words show as they are, never a placeholder in their place.
  return (
    <Suspense fallback={<div className={cn(style, "whitespace-pre-wrap")}>{props.children}</div>}>
      <Streamdown className={style} isAnimating={isStreaming} components={{ ...components, input: components?.input ?? MarkdownInput }} {...(linkSafety ? { linkSafety } : {})} {...props} />
    </Suspense>
  );
}
