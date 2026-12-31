import { AnswersComposer } from "@/components/answers-composer/AnswersComposer";
import type { TargetFieldRef } from "@/components/answers-composer/composer-state";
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
  type AnswerChatTurn,
  type AnswerValue,
  type ApplicationField,
  type FormField,
  PHONE_CALLING_CODES,
  answerKindForField,
  formatAnswerValue,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Globe, Lock, Sparkles } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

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
  if (field.label.includes("\n") || field.label.length > 36) {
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
  onChange,
  onCommit,
  onCancel,
}: {
  field: FormField;
  draft: AnswerDraft;
  compact: boolean;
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
        <Textarea
          variant="subtle"
          aria-label={field.label}
          value={draft.text}
          placeholder={emptyPlaceholder}
          rows={estimateTextareaRows(draft.text, compact)}
          onChange={(event) => set({ text: event.target.value })}
          onKeyDown={handleTextareaKeyDown}
        />
      ) : (
        <Input
          type="text"
          variant="subtle"
          aria-label={field.label}
          value={draft.text}
          placeholder={emptyPlaceholder}
          onChange={(event) => set({ text: event.target.value })}
          onKeyDown={handleInputKeyDown}
        />
      );
    case "choice":
      return field.kind === "multi_choice" ? (
        <fieldset
          aria-label={field.label}
          className="space-y-0.5 rounded-md border border-border bg-transparent p-1.5"
        >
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
        <Select
          value={draft.optionIds[0] ?? ""}
          onValueChange={(next) => set({ optionIds: next === EMPTY_SELECT_VALUE ? [] : [next] })}
        >
          <SelectTrigger variant="subtle" aria-label={field.label} className="w-full">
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
      );
    case "search_choice":
      return (
        <div className="grid gap-2 sm:grid-cols-3">
          <Input
            type="text"
            variant="subtle"
            aria-label={`${field.label}: text to search`}
            placeholder="Text to search…"
            value={draft.query}
            onChange={(event) => set({ query: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
          <Input
            type="text"
            variant="subtle"
            aria-label={`${field.label}: options to accept`}
            placeholder="Options to accept…"
            value={draft.accept}
            onChange={(event) => set({ accept: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
          <Input
            type="text"
            variant="subtle"
            aria-label={`${field.label}: fallback option`}
            placeholder="Fallback option…"
            value={draft.fallback}
            onChange={(event) => set({ fallback: event.target.value })}
            onKeyDown={handleInputKeyDown}
          />
        </div>
      );
    case "boolean":
      return (
        <Select
          value={draft.boolean}
          onValueChange={(next) =>
            set({ boolean: next === EMPTY_SELECT_VALUE ? "" : (next as AnswerDraft["boolean"]) })
          }
        >
          <SelectTrigger variant="subtle" aria-label={field.label} className="w-full">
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
      );
    case "phone":
      return (
        <div className="flex items-center gap-2">
          <Select value={draft.region} onValueChange={(next) => set({ region: next })}>
            <SelectTrigger
              variant="subtle"
              aria-label={`${field.label}: region`}
              className="shrink-0 gap-1 px-2 text-xs"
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
            variant="subtle"
            aria-label={field.label}
            value={draft.phone}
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
          variant="subtle"
          aria-label={field.label}
          value={draft.date}
          onChange={(event) => set({ date: event.target.value })}
          onKeyDown={handleInputKeyDown}
        />
      );
    case "file":
      return (
        <Select
          value={draft.asset}
          onValueChange={(next) =>
            set({ asset: next === EMPTY_SELECT_VALUE ? "" : (next as AnswerDraft["asset"]) })
          }
        >
          <SelectTrigger variant="subtle" aria-label={field.label} className="w-full">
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
  highlighted,
  onAskAi,
}: {
  applicationId: string;
  row: ApplicationField;
  fullWidth: boolean;
  readOnly: boolean;
  highlighted: boolean;
  onAskAi: (target: TargetFieldRef) => void;
}) {
  const { field, answer } = row;
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<AnswerDraft | null>(null);
  const [focused, setFocused] = useState(false);
  const scheduled = useRef<{ timer: number; value: AnswerValue | null } | null>(null);
  const mutation = useMutation({
    scope: { id: JSON.stringify([applicationId, field.key]) },
    mutationFn: (value: AnswerValue | null) =>
      updateApplicationField({ applicationId, fieldKey: field.key, value }),
    onSuccess: async () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      await queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
    },
  });

  const { mutate } = mutation;
  const cancel = useCallback(() => {
    window.clearTimeout(scheduled.current?.timer);
    scheduled.current = null;
  }, []);
  const flush = useCallback(() => {
    const pending = scheduled.current;
    if (pending) {
      cancel();
      mutate(pending.value);
    }
  }, [cancel, mutate]);

  useEffect(() => {
    if (readOnly) {
      cancel();
    }
  }, [readOnly, cancel]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const target = mutation.isPending ? mutation.variables : answer.value;
  const draft = edit ?? draftFromValue(target);
  const result = valueFromDraft(field, draft);
  const dirty = !result.ok || !sameValue(result.value, answer.value);
  const failed = mutation.isError && result.ok && sameValue(result.value, mutation.variables);
  const brandIcon = getFieldBrandIcon(field);

  useEffect(() => {
    if (!focused && !dirty && !mutation.isPending) {
      setEdit(null);
    }
  }, [focused, dirty, mutation.isPending]);

  const handleChange = (next: AnswerDraft) => {
    cancel();
    if (mutation.isError) {
      mutation.reset();
    }
    setEdit(next);
    const parsed = valueFromDraft(field, next);
    if (!parsed.ok || sameValue(parsed.value, target)) {
      return;
    }
    const kind = answerKindForField(field);
    if (
      kind === "text" ||
      kind === "search_choice" ||
      (kind === "phone" && next.region === draft.region)
    ) {
      scheduled.current = { timer: window.setTimeout(flush, 500), value: parsed.value };
    } else {
      mutate(parsed.value);
    }
  };

  const handleReset = () => {
    cancel();
    setEdit(null);
    if (mutation.isError) {
      mutation.reset();
    }
  };

  return (
    <div
      data-field-key={field.key}
      className={cn(
        "group/field min-w-0",
        fullWidth ? "sm:col-span-2" : "sm:col-span-1",
        highlighted && "resume-edit-flash -mx-1.5 px-1.5 py-1",
      )}
    >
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
          {!readOnly && mutation.isPending ? (
            <output className="text-2xs text-muted-foreground">Saving…</output>
          ) : !readOnly &&
            mutation.isSuccess &&
            !dirty &&
            sameValue(mutation.variables, answer.value) ? (
            <output className="inline-flex items-center gap-1 text-2xs font-medium text-success-foreground">
              <Check className="h-3 w-3" aria-hidden="true" />
              Saved
            </output>
          ) : null}
          {!readOnly && answer.status === "unresolved" && field.required ? (
            <Badge variant="missing" className="text-3xs">
              Required
            </Badge>
          ) : null}
          {!readOnly && field.kind !== "file" ? (
            <button
              type="button"
              aria-label={`Edit ${field.label} with AI`}
              title="Edit this answer with AI"
              onClick={() => onAskAi({ key: field.key, label: field.label })}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/field:opacity-100 group-focus-within/field:opacity-100 pointer-coarse:opacity-100"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="mt-2.5"
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocused(false);
            flush();
          }
        }}
      >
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
            onChange={handleChange}
            onCommit={flush}
            onCancel={handleReset}
          />
        )}
      </div>

      {!result.ok && !readOnly ? (
        <p className="mt-1 text-xs text-error-foreground">{result.message}</p>
      ) : null}
      {!readOnly && failed ? (
        <div role="alert" className="mt-1 flex items-center gap-2 text-xs text-error-foreground">
          {mutation.error.message}
          <Button variant="ghost" size="sm" onClick={() => mutate(mutation.variables)}>
            Retry
          </Button>
          <Button variant="ghost" size="sm" onClick={handleReset}>
            Reset
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const EDIT_HIGHLIGHT_MS = 1500;
const NO_HIGHLIGHTS: ReadonlySet<string> = new Set();

export function AnswersSection({
  browser,
}: {
  /** The embedded browser toggle. Absent outside the desktop app. */
  browser?: { open: boolean; onToggle: () => void };
}) {
  const { application, fields, readOnly, answersChatTurns } = useApplicationDetail();
  const listRef = useRef<HTMLDivElement>(null);
  const [highlightFieldKeys, setHighlightFieldKeys] = useState(NO_HIGHLIGHTS);
  const [requestedTargetField, setRequestedTargetField] = useState<TargetFieldRef | null>(null);
  const prevAppIdRef = useRef(application.id);
  if (prevAppIdRef.current !== application.id) {
    prevAppIdRef.current = application.id;
    setHighlightFieldKeys(NO_HIGHLIGHTS);
    setRequestedTargetField(null);
  }

  useEffect(() => {
    if (highlightFieldKeys.size === 0) {
      return;
    }
    const timer = window.setTimeout(() => setHighlightFieldKeys(NO_HIGHLIGHTS), EDIT_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightFieldKeys]);

  const highlightFields = useCallback((fieldKeys: readonly string[]) => {
    if (fieldKeys.length === 0) {
      return;
    }
    setHighlightFieldKeys(new Set(fieldKeys));
    const firstKey = fieldKeys[0];
    if (firstKey && listRef.current) {
      const target = Array.from(
        listRef.current.querySelectorAll<HTMLElement>("[data-field-key]"),
      ).find((el) => el.dataset.fieldKey === firstKey);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  const handleTurnCommitted = useCallback(
    (turn: AnswerChatTurn) => {
      highlightFields(turn.changes.map((change) => change.fieldKey));
    },
    [highlightFields],
  );

  const handleTargetHandled = useCallback(() => setRequestedTargetField(null), []);

  const fieldLabelByKey = useMemo(
    () => new Map(fields.map((row) => [row.field.key, row.field.label])),
    [fields],
  );

  const unresolvedRequired = fields.filter(
    (row) => row.field.required && row.answer.status === "unresolved",
  ).length;

  const composerDisabledReason = readOnly
    ? "Submitted applications are read-only."
    : fields.length === 0
      ? "No form fields captured yet."
      : null;

  return (
    <div className="flex flex-1 flex-col gap-6 py-2">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Application Answers
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {readOnly
              ? "Submitted answers are locked for audit history."
              : "Changes save automatically."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {readOnly ? (
            <Badge variant="secondary" className="gap-1">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Read-only
            </Badge>
          ) : (
            <>
              <Badge variant="secondary">
                <span className="tabular-nums">{fields.length}</span> fields
              </Badge>
              {unresolvedRequired > 0 ? (
                <Badge variant="missing">
                  <span className="tabular-nums">{unresolvedRequired}</span> required unresolved
                </Badge>
              ) : null}
            </>
          )}
          {browser ? (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={browser.open}
              onClick={browser.onToggle}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              {browser.open ? "Hide browser" : "Open browser"}
            </Button>
          ) : null}
        </div>
      </header>

      {fields.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No questions captured yet. Open the application with the browser extension to load the
          form.
        </p>
      ) : (
        <div
          ref={listRef}
          className={
            browser?.open
              ? "flex flex-col gap-y-7 pb-6"
              : "grid grid-cols-1 gap-x-8 gap-y-7 pb-6 sm:grid-cols-2"
          }
        >
          {fields.map((row) => (
            <AnswerFieldItem
              key={JSON.stringify([application.id, row.field.key])}
              applicationId={application.id}
              row={row}
              fullWidth={isFullWidthField(row)}
              readOnly={readOnly}
              highlighted={highlightFieldKeys.has(row.field.key)}
              onAskAi={setRequestedTargetField}
            />
          ))}
        </div>
      )}

      {fields.length > 0 ? (
        <div className="sticky bottom-4 z-10 mt-auto pt-3">
          <AnswersComposer
            key={application.id}
            applicationId={application.id}
            expectedUpdatedAt={application.updatedAt}
            turns={answersChatTurns}
            fieldLabelByKey={fieldLabelByKey}
            requestedTargetField={requestedTargetField}
            onRequestedTargetHandled={handleTargetHandled}
            disabledReason={composerDisabledReason}
            onCommitted={handleTurnCommitted}
            onHighlightChanges={highlightFields}
          />
        </div>
      ) : null}
    </div>
  );
}
