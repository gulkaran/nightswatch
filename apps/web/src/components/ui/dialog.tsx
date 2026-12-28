import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { type ReactNode, useEffect } from "react";

/** Modal over a dimmed page. Escape, the backdrop, and the close button all call `onClose`. */
export function Dialog({
  label,
  title,
  subtitle,
  actions,
  size = "md",
  onClose,
  children,
}: {
  label: string;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  size?: "md" | "lg" | "full";
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 dark:bg-black/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <dialog
        open
        aria-modal="true"
        aria-label={label}
        className={cn(
          "dialog-glass static m-0 flex max-h-[90vh] max-w-none flex-col overflow-hidden rounded-2xl border border-border p-0 text-foreground",
          size === "md" && "w-[min(560px,94vw)]",
          size === "lg" && "w-[min(900px,94vw)]",
          size === "full" && "h-[92vh] w-[min(1440px,96vw)]",
        )}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-tight">{title}</h2>
            {subtitle ? (
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {actions}
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
              <X aria-hidden="true" />
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </dialog>
    </div>
  );
}
