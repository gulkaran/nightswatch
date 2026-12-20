import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import {
  EMPTY_FINDINGS_FILTER,
  type FilterAttributeKey,
  type FindingsFacets,
  type FindingsFilterState,
  type FindingsSort,
  SALARY_FILTER_OPTIONS,
  SCORE_FILTER_OPTIONS,
  type SalaryFilterOption,
  type ScoreFilterOption,
  type WorkMode,
  countActiveFilters,
} from "@/lib/findings-filter";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpNarrowWide,
  Building2,
  Check,
  ChevronRight,
  Clock,
  DollarSign,
  Laptop,
  ListFilter,
  MapPin,
  Search,
  Star,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface AttributeSpec {
  key: FilterAttributeKey;
  label: string;
  icon: typeof Building2;
  searchable: boolean;
  searchPlaceholder: string;
}

const ATTRIBUTE_SPECS: readonly AttributeSpec[] = [
  {
    key: "company",
    label: "Company",
    icon: Building2,
    searchable: true,
    searchPlaceholder: "Search company...",
  },
  {
    key: "location",
    label: "Location",
    icon: MapPin,
    searchable: true,
    searchPlaceholder: "Search location...",
  },
  {
    key: "workMode",
    label: "Work mode",
    icon: Laptop,
    searchable: false,
    searchPlaceholder: "",
  },
  {
    key: "salary",
    label: "Salary",
    icon: DollarSign,
    searchable: false,
    searchPlaceholder: "",
  },
  {
    key: "minScore",
    label: "Match score",
    icon: Star,
    searchable: false,
    searchPlaceholder: "",
  },
];

function getAttributeSpec(key: FilterAttributeKey): AttributeSpec {
  const spec = ATTRIBUTE_SPECS.find((item) => item.key === key);
  if (!spec) {
    throw new Error(`Unknown filter attribute: ${key}`);
  }
  return spec;
}

function getSelectedCount(filter: FindingsFilterState, key: FilterAttributeKey): number {
  switch (key) {
    case "company":
      return filter.companies.length;
    case "location":
      return filter.locations.length;
    case "workMode":
      return filter.workModes.length;
    case "salary":
      return filter.salary ? 1 : 0;
    case "minScore":
      return filter.minScore ? 1 : 0;
  }
}

function toggleInList<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function CheckboxIndicator({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
        checked
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-transparent text-transparent",
      )}
      aria-hidden="true"
    >
      <Check className="h-3 w-3 stroke-[2.5]" />
    </span>
  );
}

interface FloatingPopoverProps {
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  align?: "left" | "right";
  widthClass?: string;
  onClose: () => void;
  children: ReactNode;
}

function FloatingPopover({
  anchorRef,
  open,
  align = "left",
  widthClass = "w-72",
  onClose,
  children,
}: FloatingPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const update = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popoverWidth = popoverRef.current?.offsetWidth ?? 288;
      const rawLeft = align === "right" ? rect.right - popoverWidth : rect.left;
      const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - popoverWidth - 8));
      const estimatedHeight = popoverRef.current?.offsetHeight ?? 320;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estimatedHeight && rect.top > estimatedHeight
          ? Math.max(8, rect.top - estimatedHeight - 6)
          : Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - estimatedHeight - 8));
      setCoords({ top, left: clampedLeft });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const observer =
      typeof ResizeObserver !== "undefined" && popoverRef.current
        ? new ResizeObserver(update)
        : null;
    if (observer && popoverRef.current) {
      observer.observe(popoverRef.current);
    }
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      observer?.disconnect();
    };
  }, [open, anchorRef, align]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const focusable = popoverRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      focusable?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        anchorRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      ref={popoverRef}
      style={coords ? { top: coords.top, left: coords.left } : { top: -9999, left: -9999 }}
      className={cn("dropdown-glass fixed z-50 overflow-hidden rounded-xl shadow-2xl", widthClass)}
    >
      {children}
    </div>,
    document.body,
  );
}

function AttributeValuePicker({
  attribute,
  facets,
  filter,
  onChange,
  showSearch = true,
}: {
  attribute: FilterAttributeKey;
  facets: FindingsFacets;
  filter: FindingsFilterState;
  onChange: (next: FindingsFilterState) => void;
  showSearch?: boolean;
}) {
  const spec = getAttributeSpec(attribute);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const focusable = containerRef.current?.querySelector<HTMLElement>(
        "input:not([disabled]), button:not([disabled])",
      );
      focusable?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={containerRef} className="flex flex-col">
      {showSearch && spec.searchable ? (
        <div className="border-b border-border/60 p-2">
          <div className="relative flex items-center">
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={spec.searchPlaceholder}
              className="w-full rounded-lg border border-border/80 bg-background/60 py-1.5 pr-7 pl-2.5 text-xs text-foreground placeholder:text-placeholder focus:border-ring focus:outline-none"
            />
            <Search
              className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-icon-muted"
              aria-hidden="true"
            />
          </div>
        </div>
      ) : null}

      <div className="max-h-60 overflow-y-auto p-1">
        {attribute === "company" ? (
          (() => {
            const visible = facets.companies.filter(
              (item) => query.length === 0 || item.value.toLowerCase().includes(query),
            );
            if (visible.length === 0) {
              return (
                <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                  No matching companies
                </div>
              );
            }
            return visible.map((item) => {
              const checked = filter.companies.includes(item.value);
              return (
                <button
                  key={item.value}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  onClick={() =>
                    onChange({
                      ...filter,
                      companies: toggleInList(filter.companies, item.value),
                    })
                  }
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <CheckboxIndicator checked={checked} />
                    <CompanyAvatar
                      company={item.value}
                      logoUrl={item.logoUrl}
                      className="h-4 w-4 rounded text-[9px]"
                    />
                    <span className="truncate">{item.value}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                    {item.count}
                  </span>
                </button>
              );
            });
          })()
        ) : attribute === "location" ? (
          (() => {
            const visible = facets.locations.filter(
              (item) =>
                query.length === 0 ||
                item.label.toLowerCase().includes(query) ||
                item.searchText.includes(query),
            );
            if (visible.length === 0) {
              return (
                <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                  No matching locations
                </div>
              );
            }
            return visible.map((item) => {
              const checked = filter.locations.includes(item.value);
              return (
                <button
                  key={item.value}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  onClick={() =>
                    onChange({
                      ...filter,
                      locations: toggleInList(filter.locations, item.value),
                    })
                  }
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <CheckboxIndicator checked={checked} />
                    <span className="truncate">{item.label}</span>
                    {item.kind === "country" ? (
                      <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                        Country
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                    {item.count}
                  </span>
                </button>
              );
            });
          })()
        ) : attribute === "workMode" ? (
          facets.workModes.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
              No work modes available
            </div>
          ) : (
            facets.workModes.map((item) => {
              const checked = filter.workModes.includes(item.value as WorkMode);
              return (
                <button
                  key={item.value}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  onClick={() =>
                    onChange({
                      ...filter,
                      workModes: toggleInList(filter.workModes, item.value as WorkMode),
                    })
                  }
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <CheckboxIndicator checked={checked} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                    {item.count}
                  </span>
                </button>
              );
            })
          )
        ) : attribute === "salary" ? (
          facets.salaries.map((item) => {
            const checked = filter.salary === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                onClick={() =>
                  onChange({
                    ...filter,
                    salary: checked ? null : (item.value as SalaryFilterOption),
                  })
                }
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <CheckboxIndicator checked={checked} />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                  {item.count}
                </span>
              </button>
            );
          })
        ) : (
          facets.scores.map((item) => {
            const checked = filter.minScore === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                onClick={() =>
                  onChange({
                    ...filter,
                    minScore: checked ? null : (item.value as ScoreFilterOption),
                  })
                }
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <CheckboxIndicator checked={checked} />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                  {item.count}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function triggerClass(active: boolean) {
  return cn(
    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "border-border bg-accent/80 text-foreground"
      : "border-border/80 bg-transparent text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
  );
}

const sortOptions = {
  posted: { label: "Time posted", icon: Clock },
  score: { label: "Score", icon: Star },
};

function hasCustomSort(sort: FindingsSort) {
  const defaults = EMPTY_FINDINGS_FILTER.sort;
  return sort.field !== defaults.field || sort.direction !== defaults.direction;
}

export function FindingsSortControls({
  filter,
  onChange,
}: {
  filter: FindingsFilterState;
  onChange: (next: FindingsFilterState) => void;
}) {
  const { sort } = filter;
  const ascending = sort.direction === "asc";
  const option = sortOptions[sort.field];
  const DirectionIcon = ascending ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  const action = ascending ? "Sort descending" : "Sort ascending";

  return (
    <>
      <Select
        value={sort.field}
        onValueChange={(field) => {
          if (field === "posted" || field === "score") {
            onChange({ ...filter, sort: { ...sort, field } });
          }
        }}
      >
        <SelectTrigger
          aria-label={`Sort by ${option.label}`}
          className={cn(
            triggerClass(hasCustomSort(sort)),
            "data-[state=open]:bg-accent/80 data-[state=open]:text-foreground",
          )}
        >
          <option.icon className="h-3.5 w-3.5" aria-hidden="true" />
          Sort by
        </SelectTrigger>
        <SelectContent align="end">
          {Object.entries(sortOptions).map(([field, { label, icon: Icon }]) => (
            <SelectItem key={field} value={field}>
              <span className="flex items-center gap-2">
                <Icon className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
                {label}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        variant="outline"
        size="icon"
        className={cn(triggerClass(false), "px-0")}
        aria-label={action}
        title={action}
        onClick={() =>
          onChange({ ...filter, sort: { ...sort, direction: ascending ? "desc" : "asc" } })
        }
      >
        <DirectionIcon className="h-4 w-4" aria-hidden="true" />
      </Button>
    </>
  );
}

/**
 * The "Filters" trigger button and its two-level attribute/value popover menu.
 */
export function FindingsFilterButton({
  facets,
  filter,
  onChange,
}: {
  facets: FindingsFacets;
  filter: FindingsFilterState;
  onChange: (next: FindingsFilterState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeAttribute, setActiveAttribute] = useState<FilterAttributeKey | null>(null);
  const [attributeSearch, setAttributeSearch] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeCount = countActiveFilters(filter);

  const closeMenu = () => {
    setOpen(false);
    setActiveAttribute(null);
    setAttributeSearch("");
  };

  const filteredSpecs = ATTRIBUTE_SPECS.filter((spec) => {
    const q = attributeSearch.trim().toLowerCase();
    return q.length === 0 || spec.label.toLowerCase().includes(q);
  });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            setOpen(true);
          }
        }}
        className={triggerClass(open || activeCount > 0)}
      >
        <ListFilter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Filters</span>
        {activeCount > 0 ? (
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-muted px-1 tabular-nums text-[11px] font-medium text-foreground">
            {activeCount}
          </span>
        ) : null}
      </button>

      <FloatingPopover
        anchorRef={triggerRef}
        open={open}
        align="right"
        widthClass="w-72"
        onClose={closeMenu}
      >
        {activeAttribute === null ? (
          <div className="flex flex-col">
            <div className="flex items-center justify-between border-b border-border/60 px-3 py-2.5">
              <span className="text-[13px] font-semibold text-foreground">Filters</span>
              <button
                type="button"
                aria-label="Close filters"
                onClick={closeMenu}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-icon-muted hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-2">
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={attributeSearch}
                  onChange={(event) => setAttributeSearch(event.target.value)}
                  placeholder="Search attributes..."
                  className="w-full rounded-lg border border-border/80 bg-background/60 py-1.5 pr-7 pl-2.5 text-xs text-foreground placeholder:text-placeholder focus:border-ring focus:outline-none"
                />
                <Search
                  className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-icon-muted"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div className="px-3 pt-1 pb-1.5 text-[11px] font-medium text-muted-foreground">
              Role attributes
            </div>

            <div className="p-1 pt-0" role="menu">
              {filteredSpecs.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                  No matching attributes
                </div>
              ) : (
                filteredSpecs.map((spec) => {
                  const Icon = spec.icon;
                  const count = getSelectedCount(filter, spec.key);
                  return (
                    <button
                      key={spec.key}
                      type="button"
                      role="menuitem"
                      onClick={() => setActiveAttribute(spec.key)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-foreground/[0.06]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
                        <span className="truncate">{spec.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {count > 0 ? (
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5 tabular-nums text-[11px] font-medium text-foreground">
                            {count}
                          </span>
                        ) : null}
                        <ChevronRight className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col">
            {(() => {
              const spec = getAttributeSpec(activeAttribute);
              const Icon = spec.icon;
              return (
                <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2">
                  <button
                    type="button"
                    onClick={() => setActiveAttribute(null)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
                    <Icon className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
                    <span>{spec.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Close filters"
                    onClick={closeMenu}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-icon-muted hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })()}
            <AttributeValuePicker
              attribute={activeAttribute}
              facets={facets}
              filter={filter}
              onChange={onChange}
            />
          </div>
        )}
      </FloatingPopover>
    </>
  );
}

function FilterChip({
  children,
  removeLabel,
  onRemove,
}: {
  children: ReactNode;
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <div className="inline-flex max-w-full items-stretch overflow-hidden rounded-lg border border-border/80 bg-card/70 text-xs">
      {children}
      <button
        type="button"
        aria-label={removeLabel}
        onClick={onRemove}
        className="inline-flex shrink-0 cursor-pointer items-center justify-center border-l border-border/80 px-1.5 text-icon-muted hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function InteractiveFilterChip({
  attribute,
  operator,
  valueContent,
  facets,
  filter,
  onChange,
  onRemove,
}: {
  attribute: FilterAttributeKey;
  operator: "is" | "is in";
  valueContent: ReactNode;
  facets: FindingsFacets;
  filter: FindingsFilterState;
  onChange: (next: FindingsFilterState) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const valueButtonRef = useRef<HTMLButtonElement>(null);
  const spec = getAttributeSpec(attribute);
  const Icon = spec.icon;

  return (
    <FilterChip removeLabel={`Remove ${spec.label} filter`} onRemove={onRemove}>
      <span className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
        <span className="font-medium text-foreground/90">{spec.label}</span>
        <span>{operator}</span>
      </span>

      <button
        ref={valueButtonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex min-w-0 cursor-pointer items-center gap-1.5 border-l border-border/80 px-2.5 py-1 font-medium text-foreground hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open && "bg-accent/80",
        )}
      >
        {valueContent}
      </button>

      <FloatingPopover
        anchorRef={valueButtonRef}
        open={open}
        align="left"
        widthClass="w-64"
        onClose={() => setOpen(false)}
      >
        <AttributeValuePicker
          attribute={attribute}
          facets={facets}
          filter={filter}
          onChange={onChange}
        />
      </FloatingPopover>
    </FilterChip>
  );
}

function summarizeValues(values: readonly string[], maxShown = 2): string {
  if (values.length <= maxShown) {
    return values.join(", ");
  }
  return `${values.slice(0, maxShown).join(", ")} +${values.length - maxShown}`;
}

/**
 * Renders the row of active, directly-editable filter chips plus a Clear action.
 */
export function ActiveFilterChips({
  facets,
  filter,
  onChange,
  onClear,
}: {
  facets: FindingsFacets;
  filter: FindingsFilterState;
  onChange: (next: FindingsFilterState) => void;
  onClear: () => void;
}) {
  const activeCount = countActiveFilters(filter);
  const sorted = hasCustomSort(filter.sort);
  const sortOption = sortOptions[filter.sort.field];
  if (activeCount === 0 && !sorted) {
    return null;
  }

  const companyLogoMap = new Map(facets.companies.map((c) => [c.value, c.logoUrl]));
  const salaryLabel =
    SALARY_FILTER_OPTIONS.find((item) => item.value === filter.salary)?.label ?? filter.salary;
  const scoreLabel =
    SCORE_FILTER_OPTIONS.find((item) => item.value === filter.minScore)?.label ?? filter.minScore;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {filter.companies.length > 0 ? (
        <InteractiveFilterChip
          attribute="company"
          operator={filter.companies.length > 1 ? "is in" : "is"}
          facets={facets}
          filter={filter}
          onChange={onChange}
          onRemove={() => onChange({ ...filter, companies: [] })}
          valueContent={
            <>
              <span className="flex shrink-0 items-center -space-x-1">
                {filter.companies.slice(0, 2).map((company) => (
                  <CompanyAvatar
                    key={company}
                    company={company}
                    logoUrl={companyLogoMap.get(company) ?? null}
                    className="h-4 w-4 rounded ring-1 ring-background text-[8px]"
                  />
                ))}
              </span>
              <span className="max-w-[200px] truncate">{summarizeValues(filter.companies)}</span>
            </>
          }
        />
      ) : null}

      {filter.locations.length > 0 ? (
        <InteractiveFilterChip
          attribute="location"
          operator={filter.locations.length > 1 ? "is in" : "is"}
          facets={facets}
          filter={filter}
          onChange={onChange}
          onRemove={() => onChange({ ...filter, locations: [] })}
          valueContent={
            <span className="max-w-[220px] truncate">{summarizeValues(filter.locations)}</span>
          }
        />
      ) : null}

      {filter.workModes.length > 0 ? (
        <InteractiveFilterChip
          attribute="workMode"
          operator={filter.workModes.length > 1 ? "is in" : "is"}
          facets={facets}
          filter={filter}
          onChange={onChange}
          onRemove={() => onChange({ ...filter, workModes: [] })}
          valueContent={
            <span className="max-w-[180px] truncate">{summarizeValues(filter.workModes, 3)}</span>
          }
        />
      ) : null}

      {filter.salary !== null ? (
        <InteractiveFilterChip
          attribute="salary"
          operator="is"
          facets={facets}
          filter={filter}
          onChange={onChange}
          onRemove={() => onChange({ ...filter, salary: null })}
          valueContent={<span>{salaryLabel}</span>}
        />
      ) : null}

      {filter.minScore !== null ? (
        <InteractiveFilterChip
          attribute="minScore"
          operator="is"
          facets={facets}
          filter={filter}
          onChange={onChange}
          onRemove={() => onChange({ ...filter, minScore: null })}
          valueContent={<span>{scoreLabel}</span>}
        />
      ) : null}

      {sorted ? (
        <FilterChip
          removeLabel="Remove sort"
          onRemove={() => onChange({ ...filter, sort: EMPTY_FINDINGS_FILTER.sort })}
        >
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 font-medium text-foreground/90">
            <sortOption.icon className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
            {sortOption.label}
          </span>
          <span className="border-l border-border/80 px-2.5 py-1 font-medium text-foreground">
            {filter.sort.direction === "asc" ? "Ascending" : "Descending"}
          </span>
        </FilterChip>
      ) : null}

      <button
        type="button"
        onClick={onClear}
        className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Clear
      </button>
    </div>
  );
}
