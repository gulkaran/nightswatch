import { cn } from "@/lib/cn";
import { insetTitleBar } from "@/lib/desktop";
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useState } from "react";

// The macOS app's header also holds the traffic lights, so the sidebar starts wider there.
const TRAFFIC_LIGHTS_ALLOWANCE = insetTitleBar ? 64 : 0;
export const SIDEBAR_MIN_WIDTH = 232 + TRAFFIC_LIGHTS_ALLOWANCE;
export const SIDEBAR_MAX_WIDTH = 440 + TRAFFIC_LIGHTS_ALLOWANCE;
export const SIDEBAR_DEFAULT_WIDTH = 288 + TRAFFIC_LIGHTS_ALLOWANCE;
const STORAGE_KEY = "nightswatch.sidebar.width";
const KEYBOARD_STEP = 16;

function clampWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

function readStoredWidth(): number {
  if (typeof window === "undefined") {
    return SIDEBAR_DEFAULT_WIDTH;
  }
  const stored = Number(window.localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(stored) && stored > 0 ? clampWidth(stored) : SIDEBAR_DEFAULT_WIDTH;
}

/** Persisted sidebar width with clamping. */
export function useSidebarWidth() {
  const [width, setWidthState] = useState(readStoredWidth);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, String(width));
  }, [width]);

  const setWidth = useCallback((next: number) => setWidthState(clampWidth(next)), []);
  return [width, setWidth] as const;
}

/**
 * Invisible drag strip on the sidebar's right edge. Renders a subtle 1px rail that
 * highlights on hover, focus, and while dragging. Double-click resets the width.
 */
export function SidebarResizeHandle({
  width,
  onWidthChange,
  onDraggingChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
  onDraggingChange: (dragging: boolean) => void;
}) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = width;
    const root = document.documentElement;
    const previousCursor = root.style.cursor;
    const previousUserSelect = root.style.userSelect;
    root.style.cursor = "col-resize";
    root.style.userSelect = "none";
    setDragging(true);
    onDraggingChange(true);

    const handleMove = (moveEvent: globalThis.PointerEvent) => {
      onWidthChange(startWidth + moveEvent.clientX - startX);
    };
    const handleUp = () => {
      root.style.cursor = previousCursor;
      root.style.userSelect = previousUserSelect;
      setDragging(false);
      onDraggingChange(false);
      target.removeEventListener("pointermove", handleMove);
      target.removeEventListener("pointerup", handleUp);
      target.removeEventListener("pointercancel", handleUp);
    };
    target.addEventListener("pointermove", handleMove);
    target.addEventListener("pointerup", handleUp);
    target.addEventListener("pointercancel", handleUp);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(width - KEYBOARD_STEP);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(width + KEYBOARD_STEP);
    } else if (event.key === "Home") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MIN_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MAX_WIDTH);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter has no native element; <hr> cannot take pointer or keyboard resizing.
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      tabIndex={0}
      data-dragging={dragging ? "" : undefined}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      onDoubleClick={() => onWidthChange(SIDEBAR_DEFAULT_WIDTH)}
      className="titlebar-below group absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize touch-none focus-visible:outline-none"
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-sidebar-border transition-[background-color,width] duration-100 ease-out",
          "group-hover:w-0.5 group-hover:bg-foreground/25 group-focus-visible:w-0.5 group-focus-visible:bg-ring",
          dragging && "w-0.5 bg-foreground/40 group-hover:bg-foreground/40",
        )}
      />
    </div>
  );
}
