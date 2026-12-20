import { ApplicationList } from "@/components/mission-control/CompanySections";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchMissionControl, queryKeys } from "@/lib/api";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";

export function SubmittedPage() {
  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });
  const submitted = missionQuery.data?.submitted ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex items-center gap-2">
        <h1 className="text-[22px] font-semibold tracking-tight">Submitted</h1>
        {missionQuery.data ? (
          <Badge variant="secondary">
            <span className="tabular-nums">{submitted.length}</span>
          </Badge>
        ) : null}
      </header>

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
      ) : submitted.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border px-4 py-12 text-center">
          <Send className="size-6 text-icon-muted" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">Applications you submit appear here.</p>
        </div>
      ) : (
        <ApplicationList items={submitted} submitted />
      )}
    </div>
  );
}
