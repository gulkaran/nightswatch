import { NightswatchLogo, NightswatchWordmark } from "@/components/brand/NightswatchLogo";
import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react";
import { SidebarTooltip } from "./SidebarNav";

export function SidebarHeader({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const toggle = (
    <SidebarTooltip
      label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      side={collapsed ? "right" : "top"}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Toggle sidebar"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="shrink-0"
      >
        <PanelLeft aria-hidden="true" />
      </Button>
    </SidebarTooltip>
  );

  if (collapsed) {
    return (
      <div className="flex flex-col items-center">
        <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-center">
          {toggle}
        </div>
        <SidebarTooltip label="Mission Control">
          <Link
            to="/"
            aria-label="nightswatch Mission Control"
            className="flex h-7 w-7 items-center justify-center rounded-md text-sidebar-foreground hover:bg-sidebar-row-hover"
          >
            <NightswatchLogo />
          </Link>
        </SidebarTooltip>
      </div>
    );
  }

  return (
    <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 px-2">
      {toggle}
      <Link
        to="/"
        aria-label="nightswatch"
        className="flex min-w-0 items-center rounded-md px-1.5 py-1 text-sidebar-foreground hover:bg-sidebar-row-hover"
      >
        <NightswatchWordmark />
      </Link>
      {/* TODO: Wire back/forward to router history once in-app navigation history is tracked. */}
      <div className="flex shrink-0 items-center">
        <Button variant="ghost" size="icon-sm" aria-label="Go back">
          <ArrowLeft aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Go forward">
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
