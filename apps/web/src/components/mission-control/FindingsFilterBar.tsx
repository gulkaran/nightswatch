import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { APPLICATION_STATUS_LABELS } from "@/lib/application-status";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/date-key";
import {
  DEFAULT_ROLE_SORT,
  type DateFilter,
  FILTER_ATTRIBUTES,
  type FilterAttributeKey,
  RELATIVE_DATE_OPTIONS,
  type RoleFacets,
  type RoleFilterState,
  type RoleSort,
  SALARY_FILTER_OPTIONS,
  SCORE_FILTER_OPTIONS,
  clearAttribute,
  countActiveFilters,
  countSelected,
} from "@/lib/findings-filter";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpNarrowWide,
  Building2,
  Calendar,
  Check,
  ChevronRight,
  CircleDot,
  Clock,
  DollarSign,
  Laptop,
  ListFilter,
  type LucideIcon,
  MapPin,
  Search,
  Star,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDayPicker } from "./CalendarDayPicker";

const ATTRIBUTE_SPECS: Record<
  FilterAttributeKey,
  { label: string; icon: LucideIcon; searchPlaceholder?: string }
> = {
  company: { label: "Company", icon: Building2, searchPlaceholder: "Search company..." },
  location: { label: "Location", icon: MapPin, searchPlaceholder: "Search location..." },
  workMode: { label: "Work mode", icon: Laptop },
  salary: { label: "Salary", icon: DollarSign },
  minScore: { label: "Match score", icon: Star },
  date: { label: "Date", icon: Calendar },
  status: { label: "Status", icon: CircleDot },
};

interface RoleFilterProps {
  facets: RoleFacets;
  filter: RoleFilterState;
  onChange: (next: RoleFilterState) => void;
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

function FilterOption({
  type,
  checked,
  count,
  onSelect,
  children,
}: {
  type: "checkbox" | "radio";
  checked: boolean;
  count: number;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={type === "checkbox" ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={checked}
      onClick={onSelect}
      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-foreground/[0.06]"
    >
      <span className="flex min-w-0 items-center gap-2">
        <CheckboxIndicator checked={checked} />
        {children}
      </span>
      <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">{count}</span>
    </button>
  );
}

function NoOptions({ children }: { children: ReactNode }) {
  return <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">{children}</div>;
}

function AttributeOptions({
  attribute,
  query,
  facets,
  filter,
  onChange,
}: RoleFilterProps & { attribute: FilterAttributeKey; query: string }) {
  switch (attribute) {
    case "company": {
      const visible = facets.companies.filter((item) => item.value.toLowerCase().includes(query));
      if (visible.length === 0) return <NoOptions>No matching companies</NoOptions>;
      return visible.map((item) => (
        <FilterOption
          key={item.value}
          type="checkbox"
          checked={filter.companies.includes(item.value)}
          count={item.count}
          onSelect={() =>
            onChange({ ...filter, companies: toggleInList(filter.companies, item.value) })
          }
        >
          <CompanyAvatar
            company={item.value}
            logoUrl={item.logoUrl}
            className="h-4 w-4 rounded text-[9px]"
          />
          <span className="truncate">{item.value}</span>
        </FilterOption>
      ));
    }
    case "location": {
      const visible = facets.locations.filter(
        (item) => item.label.toLowerCase().includes(query) || item.searchText.includes(query),
      );
      if (visible.length === 0) return <NoOptions>No matching locations</NoOptions>;
      return visible.map((item) => (
        <FilterOption
          key={item.value}
          type="checkbox"
          checked={filter.locations.includes(item.value)}
          count={item.count}
          onSelect={() =>
            onChange({ ...filter, locations: toggleInList(filter.locations, item.value) })
          }
        >
          <span className="truncate">{item.label}</span>
          {item.kind === "country" ? (
            <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
              Country
            </span>
          ) : null}
        </FilterOption>
      ));
    }
    case "workMode":
      if (facets.workModes.length === 0) return <NoOptions>No work modes available</NoOptions>;
      return facets.workModes.map((item) => (
        <FilterOption
          key={item.value}
          type="checkbox"
          checked={filter.workModes.includes(item.value)}
          count={item.count}
          onSelect={() =>
            onChange({ ...filter, workModes: toggleInList(filter.workModes, item.value) })
          }
        >
          <span className="truncate">{item.label}</span>
        </FilterOption>
      ));
    case "status":
      return facets.statuses.map((item) => (
        <FilterOption
          key={item.value}
          type="checkbox"
          checked={filter.statuses.includes(item.value)}
          count={item.count}
          onSelect={() =>
            onChange({ ...filter, statuses: toggleInList(filter.statuses, item.value) })
          }
        >
          <span className="truncate">{item.label}</span>
        </FilterOption>
      ));
    case "salary":
      return facets.salaries.map((item) => {
        const checked = filter.salary === item.value;
        return (
          <FilterOption
            key={item.value}
            type="radio"
            checked={checked}
            count={item.count}
            onSelect={() => onChange({ ...filter, salary: checked ? null : item.value })}
          >
            <span className="truncate">{item.label}</span>
          </FilterOption>
        );
      });
    case "minScore":
      return facets.scores.map((item) => {
        const checked = filter.minScore === item.value;
        return (
          <FilterOption
            key={item.value}
            type="radio"
            checked={checked}
            count={item.count}
            onSelect={() => onChange({ ...filter, minScore: checked ? null : item.value })}
          >
            <span className="truncate">{item.label}</span>
          </FilterOption>
        );
      });
    case "date": {
      if (facets.date.mode === "calendar") {
        return (
          <CalendarDayPicker
            today={facets.date.today}
            selected={filter.date.mode === "calendar" ? filter.date.submittedDate : null}
            countByDay={facets.date.countByDay}
            onSelect={(submittedDate) =>
              onChange({ ...filter, date: { mode: "calendar", submittedDate } })
            }
          />
        );
      }
      const selected = filter.date.mode === "relative" ? filter.date.dateWindow : null;
      return facets.date.windows.map((item) => (
        <FilterOption
          key={item.value}
          type="radio"
          checked={selected === item.value}
          count={item.count}
          onSelect={() =>
            onChange({
              ...filter,
              date: {
                mode: "relative",
                dateWindow: selected === item.value ? null : item.value,
              },
            })
          }
        >
          <span className="truncate">{item.label}</span>
        </FilterOption>
      ));
    }
  }
}

function AttributeValuePicker({
  attribute,
  ...props
}: RoleFilterProps & { attribute: FilterAttributeKey }) {
  const { searchPlaceholder } = ATTRIBUTE_SPECS[attribute];
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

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
      {searchPlaceholder ? (
        <div className="border-b border-border/60 p-2">
          <div className="relative flex items-center">
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-lg border border-border/80 bg-background/60 py-1.5 pr-7 pl-2.5 text-xs text-foreground placeholder:text-placeholder focus:border-ring focus:outline-none"
            />
            <Search
              className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-icon-muted"
              aria-hidden="true"
            />
          </div>
        </div>
      ) : null}

      <div className="max-h-80 overflow-y-auto p-1">
        <AttributeOptions attribute={attribute} query={search.trim().toLowerCase()} {...props} />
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

function sortOptions(dateMode: DateFilter["mode"]) {
  return {
    date: { label: dateMode === "calendar" ? "Date submitted" : "Time posted", icon: Clock },
    score: { label: "Score", icon: Star },
  } satisfies Record<RoleSort["field"], { label: string; icon: LucideIcon }>;
}

function hasCustomSort(sort: RoleSort) {
  return sort.field !== DEFAULT_ROLE_SORT.field || sort.direction !== DEFAULT_ROLE_SORT.direction;
}

function RoleSortControls({ filter, onChange }: Omit<RoleFilterProps, "facets">) {
  const { sort } = filter;
  const ascending = sort.direction === "asc";
  const options = sortOptions(filter.date.mode);
  const option = options[sort.field];
  const DirectionIcon = ascending ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  const action = ascending ? "Sort descending" : "Sort ascending";

  return (
    <>
      <Select
        value={sort.field}
        onValueChange={(field) => {
          if (field === "date" || field === "score") {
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
          {Object.entries(options).map(([field, { label, icon: Icon }]) => (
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

export function RoleFilterToolbar({
  searchLabel,
  searchPlaceholder,
  ...props
}: RoleFilterProps & { searchLabel: string; searchPlaceholder: string }) {
  const { filter, onChange } = props;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-icon-muted"
          aria-hidden="true"
        />
        <input
          type="text"
          value={filter.query}
          onChange={(event) => onChange({ ...filter, query: event.target.value })}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          className="h-8 w-44 rounded-lg border border-border/80 bg-transparent py-1 pr-7 pl-8 text-xs text-foreground placeholder:text-placeholder transition-colors focus:border-ring focus:outline-none sm:w-52"
        />
        {filter.query.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onChange({ ...filter, query: "" })}
            className="absolute right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-icon-muted hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <RoleFilterButton {...props} />
        <RoleSortControls filter={filter} onChange={onChange} />
      </div>
    </div>
  );
}

export function NoMatchingRoles({ noun, onClear }: { noun: string; onClear: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-4 text-[13px] text-muted-foreground">
      <span>No {noun} match your current filters.</span>
      <Button variant="ghost" size="sm" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}

/**
 * The "Filters" trigger button and its two-level attribute/value popover menu.
 */
function RoleFilterButton({ facets, filter, onChange }: RoleFilterProps) {
  const [open, setOpen] = useState(false);
  const [activeAttribute, setActiveAttribute] = useState<FilterAttributeKey | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeCount = countActiveFilters(filter);

  const closeMenu = () => {
    setOpen(false);
    setActiveAttribute(null);
  };

  const attributes = FILTER_ATTRIBUTES.filter(
    (attribute) => attribute !== "status" || facets.statuses.length > 0,
  );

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

            <div className="p-1" role="menu">
              {attributes.map((attribute) => {
                const { label, icon: Icon } = ATTRIBUTE_SPECS[attribute];
                const count = countSelected(filter, attribute);
                return (
                  <button
                    key={attribute}
                    type="button"
                    role="menuitem"
                    onClick={() => setActiveAttribute(attribute)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-foreground/[0.06]"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
                      <span className="truncate">{label}</span>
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
              })}
            </div>
          </div>
        ) : (
          <div className="flex flex-col">
            {(() => {
              const spec = ATTRIBUTE_SPECS[activeAttribute];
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
  children,
  ...props
}: RoleFilterProps & { attribute: FilterAttributeKey; children: ReactNode }) {
  const { filter, onChange } = props;
  const [open, setOpen] = useState(false);
  const valueButtonRef = useRef<HTMLButtonElement>(null);
  const spec = ATTRIBUTE_SPECS[attribute];
  const Icon = spec.icon;

  return (
    <FilterChip
      removeLabel={`Remove ${spec.label} filter`}
      onRemove={() => onChange(clearAttribute(filter, attribute))}
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
        <span className="font-medium text-foreground/90">{spec.label}</span>
        <span>{countSelected(filter, attribute) > 1 ? "is in" : "is"}</span>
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
        {children}
      </button>

      <FloatingPopover
        anchorRef={valueButtonRef}
        open={open}
        align="left"
        widthClass="w-64"
        onClose={() => setOpen(false)}
      >
        <AttributeValuePicker attribute={attribute} {...props} />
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

function describeDate(filter: RoleFilterState, facets: RoleFacets): string | undefined {
  const { date } = filter;
  if (date.mode === "relative") {
    return RELATIVE_DATE_OPTIONS.find((item) => item.value === date.dateWindow)?.label;
  }
  if (date.submittedDate === null) return undefined;
  return formatDay(
    date.submittedDate,
    facets.date.mode === "calendar" ? facets.date.today : undefined,
  );
}

function SelectedValues({
  attribute,
  filter,
  facets,
}: Omit<RoleFilterProps, "onChange"> & { attribute: FilterAttributeKey }) {
  switch (attribute) {
    case "company":
      return (
        <>
          <span className="flex shrink-0 items-center -space-x-1">
            {filter.companies.slice(0, 2).map((company) => (
              <CompanyAvatar
                key={company}
                company={company}
                logoUrl={facets.companies.find((item) => item.value === company)?.logoUrl ?? null}
                className="h-4 w-4 rounded ring-1 ring-background text-[8px]"
              />
            ))}
          </span>
          <span className="max-w-[200px] truncate">{summarizeValues(filter.companies)}</span>
        </>
      );
    case "location":
      return <span className="max-w-[220px] truncate">{summarizeValues(filter.locations)}</span>;
    case "workMode":
      return <span className="max-w-[180px] truncate">{summarizeValues(filter.workModes, 3)}</span>;
    case "salary":
      return SALARY_FILTER_OPTIONS.find((item) => item.value === filter.salary)?.label;
    case "minScore":
      return SCORE_FILTER_OPTIONS.find((item) => item.value === filter.minScore)?.label;
    case "date":
      return describeDate(filter, facets);
    case "status":
      return (
        <span className="max-w-[200px] truncate">
          {summarizeValues(filter.statuses.map((status) => APPLICATION_STATUS_LABELS[status]))}
        </span>
      );
  }
}

/**
 * Renders the row of active, directly-editable filter chips plus a Clear action.
 */
export function ActiveFilterChips({
  facets,
  filter,
  onChange,
  onClear,
}: RoleFilterProps & { onClear: () => void }) {
  const active = FILTER_ATTRIBUTES.filter((attribute) => countSelected(filter, attribute) > 0);
  const sorted = hasCustomSort(filter.sort);
  const sortOption = sortOptions(filter.date.mode)[filter.sort.field];
  if (active.length === 0 && !sorted) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {active.map((attribute) => (
        <InteractiveFilterChip
          key={attribute}
          attribute={attribute}
          facets={facets}
          filter={filter}
          onChange={onChange}
        >
          <SelectedValues attribute={attribute} filter={filter} facets={facets} />
        </InteractiveFilterChip>
      ))}

      {sorted ? (
        <FilterChip
          removeLabel="Remove sort"
          onRemove={() => onChange({ ...filter, sort: DEFAULT_ROLE_SORT })}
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
