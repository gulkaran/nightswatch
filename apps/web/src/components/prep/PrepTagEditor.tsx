import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type PrepPageSummary, dedupePrepTags } from "@nightswatch/shared";
import { Tag, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { PrepPopover } from "./PrepPopover";
import type { PrepPageSaver } from "./usePrepPageSaver";

/** An imported problem brings its own tags. Only a page written by hand needs them edited. */
export function hasEditableTags(page: PrepPageSummary): boolean {
  return page.source === null || page.source === "custom";
}

function TagField({
  label,
  noun,
  values,
  max,
  onChange,
}: {
  label: string;
  noun: "pattern" | "company";
  values: readonly string[];
  max: number;
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const commit = () => {
    const next = dedupePrepTags([
      ...values,
      ...draft.split(",").map((tag) => tag.trim().slice(0, 80)),
    ]).slice(0, max);
    if (next.length !== values.length) onChange(next);
    setDraft("");
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    }
  };

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {values.map((value) => (
            <li key={value} className="flex max-w-full">
              <Badge variant={noun === "pattern" ? "info" : "secondary"} className="max-w-full">
                {noun === "company" ? <CompanyAvatar company={value} /> : null}
                <span className="truncate">{value}</span>
                <button
                  type="button"
                  aria-label={`Remove ${value}`}
                  onClick={() => {
                    onChange(values.filter((item) => item !== value));
                    inputRef.current?.focus();
                  }}
                  className="shrink-0 cursor-pointer rounded-full opacity-60 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        ref={inputRef}
        id={inputId}
        variant="subtle"
        size="sm"
        placeholder={`Add a ${noun}`}
        disabled={values.length >= max}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commit}
      />
    </div>
  );
}

/** Top bar button that holds every tag control, so the page header only shows tags. */
export function PrepTagEditor({ page, saver }: { page: PrepPageSummary; saver: PrepPageSaver }) {
  return (
    <PrepPopover
      label="Tags"
      align="end"
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label="Edit tags" title="Edit tags">
          <Tag aria-hidden="true" />
        </Button>
      }
    >
      {() => (
        <div className="w-72 space-y-3 p-3">
          <TagField
            label="Patterns"
            noun="pattern"
            max={30}
            values={page.patterns}
            onChange={(patterns) => saver.save({ patterns }, { immediate: true })}
          />
          <TagField
            label="Companies"
            noun="company"
            max={40}
            values={page.companies}
            onChange={(companies) => saver.save({ companies }, { immediate: true })}
          />
        </div>
      )}
    </PrepPopover>
  );
}
