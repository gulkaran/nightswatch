import { FloatingContextCard } from "@/components/FloatingContextCard";
import { LeftSectionToc } from "@/components/LeftSectionToc";
import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { EmbeddedBrowserPane } from "@/components/browser/EmbeddedBrowserPane";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiError, fetchApplicationDetail, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { desktopBrowser } from "@/lib/desktop";
import { canPrepare, usePreparePosting } from "@/lib/prepare";
import { AnswersSection } from "@/routes/AnswersSection";
import { JobPostingSection } from "@/routes/JobPostingSection";
import { ResumeSection } from "@/routes/ResumeSection";
import { type ApplicationDetail, hasStartedPreparing } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useNavigate,
  useParams,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  AlertTriangle,
  Archive,
  ChevronRight,
  Zap as FlashIcon,
  Lock,
  PanelRight,
} from "lucide-react";
import {
  type WheelEvent,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

const ApplicationDetailContext = createContext<ApplicationDetail | null>(null);

export function useApplicationDetail(): ApplicationDetail {
  const detail = useContext(ApplicationDetailContext);
  if (detail === null) {
    throw new Error("useApplicationDetail must be used within ApplicationLayout");
  }
  return detail;
}

export type ActiveApplicationSection = "job_posting" | "resume" | "answers";

const SECTION_ORDER: readonly ActiveApplicationSection[] = ["job_posting", "resume", "answers"];

const OVERSCROLL_SNAP_THRESHOLD_PX = 140;
const OVERSCROLL_RESET_MS = 240;
const SNAP_COOLDOWN_MS = 500;

function resolveActiveSection(pathname: string): ActiveApplicationSection {
  if (pathname.endsWith("/resume")) {
    return "resume";
  }
  if (pathname.endsWith("/answers")) {
    return "answers";
  }
  return "job_posting";
}

function getSectionRouteTarget(
  section: ActiveApplicationSection,
): "/apps/$id" | "/apps/$id/resume" | "/apps/$id/answers" {
  switch (section) {
    case "job_posting":
      return "/apps/$id";
    case "resume":
      return "/apps/$id/resume";
    case "answers":
      return "/apps/$id/answers";
    default: {
      const _exhaustive: never = section;
      return _exhaustive;
    }
  }
}

function formatStatusLabel(application: ApplicationDetail["application"]): string {
  switch (application.status) {
    case "working":
      return hasStartedPreparing(application) ? "Working" : "Not prepared";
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
    default: {
      const _exhaustive: never = application.status;
      return _exhaustive;
    }
  }
}

export function ApplicationLayout() {
  const { id } = useParams({ from: "/apps/$id" });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();

  const activeSection = resolveActiveSection(pathname);
  const activeIndex = SECTION_ORDER.indexOf(activeSection);
  const [mobileContextOpen, setMobileContextOpen] = useState(false);
  const [browserOpenFor, setBrowserOpenFor] = useState<string | null>(null);
  const browserAvailable = desktopBrowser() !== undefined;
  const browserOpen = browserAvailable && browserOpenFor === id;
  const [visitedState, setVisitedState] = useState<{
    appId: string;
    sections: ReadonlySet<ActiveApplicationSection>;
  }>(() => ({ appId: id, sections: new Set([activeSection]) }));

  const visitedSections =
    visitedState.appId === id
      ? visitedState.sections.has(activeSection)
        ? visitedState.sections
        : new Set([...visitedState.sections, activeSection])
      : new Set<ActiveApplicationSection>([activeSection]);

  useEffect(() => {
    setVisitedState((prev) => {
      if (prev.appId !== id) {
        return { appId: id, sections: new Set([activeSection]) };
      }
      if (prev.sections.has(activeSection)) {
        return prev;
      }
      const next = new Set(prev.sections);
      next.add(activeSection);
      return { appId: id, sections: next };
    });
  }, [id, activeSection]);

  // Consume the request, so Close sticks and the next one for this application opens it again.
  const browserRequested = useSearch({ strict: false }).browser === 1;
  useEffect(() => {
    if (!browserRequested) return;
    setBrowserOpenFor(id);
    setMobileContextOpen(false);
    void navigate({ to: "/apps/$id/answers", params: { id }, search: {}, replace: true });
  }, [browserRequested, id, navigate]);

  // The narrow context card covers the embedded browser, so it cannot stay open once CSS hides it.
  useEffect(() => {
    if (!browserOpen) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const close = () => setMobileContextOpen(false);
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [browserOpen]);

  const panelRefs = useRef<Array<HTMLDivElement | null>>([null, null, null]);
  const prevAppIdRef = useRef<string>(id);
  const overscrollRef = useRef(0);
  const overscrollResetTimerRef = useRef<number | null>(null);
  const cooldownUntilRef = useRef(0);

  const detailQuery = useQuery({
    queryKey: queryKeys.application(id),
    queryFn: () => fetchApplicationDetail(id),
    // A missing application stays missing, so show its state at once instead of retrying.
    retry: (failureCount, error) => !isNotFound(error) && failureCount < 1,
  });

  const { mutate, reset, isPending, error } = usePreparePosting();
  const application = detailQuery.data?.application;
  const unprepared = application?.status === "working" && !hasStartedPreparing(application);

  // Reset overscroll state and scroll positions when switching applications.
  useEffect(() => {
    if (prevAppIdRef.current === id) {
      return;
    }
    prevAppIdRef.current = id;
    reset();
    overscrollRef.current = 0;
    cooldownUntilRef.current = 0;
    for (const panel of panelRefs.current) {
      if (panel) {
        panel.scrollTop = 0;
      }
    }
  }, [id, reset]);

  // Clear pending timer on unmount.
  useEffect(() => {
    return () => {
      if (overscrollResetTimerRef.current !== null) {
        window.clearTimeout(overscrollResetTimerRef.current);
      }
    };
  }, []);

  const navigateToSection = useCallback(
    (target: ActiveApplicationSection, options: { replace: boolean; scrollTop?: boolean }) => {
      if (target === activeSection) {
        if (options.scrollTop) {
          const panel = panelRefs.current[SECTION_ORDER.indexOf(target)];
          panel?.scrollTo({ top: 0, behavior: "smooth" });
        }
        return;
      }

      if (options.scrollTop) {
        const targetPanel = panelRefs.current[SECTION_ORDER.indexOf(target)];
        if (targetPanel) {
          targetPanel.scrollTop = 0;
        }
      }

      void navigate({
        to: getSectionRouteTarget(target),
        params: { id },
        replace: options.replace,
      });
    },
    [activeSection, id, navigate],
  );

  const handleExplicitSelectSection = useCallback(
    (target: ActiveApplicationSection) => {
      navigateToSection(target, { replace: false, scrollTop: true });
    },
    [navigateToSection],
  );

  const handlePanelWheel = useCallback(
    (panelIndex: number, event: WheelEvent<HTMLDivElement>) => {
      if (panelIndex !== activeIndex || unprepared) {
        return;
      }
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
        return;
      }
      if (Date.now() < cooldownUntilRef.current) {
        return;
      }

      const panel = event.currentTarget;
      const atTop = panel.scrollTop <= 2;
      const atBottom = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 2;

      const scheduleReset = () => {
        if (overscrollResetTimerRef.current !== null) {
          window.clearTimeout(overscrollResetTimerRef.current);
        }
        overscrollResetTimerRef.current = window.setTimeout(() => {
          overscrollRef.current = 0;
        }, OVERSCROLL_RESET_MS);
      };

      if (atBottom && event.deltaY > 0 && activeIndex < SECTION_ORDER.length - 1) {
        overscrollRef.current = Math.max(0, overscrollRef.current) + event.deltaY;
        scheduleReset();

        if (overscrollRef.current >= OVERSCROLL_SNAP_THRESHOLD_PX) {
          const nextSection = SECTION_ORDER[activeIndex + 1];
          overscrollRef.current = 0;
          cooldownUntilRef.current = Date.now() + SNAP_COOLDOWN_MS;
          if (nextSection) {
            navigateToSection(nextSection, { replace: true, scrollTop: true });
          }
        }
        return;
      }

      if (atTop && event.deltaY < 0 && activeIndex > 0) {
        overscrollRef.current = Math.min(0, overscrollRef.current) + event.deltaY;
        scheduleReset();

        if (overscrollRef.current <= -OVERSCROLL_SNAP_THRESHOLD_PX) {
          const prevSection = SECTION_ORDER[activeIndex - 1];
          overscrollRef.current = 0;
          cooldownUntilRef.current = Date.now() + SNAP_COOLDOWN_MS;
          if (prevSection) {
            navigateToSection(prevSection, { replace: true, scrollTop: false });
          }
        }
        return;
      }

      overscrollRef.current = 0;
    },
    [activeIndex, navigateToSection, unprepared],
  );

  if (detailQuery.isPending) {
    return (
      <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
        <div className="h-5 w-72 animate-pulse rounded-md bg-muted" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_264px]">
          <div className="h-96 animate-pulse rounded-xl bg-muted" />
          <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        </div>
      </div>
    );
  }

  if (detailQuery.isError && isNotFound(detailQuery.error)) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Archive className="h-4 w-4 text-icon-muted" aria-hidden="true" />
            This posting is no longer available
          </div>
          <p className="mt-1 text-[13px] text-muted-foreground">
            The job board closed it, and Nightswatch cleared it out after the retention period.
          </p>
          <Link
            to="/"
            className="mt-4 inline-block text-[13px] font-medium underline underline-offset-4 hover:opacity-80"
          >
            Back to Mission Control
          </Link>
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
  const prepareAction =
    !detail.readOnly &&
    detail.jobPosting.dismissedAt === null &&
    canPrepare({
      applicationStatus: detail.application.status,
      prepareStatus: detail.application.prepareStatus,
    })
      ? {
          pending: isPending,
          error: error?.message,
          start: () =>
            mutate(detail.jobPosting.id, {
              onSuccess: () => {
                setMobileContextOpen(false);
                handleExplicitSelectSection("resume");
              },
            }),
        }
      : null;
  const appBreadcrumbLabel = `${detail.application.company} - ${detail.application.title}`;

  return (
    <ApplicationDetailContext.Provider value={detail}>
      <div className="flex h-screen flex-col overflow-hidden">
        <header className="titlebar-collapsed-inset z-20 flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background/90 px-6 backdrop-blur-xs">
          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
          >
            <Link
              to="/"
              className="flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
            >
              <NightswatchLogo className="h-4 w-4" />
              nightswatch
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
            <Link
              to="/apps/$id"
              params={{ id: detail.application.id }}
              className={cn(
                "flex min-w-0 items-center gap-1.5 truncate",
                activeSection === "job_posting"
                  ? "font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:text-foreground",
              )}
            >
              <CompanyAvatar
                company={detail.application.company}
                logoUrl={detail.application.companyLogoUrl}
                postingUrl={detail.jobPosting.url}
                className="h-4 w-4 shrink-0 rounded-[4px]"
              />
              <span className="truncate">{appBreadcrumbLabel}</span>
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
            {detail.jobPosting.closure ? (
              <Badge
                variant="secondary"
                title={`Closed ${new Date(detail.jobPosting.closure.closedAt).toLocaleDateString()}`}
              >
                Posting closed
              </Badge>
            ) : null}
            {detail.jobPosting.dismissedAt ? (
              <Badge
                variant="secondary"
                title={`Dismissed ${new Date(detail.jobPosting.dismissedAt).toLocaleDateString()}`}
              >
                Dismissed
              </Badge>
            ) : null}
            {detail.readOnly ? (
              <Badge variant="secondary" className="gap-1">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Read-only
              </Badge>
            ) : null}
            <Badge variant={detail.readOnly ? "matched" : "stretch"}>
              {formatStatusLabel(detail.application)}
            </Badge>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle application context"
              aria-expanded={mobileContextOpen}
              onClick={() => setMobileContextOpen((prev) => !prev)}
              className="lg:hidden"
            >
              <PanelRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </header>

        {/* Snap Viewport */}
        <div className="relative flex-1 overflow-hidden">
          {!unprepared ? (
            <LeftSectionToc
              activeSection={activeSection}
              onSelectSection={handleExplicitSelectSection}
            />
          ) : null}

          {/* Vertical Snap Track */}
          <div
            className="h-full w-full transition-transform duration-350 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none"
            style={{ transform: `translate3d(0, -${activeIndex * 100}%, 0)` }}
          >
            {/* Panel 0: Job Posting */}
            <div
              ref={(el) => {
                panelRefs.current[0] = el;
              }}
              data-section="job_posting"
              aria-hidden={activeSection !== "job_posting"}
              inert={activeSection !== "job_posting"}
              onWheel={(event) => handlePanelWheel(0, event)}
              className="h-full w-full overflow-y-auto overscroll-y-contain"
            >
              <div className="mx-auto w-full max-w-[1040px] px-6 py-6 pb-24 sm:pl-12 lg:pr-[324px]">
                <div className="mx-auto max-w-[720px]">
                  <JobPostingSection />
                  {prepareAction ? (
                    <div className="mt-6 flex flex-col items-center gap-2 text-center">
                      <img src="/nightswatch-prepare.png" alt="" width={96} height={96} />
                      <Button disabled={prepareAction.pending} onClick={prepareAction.start}>
                        <FlashIcon className="size-4" aria-hidden="true" />
                        Prepare Application
                      </Button>
                      {prepareAction.error ? (
                        <p role="alert" className="text-xs text-error-foreground">
                          {prepareAction.error}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Panel 1: Tailored Resume */}
            <div
              ref={(el) => {
                panelRefs.current[1] = el;
              }}
              data-section="resume"
              aria-hidden={activeSection !== "resume"}
              inert={activeSection !== "resume"}
              onWheel={(event) => handlePanelWheel(1, event)}
              className="h-full w-full overflow-y-auto overscroll-y-contain"
            >
              <div className="mx-auto flex min-h-full w-full max-w-[1040px] flex-col px-6 pt-6 pb-2 sm:pl-12 lg:pr-[324px]">
                <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col">
                  {visitedSections.has("resume") ? <ResumeSection /> : null}
                </div>
              </div>
            </div>

            {/* Panel 2: Application Answers */}
            <div
              data-section="answers"
              aria-hidden={activeSection !== "answers"}
              inert={activeSection !== "answers"}
              className="flex h-full w-full"
            >
              <div
                ref={(el) => {
                  panelRefs.current[2] = el;
                }}
                onWheel={(event) => handlePanelWheel(2, event)}
                className={cn(
                  "h-full min-w-0 overflow-y-auto overscroll-y-contain",
                  browserOpen ? "hidden flex-2 lg:block" : "flex-1",
                )}
              >
                <div
                  className={cn(
                    "mx-auto w-full max-w-[1040px] px-6 py-6 pb-24 sm:pl-12",
                    !browserOpen && "lg:pr-[324px]",
                  )}
                >
                  <div className="mx-auto max-w-[720px]">
                    {visitedSections.has("answers") ? (
                      <AnswersSection
                        browser={
                          browserAvailable
                            ? {
                                open: browserOpen,
                                onToggle: () => setBrowserOpenFor(browserOpen ? null : id),
                              }
                            : undefined
                        }
                      />
                    ) : null}
                  </div>
                </div>
              </div>
              {browserOpen ? (
                <EmbeddedBrowserPane
                  applicationId={id}
                  postingUrl={detail.jobPosting.url}
                  active={activeSection === "answers" && !mobileContextOpen}
                  readOnly={detail.readOnly}
                  onClose={() => setBrowserOpenFor(null)}
                  className="flex-3 border-border lg:border-l"
                />
              ) : null}
            </div>
          </div>

          {/* Floating Right Context Box */}
          <div
            className={cn(
              "pointer-events-none absolute top-5 right-5 z-20 hidden",
              !(browserOpen && activeSection === "answers") && "lg:block",
            )}
          >
            <FloatingContextCard
              detail={detail}
              prepareAction={prepareAction}
              unprepared={unprepared}
              activeSection={activeSection}
              onSelectSection={handleExplicitSelectSection}
              className="pointer-events-auto w-[280px]"
            />
          </div>

          {mobileContextOpen ? (
            <div className="absolute top-3 right-3 z-30 lg:hidden">
              <FloatingContextCard
                detail={detail}
                prepareAction={prepareAction}
                unprepared={unprepared}
                activeSection={activeSection}
                onSelectSection={(section) => {
                  setMobileContextOpen(false);
                  handleExplicitSelectSection(section);
                }}
                className="w-[280px] shadow-2xl"
              />
            </div>
          ) : null}

          {/* Keep router outlet mounted for nested route matching */}
          <Outlet />
        </div>
      </div>
    </ApplicationDetailContext.Provider>
  );
}
