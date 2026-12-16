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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Radar } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { SettingsSelect } from "./SettingsPrimitives";

const LIST_LIMIT = 50;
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
    return (
      <p className="text-xs text-muted-foreground">
        No harvest yet. A harvest reads Common Crawl and probes each new board, which takes several
        minutes.
      </p>
    );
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

export function JobBoardsSection() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | BoardStatus>("all");
  const [newBoard, setNewBoard] = useState("");
  const [newBoardSource, setNewBoardSource] = useState<AtsSourceId>("greenhouse");
  const debouncedSearch = useDebounced(search.trim(), 250);
  const listFilters = {
    q: debouncedSearch,
    status: statusFilter === "all" ? undefined : statusFilter,
  };

  const summaryQuery = useQuery({
    queryKey: queryKeys.boardsSummary,
    queryFn: () => fetchBoardsSummary(),
    refetchInterval: (query) =>
      query.state.data?.latestHarvest?.status === "running" ? 3_000 : false,
  });
  const boardsQuery = useQuery({
    queryKey: queryKeys.boards(listFilters),
    queryFn: () => fetchBoards({ ...listFilters, limit: LIST_LIMIT }),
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
  const boards = boardsQuery.data?.boards ?? [];
  const total = boardsQuery.data?.total ?? 0;

  return (
    <section className="space-y-2.5" aria-labelledby="job-boards-heading">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 id="job-boards-heading" className="text-[13px] font-medium text-foreground">
            Job boards
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Boards polled on every scan. A harvest finds more on Common Crawl and keeps those with
            North America postings.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={harvestRunning || harvestMutation.isPending}
          onClick={() => harvestMutation.mutate()}
        >
          <Radar className="h-3.5 w-3.5" aria-hidden="true" />
          {harvestRunning ? "Harvesting..." : "Harvest boards"}
        </Button>
      </div>

      <div className="divide-y divide-border rounded-xl border border-border bg-card/60">
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full text-xs" aria-label="Board counts by source">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pb-1.5 text-left font-medium">Source</th>
                <th className="pb-1.5 text-right font-medium">Active</th>
                <th className="pb-1.5 text-right font-medium">Cooling down</th>
                <th className="pb-1.5 text-right font-medium">Paused</th>
                <th className="pb-1.5 text-right font-medium">Retired</th>
              </tr>
            </thead>
            <tbody className="tabular-nums text-foreground">
              {(summaryQuery.data?.sources ?? []).map((counts) => (
                <tr key={counts.source}>
                  <td className="py-0.5">{SOURCE_REGISTRY[counts.source].label}</td>
                  <td className="py-0.5 text-right">{NUMBER.format(counts.active)}</td>
                  <td className="py-0.5 text-right">{NUMBER.format(counts.coolingDown)}</td>
                  <td className="py-0.5 text-right">{NUMBER.format(counts.paused)}</td>
                  <td className="py-0.5 text-right">{NUMBER.format(counts.retired)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1 px-4 py-3">
          <HarvestStatus run={harvest} />
          {harvestMutation.error ? (
            <p className="text-xs text-error-foreground" role="alert">
              {harvestMutation.error.message}
            </p>
          ) : null}
        </div>

        <form className="space-y-2 px-4 py-3" onSubmit={handleAdd}>
          <label htmlFor="add-board" className="text-xs font-medium text-foreground">
            Add a board
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="add-board"
              size="sm"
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
              type="submit"
              disabled={addMutation.isPending || newBoard.trim() === ""}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {addMutation.isPending ? "Adding..." : "Add board"}
            </Button>
          </div>
          {addMutation.error ? (
            <p className="text-xs text-error-foreground" role="alert">
              {addMutation.error.message}
            </p>
          ) : null}
        </form>

        <div className="space-y-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              size="sm"
              type="search"
              aria-label="Search boards"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by company or token"
              className="min-w-0 flex-1"
            />
            <SettingsSelect
              ariaLabel="Filter boards by status"
              value={statusFilter}
              options={STATUS_FILTERS}
              onChange={(value) => setStatusFilter(value as "all" | BoardStatus)}
            />
          </div>
          <ul className="divide-y divide-border" aria-label="Boards">
            {boards.map((board) => {
              const health = boardHealth(board);
              return (
                <li key={board.id} className="flex items-center justify-between gap-3 py-2">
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
          <p className="text-2xs text-muted-foreground">
            {boardsQuery.isPending
              ? "Loading boards..."
              : total === 0
                ? "No boards match."
                : `Showing ${NUMBER.format(boards.length)} of ${NUMBER.format(total)} boards.`}
          </p>
        </div>
      </div>
    </section>
  );
}
