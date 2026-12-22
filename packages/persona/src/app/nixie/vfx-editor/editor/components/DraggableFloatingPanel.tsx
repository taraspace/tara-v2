import { editorStorage } from "@/editor/projects/temporaryProject";
import type React from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface PanelPosition {
  left: number;
  top: number;
}

export interface DraggableFloatingPanelProps {
  /** Stable id used for the localStorage persistence key. */
  id: string;
  /** Optional trigger to anchor the initial position near. */
  anchorRef?: React.RefObject<HTMLElement | null>;
  defaultWidth: number;
  defaultHeight: number;
  title: React.ReactNode;
  /** Optional right-aligned header content (e.g. a units hint). */
  meta?: React.ReactNode;
  bodyClassName?: string;
  timelineOverlay?: boolean;
  /**
   * Render the (position:fixed) panel through a portal into the `.pg-editor-shell`
   * root instead of inline. Needed when the trigger lives inside a CSS-transformed
   * ancestor (e.g. a ReactFlow node), where `position:fixed` would otherwise be
   * resolved against the transform and mis-place/scale the panel. Defaults to
   * off so existing inline callers are unaffected.
   */
  portalToShell?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const VIEWPORT_MARGIN = 8;

function storageKeyFor(id: string): string {
  return `vfx-editor.floating-panel.${id}.position.v1`;
}

function clampToViewport(
  position: PanelPosition,
  width: number,
  height: number,
): PanelPosition {
  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    window.innerWidth - width - VIEWPORT_MARGIN,
  );
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    window.innerHeight - height - VIEWPORT_MARGIN,
  );
  return {
    left: Math.min(Math.max(VIEWPORT_MARGIN, position.left), maxLeft),
    top: Math.min(Math.max(VIEWPORT_MARGIN, position.top), maxTop),
  };
}

function readStoredPosition(id: string): PanelPosition | null {
  if (typeof window === "undefined" || !editorStorage()) return null;
  try {
    const raw = editorStorage().getItem(storageKeyFor(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelPosition>;
    if (
      typeof parsed.left === "number" &&
      Number.isFinite(parsed.left) &&
      typeof parsed.top === "number" &&
      Number.isFinite(parsed.top)
    ) {
      return { left: parsed.left, top: parsed.top };
    }
  } catch {
    // Ignore malformed/unavailable storage.
  }
  return null;
}

function writeStoredPosition(id: string, position: PanelPosition): void {
  if (typeof window === "undefined" || !editorStorage()) return;
  try {
    editorStorage().setItem(storageKeyFor(id), JSON.stringify(position));
  } catch {
    // Best-effort persistence.
  }
}

/** Initial placement: stored position wins, else near the anchor, else default. */
function initialPosition(
  id: string,
  anchorRef: React.RefObject<HTMLElement | null> | undefined,
  width: number,
  height: number,
): PanelPosition {
  if (typeof window === "undefined") return { left: 12, top: 12 };
  const stored = readStoredPosition(id);
  if (stored) return clampToViewport(stored, width, height);
  const anchor = anchorRef?.current?.getBoundingClientRect();
  if (anchor) {
    // Prefer opening to the left of the trigger (inline editor fields sit on the
    // right edge of the inspector); flip right if there is no room.
    let left = anchor.left - width - 12;
    if (left < VIEWPORT_MARGIN) left = anchor.right + 12;
    return clampToViewport({ left, top: anchor.top - 16 }, width, height);
  }
  return clampToViewport(
    {
      left: (window.innerWidth - width) / 2,
      top: (window.innerHeight - height) / 2,
    },
    width,
    height,
  );
}

interface DragState {
  pointerId: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Generic fixed-position panel draggable by its header. Initial position can be
 * anchored to a trigger; once the user drags, the dragged position sticks (and
 * is persisted in localStorage), only being re-clamped to stay inside the
 * viewport on resize. Escape and the close button both call `onClose`. Reusable
 * for the curve editor, gradient editor, or any future graph panel.
 */
export function DraggableFloatingPanel({
  id,
  anchorRef,
  defaultWidth,
  defaultHeight,
  title,
  meta,
  bodyClassName,
  timelineOverlay,
  portalToShell = false,
  onClose,
  children,
}: DraggableFloatingPanelProps): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [position, setPosition] = useState<PanelPosition>(() =>
    initialPosition(id, anchorRef, defaultWidth, defaultHeight),
  );
  const [dragging, setDragging] = useState(false);

  const measuredSize = useCallback((): { width: number; height: number } => {
    const rect = panelRef.current?.getBoundingClientRect();
    return {
      width: rect?.width || defaultWidth,
      height: rect?.height || defaultHeight,
    };
  }, [defaultWidth, defaultHeight]);

  // Re-clamp inside the viewport on resize (but do not re-anchor).
  useLayoutEffect(() => {
    const onResize = (): void => {
      const { width, height } = measuredSize();
      setPosition((current) => clampToViewport(current, width, height));
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measuredSize]);

  // Escape closes the panel, unless an input inside is being edited (so a typed
  // value can be cancelled at its own layer first). Fields with their own draft
  // state also stopPropagation their Escape to cancel without bubbling here.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        target &&
        panelRef.current?.contains(target) &&
        (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA")
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Drag loop: header pointer-down captures, then move repositions until release.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const { width, height } = measuredSize();
      setPosition(
        clampToViewport(
          {
            left: event.clientX - drag.offsetX,
            top: event.clientY - drag.offsetY,
          },
          width,
          height,
        ),
      );
    };
    const onUp = (event: PointerEvent): void => {
      const drag = dragRef.current;
      if (drag && drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setDragging(false);
      setPosition((current) => {
        writeStoredPosition(id, current);
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, id, measuredSize]);

  const onHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return;
      // Don't start a drag when the pointer lands on an interactive control
      // inside the header (buttons, inputs, the close button, etc.).
      const target = event.target as Element | null;
      if (
        target?.closest("button, input, select, textarea, a, [role='button']")
      ) {
        return;
      }
      const rect = panelRef.current?.getBoundingClientRect();
      if (!rect) return;
      event.preventDefault();
      dragRef.current = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      };
      setDragging(true);
    },
    [],
  );

  const panel = (
    <div
      ref={panelRef}
      className={cn("pg-floating-panel", dragging && "dragging")}
      style={{ left: position.left, top: position.top }}
      data-timeline-overlay={timelineOverlay ? "true" : undefined}
    >
      <div
        className="pg-floating-panel-head"
        onPointerDown={onHeaderPointerDown}
      >
        <span className="pg-floating-panel-title">{title}</span>
        <span className="pg-floating-panel-hr" />
        {meta ? <span className="pg-floating-panel-meta">{meta}</span> : null}
        <button
          className="pg-floating-panel-close"
          type="button"
          title="Close"
          onClick={onClose}
        >
          <X className="size-3" />
        </button>
      </div>
      <div className={cn("pg-floating-panel-body", bodyClassName)}>
        {children}
      </div>
    </div>
  );

  if (portalToShell) {
    const target =
      anchorRef?.current?.closest(".pg-editor-shell") ?? document.body;
    return createPortal(panel, target) as React.JSX.Element;
  }
  return panel;
}
