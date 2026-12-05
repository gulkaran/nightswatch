import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type SseConnectionStatus,
  fetchMissionControl,
  queryKeys,
  useNightswatchEvents,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type { ApplicationSummary, NeedsInputReason } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";

function formatReasonLabel(reason: NeedsInputReason | null): string | null {
  if (reason === null) {
    return null;
  }
  switch (reason) {
    case "approval_required":
      return "Approve";
    case "blocker_captcha":
      return "CAPTCHA";
    case "blocker_auth":
      return "Auth";
    case "blocker_missing_info":
      return "Info needed";
    case "blocker_submission_error":
      return "Submit error";
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function matchesSearch(app: ApplicationSummary, query: string): boolean {
  if (query.length === 0) {
    return true;
  }
  const haystack = `${app.company} ${app.title} ${app.ats}`.toLowerCase();
  return haystack.includes(query);
}

function SseStatusBadge({ status }: { status: SseConnectionStatus }) {
  switch (status) {
    case "connected":
      return (
        <Badge variant="matched" className="gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Live
        </Badge>
      );
    case "connecting":
      return (
        <Badge variant="stretch" className="gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Connecting
        </Badge>
      );
    case "disconnected":
      return (
        <Badge variant="missing" className="gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Offline
        </Badge>
      );
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function SidebarApplicationItem({
  application,
  active,
}: {
  application: ApplicationSummary;
  active: boolean;
}) {
  const reasonLabel = formatReasonLabel(application.needsInputReason);
  return (
    <Link
      to="/apps/$id"
      params={{ id: application.id }}
      className={cn(
        "group flex flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-sidebar-foreground">
          {application.company}
        </span>
        {reasonLabel ? (
          <Badge variant="stretch" className="shrink-0 px-1.5 py-0 text-3xs">
            {reasonLabel}
          </Badge>
        ) : null}
      </div>
      <span className="truncate text-xs text-secondary-label">{application.title}</span>
    </Link>
  );
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const sseStatus = useNightswatchEvents();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });

  const normalizedQuery = searchTerm.trim().toLowerCase();

  const filteredNeedsInput = useMemo(
    () =>
      (missionQuery.data?.needsInput ?? []).filter((app) => matchesSearch(app, normalizedQuery)),
    [missionQuery.data?.needsInput, normalizedQuery],
  );

  const filteredWorking = useMemo(
    () => (missionQuery.data?.working ?? []).filter((app) => matchesSearch(app, normalizedQuery)),
    [missionQuery.data?.working, normalizedQuery],
  );

  const filteredSubmitted = useMemo(
    () => (missionQuery.data?.submitted ?? []).filter((app) => matchesSearch(app, normalizedQuery)),
    [missionQuery.data?.submitted, normalizedQuery],
  );

  const activeAppId = useMemo(() => {
    const match = /^\/apps\/([^/]+)/.exec(pathname);
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  }, [pathname]);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside
        data-app-sidebar=""
        className={cn(
          "sticky top-0 flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-150",
          collapsed ? "w-14" : "w-72",
        )}
      >
        <div className="flex h-12 items-center justify-between gap-2 border-b border-sidebar-border px-3">
          {!collapsed ? (
            <Link
              to="/"
              className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight text-sidebar-foreground"
            >
              <Radar className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Nightswatch</span>
            </Link>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle sidebar"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
            className="shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>

        {collapsed ? (
          <div className="flex flex-1 flex-col items-center justify-between py-3">
            <Link
              to="/"
              aria-label="Nightswatch Mission Control"
              className="flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <Radar className="h-4 w-4" aria-hidden="true" />
            </Link>
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                sseStatus === "connected"
                  ? "bg-success"
                  : sseStatus === "connecting"
                    ? "bg-warning"
                    : "bg-error",
              )}
              title={`Stream: ${sseStatus}`}
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-sidebar-border p-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-icon-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search applications..."
                  aria-label="Search applications"
                  className="h-8 w-full rounded-md border border-border bg-sidebar-control-surface pr-2.5 pl-8 text-[13px] text-sidebar-foreground placeholder:text-placeholder focus:border-input focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            </div>

            <div className="flex flex-1 flex-col overflow-y-auto px-2.5 py-3">
              <section aria-label="Needs your input" className="space-y-1.5">
                <div className="flex items-center justify-between px-2">
                  <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-wider text-secondary-label uppercase">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Needs Your Input
                  </span>
                  <span className="tabular-nums text-2xs font-medium text-sidebar-muted-foreground">
                    {filteredNeedsInput.length}
                  </span>
                </div>
                {filteredNeedsInput.length === 0 ? (
                  <p className="px-2 py-1.5 text-xs text-secondary-label">
                    {normalizedQuery.length > 0 ? "No matching items" : "All clear"}
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {filteredNeedsInput.map((app) => (
                      <SidebarApplicationItem
                        key={app.id}
                        application={app}
                        active={activeAppId === app.id}
                      />
                    ))}
                  </div>
                )}
              </section>

              <div className="mt-auto space-y-4 border-t border-sidebar-border pt-4">
                <section aria-label="Working applications" className="space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-wider text-secondary-label uppercase">
                      <Loader2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Working
                    </span>
                    <span className="tabular-nums text-2xs font-medium text-sidebar-muted-foreground">
                      {filteredWorking.length}
                    </span>
                  </div>
                  {filteredWorking.length === 0 ? (
                    <p className="px-2 py-1 text-xs text-secondary-label">No active runs</p>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredWorking.map((app) => (
                        <SidebarApplicationItem
                          key={app.id}
                          application={app}
                          active={activeAppId === app.id}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <section aria-label="Submitted applications" className="space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <span className="flex items-center gap-1.5 text-2xs font-semibold tracking-wider text-secondary-label uppercase">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Submitted
                    </span>
                    <span className="tabular-nums text-2xs font-medium text-sidebar-muted-foreground">
                      {filteredSubmitted.length}
                    </span>
                  </div>
                  {filteredSubmitted.length === 0 ? (
                    <p className="px-2 py-1 text-xs text-secondary-label">None submitted yet</p>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredSubmitted.slice(0, 8).map((app) => (
                        <SidebarApplicationItem
                          key={app.id}
                          application={app}
                          active={activeAppId === app.id}
                        />
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-sidebar-border px-3 py-2.5">
              <span className="text-2xs text-secondary-label">
                {missionQuery.data?.daemonState === "paused" ? "Daemon paused" : "Daemon stream"}
              </span>
              <SseStatusBadge status={sseStatus} />
            </div>
          </div>
        )}
      </aside>

      <main className="min-w-0 flex-1 overflow-x-hidden">
        <Outlet />
      </main>
    </div>
  );
}
