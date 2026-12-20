import { SETTINGS_PAGE_GROUPS } from "@/components/settings/settingsPages";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fetchMissionControl, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { attentionSnapshot } from "@/lib/desktop";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { LayoutGrid, Mail, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { SidebarDock } from "./SidebarDock";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarNavCount, SidebarNavGroup, SidebarNavItem, SidebarNavSubItem } from "./SidebarNav";
import { SidebarResizeHandle, useSidebarWidth } from "./SidebarResizeHandle";
import { NeedsActionGroup, PlanHeadroomCard } from "./SidebarWidgets";

const COLLAPSED_WIDTH = 56;

export function AppSidebar({ onOpenSettings }: { onOpenSettings: () => void }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (pathname === "/" || pathname.startsWith("/apps/")) return;
    const narrow = window.matchMedia("(max-width: 640px)");
    const collapseIfNarrow = () => {
      if (narrow.matches) setCollapsed(true);
    };
    collapseIfNarrow();
    narrow.addEventListener("change", collapseIfNarrow);
    return () => narrow.removeEventListener("change", collapseIfNarrow);
  }, [pathname]);
  // Lets page headers clear the sidebar toggle, which sits in the title row when collapsed.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.sidebar = collapsed ? "collapsed" : "expanded";
    return () => {
      delete root.dataset.sidebar;
    };
  }, [collapsed]);
  const [resizing, setResizing] = useState(false);
  const [width, setWidth] = useSidebarWidth();

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });

  const needsInput = missionQuery.data?.needsInput;
  useEffect(() => {
    if (needsInput) window.nightswatchDesktop?.setAttention(attentionSnapshot(needsInput));
  }, [needsInput]);

  const needsInputCount = needsInput?.length ?? 0;
  const submittedCount = missionQuery.data?.submitted.length ?? 0;

  return (
    <TooltipProvider delayDuration={100} skipDelayDuration={300}>
      <aside
        data-app-sidebar=""
        style={{ width: collapsed ? COLLAPSED_WIDTH : width }}
        className={cn(
          // z-30 keeps the collapsed toggle, which sits over the page in the macOS title row,
          // above page headers.
          "sticky top-0 z-30 flex h-screen shrink-0 flex-col bg-sidebar text-sidebar-foreground",
          !resizing && "transition-[width] duration-100 ease-out",
        )}
      >
        {collapsed ? (
          <span
            aria-hidden="true"
            className="titlebar-below pointer-events-none absolute inset-y-0 right-0 w-px bg-sidebar-border"
          />
        ) : null}
        <SidebarHeader collapsed={collapsed} onToggle={() => setCollapsed((prev) => !prev)} />

        <nav
          aria-label="Primary"
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pt-1 pb-2",
            collapsed ? "items-center px-0" : "px-2",
          )}
        >
          <div className={cn("flex flex-col gap-0.5", collapsed && "items-center")}>
            <SidebarNavItem
              to="/"
              icon={LayoutGrid}
              label="Mission Control"
              active={pathname === "/"}
              collapsed={collapsed}
              trailing={
                collapsed && needsInputCount > 0 ? (
                  <SidebarNavCount value={needsInputCount} tone="attention" />
                ) : undefined
              }
            />
            {collapsed ? null : (
              <NeedsActionGroup
                applications={needsInput ?? []}
                activeId={pathname.startsWith("/apps/") ? (pathname.split("/")[2] ?? null) : null}
              />
            )}
            <SidebarNavItem
              to="/submitted"
              icon={Send}
              label="Submitted"
              active={pathname === "/submitted"}
              collapsed={collapsed}
              trailing={submittedCount > 0 ? <SidebarNavCount value={submittedCount} /> : undefined}
            />
            <SidebarNavItem
              to="/gmail"
              icon={Mail}
              label="Gmail"
              active={pathname === "/gmail"}
              collapsed={collapsed}
            />
          </div>

          <div className={cn("flex flex-col gap-1", collapsed && "items-center gap-0.5")}>
            {SETTINGS_PAGE_GROUPS.map((group) => (
              <SidebarNavGroup
                key={group.id}
                label={group.label}
                icon={group.icon}
                collapsed={collapsed}
                active={group.pages.some((page) => page.to === pathname)}
                firstPage={group.pages[0]?.to ?? "/"}
              >
                {group.pages.map((page) => (
                  <SidebarNavSubItem
                    key={page.id}
                    to={page.to}
                    label={page.label}
                    active={page.to === pathname}
                  />
                ))}
              </SidebarNavGroup>
            ))}
          </div>

          {collapsed ? null : (
            <div className="mt-auto pt-4">
              <PlanHeadroomCard />
            </div>
          )}
        </nav>

        <SidebarDock collapsed={collapsed} onOpenSettings={onOpenSettings} />

        {collapsed ? null : (
          <SidebarResizeHandle
            width={width}
            onWidthChange={setWidth}
            onDraggingChange={setResizing}
          />
        )}
      </aside>
    </TooltipProvider>
  );
}
