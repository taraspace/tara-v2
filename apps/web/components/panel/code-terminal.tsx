"use client";

/** A shell on the machine, drawn with xterm. Output arrives as server-sent events and typing is sent back in order.
 * A shell is joined again by its pid when the tab is shown after a switch or a lost connection. What is typed or
 * printed is never kept here. */
import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { createTaraSandboxes } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { token } from "@/lib/core";
import { fromBase64, readEvents, toBase64 } from "@/lib/terminal-stream";

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token,
});

/** The shell each machine has open on this visit. */
const shells = new Map<string, number>();
const TRIES = 4;

export function CodeTerminal({ sandboxId, visible }: { sandboxId: string; visible: boolean }) {
  const screen = useRef<HTMLDivElement>(null);
  const refit = useRef<() => void>(() => {});
  const [status, setStatus] = useState<"connecting" | "open" | "ended" | "lost">("connecting");
  const [message, setMessage] = useState("");
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const host = screen.current;
    if (!host) return;
    const stop = new AbortController();
    let dispose = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (stop.signal.aborted) return;
      const mono = getComputedStyle(document.body).getPropertyValue("--font-mono").trim();
      const term = new Terminal({ fontFamily: mono || "monospace", fontSize: 13, cursorBlink: true, minimumContrastRatio: 4.5, scrollback: 5000, theme: { background: "#0b0b0d", foreground: "#e6e6e6" } });
      const fitter = new FitAddon();
      term.loadAddon(fitter);
      term.open(host);
      const fit = () => {
        try {
          fitter.fit();
        } catch {
          // Hidden or not laid out yet.
        }
      };
      fit();
      refit.current = fit;

      let pid = shells.get(sandboxId);
      let queue = Promise.resolve();
      const send = (work: () => Promise<void>) => {
        queue = queue.then(work).catch(() => {});
      };
      const typing = term.onData((text) => {
        if (pid) send(() => sandboxes.typeInto(sandboxId, pid!, toBase64(text)));
      });
      const sizing = term.onResize(({ cols, rows }) => {
        if (pid) send(() => sandboxes.resizeTerminal(sandboxId, pid!, cols, rows));
      });
      const watch = new ResizeObserver(fit);
      watch.observe(host);
      dispose = () => {
        typing.dispose();
        sizing.dispose();
        watch.disconnect();
        term.dispose();
      };

      for (let attempt = 0; attempt < TRIES && !stop.signal.aborted; attempt++) {
        try {
          const body = await sandboxes.terminal(sandboxId, { pid, cols: term.cols, rows: term.rows, signal: stop.signal });
          const reader = body.getReader();
          const decoder = new TextDecoder();
          let rest = "";
          setStatus("open");
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const read = readEvents(rest + decoder.decode(value, { stream: true }));
            rest = read.rest;
            for (const { event, data } of read.events) {
              if (event === "pid") {
                pid = Number(data);
                shells.set(sandboxId, pid);
                if (pid) send(() => sandboxes.resizeTerminal(sandboxId, pid!, term.cols, term.rows));
              } else if (event === "data") term.write(fromBase64(data));
              else if (event === "exit") {
                shells.delete(sandboxId);
                term.write(`\r\n[the shell ended: ${data}]\r\n`);
                setStatus("ended");
                return;
              } else if (event === "fail") {
                setMessage(data);
                shells.delete(sandboxId);
                pid = undefined;
              }
            }
          }
        } catch {
          if (stop.signal.aborted) return;
        }
        // The link dropped: join the same shell again after a moment.
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
      if (!stop.signal.aborted) setStatus("lost");
    })();
    return () => {
      stop.abort();
      dispose();
    };
  }, [sandboxId, again]);

  useEffect(() => {
    if (visible) requestAnimationFrame(() => refit.current());
  }, [visible]);

  return <div className="flex min-h-0 flex-1 flex-col bg-[#0b0b0d]">
    {status === "ended" || status === "lost"
      ? <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-sm text-muted-foreground">
        <p className="flex-1">{status === "ended" ? "The shell ended." : message || "The terminal lost its connection."}</p>
        <Button size="sm" variant="accent" onClick={() => { setStatus("connecting"); setMessage(""); setAgain((count) => count + 1); }}>New shell</Button>
      </div>
      : null}
    <div ref={screen} aria-label="Terminal" className="min-h-0 flex-1 p-2" />
  </div>;
}
