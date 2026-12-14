import { SourceChipIcon } from "@/components/onboarding/SourceChipIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type AnswerDraft, draftFromValue, valueFromDraft } from "@/lib/answer-draft";
import { queryKeys, updateApplicationField } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import {
  type AnswerValue,
  type ApplicationField,
  type FormField,
  PHONE_CALLING_CODES,
  answerKindForField,
  formatAnswerValue,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Lock } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";

const EMPTY_SELECT_VALUE = "__nightswatch_empty__";

const LONG_TEXTAREA_LABEL_RE =
  /\b(cover letter|why|tell us|describe|explain|share|summary|notes|bio|about|additional|experience|motivation|essay)\b/i;

function optionsOf(field: FormField) {
  return (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
    ? field.options.options
    : [];
}

function getFieldBrandIcon(field: FormField): ReactNode {
  const haystack = `${field.label} ${field.key}`.toLowerCase();
  if (haystack.includes("github")) {
    return <SourceChipIcon kind="github" url={null} />;
  }
  if (haystack.includes("linkedin")) {
    return <SourceChipIcon kind="linkedin" url={null} />;
  }
  if (/\b(twitter|x\.com)\b|twitter\s*\/\s*x|\bx\s+profile/.test(haystack)) {
    return <SourceChipIcon kind="website" url="https://x.com" />;
  }
  if (field.kind === "file" || /\b(resume|cv)\b/.test(haystack)) {
    return <SourceChipIcon kind="resume" url={null} />;
  }
  if (/\b(website|portfolio|personal site|homepage)\b/.test(haystack)) {
    return <SourceChipIcon kind="website" url={null} />;
  }
  return null;
}

function isFullWidthField(row: ApplicationField): boolean {
  const { field, answer } = row;
  if (field.kind === "multi_choice" || answerKindForField(field) === "search_choice") {
    return true;
  }
  if (field.label.includes("\n") || field.label.length > 44) {
    return true;
  }
  const textValue = answer.value?.kind === "text" ? answer.value.text : "";
  if (textValue.includes("\n") || textValue.length > 56) {
    return true;
  }
  if (field.kind === "textarea") {
    if (LONG_TEXTAREA_LABEL_RE.test(field.label) || field.label.length > 28) {
      return true;
    }
    return false;
  }
  if (field.kind === "single_choice") {
    const options = optionsOf(field);
    if (options.some((opt) => opt.label.length > 40)) {
      return true;
    }
  }
  return false;
}

function estimateTextareaRows(text: string, compact: boolean): number {
  if (!text) {
    return compact ? 1 : 2;
  }
  if (compact && !text.includes("\n") && text.length <= 48) {
    return 1;
  }
  const explicitLines = text.split("\n");
  const charsPerLine = compact ? 38 : 78;
  const wrappedLines = explicitLines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
    0,
  );
  return Math.min(10, Math.max(compact ? 1 : 2, wrappedLines));
}

function AnswerEditor({
  field,
  draft,
  compact,
  disabled,
  onChange,
  onCommit,
  onCancel,
}: {
  field: FormField;
  draft: AnswerDraft;
  compact: boolean;
  disabled: boolean;
  onChange: (next: AnswerDraft) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const set = (patch: Partial<AnswerDraft>) => onChange({ ...draft, ...patch });
  const emptyPlaceholder = field.required ? "Add required answer…" : "Add answer…";
  const selectPlaceholder = field.required ? "Select required option…" : "Select option…";

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      event.currentTarget.blur();
    }
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      event.currentTarget.blur();
    }
  };

  switch (answerKindForField(field)) {
    case "text":
      return field.kind === "textarea" ? (
        <div className="-mx-2.5">
          <Textarea
            variant="ghost"
            aria-label={field.label}
            value={draft.text}
            disabled={disabled}
            placeholder={emptyPlaceholder}
            rows={estimateTextareaRows(draft.text, compact)}
            onChange={(event) => set({ text: event.target.value })}
            onKeyDown={handleTextareaKeyDown}
          />
        </div>
      ) : (
        <Input
          type="text"
          variant="ghost"
          aria-label={field.label}
          value={draft.text}
          disabled={disabled}
          placeholder={emptyPlaceholder}
          onChange={(event) => set({ text: event.target.value })}
          onKeyDown={handleInputKeyDown}
          className="-mx-2.5"
        />
      );
    case "choice":
      return field.kind === "multi_choice" ? (
        <fieldset aria-label={field.label} className="-mx-2 space-y-0.5" disabled={disabled}>
          {optionsOf(field).map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
            >
              <input
                type="checkbox"
                checked={draft.optionIds.includes(option.id)}
                onChange={(event) =>
                  set({
                    optionIds: event.target.checked
                      ? [...draft.optionIds, option.id]
                      : draft.optionIds.filter((id) => id !== option.id),
                  })
                }
                className="mt-0.5 h-4 w-4 rounded border border-input accent-primary"
              />
              <span className="leading-snug">{option.label}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="-mx-3">
          <Select
            value={draft.optionIds[0] ?? ""}
            disabled={disabled}
            onValueChange={(next) => set({ optionIds: next === EMPTY_SELECT_VALUE ? [] : [next] })}
          >
            <SelectTrigger variant="ghost" aria-label={field.label} className="max-w-full">
              <SelectValue placeholder={selectPlaceholder} />
            </SelectTrigger>
            <SelectContent align="start">
              {draft.optionIds.length > 0 ? (
                <>
                  <SelectItem value={EMPTY_SELECT_VALUE} className="text-muted-foreground">
                    Clear answer
                  </SelectItem>
                  <SelectSeparator />
                </>
              ) : null}
              {optionsOf(field).map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    case "search_choice":
      return (
        <div className="-mx-2.5 grid gap-1.5 sm:grid-cols-3">
          <Input
            type="text"
            variant="ghost"
            aria-label={`${field.label}: text to search`}
            placeholder="Text to search…"
            value={draft.query}
            disabled={disabled}
            onChange={(event) => set({ query: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
          <Input
            type="text"
            variant="ghost"
            aria-label={`${field.label}: options to accept`}
            placeholder="Options to accept…"
            value={draft.accept}
            disabled={disabled}
            onChange={(event) => set({ accept: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
          <Input
            type="text"
            variant="ghost"
            aria-label={`${field.label}: fallback option`}
            placeholder="Fallback option…"
            value={draft.fallback}
            disabled={disabled}
            onChange={(event) => set({ fallback: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
        </div>
      );
    case "boolean":
      return (
        <div className="-mx-3">
          <Select
            value={draft.boolean}
            disabled={disabled}
            onValueChange={(next) =>
              set({ boolean: next === EMPTY_SELECT_VALUE ? "" : (next as AnswerDraft["boolean"]) })
            }
          >
            <SelectTrigger variant="ghost" aria-label={field.label}>
              <SelectValue placeholder={selectPlaceholder} />
            </SelectTrigger>
            <SelectContent align="start">
              {draft.boolean !== "" ? (
                <>
                  <SelectItem value={EMPTY_SELECT_VALUE} className="text-muted-foreground">
                    Clear answer
                  </SelectItem>
                  <SelectSeparator />
                </>
              ) : null}
              <SelectItem value="yes">Yes</SelectItem>
              <SelectItem value="no">No</SelectItem>
            </SelectContent>
          </Select>
        </div>
      );
    case "phone":
      return (
        <div className="-mx-2.5 flex items-center gap-0.5">
          <Select
            value={draft.region}
            disabled={disabled}
            onValueChange={(next) => set({ region: next })}
          >
            <SelectTrigger
              variant="ghost"
              size="sm"
              aria-label={`${field.label}: region`}
              className="shrink-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {Object.entries(PHONE_CALLING_CODES).map(([region, code]) => (
                <SelectItem key={region} value={region}>
                  {region} +{code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="tel"
            variant="ghost"
            aria-label={field.label}
            value={draft.phone}
            disabled={disabled}
            placeholder={emptyPlaceholder}
            onChange={(event) => set({ phone: event.target.value })}
            onKeyDown={handleInputKeyDown}
            className="min-w-0 flex-1"
          />
        </div>
      );
    case "date":
      return (
        <Input
          type="date"
          variant="ghost"
          aria-label={field.label}
          value={draft.date}
          disabled={disabled}
          onChange={(event) => set({ date: event.target.value })}
          onKeyDown={handleInputKeyDown}
          className="-mx-2.5 w-auto"
        />
      );
    case "file":
      return (
        <div className="-mx-3">
          <Select
            value={draft.asset}
            disabled={disabled}
            onValueChange={(next) =>
              set({ asset: next === EMPTY_SELECT_VALUE ? "" : (next as AnswerDraft["asset"]) })
            }
          >
            <SelectTrigger variant="ghost" aria-label={field.label}>
              <SelectValue placeholder="No file attached" />
            </SelectTrigger>
            <SelectContent align="start">
              {draft.asset !== "" ? (
                <>
                  <SelectItem value={EMPTY_SELECT_VALUE} className="text-muted-foreground">
                    No file
                  </SelectItem>
                  <SelectSeparator />
                </>
              ) : null}
              <SelectItem value="tailored_resume">Tailored resume</SelectItem>
              <SelectItem value="cover_letter">Cover letter</SelectItem>
            </SelectContent>
          </Select>
        </div>
      );
    default:
      return null;
  }
}

function sameValue(a: AnswerValue | null, b: AnswerValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function AnswerFieldItem({
  applicationId,
  row,
  fullWidth,
  readOnly,
}: {
  applicationId: string;
  row: ApplicationField;
  fullWidth: boolean;
  readOnly: boolean;
}) {
  const { field, answer } = row;
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => draftFromValue(answer.value));
  const [savedNotice, setSavedNotice] = useState(false);

  // Refetches bring a new object for the same answer, so compare by content.
  const valueKey = JSON.stringify(answer.value);
  useEffect(() => {
    setDraft(draftFromValue(JSON.parse(valueKey)));
  }, [valueKey]);

  const mutation = useMutation({
    mutationFn: (value: AnswerValue | null) =>
      updateApplicationField({ applicationId, fieldKey: field.key, value }),
    onSuccess: () => {
      setSavedNotice(true);
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  const result = valueFromDraft(field, draft);
  const isDirty = !result.ok || !sameValue(result.value, answer.value);
  // Saving an unchanged answer marks a drafted one as reviewed.
  const canSave = result.ok && (isDirty || answer.status === "needs_review");
  const showActions = !readOnly && (isDirty || answer.status === "needs_review");
  const brandIcon = getFieldBrandIcon(field);

  const handleChange = (next: AnswerDraft) => {
    setDraft(next);
    setSavedNotice(false);
    mutation.reset();
  };

  const handleReset = () => {
    handleChange(draftFromValue(answer.value));
  };

  const handleCommit = () => {
    if (canSave && !mutation.isPending && result.ok) {
      mutation.mutate(result.value);
    }
  };

  return (
    <div className={cn("min-w-0", fullWidth ? "sm:col-span-2" : "sm:col-span-1")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          {brandIcon ? <span className="mt-0.5 shrink-0">{brandIcon}</span> : null}
          <div className="min-w-0 whitespace-pre-line text-[13px] font-medium leading-snug text-foreground">
            {field.label}
            {field.required && !readOnly ? (
              <span className="text-error-foreground" aria-hidden="true">
                {"\u00A0*"}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {savedNotice && !isDirty ? (
            <span className="inline-flex items-center gap-1 text-2xs font-medium text-success-foreground">
              <Check className="h-3 w-3" aria-hidden="true" />
              Saved
            </span>
          ) : null}
          {!readOnly && answer.status === "unresolved" && field.required ? (
            <Badge variant="missing" className="text-3xs">
              Required
            </Badge>
          ) : null}
          {!readOnly && answer.status === "needs_review" ? (
            <Badge variant="stretch" className="text-3xs">
              Needs review
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="mt-1">
        {readOnly ? (
          <div className="space-y-1 text-sm text-foreground/90">
            <p className="whitespace-pre-line">
              {answer.value ? formatAnswerValue(field, answer.value) : "Left blank"}
            </p>
            {row.submittedValue && !sameValue(row.submittedValue, answer.value) ? (
              <p className="text-xs text-secondary-label">
                Submitted as {formatAnswerValue(field, row.submittedValue)}
              </p>
            ) : null}
          </div>
        ) : (
          <AnswerEditor
            field={field}
            draft={draft}
            compact={!fullWidth}
            disabled={mutation.isPending}
            onChange={handleChange}
            onCommit={handleCommit}
            onCancel={handleReset}
          />
        )}
      </div>

      {!result.ok && !readOnly ? (
        <p className="mt-1 text-xs text-error-foreground">{result.message}</p>
      ) : null}
      {mutation.isError ? (
        <p className="mt-1 text-xs text-error-foreground">{mutation.error.message}</p>
      ) : null}

      {showActions ? (
        <div className="mt-2 flex items-center justify-end gap-1.5">
          {isDirty ? (
            <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={handleReset}>
              Reset
            </Button>
          ) : null}
          <Button
            variant={isDirty ? "default" : "secondary"}
            size="sm"
            disabled={!canSave || mutation.isPending}
            onClick={handleCommit}
          >
            {mutation.isPending
              ? "Saving..."
              : !isDirty && answer.status === "needs_review"
                ? "Mark reviewed"
                : "Save"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function AnswersSection() {
  const { application, fields, readOnly } = useApplicationDetail();
  const unresolvedRequired = fields.filter(
    (row) => row.field.required && row.answer.status === "unresolved",
  ).length;
  const needsReview = fields.filter((row) => row.answer.status === "needs_review").length;

  return (
    <div className="space-y-6 py-2">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Application Answers
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {readOnly
              ? "Submitted answers are locked for audit history."
              : "Click any answer to edit inline, or fill in required fields before submitting."}
          </p>
        </div>
        {readOnly ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Read-only
          </Badge>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">
              <span className="tabular-nums">{fields.length}</span> fields
            </Badge>
            {needsReview > 0 ? (
              <Badge variant="stretch">
                <span className="tabular-nums">{needsReview}</span> to review
              </Badge>
            ) : null}
            {unresolvedRequired > 0 ? (
              <Badge variant="missing">
                <span className="tabular-nums">{unresolvedRequired}</span> required unresolved
              </Badge>
            ) : null}
          </div>
        )}
      </header>

      {fields.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No form captured yet. Prepare reads the application form and drafts its answers.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
          {fields.map((row) => (
            <AnswerFieldItem
              key={row.field.key}
              applicationId={application.id}
              row={row}
              fullWidth={isFullWidthField(row)}
              readOnly={readOnly}
            />
          ))}
        </div>
      )}
    </div>
  );
}
