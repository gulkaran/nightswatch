import { fetchMissionControl, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { attentionSnapshot } from "@/lib/desktop";
import type { ApplicationSummary } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ApplicationCardRow, ApplicationCompactRow } from "./ApplicationRow";
import { SidebarDock } from "./SidebarDock";
import { SidebarGroup, SidebarList } from "./SidebarGroup";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarResizeHandle, useSidebarWidth } from "./SidebarResizeHandle";
import {
  EMPTY_SIDEBAR_FILTERS,
  type SidebarFilterState,
  SidebarSearch,
  type SidebarStatusFacet,
  countActiveSidebarFilters,
} from "./SidebarSearch";

const COLLAPSED_WIDTH = 56;

export function matchesSidebarCriteria(
  app: Pick<ApplicationSummary, "company" | "title" | "source">,
  query: string,
  filters: SidebarFilterState,
  bucketStatus: SidebarStatusFacet,
): boolean {
  if (filters.statuses.length > 0 && !filters.statuses.includes(bucketStatus)) {
    return false;
  }
  if (filters.source.length > 0 && !filters.source.includes(app.source)) {
    return false;
  }
  if (filters.companies.length > 0 && !filters.companies.includes(app.company)) {
    return false;
  }
  if (query.length > 0) {
    const haystack = `${app.company} ${app.title} ${app.source}`.toLowerCase();
    return haystack.includes(query);
  }
  return true;
}

export function AppSidebar({
  onOpenSettings,
}: {
  onOpenSettings?: () => void;
} = {}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const gmailActive = pathname === "/gmail";
  const usageActive = pathname === "/usage";
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (!usageActive && !gmailActive) return;
    const narrow = window.matchMedia("(max-width: 640px)");
    const collapseIfNarrow = () => {
      if (narrow.matches) setCollapsed(true);
    };
    collapseIfNarrow();
    narrow.addEventListener("change", collapseIfNarrow);
    return () => narrow.removeEventListener("change", collapseIfNarrow);
  }, [usageActive, gmailActive]);
  const [resizing, setResizing] = useState(false);
  const [width, setWidth] = useSidebarWidth();
  const [searchTerm, setSearchTerm] = useState("");
  const [filters, setFilters] = useState<SidebarFilterState>(EMPTY_SIDEBAR_FILTERS);

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });

  const allNeedsInput = missionQuery.data?.needsInput;
  useEffect(() => {
    if (allNeedsInput) window.nightswatchDesktop?.setAttention(attentionSnapshot(allNeedsInput));
  }, [allNeedsInput]);

  const availableCompanies = useMemo(() => {
    const data = missionQuery.data;
    if (!data) {
      return [];
    }
    const set = new Set<string>();
    for (const app of [...data.needsInput, ...data.working, ...data.submitted]) {
      set.add(app.company);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [missionQuery.data]);

  const normalizedQuery = searchTerm.trim().toLowerCase();
  const hasActiveFilter = normalizedQuery.length > 0 || countActiveSidebarFilters(filters) > 0;

  const { needsInput, working, submitted } = useMemo(() => {
    const data = missionQuery.data;
    return {
      needsInput: (data?.needsInput ?? []).filter((app) =>
        matchesSidebarCriteria(app, normalizedQuery, filters, "needs_input"),
      ),
      working: (data?.working ?? []).filter((app) =>
        matchesSidebarCriteria(app, normalizedQuery, filters, "working"),
      ),
      submitted: (data?.submitted ?? []).filter((app) =>
        matchesSidebarCriteria(app, normalizedQuery, filters, "submitted"),
      ),
    };
  }, [missionQuery.data, normalizedQuery, filters]);

  const activeAppId = useMemo(() => {
    const match = /^\/apps\/([^/]+)/.exec(pathname);
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  }, [pathname]);

  return (
    <aside
      data-app-sidebar=""
      style={{ width: collapsed ? COLLAPSED_WIDTH : width }}
      className={cn(
        "sticky top-0 flex h-screen shrink-0 flex-col bg-sidebar text-sidebar-foreground",
        !resizing && "transition-[width] duration-100 ease-out",
        collapsed && "border-r border-sidebar-border",
      )}
    >
      <SidebarHeader collapsed={collapsed} onToggle={() => setCollapsed((prev) => !prev)} />

      {collapsed ? (
        <div className="flex-1" />
      ) : (
        <>
          <div className="pt-1 pb-2">
            <SidebarSearch
              value={searchTerm}
              onChange={setSearchTerm}
              filters={filters}
              onFiltersChange={setFilters}
              availableCompanies={availableCompanies}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2">
            <section aria-label="Needs your input">
              {needsInput.length > 0 ? (
                <SidebarList>
                  {needsInput.map((app) => (
                    <ApplicationCardRow
                      key={app.id}
                      application={app}
                      active={activeAppId === app.id}
                    />
                  ))}
                </SidebarList>
              ) : hasActiveFilter ? (
                <p className="px-2.5 py-1.5 text-xs text-sidebar-muted-foreground">
                  No matching applications
                </p>
              ) : null}
            </section>

            <div className="mt-auto flex flex-col gap-1">
              <SidebarGroup label="Working" ariaLabel="Working applications" count={working.length}>
                {working.map((app) => (
                  <ApplicationCardRow
                    key={app.id}
                    application={app}
                    active={activeAppId === app.id}
                  />
                ))}
              </SidebarGroup>
              <SidebarGroup
                label="Submitted"
                ariaLabel="Submitted applications"
                count={submitted.length}
                defaultOpen={false}
              >
                {submitted.map((app) => (
                  <ApplicationCompactRow
                    key={app.id}
                    application={app}
                    active={activeAppId === app.id}
                  />
                ))}
              </SidebarGroup>
            </div>
          </div>
        </>
      )}

      <SidebarDock
        collapsed={collapsed}
        onOpenSettings={onOpenSettings}
        gmailActive={gmailActive}
        onOpenGmail={() => void navigate({ to: "/gmail" })}
        usageActive={usageActive}
        onOpenUsage={() => void navigate({ to: "/usage" })}
      />

      {collapsed ? null : (
        <SidebarResizeHandle
          width={width}
          onWidthChange={setWidth}
          onDraggingChange={setResizing}
        />
      )}
    </aside>
  );
}
