import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { cn } from "@/lib/cn";
import type { PrepAncestor, PrepPageSummary, PrepTrack } from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { PrepPageIcon } from "./PrepPageIcon";
import { PREP_TRACK_META } from "./prep-meta";

const LINK_CLASS = "min-w-0 truncate font-medium text-muted-foreground hover:text-foreground";
const CRUMB_CLASS = cn(LINK_CLASS, "flex items-center gap-1.5");

function Separator() {
  return <ChevronRight className="size-3.5 shrink-0 text-icon-muted" aria-hidden="true" />;
}

export function PrepBreadcrumbs({
  track,
  ancestors = [],
  page,
}: {
  track: PrepTrack;
  /** Pages between the track and this one, outermost first. */
  ancestors?: readonly PrepAncestor[];
  /** The current page, or nothing on the track itself. */
  page?: PrepPageSummary;
}) {
  const trackMeta = PREP_TRACK_META[track];
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
      <Link to="/" className={cn(LINK_CLASS, "flex shrink-0 items-center gap-1.5")}>
        <NightswatchLogo className="size-4" />
        <span className="hidden sm:inline">Nightswatch</span>
      </Link>
      <Separator />
      <Link to="/prep/dsa" className={cn(LINK_CLASS, "shrink-0")}>
        Interview Prep
      </Link>
      <Separator />
      <Link
        to={trackMeta.path}
        aria-current={page === undefined ? "page" : undefined}
        className={cn(
          LINK_CLASS,
          "shrink-0",
          page === undefined && "font-semibold text-foreground",
        )}
      >
        {trackMeta.label}
      </Link>
      {ancestors
        .filter((ancestor) => !ancestor.isRoot)
        .map((ancestor) => (
          <span key={ancestor.id} className="contents">
            <Separator />
            <Link to="/prep/$pageId" params={{ pageId: ancestor.id }} className={CRUMB_CLASS}>
              {ancestor.icon ? <PrepPageIcon page={{ ...ancestor, difficulty: null }} /> : null}
              <span className="truncate">{ancestor.title}</span>
            </Link>
          </span>
        ))}
      {page === undefined ? null : (
        <>
          <Separator />
          <span
            aria-current="page"
            className="flex min-w-0 items-center gap-1.5 font-semibold text-foreground"
          >
            {page.icon || page.difficulty ? <PrepPageIcon page={page} /> : null}
            <span className="truncate">{page.title}</span>
          </span>
        </>
      )}
    </nav>
  );
}

/** Fixed top bar over a scrolling page body. */
export function PrepPageShell({
  breadcrumbs,
  actions,
  children,
}: { breadcrumbs: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-screen flex-col">
      <header className="titlebar-collapsed-inset flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 sm:px-6">
        {breadcrumbs}
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-5 pt-6 pb-32 sm:px-8">{children}</div>
      </div>
    </div>
  );
}
