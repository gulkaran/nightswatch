import { cn } from "@/lib/cn";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type Ref,
  cloneElement,
  useEffect,
  useRef,
  useState,
} from "react";

/** A small panel under its trigger. Escape, a press outside, and tabbing out all close it. */
export function PrepPopover({
  label,
  trigger,
  align = "start",
  children,
}: {
  label: string;
  trigger: ReactElement<ComponentProps<"button">>;
  align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      const container = containerRef.current;
      if (!(event.target instanceof Node) || container?.contains(event.target)) return;
      // Unmounting a focused field fires no blur, and a field may save its text on blur.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && container?.contains(focused)) focused.blur();
      setOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div
      ref={containerRef}
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      {cloneElement(trigger, {
        ref: triggerRef as Ref<HTMLButtonElement>,
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        onClick: () => setOpen(!open),
      })}
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: a dialog element would need its browser styles undone.
        <div
          role="dialog"
          aria-label={label}
          className={cn(
            "absolute top-full z-30 mt-1 w-max max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover text-popover-foreground shadow-md",
            align === "start" ? "left-0" : "right-0",
          )}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
