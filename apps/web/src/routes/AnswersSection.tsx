import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type AnswerDraft, draftFromValue, valueFromDraft } from "@/lib/answer-draft";
import { queryKeys, updateApplicationField } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import {
  type AnswerOrigin,
  type AnswerStatus,
  type AnswerValue,
  type ApplicationField,
  type FormField,
  PHONE_CALLING_CODES,
  answerKindForField,
  formatAnswerValue,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Lock } from "lucide-react";
import { useEffect, useState } from "react";

const STATUS_BADGES: Record<
  AnswerStatus,
  { label: string; variant: "matched" | "stretch" | "missing" }
> = {
  ready: { label: "Ready", variant: "matched" },
  needs_review: { label: "Needs review", variant: "stretch" },
  unresolved: { label: "Unresolved", variant: "missing" },
};

const ORIGIN_LABELS: Record<AnswerOrigin, string> = {
  profile: "From profile",
  ai: "Drafted",
  user: "Edited by you",
};

const INPUT_CLASS =
  "h-9 w-full rounded-md border border-border bg-background px-3 text-[13px] text-foreground focus:border-input focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-70";

function optionsOf(field: FormField) {
  return (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
    ? field.options.options
    : [];
}

function AnswerEditor({
  field,
  draft,
  disabled,
  onChange,
}: {
  field: FormField;
  draft: AnswerDraft;
  disabled: boolean;
  onChange: (next: AnswerDraft) => void;
}) {
  const set = (patch: Partial<AnswerDraft>) => onChange({ ...draft, ...patch });
  switch (answerKindForField(field)) {
    case "text":
      return field.kind === "textarea" ? (
        <textarea
          aria-label={field.label}
          value={draft.text}
          disabled={disabled}
          rows={4}
          onChange={(event) => set({ text: event.target.value })}
          className={cn(INPUT_CLASS, "h-auto py-2 leading-relaxed")}
        />
      ) : (
        <input
          type="text"
          aria-label={field.label}
          value={draft.text}
          disabled={disabled}
          onChange={(event) => set({ text: event.target.value })}
          className={INPUT_CLASS}
        />
      );
    case "choice":
      return field.kind === "multi_choice" ? (
        <fieldset aria-label={field.label} className="space-y-1.5" disabled={disabled}>
          {optionsOf(field).map((option) => (
            <label key={option.id} className="flex items-start gap-2 text-[13px] text-foreground">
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
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <select
          aria-label={field.label}
          value={draft.optionIds[0] ?? ""}
          disabled={disabled}
          onChange={(event) => set({ optionIds: event.target.value ? [event.target.value] : [] })}
          className={INPUT_CLASS}
        >
          <option value="">No answer</option>
          {optionsOf(field).map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      );
    case "search_choice":
      return (
        <div className="grid gap-2 sm:grid-cols-3">
          <input
            type="text"
            aria-label={`${field.label}: text to search`}
            placeholder="Text to search"
            value={draft.query}
            disabled={disabled}
            onChange={(event) => set({ query: event.target.value })}
            className={INPUT_CLASS}
          />
          <input
            type="text"
            aria-label={`${field.label}: options to accept`}
            placeholder="Options to accept, comma separated"
            value={draft.accept}
            disabled={disabled}
            onChange={(event) => set({ accept: event.target.value })}
            className={INPUT_CLASS}
          />
          <input
            type="text"
            aria-label={`${field.label}: fallback option`}
            placeholder="Fallback option, such as Other"
            value={draft.fallback}
            disabled={disabled}
            onChange={(event) => set({ fallback: event.target.value })}
            className={INPUT_CLASS}
          />
        </div>
      );
    case "boolean":
      return (
        <select
          aria-label={field.label}
          value={draft.boolean}
          disabled={disabled}
          onChange={(event) => set({ boolean: event.target.value as AnswerDraft["boolean"] })}
          className={INPUT_CLASS}
        >
          <option value="">No answer</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
    case "phone":
      return (
        <div className="flex gap-2">
          <select
            aria-label={`${field.label}: region`}
            value={draft.region}
            disabled={disabled}
            onChange={(event) => set({ region: event.target.value })}
            className={cn(INPUT_CLASS, "w-28 shrink-0")}
          >
            {Object.entries(PHONE_CALLING_CODES).map(([region, code]) => (
              <option key={region} value={region}>
                {region} +{code}
              </option>
            ))}
          </select>
          <input
            type="tel"
            aria-label={field.label}
            value={draft.phone}
            disabled={disabled}
            onChange={(event) => set({ phone: event.target.value })}
            className={INPUT_CLASS}
          />
        </div>
      );
    case "date":
      return (
        <input
          type="date"
          aria-label={field.label}
          value={draft.date}
          disabled={disabled}
          onChange={(event) => set({ date: event.target.value })}
          className={INPUT_CLASS}
        />
      );
    case "file":
      return (
        <select
          aria-label={field.label}
          value={draft.asset}
          disabled={disabled}
          onChange={(event) => set({ asset: event.target.value as AnswerDraft["asset"] })}
          className={INPUT_CLASS}
        >
          <option value="">No file</option>
          <option value="tailored_resume">Tailored resume</option>
          <option value="cover_letter">Cover letter</option>
        </select>
      );
    default:
      return null;
  }
}

function sameValue(a: AnswerValue | null, b: AnswerValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function FieldCard({
  applicationId,
  row,
  readOnly,
}: {
  applicationId: string;
  row: ApplicationField;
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
  const status = STATUS_BADGES[answer.status];

  const handleChange = (next: AnswerDraft) => {
    setDraft(next);
    setSavedNotice(false);
    mutation.reset();
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="whitespace-pre-line text-[13px] font-semibold text-foreground">
            {field.label}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {field.required ? (
              <Badge variant="outline" className="text-3xs">
                Required
              </Badge>
            ) : null}
            <Badge variant={status.variant} className="text-3xs">
              {status.label}
            </Badge>
            {answer.origin ? (
              <span className="text-2xs text-secondary-label">{ORIGIN_LABELS[answer.origin]}</span>
            ) : null}
            <span className="font-mono text-2xs text-secondary-label">{field.key}</span>
          </div>
        </div>
        {savedNotice && !isDirty ? (
          <Badge variant="matched" className="gap-1">
            <Check className="h-3 w-3" aria-hidden="true" />
            Saved
          </Badge>
        ) : null}
      </div>

      {readOnly ? (
        <div className="space-y-1 text-[13px] text-foreground">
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
          disabled={mutation.isPending}
          onChange={handleChange}
        />
      )}

      {!result.ok && !readOnly ? (
        <p className="text-xs text-error-foreground">{result.message}</p>
      ) : null}
      {mutation.isError ? (
        <p className="text-xs text-error-foreground">{mutation.error.message}</p>
      ) : null}

      {!readOnly ? (
        <div className="flex items-center justify-end gap-2">
          {isDirty ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={mutation.isPending}
              onClick={() => handleChange(draftFromValue(answer.value))}
            >
              Reset
            </Button>
          ) : null}
          <Button
            variant="default"
            size="sm"
            disabled={!canSave || mutation.isPending}
            onClick={() => result.ok && mutation.mutate(result.value)}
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            Application Answers
          </h1>
          <p className="text-xs text-secondary-label">
            {readOnly
              ? "Submitted answers are locked for audit history."
              : "Review drafted answers and fill in anything Prepare couldn't answer."}
          </p>
        </div>
        {readOnly ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Read-only
          </Badge>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="info">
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
      </div>

      {fields.length === 0 ? (
        <section className="rounded-xl border border-border bg-card p-6 text-[13px] text-muted-foreground">
          No form captured yet. Prepare reads the application form and drafts its answers.
        </section>
      ) : (
        <div className="space-y-3">
          {fields.map((row) => (
            <FieldCard
              key={row.field.key}
              applicationId={application.id}
              row={row}
              readOnly={readOnly}
            />
          ))}
        </div>
      )}
    </div>
  );
}
