import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type PrepFilterKey, type PrepIndexFilters, parsePrepFilters } from "@/lib/prep-filters";
import {
  PrepDifficultySchema,
  PrepStatusSchema,
  type PrepTrack,
  type PrepTrackFacets,
} from "@nightswatch/shared";
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  PREP_DIFFICULTY_META,
  PREP_DIFFICULTY_OPTIONS,
  PREP_STATUS_META,
  PREP_STATUS_OPTIONS,
} from "./prep-meta";

const SEARCH_DELAY_MS = 200;
const ALL = "all";

export function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: readonly { value: string; label: string; company?: boolean }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Select
      value={value ?? ""}
      onValueChange={(next) => onChange(next === ALL ? undefined : next)}
      disabled={options.length === 0}
    >
      <SelectTrigger variant="subtle" size="sm" aria-label={`Filter by ${label.toLowerCase()}`}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Any {label.toLowerCase()}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="flex items-center gap-1.5">
              {option.company ? <CompanyAvatar company={option.value} /> : null}
              {option.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Search text that updates at once and reports after a pause in typing. */
export function DebouncedSearch({
  label,
  placeholder,
  value,
  className,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  className?: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [reported, setReported] = useState(value);
  if (value !== reported) {
    setReported(value);
    // Text typed since the last report is newer than the value coming back.
    if (value !== draft.trim()) setDraft(value);
  }
  useEffect(() => {
    const next = draft.trim();
    if (next === value) return;
    const timer = window.setTimeout(() => {
      setReported(next);
      onChange(next);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, value, onChange]);

  return (
    <Input
      type="search"
      variant="subtle"
      size="sm"
      className={className}
      startIcon={<Search />}
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
    />
  );
}

const toOption = (value: string) => ({ value, label: value });

export function PrepFilterBar({
  track,
  facets,
  filters,
  onChange,
}: {
  track: PrepTrack;
  facets: PrepTrackFacets;
  filters: PrepIndexFilters;
  /** Merges a change into the current filters. */
  onChange: (patch: PrepIndexFilters) => void;
}) {
  const [onSearch] = useState(() => (q: string) => onChange({ q: q || undefined }));
  const chips: { key: PrepFilterKey; name: string; label: string }[] = [];
  if (filters.q) chips.push({ key: "q", name: "Search", label: filters.q });
  if (filters.pattern) chips.push({ key: "pattern", name: "Pattern", label: filters.pattern });
  if (filters.company) chips.push({ key: "company", name: "Company", label: filters.company });
  if (filters.difficulty) {
    const { label } = PREP_DIFFICULTY_META[filters.difficulty];
    chips.push({ key: "difficulty", name: "Difficulty", label });
  }
  if (filters.status) {
    chips.push({ key: "status", name: "Status", label: PREP_STATUS_META[filters.status].label });
  }

  return (
    <div className="space-y-2">
      <search className="flex flex-wrap items-center gap-1.5">
        <DebouncedSearch
          label="Search pages"
          placeholder="Search pages..."
          className="min-w-44 flex-1"
          value={filters.q ?? ""}
          onChange={onSearch}
        />
        <FilterSelect
          label="Pattern"
          value={filters.pattern}
          options={facets.patterns.map(toOption)}
          onChange={(pattern) => onChange({ pattern })}
        />
        <FilterSelect
          label="Company"
          value={filters.company}
          options={facets.companies.map((value) => ({ ...toOption(value), company: true }))}
          onChange={(company) => onChange({ company })}
        />
        {track === "dsa" ? (
          <FilterSelect
            label="Difficulty"
            value={filters.difficulty}
            options={PREP_DIFFICULTY_OPTIONS}
            onChange={(value) =>
              onChange({ difficulty: PrepDifficultySchema.safeParse(value).data })
            }
          />
        ) : null}
        <FilterSelect
          label="Status"
          value={filters.status}
          options={PREP_STATUS_OPTIONS}
          onChange={(value) => onChange({ status: PrepStatusSchema.safeParse(value).data })}
        />
      </search>
      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map(({ key, name, label }) => (
            <span
              key={key}
              className="inline-flex max-w-full items-center overflow-hidden rounded-lg border border-border bg-card text-xs"
            >
              <span className="truncate py-1 pl-2.5">
                <span className="text-muted-foreground">{name}</span> {label}
              </span>
              <button
                type="button"
                aria-label={`Remove ${name} filter`}
                onClick={() => onChange({ [key]: undefined })}
                className="cursor-pointer px-1.5 py-1.5 text-icon-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </span>
          ))}
          <Button variant="ghost" size="sm" onClick={() => onChange(parsePrepFilters({}))}>
            Clear all
          </Button>
        </div>
      ) : null}
    </div>
  );
}
