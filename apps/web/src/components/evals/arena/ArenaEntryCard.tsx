import { ResumeDiffSheet } from "@/components/ResumeDiffSheet";
import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { ResumeScorePill } from "@/components/ResumeScorePill";
import { Badge } from "@/components/ui/badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import { formatCompactTokens } from "@/lib/tokens";
import {
  type ApplicationField,
  type EvalArtifactOutput,
  type EvalComparisonEntry,
  type EvalStage,
  type KeywordImportance,
  formatAnswerValue,
  scoreToLetterGrade,
} from "@nightswatch/shared";
import { ChevronDown, EyeOff, FileText, GitCompare, Trophy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { GradePill, ModelLabel } from "../EvalPrimitives";
import { CheckList } from "../RunsTable";
import { formatDuration, formatScore, formatUsd } from "../eval-meta";

function outputPills(output: EvalArtifactOutput | null): string[] {
  switch (output?.stage) {
    case "tailor_resume":
      return [
        `${output.metrics.pageCount}p`,
        `${Math.round(output.metrics.fillPct)}% fill`,
        countOf(output.validationAttempts, "try", "tries"),
      ];
    case "draft_answers":
      return [`${output.draftedKeys.length}/${output.fields.length} drafted`];
    case "extract_keywords":
      return [`${output.spans.length} kw`, `${output.rawCount} raw`];
    case undefined:
      return [];
  }
}

function Scorecard({ entry }: { entry: EvalComparisonEntry }) {
  const [open, setOpen] = useState(false);
  const score = entry.score;
  if (!score) return null;
  const pills = [...outputPills(entry.output), countOf(score.violations, "violation")];
  return (
    <div className="border-b border-border px-4 py-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Checks for ${entry.blindLabel}`}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-2.5 text-left"
      >
        <span className="text-lg font-semibold tabular-nums">
          {formatScore(score.overallScore)}
        </span>
        <GradePill grade={scoreToLetterGrade(score.overallScore)} className="size-7 text-xs" />
        <span className="flex min-w-0 flex-1 flex-wrap gap-1">
          {entry.resumeScore ? <ResumeScorePill resumeScore={entry.resumeScore} /> : null}
          {pills.map((pill) => (
            <Badge key={pill} variant="secondary">
              {pill}
            </Badge>
          ))}
        </span>
        <ChevronDown
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="pt-2.5">
          <CheckList checks={score.checks} />
        </div>
      ) : null}
    </div>
  );
}

const IMPORTANCE_ORDER: readonly KeywordImportance[] = ["required", "preferred", "implied"];

function DraftFieldRow({
  entry,
  fromProfile,
}: {
  entry: ApplicationField;
  fromProfile: boolean;
}) {
  const { field, answer } = entry;
  const isProse = field.kind === "textarea" && !fromProfile;
  return (
    <li className="rounded-lg border border-border p-3">
      <div className="text-xs font-medium text-muted-foreground">{field.label}</div>
      <p
        className={cn(
          "mt-1.5 whitespace-pre-wrap text-[13px]",
          isProse && "leading-relaxed",
          !answer.value && "text-muted-foreground italic",
        )}
      >
        {answer.value ? formatAnswerValue(field, answer.value) : "No answer"}
      </p>
      {fromProfile && answer.value ? (
        <span className="mt-1 block text-2xs text-muted-foreground">From profile</span>
      ) : null}
    </li>
  );
}

function DraftAnswersOutput({
  fields,
  draftedKeys,
}: {
  fields: readonly ApplicationField[];
  draftedKeys: readonly string[];
}) {
  const draftedSet = new Set(draftedKeys);
  const draftedFields = fields
    .filter((item) => draftedSet.has(item.field.key))
    .sort((a, b) => {
      const aScore = a.field.kind === "textarea" ? 0 : 1;
      const bScore = b.field.kind === "textarea" ? 0 : 1;
      return aScore - bScore;
    });
  const profileFields = fields.filter((item) => !draftedSet.has(item.field.key));
  const [showProfile, setShowProfile] = useState(draftedFields.length === 0);

  return (
    <div className="space-y-3">
      {draftedFields.length > 0 ? (
        <ol className="space-y-2.5" aria-label="AI drafted answers">
          {draftedFields.map((item) => (
            <DraftFieldRow key={item.field.key} entry={item} fromProfile={false} />
          ))}
        </ol>
      ) : null}
      {profileFields.length > 0 ? (
        <div className="space-y-2">
          {draftedFields.length > 0 ? (
            <button
              type="button"
              aria-expanded={showProfile}
              onClick={() => setShowProfile((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-border/70 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
            >
              <span>
                {showProfile ? "Hide" : "Show"} {countOf(profileFields.length, "profile field")}
              </span>
              <ChevronDown
                className={cn("size-3.5 transition-transform", showProfile && "rotate-180")}
                aria-hidden="true"
              />
            </button>
          ) : null}
          {showProfile ? (
            <ol className="space-y-2" aria-label="Profile answers">
              {profileFields.map((item) => (
                <DraftFieldRow key={item.field.key} entry={item} fromProfile />
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function EntryOutput({
  comparisonId,
  entry,
}: { comparisonId: string; entry: EvalComparisonEntry }) {
  const [view, setView] = useState<"diff" | "pdf">("diff");
  const output = entry.output;
  if (!output) return null;
  switch (output.stage) {
    case "tailor_resume":
      return (
        <div className="space-y-3">
          <SegmentedTabs
            label={`Resume view for ${entry.blindLabel}`}
            value={view}
            onChange={setView}
            tabs={[
              { id: "diff", label: "Diff", icon: GitCompare },
              ...(entry.hasPdf ? [{ id: "pdf" as const, label: "PDF", icon: FileText }] : []),
            ]}
          />
          {view === "pdf" && entry.hasPdf ? (
            <ResumePdfPreview
              pdfUrl={API_ENDPOINTS.evalComparisonEntryPdf(comparisonId, entry.id)}
              versionKey={entry.id}
              altPrefix={entry.blindLabel}
            />
          ) : (
            <div className="text-[13px]">
              <ResumeDiffSheet
                baseResume={output.baseResume}
                tailoredResume={output.tailoredResume}
                diffHunks={output.diffHunks}
              />
            </div>
          )}
        </div>
      );
    case "draft_answers":
      return <DraftAnswersOutput fields={output.fields} draftedKeys={output.draftedKeys} />;
    case "extract_keywords":
      return (
        <div className="space-y-3">
          {IMPORTANCE_ORDER.map((importance) => {
            const spans = output.spans.filter((span) => span.importance === importance);
            if (spans.length === 0) return null;
            return (
              <section key={importance} aria-label={`${importance} keywords`}>
                <h4 className="mb-1.5 text-xs font-medium capitalize text-muted-foreground">
                  {importance} · {spans.length}
                </h4>
                <div className="flex flex-wrap gap-1">
                  {spans.map((span) => (
                    <Badge key={span.id} variant={importance === "required" ? "info" : "secondary"}>
                      {span.text}
                    </Badge>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      );
  }
}

export function ArenaEntryCard({
  comparisonId,
  stage,
  entry,
  masked,
  isWinner,
  dimmed,
  footer,
}: {
  comparisonId: string;
  stage: EvalStage;
  entry: EvalComparisonEntry;
  masked: boolean;
  isWinner: boolean;
  dimmed: boolean;
  footer: ReactNode;
}) {
  const named = !masked && entry.provider && entry.model;
  const running = entry.status === "queued" || entry.status === "running";
  const hideScoreWhileBlind = masked && stage === "draft_answers";
  return (
    <article
      aria-label={`Candidate ${entry.blindLabel}`}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card",
        isWinner ? "border-success ring-2 ring-success/25" : "border-border",
        dimmed && "opacity-70",
      )}
    >
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        {isWinner ? <Trophy className="size-4 text-success" aria-label="Winner" /> : null}
        <div className="min-w-0 flex-1">
          {named && entry.provider && entry.model ? (
            <>
              <ModelLabel
                provider={entry.provider}
                model={entry.model}
                thinkingLevel={entry.thinkingLevel}
                className="text-sm font-semibold"
              />
              <p className="truncate text-2xs text-muted-foreground tabular-nums">
                Candidate {entry.blindLabel}
                {entry.promptLabel ? ` · ${entry.promptLabel}` : ""} ·{" "}
                {formatCompactTokens(entry.inputTokens + entry.outputTokens)} tokens ·{" "}
                {formatUsd(entry.costUsd)} · {formatDuration(entry.durationMs)}
              </p>
            </>
          ) : (
            <h3 className="text-sm font-semibold">Candidate {entry.blindLabel}</h3>
          )}
        </div>
        {running ? <Badge variant="info">Running</Badge> : null}
      </header>
      {hideScoreWhileBlind ? (
        entry.status === "succeeded" ? (
          <div className="flex items-center gap-1.5 border-b border-border px-4 py-2 text-xs text-muted-foreground">
            <EyeOff className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Blind read · scores and setup reveal after voting</span>
          </div>
        ) : null
      ) : (
        <Scorecard entry={entry} />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {running ? (
          <div className="space-y-2" aria-label="Running">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        ) : entry.status === "failed" ? (
          <p className="rounded-md bg-error-surface px-2 py-1.5 text-xs text-error-foreground">
            {entry.error ?? "This candidate failed."}
          </p>
        ) : (
          <EntryOutput comparisonId={comparisonId} entry={entry} />
        )}
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2.5">
        {footer}
      </footer>
    </article>
  );
}
