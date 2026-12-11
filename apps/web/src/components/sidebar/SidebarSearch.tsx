import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { AtsSourceIdSchema, SOURCE_REGISTRY, type SourceId } from "@nightswatch/shared";
import { Check, ListFilter, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type SidebarStatusFacet = "needs_input" | "working" | "submitted";

export interface SidebarFilterState {
  statuses: SidebarStatusFacet[];
  source: SourceId[];
  companies: string[];
}

export const EMPTY_SIDEBAR_FILTERS: SidebarFilterState = {
  statuses: [],
  source: [],
  companies: [],
};

export function countActiveSidebarFilters(filters: SidebarFilterState): number {
  return filters.statuses.length + filters.source.length + filters.companies.length;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: SidebarStatusFacet; label: string }> = [
  { value: "needs_input", label: "Needs Input" },
  { value: "working", label: "Working" },
  { value: "submitted", label: "Submitted" },
];

/** Company sources are left out because the Company facet already covers them. */
const ATS_OPTIONS: ReadonlyArray<{ value: SourceId; label: string }> =
  AtsSourceIdSchema.options.map((source) => ({
    value: source,
    label: SOURCE_REGISTRY[source].label,
  }));

function toggleValue<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function FilterChip({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "border-primary bg-accent text-foreground"
          : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {selected ? <Check className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{label}</span>
    </button>
  );
}

export function SidebarSearch({
  value,
  onChange,
  filters,
  onFiltersChange,
  availableCompanies,
}: {
  value: string;
  onChange: (value: string) => void;
  filters: SidebarFilterState;
  onFiltersChange: (filters: SidebarFilterState) => void;
  availableCompanies: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeCount = countActiveSidebarFilters(filters);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative px-2">
      <div className="flex items-center gap-1">
        <Input
          type="search"
          variant="ghost"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onChange("");
              event.currentTarget.blur();
            }
          }}
          placeholder="Search"
          aria-label="Search applications"
          startIcon={<Search />}
          className="min-w-0 flex-1"
        />
        <div className="relative shrink-0">
          <Button
            variant={open || activeCount > 0 ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label="Filter applications"
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen((prev) => !prev)}
          >
            <ListFilter aria-hidden="true" />
          </Button>
          {activeCount > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground"
            >
              {activeCount}
            </span>
          ) : null}
        </div>
      </div>

      {open ? (
        <dialog
          open
          aria-label="Filter applications"
          className="absolute top-full right-2 left-2 z-30 m-0 mt-1.5 w-auto rounded-lg border border-border bg-card p-3 text-foreground shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">Filter sidebar</span>
            {activeCount > 0 ? (
              <button
                type="button"
                onClick={() => onFiltersChange(EMPTY_SIDEBAR_FILTERS)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Clear all
              </button>
            ) : null}
          </div>

          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">Status</div>
              <div className="flex flex-wrap gap-1.5">
                {STATUS_OPTIONS.map((option) => (
                  <FilterChip
                    key={option.value}
                    label={option.label}
                    selected={filters.statuses.includes(option.value)}
                    onClick={() =>
                      onFiltersChange({
                        ...filters,
                        statuses: toggleValue(filters.statuses, option.value),
                      })
                    }
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">ATS Board</div>
              <div className="flex flex-wrap gap-1.5">
                {ATS_OPTIONS.map((option) => (
                  <FilterChip
                    key={option.value}
                    label={option.label}
                    selected={filters.source.includes(option.value)}
                    onClick={() =>
                      onFiltersChange({
                        ...filters,
                        source: toggleValue(filters.source, option.value),
                      })
                    }
                  />
                ))}
              </div>
            </div>

            {availableCompanies.length > 0 ? (
              <div>
                <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">Company</div>
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {availableCompanies.map((company) => (
                    <FilterChip
                      key={company}
                      label={company}
                      selected={filters.companies.includes(company)}
                      onClick={() =>
                        onFiltersChange({
                          ...filters,
                          companies: toggleValue(filters.companies, company),
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
