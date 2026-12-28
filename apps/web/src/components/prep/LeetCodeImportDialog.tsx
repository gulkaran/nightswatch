import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type PrepCatalogParams,
  fetchPrepCatalog,
  importLeetCodeProblem,
  prepQueryKeys,
} from "@/lib/prep-api";
import type { PrepCatalogProblem } from "@nightswatch/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Link2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { DifficultyBadge } from "./PrepBadges";
import { DebouncedSearch, FilterSelect } from "./PrepFilterBar";

const CATALOG_LIMIT = 200;

function ProblemRow({
  problem,
  disabled,
  onSelect,
}: { problem: PrepCatalogProblem; disabled: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
      >
        <span className="w-10 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
          {problem.leetcodeNumber}
        </span>
        <span className="min-w-0 truncate font-medium">{problem.title}</span>
        {problem.existingPageId ? (
          <span
            className="flex shrink-0 items-center gap-1 text-2xs text-success-foreground"
            title="Already in Nightswatch"
          >
            <CircleCheck className="size-3.5" aria-hidden="true" />
            Added
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-2.5">
          <span className="hidden text-2xs text-muted-foreground sm:inline">{problem.pattern}</span>
          <DifficultyBadge difficulty={problem.difficulty} />
        </span>
      </button>
    </li>
  );
}

export function LeetCodeImportDialog({
  onClose,
  onOpenPage,
  beforeImport,
}: {
  onClose: () => void;
  onOpenPage: (pageId: string) => void;
  /** Settles unsaved edits first, since importing also changes the track's document. */
  beforeImport: () => Promise<boolean>;
}) {
  const queryClient = useQueryClient();
  const [pasted, setPasted] = useState("");
  const [filters, setFilters] = useState<PrepCatalogParams>({});
  const params = { ...filters, limit: CATALOG_LIMIT };
  const [onSearch] = useState(
    () => (q: string) => setFilters((prev) => ({ ...prev, q: q || undefined })),
  );

  const catalogQuery = useQuery({
    queryKey: prepQueryKeys.catalog(params),
    queryFn: () => fetchPrepCatalog(params),
    placeholderData: keepPreviousData,
  });
  const importMutation = useMutation({
    mutationFn: async (urlOrSlug: string) => {
      if (!(await beforeImport())) throw new Error("Your notes are not saved yet. Try again.");
      return importLeetCodeProblem({ urlOrSlug });
    },
    onSuccess: ({ page }) => {
      queryClient.setQueryData(prepQueryKeys.page(page.page.id), page);
      void queryClient.invalidateQueries({ queryKey: ["prep-track", "dsa"] });
      void queryClient.invalidateQueries({ queryKey: ["prep-catalog"] });
      onOpenPage(page.page.id);
    },
  });

  const submitPasted = (event: FormEvent) => {
    event.preventDefault();
    if (pasted.trim()) importMutation.mutate(pasted.trim());
  };
  const catalog = catalogQuery.data;

  return (
    <Dialog label="Import problem" title="Import Problem" onClose={onClose}>
      <div className="flex h-[min(34rem,72vh)] flex-col gap-3 p-4">
        <form onSubmit={submitPasted} className="flex gap-2">
          <Input
            variant="subtle"
            className="flex-1"
            startIcon={<Link2 />}
            aria-label="LeetCode or NeetCode URL"
            placeholder="Paste a LeetCode or NeetCode URL, or a slug"
            autoFocus
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
          />
          <Button type="submit" disabled={!pasted.trim() || importMutation.isPending}>
            {importMutation.isPending ? "Importing..." : "Import"}
          </Button>
        </form>
        {importMutation.isError ? (
          <p role="alert" className="text-xs text-error-foreground">
            {importMutation.error.message}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
          <DebouncedSearch
            label="Search the NeetCode catalog"
            placeholder="Search problems..."
            className="min-w-40 flex-1"
            value={filters.q ?? ""}
            onChange={onSearch}
          />
          <FilterSelect
            label="Pattern"
            value={filters.pattern}
            options={(catalog?.patterns ?? []).map((value) => ({ value, label: value }))}
            onChange={(pattern) => setFilters((prev) => ({ ...prev, pattern }))}
          />
        </div>
        <div className="-mt-1 flex flex-wrap items-center gap-1">
          {[undefined, ...(catalog?.lists ?? [])].map((list) => (
            <Button
              key={list ?? "all"}
              size="sm"
              variant={filters.list === list ? "secondary" : "ghost"}
              aria-pressed={filters.list === list}
              onClick={() => setFilters((prev) => ({ ...prev, list }))}
            >
              {list ?? "All"}
            </Button>
          ))}
        </div>

        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
          {catalog ? (
            catalog.problems.length > 0 ? (
              <ul>
                {catalog.problems.map((problem) => (
                  <ProblemRow
                    key={problem.slug}
                    problem={problem}
                    disabled={importMutation.isPending}
                    onSelect={() =>
                      problem.existingPageId
                        ? onOpenPage(problem.existingPageId)
                        : importMutation.mutate(problem.slug)
                    }
                  />
                ))}
              </ul>
            ) : (
              <p className="py-10 text-center text-xs text-muted-foreground">
                No problems match. Paste a link above to import any LeetCode problem.
              </p>
            )
          ) : catalogQuery.isError ? (
            <p role="alert" className="px-2 text-xs text-error-foreground">
              Unable to load the catalog: {catalogQuery.error.message}
              <Button size="sm" variant="ghost" onClick={() => void catalogQuery.refetch()}>
                Retry
              </Button>
            </p>
          ) : (
            <div className="space-y-1 px-2">
              {["a", "b", "c", "d", "e", "f"].map((id) => (
                <Skeleton key={id} className="h-8" />
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
