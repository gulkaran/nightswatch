import { NightswatchLogo, NightswatchWordmark } from "@/components/brand/NightswatchLogo";
import { Button } from "@/components/ui/button";
import { insetTitleBar } from "@/lib/desktop";
import { useNavigationHistory } from "@/lib/use-navigation-history";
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
  const { canGoBack, canGoForward, goBack, goForward } = useNavigationHistory();

  const toggle = (
    <SidebarTooltip
      label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      side={collapsed && !insetTitleBar ? "right" : "bottom"}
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

  if (collapsed && insetTitleBar) {
    // In the macOS app the toggle stays in the title row, right after the traffic lights,
    // and the rail below keeps only its icons.
    return (
      <div className="h-[var(--workspace-topbar-height)] shrink-0">
        <div className="fixed top-0 left-[var(--titlebar-traffic-lights-width)] z-30 flex h-[var(--workspace-topbar-height)] items-center">
          {toggle}
        </div>
      </div>
    );
  }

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
    <div className="titlebar-inset flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 px-2">
      {toggle}
      <Link
        to="/"
        aria-label="nightswatch"
        className="flex min-w-0 items-center rounded-md px-1.5 py-1 text-sidebar-foreground hover:bg-sidebar-row-hover"
      >
        <NightswatchWordmark />
      </Link>
      <div className="flex shrink-0 items-center">
        <SidebarTooltip label="Back" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Go back"
            disabled={!canGoBack}
            onClick={goBack}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
        </SidebarTooltip>
        <SidebarTooltip label="Forward" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Go forward"
            disabled={!canGoForward}
            onClick={goForward}
          >
            <ArrowRight aria-hidden="true" />
          </Button>
        </SidebarTooltip>
      </div>
    </div>
  );
}
