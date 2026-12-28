import { LeetCodeImportDialog } from "@/components/prep/LeetCodeImportDialog";
import { PrepPageRowContent } from "@/components/prep/PrepBadges";
import { PrepBreadcrumbs, PrepPageShell } from "@/components/prep/PrepBreadcrumbs";
import { PrepFilterBar } from "@/components/prep/PrepFilterBar";
import { PrepMarkdownEditor } from "@/components/prep/PrepMarkdownEditor";
import { PrepSaveStatus } from "@/components/prep/PrepSaveStatus";
import { UnlinkedPages } from "@/components/prep/UnlinkedPages";
import { preloadDiagramCanvas } from "@/components/prep/diagram-canvas";
import { PREP_TRACK_META, UNTITLED_PAGE } from "@/components/prep/prep-meta";
import { usePrepPageSaver } from "@/components/prep/usePrepPageSaver";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { createPrepPage, fetchPrepTrack, prepQueryKeys } from "@/lib/prep-api";
import { type PrepIndexFilters, hasPrepFilters, parsePrepFilters } from "@/lib/prep-filters";
import { type PrepPageSummary, type PrepTrack, prepRootPageId } from "@nightswatch/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Download, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-error/30 bg-error-surface p-4 text-xs text-error-foreground"
    >
      Unable to load pages: {message}
      <Button variant="outline" size="sm" className="ml-3" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function FilteredPages({
  pages,
  onClear,
}: { pages: readonly PrepPageSummary[]; onClear: () => void }) {
  if (pages.length === 0) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-4 text-[13px] text-muted-foreground">
        <span>No pages match your current filters.</span>
        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      </div>
    );
  }
  return (
    <ul aria-label="Matching pages" className="-mx-2">
      {pages.map((page) => (
        <li key={page.id}>
          <Link
            to="/prep/$pageId"
            params={{ pageId: page.id }}
            className="flex h-9 min-w-0 items-center gap-2 rounded-md px-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PrepPageRowContent page={page} showUpdated />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function PrepTrackIndex({ track }: { track: PrepTrack }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const filters = parsePrepFilters(search);
  const filtered = hasPrepFilters(filters);
  const { label, path } = PREP_TRACK_META[track];
  const rootId = prepRootPageId(track);
  const saver = usePrepPageSaver(rootId);
  const [importing, setImporting] = useState(false);

  useEffect(() => (track === "system_design" ? preloadDiagramCanvas() : undefined), [track]);

  const indexQuery = useQuery({
    queryKey: prepQueryKeys.track(track),
    queryFn: () => fetchPrepTrack(track),
  });
  const filteredQuery = useQuery({
    queryKey: prepQueryKeys.track(track, filters),
    queryFn: () => fetchPrepTrack(track, filters),
    enabled: filtered,
    placeholderData: keepPreviousData,
  });

  const setFilters = useCallback(
    (patch: PrepIndexFilters) =>
      void navigate({
        to: path,
        search: (previous: Record<string, unknown>) => parsePrepFilters({ ...previous, ...patch }),
        replace: true,
      }),
    [navigate, path],
  );
  const clearFilters = () => setFilters(parsePrepFilters({}));
  const openPage = (pageId: string) => void navigate({ to: "/prep/$pageId", params: { pageId } });

  const createMutation = useMutation({
    mutationFn: async () => {
      // The server links the new page into this document, so pending edits have to land first.
      if (!(await saver.flush())) throw new Error("Your notes are not saved yet. Try again.");
      return createPrepPage({
        parentId: rootId,
        title: UNTITLED_PAGE,
        withStarterTemplate: track === "system_design",
      });
    },
    onSuccess: (created) => {
      queryClient.setQueryData(prepQueryKeys.page(created.page.id), created);
      void queryClient.invalidateQueries({ queryKey: ["prep-track", track] });
      openPage(created.page.id);
    },
  });

  const index = indexQuery.data;
  const total = index?.pages.length;
  const matches = filteredQuery.data?.pages;

  return (
    <PrepPageShell
      breadcrumbs={<PrepBreadcrumbs track={track} />}
      actions={
        <>
          {createMutation.isError ? (
            <span role="alert" className="text-xs text-error-foreground">
              {createMutation.error.message}
            </span>
          ) : (
            <PrepSaveStatus saver={saver} />
          )}
          {track === "dsa" ? (
            <Button size="sm" variant="secondary" onClick={() => setImporting(true)}>
              <Download className="size-3.5" aria-hidden="true" />
              Import Problem
            </Button>
          ) : null}
          <Button
            size="sm"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New Page
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <h1 className="text-[22px] font-semibold tracking-tight">{label}</h1>
          {total === undefined ? null : (
            <Badge variant="secondary" title="Pages">
              <span className="tabular-nums">
                {filtered && matches ? `${matches.length} / ${total}` : total}
              </span>
            </Badge>
          )}
        </div>
        <PrepFilterBar
          track={track}
          facets={index?.facets ?? { patterns: [], companies: [], lists: [] }}
          filters={filters}
          onChange={setFilters}
        />
        {filtered ? (
          matches ? (
            <FilteredPages pages={matches} onClear={clearFilters} />
          ) : filteredQuery.isError ? (
            <LoadError
              message={filteredQuery.error.message}
              onRetry={() => void filteredQuery.refetch()}
            />
          ) : (
            <Skeleton className="h-48" />
          )
        ) : index ? (
          <>
            <PrepMarkdownEditor detail={index.root} saver={saver} />
            <UnlinkedPages detail={index.root} />
          </>
        ) : indexQuery.isError ? (
          <LoadError message={indexQuery.error.message} onRetry={() => void indexQuery.refetch()} />
        ) : (
          <Skeleton className="h-64" />
        )}
      </div>
      {importing ? (
        <LeetCodeImportDialog
          onClose={() => setImporting(false)}
          onOpenPage={openPage}
          beforeImport={saver.flush}
        />
      ) : null}
    </PrepPageShell>
  );
}

/** Keyed by track so each one gets its own editor, filters, and autosave queue. */
export function PrepTrackPage({ track }: { track: PrepTrack }) {
  return <PrepTrackIndex key={track} track={track} />;
}
