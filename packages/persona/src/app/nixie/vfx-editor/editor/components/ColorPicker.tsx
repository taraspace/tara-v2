import type React from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { colorClipboard, type ClipboardColor } from "./colorClipboard";
import { cn } from "@/lib/utils";
import { DraggableFloatingPanel } from "./DraggableFloatingPanel";
import {
  editorNumberInputProps,
  editorTextInputProps,
} from "@/editor/editorAutofill";

export interface ColorClipboardProps {
  clipboardValue?: readonly number[];
  onPasteColor?: (color: ClipboardColor) => void;
}

export function ColorPicker({
  value,
  onChange,
  clipboardValue,
  onPasteColor,
  className,
}: {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
} & ColorClipboardProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const swatchRef = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        ref={swatchRef}
        type="button"
        className={cn("pg-swatch", className)}
        style={{ ["--c" as never]: value } as React.CSSProperties}
        title={value.toUpperCase()}
        onClick={() => setOpen((v) => !v)}
      />
      {open ? (
        <ColorPickerPopover
          anchor={swatchRef.current}
          value={value}
          clipboardValue={clipboardValue}
          onPasteColor={onPasteColor}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ColorPickerPopover({
  anchor,
  value,
  onChange,
  clipboardValue,
  onPasteColor,
  onClose,
}: {
  anchor: HTMLElement | null;
  value: string;
  onChange: (hex: string) => void;
  onClose: () => void;
} & ColorClipboardProps): React.JSX.Element {
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handler = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target && popoverRef.current?.contains(target)) return;
      if (target?.closest(".pg-floating-panel")) return;
      if (target && anchor?.contains(target)) return;
      onClose();
    };
    const timeout = window.setTimeout(() => {
      document.addEventListener("pointerdown", handler);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("pointerdown", handler);
    };
  }, [anchor, onClose]);

  const popover = (
    <DraggableFloatingPanel
      id="color-picker"
      anchorRef={{ current: anchor }}
      defaultWidth={244}
      defaultHeight={340}
      title="Color"
      bodyClassName="pg-floating-panel-body-color"
      timelineOverlay
      onClose={onClose}
    >
      <div
        ref={popoverRef}
        className="pg-color-popover pg-color-popover-embedded"
        data-timeline-overlay="true"
      >
        <InlineColorPicker
          value={value}
          onChange={onChange}
          clipboardValue={clipboardValue}
          onPasteColor={onPasteColor}
        />
      </div>
    </DraggableFloatingPanel>
  );

  // Portal out to the editor shell so the (position: fixed) popover escapes the
  // right inspector panel's `overflow: hidden` clipping and any disabled
  // module's stacking context. The shell owns the --pg-* CSS vars the popover
  // relies on, so it must be the portal target (not document.body).
  const portalTarget = anchor?.closest(".pg-editor-shell");
  return portalTarget ? createPortal(popover, portalTarget) : popover;
}

/**
 * Inline HSV picker (SV square + hue strip + hex + RGB inputs). No popover
 * wrapping — embed it wherever a color editor is needed.
 */
export function InlineColorPicker({
  value,
  onChange,
  clipboardValue,
  onPasteColor,
}: {
  value: string;
  onChange: (hex: string) => void;
} & ColorClipboardProps): React.JSX.Element {
  const copiedColor = useSyncExternalStore(
    colorClipboard.subscribe,
    colorClipboard.getSnapshot,
    colorClipboard.getSnapshot,
  );
  const [copied, setCopied] = useState(false);
  const externalHsv = useMemo(() => hexToHsv(value), [value]);
  const [hsv, setHsv] = useState(externalHsv);
  const internalUpdateRef = useRef(false);
  const svRef = useRef<HTMLDivElement | null>(null);
  const hueRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ kind: "sv" | "hue"; pointerId: number } | undefined>(
    undefined,
  );

  // sync external value -> internal hsv when it changes (e.g. selecting a
  // different gradient stop). We track "internalUpdate" to avoid feedback
  // loops when our own change triggers the parent's onChange.
  useEffect(() => {
    if (internalUpdateRef.current) {
      internalUpdateRef.current = false;
      return;
    }
    setHsv(externalHsv);
  }, [externalHsv]);

  const rgb = useMemo(() => hsvToRgb(hsv), [hsv]);
  const hex = useMemo(() => rgbToHex(rgb), [rgb]);

  useEffect(() => {
    if (hex.toLowerCase() === value.toLowerCase()) return;
    internalUpdateRef.current = true;
    onChange(hex);
    // intentionally only respond to hex changes
  }, [hex]);

  const moveSv = useCallback((clientX: number, clientY: number): void => {
    const element = svRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const s = clamp((clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    setHsv((prev) => ({ ...prev, s, v }));
  }, []);

  const moveHue = useCallback((clientY: number): void => {
    const element = hueRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const h = clamp((clientY - rect.top) / rect.height, 0, 1) * 360;
    setHsv((prev) => ({ ...prev, h }));
  }, []);

  const onSvPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { kind: "sv", pointerId: event.pointerId };
    moveSv(event.clientX, event.clientY);
  };
  const onHuePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { kind: "hue", pointerId: event.pointerId };
    moveHue(event.clientY);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.kind === "sv") moveSv(event.clientX, event.clientY);
    else moveHue(event.clientY);
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = undefined;
  };

  const onHexInput = (text: string): void => {
    const clean = text.replace("#", "").slice(0, 6);
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return;
    setHsv(hexToHsv(`#${clean}`));
  };

  const hueRgbBg = `hsl(${hsv.h}, 100%, 50%)`;
  const cursorX = `${hsv.s * 100}%`;
  const cursorY = `${(1 - hsv.v) * 100}%`;
  const huePos = `${(hsv.h / 360) * 100}%`;

  return (
    <div className="pg-color-inline">
      <div className="col-span-full flex gap-2">
        <button
          type="button"
          className="pg-btn"
          title="Copy color including alpha to the editor clipboard"
          onClick={() => {
            colorClipboard.copy(clipboardValue ?? [...hexToRgb(value), 1]);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          className="pg-btn"
          title="Paste copied color"
          disabled={!copiedColor}
          onClick={() => {
            if (!copiedColor) return;
            if (onPasteColor) onPasteColor([...copiedColor]);
            else onChange(rgbToHex(copiedColor));
            setCopied(false);
          }}
        >
          Paste
        </button>
      </div>
      <div
        className="pg-color-picker"
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          ref={svRef}
          className="pg-color-sv"
          style={{ backgroundColor: hueRgbBg }}
          onPointerDown={onSvPointerDown}
        >
          <div
            className="pg-color-sv-cursor"
            style={{ left: cursorX, top: cursorY }}
          />
        </div>
        <div
          ref={hueRef}
          className="pg-color-hue"
          onPointerDown={onHuePointerDown}
        >
          <div className="pg-color-hue-cursor" style={{ top: huePos }} />
        </div>
      </div>
      <div className="pg-color-fields">
        <div className="pg-color-labelrow">
          <span>HEX</span>
          <span className="pg-color-rgblabel">
            <span>R</span>
            <span>G</span>
            <span>B</span>
          </span>
        </div>
        <label className="pg-color-field">
          <input
            className="pg-input mono"
            type="text"
            {...editorTextInputProps}
            value={hex.replace("#", "").toUpperCase()}
            maxLength={6}
            onChange={(event) => onHexInput(event.currentTarget.value)}
          />
        </label>
        <div className="pg-color-rgb">
          {(["r", "g", "b"] as const).map((channel, index) => (
            <input
              key={channel}
              className="pg-input mono"
              type="number"
              {...editorNumberInputProps}
              min={0}
              max={255}
              step={1}
              value={Math.round((rgb[index] ?? 0) * 255)}
              onChange={(event) => {
                const next: [number, number, number] = [...rgb];
                const raw = Number(event.currentTarget.value);
                if (!Number.isFinite(raw)) return;
                next[index] = clamp(raw / 255, 0, 1);
                setHsv(rgbToHsv(next));
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Color math helpers
// ============================================================

interface Hsv {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return [1, 1, 1];
  return [
    Number.parseInt(value.slice(0, 2), 16) / 255,
    Number.parseInt(value.slice(2, 4), 16) / 255,
    Number.parseInt(value.slice(4, 6), 16) / 255,
  ];
}

function rgbToHex(rgb: readonly number[]): string {
  const channel = (value: number): string =>
    Math.round(clamp(value, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb[0] ?? 0)}${channel(rgb[1] ?? 0)}${channel(rgb[2] ?? 0)}`;
}

function hexToHsv(hex: string): Hsv {
  return rgbToHsv(hexToRgb(hex));
}

function rgbToHsv(rgb: readonly number[]): Hsv {
  const r = rgb[0] ?? 0;
  const g = rgb[1] ?? 0;
  const b = rgb[2] ?? 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const v = max;
  const s = max <= 0 ? 0 : delta / max;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, v };
}

function hsvToRgb(hsv: Hsv): [number, number, number] {
  const c = hsv.v * hsv.s;
  const hh = hsv.h / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh >= 0 && hh < 1) {
    r = c;
    g = x;
  } else if (hh < 2) {
    r = x;
    g = c;
  } else if (hh < 3) {
    g = c;
    b = x;
  } else if (hh < 4) {
    g = x;
    b = c;
  } else if (hh < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const m = hsv.v - c;
  return [clamp(r + m, 0, 1), clamp(g + m, 0, 1), clamp(b + m, 0, 1)];
}
