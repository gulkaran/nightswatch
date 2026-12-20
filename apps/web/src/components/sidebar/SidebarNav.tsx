import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useState } from "react";

const ROW_CLASS =
  "flex h-8 min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] outline-none transition-colors duration-100 ease-out focus-visible:ring-2 focus-visible:ring-ring";

const ROW_STATE_CLASS = {
  active: "bg-sidebar-row-active font-medium text-sidebar-foreground shadow-xs",
  idle: "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
} as const;

/**
 * A compact label beside a sidebar control, for icon-only controls whose name is otherwise
 * hidden. Needs the TooltipProvider that AppSidebar renders.
 */
export function SidebarTooltip({
  label,
  side = "right",
  enabled = true,
  children,
}: {
  label: ReactNode;
  side?: "right" | "top" | "bottom";
  enabled?: boolean;
  children: ReactElement;
}) {
  if (!enabled) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        sideOffset={8}
        className="rounded-md px-2 py-1 font-medium shadow-md motion-safe:animate-[tooltip-in_100ms_ease-out]"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/** Top-level sidebar link: icon, label, and an optional trailing count. */
export function SidebarNavItem({
  to,
  icon: Icon,
  label,
  active,
  collapsed,
  trailing,
}: {
  to: LinkProps["to"];
  icon: LucideIcon;
  label: string;
  active: boolean;
  collapsed: boolean;
  trailing?: ReactNode;
}) {
  return (
    <SidebarTooltip label={label} enabled={collapsed}>
      <Link
        to={to}
        aria-current={active ? "page" : undefined}
        aria-label={collapsed ? label : undefined}
        className={cn(
          ROW_CLASS,
          collapsed && "size-9 justify-center px-0",
          active ? ROW_STATE_CLASS.active : ROW_STATE_CLASS.idle,
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {collapsed ? null : (
          <>
            <span className="truncate">{label}</span>
            {trailing ? (
              <span className="ml-auto flex shrink-0 items-center">{trailing}</span>
            ) : null}
          </>
        )}
      </Link>
    </SidebarTooltip>
  );
}

/** Quiet trailing count for a nav row. */
export function SidebarNavCount({
  value,
  tone = "muted",
}: { value: number; tone?: "muted" | "attention" }) {
  return (
    <span
      className={cn(
        "min-w-5 rounded-md px-1.5 text-center text-2xs font-medium leading-5 tabular-nums",
        tone === "attention"
          ? "bg-warning-surface text-warning-foreground"
          : "text-sidebar-muted-foreground",
      )}
    >
      {value}
    </span>
  );
}

/**
 * Collapsible section header with its pages hanging off a guide line. When the sidebar is
 * collapsed it becomes one icon that opens the section's first page.
 */
export function SidebarNavGroup({
  label,
  icon: Icon,
  collapsed,
  active,
  firstPage,
  trailing,
  children,
}: {
  label: string;
  icon: LucideIcon;
  collapsed: boolean;
  active: boolean;
  firstPage: LinkProps["to"];
  /** Shown before the chevron, such as a count. */
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const contentId = useId();

  if (collapsed) {
    return <SidebarNavItem to={firstPage} icon={Icon} label={label} active={active} collapsed />;
  }

  return (
    <section aria-label={label} className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          ROW_CLASS,
          "w-full cursor-pointer font-medium",
          active ? "text-sidebar-foreground" : ROW_STATE_CLASS.idle,
          "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
        {trailing ? <span className="ml-auto flex shrink-0 items-center">{trailing}</span> : null}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            !trailing && "ml-auto",
            "size-3.5 shrink-0 motion-safe:transition-transform motion-safe:duration-100",
            !open && "-rotate-90",
          )}
        />
      </button>
      <div id={contentId} hidden={!open}>
        <ul className="relative mt-0.5 ml-[1.0625rem] flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
          {children}
        </ul>
      </div>
    </section>
  );
}

/** A page under a {@link SidebarNavGroup}. */
export function SidebarNavSubItem({
  to,
  params,
  label,
  title,
  active,
  leading,
  trailing,
}: {
  to: LinkProps["to"];
  params?: LinkProps["params"];
  label: string;
  title?: string;
  active: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li className="min-w-0">
      <Link
        to={to}
        params={params}
        title={title}
        aria-current={active ? "page" : undefined}
        className={cn(ROW_CLASS, "h-7.5", active ? ROW_STATE_CLASS.active : ROW_STATE_CLASS.idle)}
      >
        {leading}
        <span className="truncate">{label}</span>
        {trailing ? <span className="ml-auto flex shrink-0 items-center">{trailing}</span> : null}
      </Link>
    </li>
  );
}
