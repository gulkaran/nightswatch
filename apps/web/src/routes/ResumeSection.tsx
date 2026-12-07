import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { Badge } from "@/components/ui/badge";
import { API_ENDPOINTS } from "@/lib/api";
import { computeSmartWordDiff } from "@/lib/word-diff";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { ResumeDiffHunk } from "@nightswatch/shared";
import { GitCompare, Lock } from "lucide-react";
import { useMemo } from "react";

function SmartDiffHunkCard({ hunk }: { hunk: ResumeDiffHunk }) {
  const diff = useMemo(
    () => computeSmartWordDiff(hunk.before, hunk.after),
    [hunk.before, hunk.after],
  );

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/60 px-3.5 py-2">
        <span className="text-xs font-semibold text-foreground">{hunk.section}</span>
        <span className="text-2xs text-muted-foreground">{hunk.reason}</span>
      </div>

      {diff.mode === "inline" ? (
        <div className="px-3.5 py-3 text-[13px] leading-relaxed text-foreground">
          {diff.segments.map((segment, index) => {
            const key = `${hunk.id}-seg-${index}`;
            if (segment.kind === "equal") {
              return <span key={key}>{segment.text}</span>;
            }
            if (segment.kind === "removed") {
              return (
                <del
                  key={key}
                  className="rounded-[3px] bg-error-surface px-0.5 text-error-foreground line-through decoration-error/70"
                >
                  {segment.text}
                </del>
              );
            }
            return (
              <ins
                key={key}
                className="rounded-[3px] bg-success-surface px-0.5 text-success-foreground no-underline"
              >
                {segment.text}
              </ins>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-border text-[13px] leading-relaxed">
          {diff.before ? (
            <div className="bg-error-surface px-3.5 py-2.5 text-error-foreground line-through decoration-error/70">
              {diff.before}
            </div>
          ) : null}
          {diff.after ? (
            <div className="bg-success-surface px-3.5 py-2.5 text-success-foreground">
              {diff.after}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function ResumeSection() {
  const { application, tailoredResume, readOnly } = useApplicationDetail();

  return (
    <div className="space-y-6 py-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Tailored Resume
          </h1>
          <p className="mt-0.5 text-xs text-secondary-label">
            Rendered PDF preview and edits against your base resume.
          </p>
        </div>
        {readOnly ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Read-only
          </Badge>
        ) : (
          <Badge variant="info">Editable draft</Badge>
        )}
      </header>

      {tailoredResume === null ? (
        <p className="py-4 text-[13px] text-muted-foreground">
          No tailored resume has been generated for this application yet.
        </p>
      ) : (
        <>
          <section aria-label="Rendered resume PDF">
            {tailoredResume.pdfPath ? (
              <ResumePdfPreview
                pdfUrl={API_ENDPOINTS.applicationResumePdf(application.id)}
                versionKey={tailoredResume.updatedAt}
              />
            ) : (
              <p className="rounded-lg border border-border bg-muted/40 px-4 py-6 text-[13px] text-muted-foreground">
                No compiled PDF path recorded for this resume yet.
              </p>
            )}
          </section>

          <section className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <GitCompare className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Diff Against Base Resume
              </h2>
              <Badge variant="secondary">
                <span className="tabular-nums">{tailoredResume.diffHunks.length}</span>{" "}
                {tailoredResume.diffHunks.length === 1 ? "change" : "changes"}
              </Badge>
            </div>

            {tailoredResume.diffHunks.length === 0 ? (
              <p className="text-[13px] text-secondary-label">
                No edits were required relative to your base resume.
              </p>
            ) : (
              <div className="space-y-3">
                {tailoredResume.diffHunks.map((hunk) => (
                  <SmartDiffHunkCard key={hunk.id} hunk={hunk} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
