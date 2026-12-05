import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { queryKeys, updateApplicationAnswer } from "@/lib/api";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { ApplicationAnswer } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Lock } from "lucide-react";
import { useEffect, useState } from "react";

function AnswerEditorCard({
  applicationId,
  item,
  readOnly,
}: {
  applicationId: string;
  item: ApplicationAnswer;
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(item.answer);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(item.answer);
  }, [item.answer]);

  const mutation = useMutation({
    mutationFn: (nextAnswer: string) =>
      updateApplicationAnswer({
        applicationId,
        answerId: item.id,
        answer: nextAnswer,
      }),
    onSuccess: () => {
      setSavedNotice(true);
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  const isDirty = draft !== item.answer;

  const handleDraftChange = (nextValue: string) => {
    setDraft(nextValue);
    if (savedNotice) {
      setSavedNotice(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-foreground">{item.question}</span>
            {item.required ? (
              <Badge variant="stretch" className="text-3xs">
                Required
              </Badge>
            ) : null}
          </div>
          <div className="font-mono text-2xs text-secondary-label">
            {item.fieldKey} · {item.fieldType}
          </div>
        </div>
        {savedNotice && !isDirty ? (
          <Badge variant="matched" className="gap-1">
            <Check className="h-3 w-3" aria-hidden="true" />
            Saved
          </Badge>
        ) : null}
      </div>

      {item.fieldType === "textarea" ? (
        <textarea
          aria-label={item.question}
          value={draft}
          readOnly={readOnly}
          disabled={readOnly || mutation.isPending}
          rows={4}
          onChange={(event) => handleDraftChange(event.target.value)}
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground focus:border-input focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
        />
      ) : item.fieldType === "checkbox" ? (
        <label className="flex items-center gap-2 text-[13px] text-foreground">
          <input
            type="checkbox"
            aria-label={item.question}
            checked={draft === "true" || draft.toLowerCase() === "yes"}
            disabled={readOnly || mutation.isPending}
            onChange={(event) => handleDraftChange(event.target.checked ? "true" : "false")}
            className="h-4 w-4 rounded border border-input accent-primary"
          />
          <span>{draft === "true" || draft.toLowerCase() === "yes" ? "Yes" : "No"}</span>
        </label>
      ) : (
        <input
          type={item.fieldType === "number" ? "number" : item.fieldType === "url" ? "url" : "text"}
          aria-label={item.question}
          value={draft}
          readOnly={readOnly}
          disabled={readOnly || mutation.isPending}
          onChange={(event) => handleDraftChange(event.target.value)}
          className="h-9 w-full rounded-md border border-border bg-background px-3 text-[13px] text-foreground focus:border-input focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
        />
      )}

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
              onClick={() => handleDraftChange(item.answer)}
            >
              Reset
            </Button>
          ) : null}
          <Button
            variant="default"
            size="sm"
            disabled={!isDirty || mutation.isPending}
            onClick={() => mutation.mutate(draft)}
          >
            {mutation.isPending ? "Saving..." : "Save"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function AnswersSection() {
  const { application, answers, readOnly } = useApplicationDetail();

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
              : "Review and refine generated responses before submission."}
          </p>
        </div>
        {readOnly ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Read-only
          </Badge>
        ) : (
          <Badge variant="info">
            <span className="tabular-nums">{answers.length}</span> fields
          </Badge>
        )}
      </div>

      {answers.length === 0 ? (
        <section className="rounded-xl border border-border bg-card p-6 text-[13px] text-muted-foreground">
          No application questions captured for this posting.
        </section>
      ) : (
        <div className="space-y-3">
          {answers.map((item) => (
            <AnswerEditorCard
              key={item.id}
              applicationId={application.id}
              item={item}
              readOnly={readOnly}
            />
          ))}
        </div>
      )}
    </div>
  );
}
