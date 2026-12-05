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
        "group flex flex-col gap-0.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-left transition-colors",
        active
          ? "bg-[var(--surface-hover)] text-[var(--fg)]"
          : "text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-[var(--fg)]">
          {application.company}
        </span>
        {reasonLabel ? (
          <Badge variant="stretch" className="shrink-0 px-1.5 py-0 text-[10px]">
            {reasonLabel}
          </Badge>
        ) : null}
      </div>
      <span className="truncate text-[12px] text-[var(--fg-subtle)]">{application.title}</span>
    </Link>
  );
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const sseStatus = useNightswatchEvents();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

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
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <aside
        className={cn(
          "sticky top-0 flex h-screen shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-[width] duration-150",
          collapsed ? "w-14" : "w-72",
        )}
      >
        <div className="flex h-12 items-center justify-between gap-2 border-b border-[var(--border)] px-3">
          {!collapsed ? (
            <Link
              to="/"
              className="flex min-w-0 items-center gap-2 text-[14px] font-semibold tracking-tight text-[var(--fg)]"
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
              className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
            >
              <Radar className="h-4 w-4" aria-hidden="true" />
            </Link>
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                sseStatus === "connected"
                  ? "bg-emerald-500"
                  : sseStatus === "connecting"
                    ? "bg-amber-500"
                    : "bg-red-500",
              )}
              title={`Stream: ${sseStatus}`}
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-[var(--border)] p-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--fg-subtle)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search applications..."
                  aria-label="Search applications"
                  className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] pr-2.5 pl-8 text-[13px] text-[var(--fg)] placeholder:text-[var(--fg-subtle)] focus:border-[var(--border-strong)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
                />
              </div>
            </div>

            <div className="flex flex-1 flex-col overflow-y-auto px-2.5 py-3">
              <section aria-label="Needs your input" className="space-y-1.5">
                <div className="flex items-center justify-between px-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-subtle)] uppercase">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Needs Your Input
                  </span>
                  <span className="tabular-nums text-[11px] font-medium text-[var(--fg-muted)]">
                    {filteredNeedsInput.length}
                  </span>
                </div>
                {filteredNeedsInput.length === 0 ? (
                  <p className="px-2 py-1.5 text-[12px] text-[var(--fg-subtle)]">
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

              <div className="mt-auto space-y-4 border-t border-[var(--border)] pt-4">
                <section aria-label="Working applications" className="space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-subtle)] uppercase">
                      <Loader2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Working
                    </span>
                    <span className="tabular-nums text-[11px] font-medium text-[var(--fg-muted)]">
                      {filteredWorking.length}
                    </span>
                  </div>
                  {filteredWorking.length === 0 ? (
                    <p className="px-2 py-1 text-[12px] text-[var(--fg-subtle)]">No active runs</p>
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
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-subtle)] uppercase">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Submitted
                    </span>
                    <span className="tabular-nums text-[11px] font-medium text-[var(--fg-muted)]">
                      {filteredSubmitted.length}
                    </span>
                  </div>
                  {filteredSubmitted.length === 0 ? (
                    <p className="px-2 py-1 text-[12px] text-[var(--fg-subtle)]">
                      None submitted yet
                    </p>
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

            <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2.5">
              <span className="text-[11px] text-[var(--fg-subtle)]">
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
