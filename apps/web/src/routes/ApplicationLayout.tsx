import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchApplicationDetail, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  ApplicationDetail,
  ApplicationStatus,
  PipelineStage,
  StageStatus,
} from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useParams, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FileText,
  Lock,
  MessageSquareText,
} from "lucide-react";
import { createContext, useContext, useState } from "react";

const ApplicationDetailContext = createContext<ApplicationDetail | null>(null);

export function useApplicationDetail(): ApplicationDetail {
  const detail = useContext(ApplicationDetailContext);
  if (detail === null) {
    throw new Error("useApplicationDetail must be used within ApplicationLayout");
  }
  return detail;
}

type ActiveSection = "job_posting" | "resume" | "answers";

function resolveActiveSection(pathname: string): ActiveSection {
  if (pathname.endsWith("/resume")) {
    return "resume";
  }
  if (pathname.endsWith("/answers")) {
    return "answers";
  }
  return "job_posting";
}

function formatStatusLabel(status: ApplicationStatus): string {
  switch (status) {
    case "working":
      return "Working";
    case "needs_input":
      return "Needs Input";
    case "submitted":
      return "Submitted";
    case "screening":
      return "Screening";
    case "interviewing":
      return "Interviewing";
    case "post_interview":
      return "Post-Interview";
    case "offer":
      return "Offer";
    case "filtered":
      return "Filtered";
    case "rejected":
      return "Rejected";
    case "withdrawn":
      return "Withdrawn";
    case "dismissed":
      return "Dismissed";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function formatStageLabel(stage: PipelineStage): string {
  switch (stage) {
    case "discover":
      return "Discover";
    case "filter":
      return "Filter";
    case "extract_keywords":
      return "Extract Keywords";
    case "tailor_resume":
      return "Tailor Resume";
    case "autofill":
      return "Autofill";
    case "submit":
      return "Submit";
    default: {
      const _exhaustive: never = stage;
      return _exhaustive;
    }
  }
}

function getStageBadgeVariant(
  status: StageStatus,
): "matched" | "missing" | "info" | "secondary" | "stretch" {
  switch (status) {
    case "succeeded":
      return "matched";
    case "failed":
      return "missing";
    case "running":
      return "info";
    case "pending":
      return "stretch";
    case "skipped":
      return "secondary";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

export function ApplicationLayout() {
  const { id } = useParams({ from: "/apps/$id" });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [traceOpen, setTraceOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: queryKeys.application(id),
    queryFn: () => fetchApplicationDetail(id),
  });

  if (detailQuery.isPending) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div className="h-5 w-72 animate-pulse rounded-md bg-muted" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_minmax(0,1fr)_280px]">
          <div className="h-32 animate-pulse rounded-lg bg-muted" />
          <div className="h-96 animate-pulse rounded-xl bg-muted" />
          <div className="h-64 animate-pulse rounded-xl bg-muted" />
        </div>
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-error/30 bg-error-surface p-5 text-error-foreground">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Unable to load application
          </div>
          <p className="mt-1 text-[13px] opacity-90">{detailQuery.error.message}</p>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void detailQuery.refetch()}>
              Retry
            </Button>
            <Link
              to="/"
              className="text-[13px] font-medium underline underline-offset-4 hover:opacity-80"
            >
              Back to Mission Control
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const detail = detailQuery.data;
  const activeSection = resolveActiveSection(pathname);
  const appBreadcrumbLabel = `${detail.application.company} - ${detail.application.title}`;
  const totalDurationMs = detail.traceSteps.reduce((acc, step) => acc + step.durationMs, 0);

  return (
    <ApplicationDetailContext.Provider value={detail}>
      <div>
        <header className="sticky top-0 z-10 flex h-[var(--workspace-topbar-height)] items-center justify-between gap-3 bg-background/95 px-6 backdrop-blur-xs">
          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
          >
            <Link to="/" className="font-medium text-muted-foreground hover:text-foreground">
              Nightswatch
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
            <Link
              to="/apps/$id"
              params={{ id: detail.application.id }}
              className={cn(
                "truncate",
                activeSection === "job_posting"
                  ? "font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:text-foreground",
              )}
            >
              {appBreadcrumbLabel}
            </Link>
            {activeSection === "resume" ? (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
                <span aria-current="page" className="font-semibold text-foreground">
                  Resume
                </span>
              </>
            ) : null}
            {activeSection === "answers" ? (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
                <span aria-current="page" className="font-semibold text-foreground">
                  Answers
                </span>
              </>
            ) : null}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {detail.readOnly ? (
              <Badge variant="secondary" className="gap-1">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Read-only
              </Badge>
            ) : null}
            <Badge variant={detail.readOnly ? "matched" : "stretch"}>
              {formatStatusLabel(detail.application.status)}
            </Badge>
          </div>
        </header>

        <div className="mx-auto max-w-6xl px-6 py-4">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[180px_minmax(0,1fr)_280px]">
            <nav
              aria-label="Application sections"
              className="sticky top-[calc(var(--workspace-topbar-height)+1rem)] flex flex-row gap-1 overflow-x-auto lg:flex-col"
            >
              <Link
                to="/apps/$id"
                params={{ id: detail.application.id }}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md border-l-2 px-3 py-2 text-[13px] font-medium",
                  activeSection === "job_posting"
                    ? "border-l-primary bg-accent text-foreground"
                    : "border-l-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-2">
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Job Posting
                </span>
                {detail.chatCounts.job_posting > 0 ? (
                  <span className="tabular-nums text-2xs text-secondary-label">
                    {detail.chatCounts.job_posting}
                  </span>
                ) : null}
              </Link>

              <Link
                to="/apps/$id/resume"
                params={{ id: detail.application.id }}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md border-l-2 px-3 py-2 text-[13px] font-medium",
                  activeSection === "resume"
                    ? "border-l-primary bg-accent text-foreground"
                    : "border-l-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Resume
                </span>
                {detail.chatCounts.resume > 0 ? (
                  <span className="tabular-nums text-2xs text-secondary-label">
                    {detail.chatCounts.resume}
                  </span>
                ) : null}
              </Link>

              <Link
                to="/apps/$id/answers"
                params={{ id: detail.application.id }}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md border-l-2 px-3 py-2 text-[13px] font-medium",
                  activeSection === "answers"
                    ? "border-l-primary bg-accent text-foreground"
                    : "border-l-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-2">
                  <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                  Answers
                </span>
                <span className="tabular-nums text-2xs text-secondary-label">
                  {detail.answers.length}
                </span>
              </Link>
            </nav>

            <div className="min-w-0">
              <Outlet />
            </div>

            <aside
              aria-label="Application context"
              className="sticky top-[calc(var(--workspace-topbar-height)+1rem)] space-y-4 rounded-xl border border-border bg-card p-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xs font-semibold tracking-wider text-secondary-label uppercase">
                    Context
                  </span>
                  <Badge variant="outline" className="uppercase">
                    {detail.application.ats}
                  </Badge>
                </div>
                <div className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-secondary-label">Location</span>
                    <span className="truncate font-medium text-foreground">
                      {detail.jobPosting.location || "Unspecified"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-secondary-label">Work Policy</span>
                    <span className="truncate font-medium text-foreground">
                      {detail.jobPosting.remotePolicy || "Unspecified"}
                    </span>
                  </div>
                  {detail.jobPosting.salaryRange ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-secondary-label">Compensation</span>
                      <span className="tabular-nums truncate font-medium text-foreground">
                        {detail.jobPosting.salaryRange}
                      </span>
                    </div>
                  ) : null}
                </div>

                <a
                  href={detail.jobPosting.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  Open original posting
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>

              <div className="border-t border-border pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-expanded={traceOpen}
                  onClick={() => setTraceOpen((prev) => !prev)}
                  className="w-full justify-between"
                >
                  <span className="flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                    Trace
                  </span>
                  <span className="flex items-center gap-1 text-2xs text-secondary-label">
                    <span className="tabular-nums">{formatDuration(totalDurationMs)}</span>
                    <ChevronDown
                      className={cn(
                        "h-3.5 w-3.5 transition-transform duration-100 ease-out",
                        traceOpen && "rotate-180",
                      )}
                      aria-hidden="true"
                    />
                  </span>
                </Button>

                {traceOpen ? (
                  <div className="mt-3 space-y-2">
                    {detail.traceSteps.length === 0 ? (
                      <p className="text-xs text-secondary-label">
                        No pipeline steps recorded yet.
                      </p>
                    ) : (
                      detail.traceSteps.map((step) => (
                        <div
                          key={step.id}
                          className="rounded-md border border-border bg-background p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {formatStageLabel(step.stage)}
                            </span>
                            <Badge variant={getStageBadgeVariant(step.status)}>{step.status}</Badge>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-secondary-label">
                            <span className="tabular-nums">{formatDuration(step.durationMs)}</span>
                            {step.model ? (
                              <span className="font-mono text-muted-foreground">{step.model}</span>
                            ) : null}
                            {step.provider ? (
                              <span className="uppercase">{step.provider}</span>
                            ) : null}
                            <span className="tabular-nums">
                              {step.retries} {step.retries === 1 ? "retry" : "retries"}
                            </span>
                          </div>
                          {step.error ? (
                            <p className="mt-1.5 rounded bg-error-surface px-2 py-1 text-2xs text-error-foreground">
                              {step.error}
                            </p>
                          ) : null}
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            </aside>
          </div>
        </div>
      </div>
    </ApplicationDetailContext.Provider>
  );
}
