import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createBoard,
  fetchBoards,
  fetchBoardsSummary,
  queryKeys,
  startBoardHarvest,
  updateBoardStatus,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import { formatRelativeTime } from "@nightswatch/shared";
import {
  type AtsSourceId,
  AtsSourceIdSchema,
  type Board,
  type BoardHarvestRun,
  type BoardStatus,
  SOURCE_REGISTRY,
} from "@nightswatch/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, Radar } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { SettingsSection, SettingsSelect } from "./SettingsPrimitives";

/** Boards shown before the user asks for more, and how many each "Show more" adds. */
const FIRST_PAGE = 5;
const PAGE_STEP = 20;
const NUMBER = new Intl.NumberFormat("en-US");

const SOURCE_OPTIONS = AtsSourceIdSchema.options.map((source) => ({
  value: source,
  label: SOURCE_REGISTRY[source].label,
}));

const STATUS_FILTERS: readonly { value: "all" | BoardStatus; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "retired", label: "Retired" },
];

/** The status changes a row offers, by its current status. */
const ROW_ACTIONS: Readonly<Record<BoardStatus, readonly { to: BoardStatus; label: string }[]>> = {
  active: [
    { to: "paused", label: "Pause" },
    { to: "retired", label: "Retire" },
  ],
  paused: [
    { to: "active", label: "Resume" },
    { to: "retired", label: "Retire" },
  ],
  retired: [{ to: "active", label: "Restore" }],
};

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function harvestTotals(run: BoardHarvestRun) {
  return run.reports.reduce(
    (totals, report) => ({
      candidates: totals.candidates + report.candidateCount,
      probed: totals.probed + report.probedCount,
      inserted: totals.inserted + report.insertedCount,
    }),
    { candidates: 0, probed: 0, inserted: 0 },
  );
}

function HarvestStatus({ run }: { run: BoardHarvestRun | null }) {
  if (!run) {
    return <p className="text-xs text-muted-foreground">No harvest yet</p>;
  }
  const totals = harvestTotals(run);
  const sourceErrors = run.reports.filter((report) => report.error !== null);
  if (run.status === "running") {
    return (
      <p className="text-xs text-muted-foreground" aria-live="polite">
        <Badge variant="info" className="mr-2">
          Harvesting
        </Badge>
        Started at{" "}
        {new Date(run.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.{" "}
        {run.reports.length} of {run.sources.length} sources done,{" "}
        {countOf(totals.inserted, "board")} added so far.
      </p>
    );
  }
  if (run.status === "failed") {
    return (
      <p className="text-xs text-muted-foreground">
        <Badge variant="missing" className="mr-2">
          Harvest failed
        </Badge>
        {formatRelativeTime(run.finishedAt ?? run.startedAt)}: {run.error}
      </p>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      Last harvest {formatRelativeTime(run.finishedAt ?? run.startedAt)}
      {run.dryRun ? " (dry run)" : ""}: {countOf(totals.inserted, "board")} added from{" "}
      {countOf(totals.candidates, "candidate")}, {NUMBER.format(totals.probed)} probed.
      {sourceErrors.length > 0
        ? ` Common Crawl failed for ${sourceErrors.map((report) => SOURCE_REGISTRY[report.source].label).join(", ")}.`
        : ""}
    </p>
  );
}

function boardHealth(board: Board): string | null {
  if (board.status !== "active") {
    return null;
  }
  if (board.cooldownUntil && Date.parse(board.cooldownUntil) > Date.now()) {
    return board.lastFailureKind === "gone"
      ? "Not found, retrying daily"
      : `Cooling down until ${new Date(board.cooldownUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  }
  if (board.lastSuccessAt === null) {
    return "Not polled yet";
  }
  return board.lastPostingCount === null ? null : `${board.lastPostingCount} open postings`;
}

/** A source count, dimmed at zero so the nonzero ones stand out. */
function CountCell({ value }: { value: number }) {
  return (
    <td className={cn("px-3 py-1.5 text-right", value === 0 && "text-muted-foreground/60")}>
      {NUMBER.format(value)}
    </td>
  );
}

export function JobBoardsSection() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | BoardStatus>("all");
  const [newBoard, setNewBoard] = useState("");
  const [newBoardSource, setNewBoardSource] = useState<AtsSourceId>("greenhouse");
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [showAllSources, setShowAllSources] = useState(false);
  const debouncedSearch = useDebounced(search.trim(), 250);
  const listFilters = {
    q: debouncedSearch,
    status: statusFilter === "all" ? undefined : statusFilter,
    limit,
  };

  const summaryQuery = useQuery({
    queryKey: queryKeys.boardsSummary,
    queryFn: () => fetchBoardsSummary(),
    refetchInterval: (query) =>
      query.state.data?.latestHarvest?.status === "running" ? 3_000 : false,
  });
  const boardsQuery = useQuery({
    queryKey: queryKeys.boards(listFilters),
    queryFn: () => fetchBoards(listFilters),
    // Keep the current rows on screen while the next search or page loads.
    placeholderData: keepPreviousData,
  });

  const harvest = summaryQuery.data?.latestHarvest ?? null;
  const harvestRunning = harvest?.status === "running";
  const harvestProgress = harvest
    ? `${harvest.id}:${harvest.reports.length}:${harvest.status}`
    : "";

  // New boards land as each source finishes, so refresh the list with the summary.
  useEffect(() => {
    if (harvestProgress) {
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
    }
  }, [harvestProgress, queryClient]);

  const refreshCatalog = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.boardsSummary });
    void queryClient.invalidateQueries({ queryKey: ["boards"] });
  };

  const harvestMutation = useMutation({
    mutationFn: () => startBoardHarvest(),
    onSettled: refreshCatalog,
  });
  const addMutation = useMutation({
    mutationFn: (value: string) =>
      createBoard(
        /^https?:\/\//i.test(value)
          ? { url: value }
          : { source: newBoardSource, boardToken: value },
      ),
    onSuccess: () => {
      setNewBoard("");
      refreshCatalog();
    },
  });
  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: BoardStatus }) =>
      updateBoardStatus(id, status),
    onSettled: refreshCatalog,
  });

  const handleAdd = (event: FormEvent) => {
    event.preventDefault();
    const value = newBoard.trim();
    if (value.length > 0) {
      addMutation.mutate(value);
    }
  };

  const isUrl = /^https?:\/\//i.test(newBoard.trim());
  // Largest sources first, so the collapsed table shows where the catalog actually is.
  const sources = [...(summaryQuery.data?.sources ?? [])].sort((a, b) => b.active - a.active);
  const visibleSources = showAllSources ? sources : sources.slice(0, FIRST_PAGE);
  const boards = boardsQuery.data?.boards ?? [];
  const total = boardsQuery.data?.total ?? 0;

  return (
    <SettingsSection
      title="Job boards"
      action={
        <Button
          size="sm"
          variant="ghost"
          disabled={harvestRunning || harvestMutation.isPending}
          onClick={() => harvestMutation.mutate()}
        >
          <Radar className="h-3.5 w-3.5" aria-hidden="true" />
          {harvestRunning ? "Harvesting..." : "Harvest boards"}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-xs" aria-label="Board counts by source">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Source</th>
                <th className="px-3 py-2 text-right font-medium">Active</th>
                <th className="px-3 py-2 text-right font-medium">Cooling down</th>
                <th className="px-3 py-2 text-right font-medium">Paused</th>
                <th className="px-3 py-2 text-right font-medium">Retired</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums text-foreground">
              {visibleSources.map((counts) => (
                <tr key={counts.source}>
                  <td className="px-3 py-1.5">{SOURCE_REGISTRY[counts.source].label}</td>
                  <CountCell value={counts.active} />
                  <CountCell value={counts.coolingDown} />
                  <CountCell value={counts.paused} />
                  <CountCell value={counts.retired} />
                </tr>
              ))}
            </tbody>
          </table>
          {sources.length > FIRST_PAGE ? (
            <button
              type="button"
              aria-expanded={showAllSources}
              onClick={() => setShowAllSources((current) => !current)}
              className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-border py-1.5 text-2xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            >
              <ChevronDown
                className={cn("h-3 w-3 transition-transform", showAllSources && "rotate-180")}
                aria-hidden="true"
              />
              {showAllSources ? "Show fewer sources" : `Show all ${sources.length} sources`}
            </button>
          ) : null}
        </div>

        <div className="space-y-1">
          <HarvestStatus run={harvest} />
          {harvestMutation.error ? (
            <p className="text-xs text-error-foreground" role="alert">
              {harvestMutation.error.message}
            </p>
          ) : null}
        </div>

        <form className="space-y-1.5" onSubmit={handleAdd}>
          <label htmlFor="add-board" className="block text-[13px] font-medium text-foreground">
            Add a board
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="add-board"
              variant="subtle"
              value={newBoard}
              onChange={(event) => setNewBoard(event.target.value)}
              placeholder="https://jobs.ashbyhq.com/acme or a board token"
              className="min-w-0 flex-1"
            />
            <SettingsSelect
              ariaLabel="Board source"
              value={newBoardSource}
              options={SOURCE_OPTIONS}
              disabled={isUrl}
              onChange={(value) => setNewBoardSource(AtsSourceIdSchema.parse(value))}
            />
            <Button
              size="sm"
              variant="ghost"
              type="submit"
              disabled={addMutation.isPending || newBoard.trim() === ""}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {addMutation.isPending ? "Adding..." : "Add"}
            </Button>
          </div>
          {addMutation.error ? (
            <p className="text-xs text-error-foreground" role="alert">
              {addMutation.error.message}
            </p>
          ) : null}
        </form>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              variant="subtle"
              type="search"
              aria-label="Search boards"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setLimit(FIRST_PAGE);
              }}
              placeholder="Search by company or token"
              className="min-w-0 flex-1"
            />
            <SettingsSelect
              ariaLabel="Filter boards by status"
              value={statusFilter}
              options={STATUS_FILTERS}
              onChange={(value) => {
                setStatusFilter(value as "all" | BoardStatus);
                setLimit(FIRST_PAGE);
              }}
            />
          </div>
          <ul
            className={cn(
              "flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border transition-opacity",
              boards.length === 0 && "hidden",
              boardsQuery.isPlaceholderData && "opacity-60",
            )}
            aria-label="Boards"
            aria-busy={boardsQuery.isFetching}
          >
            {boards.map((board) => {
              const health = boardHealth(board);
              return (
                <li
                  key={board.id}
                  className="group flex items-center justify-between gap-3 px-3 py-2 hover:bg-accent/50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] text-foreground">{board.company}</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {SOURCE_REGISTRY[board.source].label} · {board.boardToken}
                      {health ? ` · ${health}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {board.status === "active" ? null : (
                      <Badge variant={board.status === "retired" ? "missing" : "stretch"}>
                        {board.status === "retired" ? "Retired" : "Paused"}
                      </Badge>
                    )}
                    {ROW_ACTIONS[board.status].map((action) => (
                      <Button
                        key={action.to}
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-muted-foreground hover:text-foreground"
                        aria-label={`${action.label} ${board.company}`}
                        disabled={statusMutation.isPending}
                        onClick={() => statusMutation.mutate({ id: board.id, status: action.to })}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex min-h-7 items-center justify-between gap-3">
            <p className="text-2xs text-muted-foreground">
              {boardsQuery.isPending
                ? "Loading boards..."
                : total === 0
                  ? "No boards match."
                  : `Showing ${NUMBER.format(boards.length)} of ${NUMBER.format(total)} boards`}
            </p>
            {boards.length < total ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={boardsQuery.isFetching}
                onClick={() => setLimit((current) => current + PAGE_STEP)}
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                Show {NUMBER.format(Math.min(PAGE_STEP, total - boards.length))} more
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
