"use client";

import type { ChatToolCall } from "@tara/sdk";
import { createContext, useContext } from "react";

/**
 * What a chat screen needs from the app that shows it. The website and the desktop app draw a thread with the same
 * components; each says here how it reaches a picture it stored.
 */
export type ChatHost = {
  /** Where a message's picture is read from: still in the app (a `data:` address) or stored. */
  pictureSrc(value: string): string;
  /** Opens a message's picture for a closer look or a change. Without it pictures are only shown. */
  openPicture?: (value: string) => void;
  /** The whole of one tool call, when the app can fetch it (the web does). Without it a cut call shows only its start. */
  fullCall?: (turn: string, call: string) => Promise<ChatToolCall>;
};

const HostContext = createContext<ChatHost>({ pictureSrc: (value) => value });
export const ChatHostProvider = HostContext.Provider;
export const useChatHost = () => useContext(HostContext);
