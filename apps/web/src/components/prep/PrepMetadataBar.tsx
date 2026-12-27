import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type PrepPageDetail, dedupePrepTags } from "@nightswatch/shared";
import { X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { PREP_DIFFICULTY_OPTIONS, PREP_STATUS_OPTIONS } from "./prep-meta";
import type { PrepPageSaver } from "./usePrepPageSaver";
import { useSyncedDraft } from "./useSyncedDraft";

const NONE = "none";

function NullableSelect<T extends string>({
  label,
  emptyLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  emptyLabel: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T | null) => void;
}) {
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) =>
        onChange(options.find((option) => option.value === next)?.value ?? null)
      }
    >
      <SelectTrigger variant="subtle" size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{emptyLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CommitInput({
  label,
  placeholder,
  value,
  onCommit,
}: {
  label: string;
  placeholder: string;
  value: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useSyncedDraft(value);
  return (
    <Input
      variant="subtle"
      size="sm"
      className="w-28"
      aria-label={label}
      placeholder={placeholder}
      maxLength={64}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft.trim() !== value) onCommit(draft.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

function ChipEditor({
  label,
  noun,
  values,
  max,
  withAvatar = false,
  onChange,
}: {
  label: string;
  noun: string;
  values: readonly string[];
  max: number;
  withAvatar?: boolean;
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  const commit = () => {
    const next = dedupePrepTags([
      ...values,
      ...draft.split(",").map((tag) => tag.trim().slice(0, 80)),
    ]).slice(0, max);
    setDraft("");
    if (next.length !== values.length) onChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-18 text-xs text-muted-foreground">{label}</span>
      {values.map((value) => (
        <Badge key={value} variant="secondary">
          {withAvatar ? <CompanyAvatar company={value} className="size-3.5" /> : null}
          {value}
          <button
            type="button"
            aria-label={`Remove ${value}`}
            onClick={() => onChange(values.filter((item) => item !== value))}
            className="-mr-0.5 cursor-pointer rounded-full text-icon-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </Badge>
      ))}
      <Input
        variant="ghost"
        size="sm"
        className="w-32"
        aria-label={`Add ${noun}`}
        placeholder={`Add ${noun}...`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commit}
      />
    </div>
  );
}

export function PrepMetadataBar({
  detail,
  saver,
}: { detail: PrepPageDetail; saver: PrepPageSaver }) {
  const { page, dsaMeta } = detail;
  const save = (patch: Parameters<PrepPageSaver["save"]>[0]) =>
    saver.save(patch, { immediate: true });

  return (
    <section aria-label="Page details" className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <NullableSelect
          label="Status"
          emptyLabel="No status"
          value={page.status}
          options={PREP_STATUS_OPTIONS}
          onChange={(status) => save({ status })}
        />
        {page.track === "dsa" ? (
          <>
            <NullableSelect
              label="Difficulty"
              emptyLabel="No difficulty"
              value={page.difficulty}
              options={PREP_DIFFICULTY_OPTIONS}
              onChange={(difficulty) => save({ dsaMeta: { difficulty } })}
            />
            <CommitInput
              label="Time complexity"
              placeholder="Time O(?)"
              value={dsaMeta?.timeComplexity ?? ""}
              onCommit={(value) => save({ dsaMeta: { timeComplexity: value || null } })}
            />
            <CommitInput
              label="Space complexity"
              placeholder="Space O(?)"
              value={dsaMeta?.spaceComplexity ?? ""}
              onCommit={(value) => save({ dsaMeta: { spaceComplexity: value || null } })}
            />
            {page.leetcodeNumber ? (
              <Badge variant="secondary">LeetCode #{page.leetcodeNumber}</Badge>
            ) : null}
          </>
        ) : null}
      </div>
      <ChipEditor
        label="Patterns"
        noun="pattern"
        max={30}
        values={page.patterns}
        onChange={(patterns) => save({ patterns })}
      />
      <ChipEditor
        label="Companies"
        noun="company"
        max={40}
        withAvatar
        values={page.companies}
        onChange={(companies) => save({ companies })}
      />
    </section>
  );
}
