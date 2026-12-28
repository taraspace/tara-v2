"use client";

import type { ChatToolCall } from "@tara/sdk";
import type { SentFile } from "./thread-message";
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
  /** Opens a file that went with a message. Without it only its name is shown. */
  openFile?: (file: SentFile) => void;
  /** The whole of one tool call, when the app can fetch it (the web does). Without it a cut call shows only its start. */
  fullCall?: (turn: string, call: string) => Promise<ChatToolCall>;
  /** Lets a running call go on in the background, when the app can. Fails with words for the person. */
  toBackground?: (turn: string, call: string) => Promise<void>;
  /** Reads a reply with the voice the person chose; `onDone` when it ends or is stopped. False when it cannot.
   * Without this the reply's speaker button uses the device's default voice. */
  readAloud?: { /** True when it started; words when it cannot, to show under the reply. */ read: (markdown: string, onDone: () => void) => boolean | string; stop: () => void; /** Who would read it, shown on hover. */ about?: (markdown: string) => string };
};

const HostContext = createContext<ChatHost>({ pictureSrc: (value) => value });
export const ChatHostProvider = HostContext.Provider;
export const useChatHost = () => useContext(HostContext);
