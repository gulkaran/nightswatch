import { ApplicationList } from "@/components/mission-control/CompanySections";
import {
  ActiveFilterChips,
  NoMatchingRoles,
  RoleFilterToolbar,
} from "@/components/mission-control/FindingsFilterBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchMissionControl, queryKeys } from "@/lib/api";
import {
  EMPTY_SUBMITTED_FILTER,
  type RoleFilterState,
  extractRoleFacets,
  filterRoles,
  formatSubmittedStatusesSearch,
  hasAnyActiveFilter,
  parseSubmittedStatusesSearch,
  sortRoles,
  toFilterableApplication,
} from "@/lib/findings-filter";
import type { ApplicationSummary, MissionControlActivity } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Send } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

function useSubmittedFilter() {
  const navigate = useNavigate();
  const { date: urlDate, status: urlStatus } = useSearch({ from: "/submitted" });
  const submittedDate = urlDate ?? null;
  const urlStatuses = useMemo(() => parseSubmittedStatusesSearch(urlStatus) ?? [], [urlStatus]);
  const [rest, setRest] =
    useState<Omit<RoleFilterState, "date" | "statuses">>(EMPTY_SUBMITTED_FILTER);

  const filter = useMemo<RoleFilterState>(
    () => ({ ...rest, statuses: urlStatuses, date: { mode: "calendar", submittedDate } }),
    [rest, urlStatuses, submittedDate],
  );
  const setFilter = (next: RoleFilterState) => {
    setRest(next);
    const nextDate = next.date.mode === "calendar" ? next.date.submittedDate : null;
    const nextStatus = formatSubmittedStatusesSearch(next.statuses);
    if (nextDate !== submittedDate || nextStatus !== urlStatus) {
      void navigate({
        to: "/submitted",
        search: {
          ...(nextDate ? { date: nextDate } : {}),
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        replace: true,
      });
    }
  };
  return [filter, setFilter] as const;
}

function PageHeader({ count, children }: { count?: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h1 className="text-[22px] font-semibold tracking-tight">Submitted</h1>
        {count === undefined ? null : (
          <Badge variant="secondary">
            <span className="tabular-nums">{count}</span>
          </Badge>
        )}
      </div>
      {children}
    </header>
  );
}

function SubmittedApplications({
  applications,
  activity: { timezone, today },
}: {
  applications: readonly ApplicationSummary[];
  activity: MissionControlActivity;
}) {
  const [filter, setFilter] = useSubmittedFilter();
  const roles = useMemo(
    () => applications.map((application) => toFilterableApplication(application, timezone)),
    [applications, timezone],
  );
  const facets = useMemo(
    () => extractRoleFacets(roles, { mode: "calendar", today }),
    [roles, today],
  );
  const visible = useMemo(
    () => sortRoles(filterRoles(roles, filter), filter.sort),
    [roles, filter],
  );
  const clearFilters = () => setFilter(EMPTY_SUBMITTED_FILTER);

  return (
    <>
      <PageHeader
        count={
          hasAnyActiveFilter(filter) ? `${visible.length} / ${roles.length}` : `${roles.length}`
        }
      >
        <RoleFilterToolbar
          facets={facets}
          filter={filter}
          onChange={setFilter}
          searchLabel="Search submitted applications"
          searchPlaceholder="Search submitted..."
        />
      </PageHeader>
      <ActiveFilterChips
        facets={facets}
        filter={filter}
        onChange={setFilter}
        onClear={clearFilters}
      />
      {visible.length === 0 ? (
        <NoMatchingRoles noun="applications" onClear={clearFilters} />
      ) : (
        <ApplicationList items={visible} submitted />
      )}
    </>
  );
}

export function SubmittedPage() {
  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });
  const { data } = missionQuery;

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-8 sm:px-6 sm:py-12">
      {data && data.submitted.length > 0 ? (
        <SubmittedApplications applications={data.submitted} activity={data.activity} />
      ) : (
        <>
          <PageHeader count={data ? "0" : undefined} />
          {missionQuery.isPending ? (
            <Skeleton className="h-48 rounded-2xl" />
          ) : missionQuery.isError ? (
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-surface p-4 text-xs text-error-foreground"
            >
              Unable to load submitted applications: {missionQuery.error.message}
              <Button
                variant="outline"
                size="sm"
                className="ml-3"
                onClick={() => void missionQuery.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-border px-4 py-12 text-center">
              <Send className="size-6 text-icon-muted" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">Applications you submit appear here.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
