import { cn } from "@/lib/cn";
import { ChevronRight } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useId, useState } from "react";

/**
 * Collapsible sidebar group with a quiet label row (label, count, chevron) in the
 * style of a settled list. Owns only expand/collapse; rows come in as children.
 */
export function SidebarGroup({
  label,
  ariaLabel,
  count,
  defaultOpen = true,
  children,
  className,
}: {
  label: string;
  ariaLabel: string;
  count: number;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  return (
    <section aria-label={ariaLabel} className={cn("flex flex-col gap-0.5", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[13px] text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <span className="truncate">{label}</span>
        <span className="ml-auto tabular-nums text-xs">{count}</span>
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-transform duration-100 ease-out",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>
      <div id={contentId} hidden={!open}>
        <SidebarList>{children}</SidebarList>
      </div>
    </section>
  );
}

export function SidebarList({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-0.5", className)} {...props} />;
}
