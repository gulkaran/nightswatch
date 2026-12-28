import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { type PrepPageDetail, dedupePrepTags } from "@nightswatch/shared";
import { Building2, ExternalLink, type LucideIcon, Plus, Tags, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { safeWebUrl } from "./prep-meta";
import type { PrepPageSaver } from "./usePrepPageSaver";

function RemoveButton({ value, onClick }: { value: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Remove ${value}`}
      onClick={onClick}
      className="shrink-0 cursor-pointer rounded-full opacity-60 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X className="size-3" aria-hidden="true" />
    </button>
  );
}

/** A plus button that turns into a text field, so an idle line holds no empty input. */
function AddTag({
  noun,
  values,
  max,
  onChange,
}: {
  noun: string;
  values: readonly string[];
  max: number;
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const returnFocus = useRef(false);

  if (draft === null) {
    if (values.length >= max) return null;
    return (
      <Button
        ref={(button) => {
          if (!button || !returnFocus.current) return;
          returnFocus.current = false;
          button.focus();
        }}
        variant="ghost"
        size="icon-sm"
        aria-label={`Add ${noun}`}
        title={`Add ${noun}`}
        onClick={() => setDraft("")}
      >
        <Plus aria-hidden="true" />
      </Button>
    );
  }

  const commit = () => {
    const next = dedupePrepTags([
      ...values,
      ...draft.split(",").map((tag) => tag.trim().slice(0, 80)),
    ]).slice(0, max);
    if (next.length !== values.length) onChange(next);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
      setDraft("");
    } else if (event.key === "Escape") {
      event.stopPropagation();
      returnFocus.current = true;
      setDraft(null);
    }
  };

  return (
    <Input
      variant="subtle"
      size="sm"
      className="w-32"
      aria-label={`New ${noun}`}
      placeholder={`Add ${noun}`}
      autoFocus
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (returnFocus.current) return;
        commit();
        setDraft(null);
      }}
    />
  );
}

function TagGroup({
  label,
  icon: Icon,
  onMouseEnter,
  children,
}: { label: string; icon: LucideIcon; onMouseEnter?: () => void; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and these are tags.
    <div
      role="group"
      aria-label={label}
      onMouseEnter={onMouseEnter}
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      <span role="img" aria-label={label} title={label} className="flex text-icon-muted">
        <Icon className="size-3.5" aria-hidden="true" />
      </span>
      {children}
    </div>
  );
}

/** A company logo that widens to show its name while it is pointed at or holds focus. */
function CompanyChip({
  company,
  expanded,
  onExpand,
  onRemove,
}: { company: string; expanded: boolean; onExpand: () => void; onRemove: () => void }) {
  return (
    <span
      data-expanded={expanded}
      onMouseEnter={onExpand}
      className="group/company inline-flex h-6 max-w-full items-center rounded-full border border-border bg-secondary px-1 text-2xs font-medium text-muted-foreground"
    >
      <CompanyAvatar company={company} />
      <span
        className={cn(
          "grid min-w-0 grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-200 ease-out motion-reduce:transition-none",
          "group-focus-within/company:grid-cols-[1fr] group-focus-within/company:opacity-100",
          "group-data-[expanded=true]/company:grid-cols-[1fr] group-data-[expanded=true]/company:opacity-100",
        )}
      >
        <span className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
          <span className="truncate pl-1.5">{company}</span>
          <RemoveButton value={company} onClick={onRemove} />
        </span>
      </span>
    </span>
  );
}

export function PrepMetadataBar({
  detail,
  saver,
}: { detail: PrepPageDetail; saver: PrepPageSaver }) {
  // Held here and not in CSS `:hover`: a chip that wraps to the next line as it widens would leave
  // the pointer, shrink, wrap back, and flicker.
  const [expanded, setExpanded] = useState<string | null>(null);
  const { page, dsaMeta } = detail;
  const { patterns, companies } = page;
  const problemUrl = page.track === "dsa" ? safeWebUrl(dsaMeta?.url) : null;
  const save = (patch: Parameters<PrepPageSaver["save"]>[0]) =>
    saver.save(patch, { immediate: true });

  return (
    <section
      aria-label="Page details"
      onMouseLeave={() => setExpanded(null)}
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
    >
      <TagGroup label="Patterns" icon={Tags} onMouseEnter={() => setExpanded(null)}>
        {patterns.map((pattern) => (
          <Badge key={pattern} variant="info">
            {pattern}
            <RemoveButton
              value={pattern}
              onClick={() => save({ patterns: patterns.filter((item) => item !== pattern) })}
            />
          </Badge>
        ))}
        <AddTag
          noun="pattern"
          max={30}
          values={patterns}
          onChange={(next) => save({ patterns: next })}
        />
      </TagGroup>
      <TagGroup label="Companies" icon={Building2}>
        {companies.map((company) => (
          <CompanyChip
            key={company}
            company={company}
            expanded={expanded === company}
            onExpand={() => setExpanded(company)}
            onRemove={() => save({ companies: companies.filter((item) => item !== company) })}
          />
        ))}
        <AddTag
          noun="company"
          max={40}
          values={companies}
          onChange={(next) => save({ companies: next })}
        />
      </TagGroup>
      {problemUrl ? (
        <a
          href={problemUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-7 items-center gap-1 rounded-md text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
          {problemUrl.includes("neetcode.io") ? "NeetCode" : "LeetCode"}
        </a>
      ) : null}
    </section>
  );
}
