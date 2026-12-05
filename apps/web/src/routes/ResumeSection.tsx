import { Badge } from "@/components/ui/badge";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import { FileCode2, GitCompare, Lock } from "lucide-react";

export function ResumeSection() {
  const { tailoredResume, readOnly } = useApplicationDetail();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Tailored Resume</h1>
          <p className="text-xs text-secondary-label">
            Section diff against your base resume and generated LaTeX source.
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
      </div>

      {tailoredResume === null ? (
        <section className="rounded-xl border border-border bg-card p-6 text-[13px] text-muted-foreground">
          No tailored resume has been generated for this application yet.
        </section>
      ) : (
        <>
          <section className="space-y-3 rounded-xl border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <GitCompare className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Diff Against Base Resume
              </h2>
              <Badge variant="secondary">
                <span className="tabular-nums">{tailoredResume.diffHunks.length}</span> changes
              </Badge>
            </div>

            {tailoredResume.diffHunks.length === 0 ? (
              <p className="text-[13px] text-secondary-label">
                No edits were required relative to your base resume.
              </p>
            ) : (
              <div className="space-y-3">
                {tailoredResume.diffHunks.map((hunk) => (
                  <div
                    key={hunk.id}
                    className="overflow-hidden rounded-lg border border-border bg-background"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-3 py-2">
                      <span className="text-xs font-semibold text-foreground">{hunk.section}</span>
                      <span className="text-2xs text-muted-foreground">{hunk.reason}</span>
                    </div>
                    <div className="divide-y divide-border font-mono text-xs leading-relaxed">
                      <div className="bg-error-surface px-3 py-2 text-error-foreground">
                        <span className="mr-2 select-none font-semibold">-</span>
                        {hunk.before}
                      </div>
                      <div className="bg-success-surface px-3 py-2 text-success-foreground">
                        <span className="mr-2 select-none font-semibold">+</span>
                        {hunk.after}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <FileCode2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                LaTeX Source
              </h2>
              {tailoredResume.pdfPath ? (
                <span className="font-mono text-2xs text-secondary-label">
                  {tailoredResume.pdfPath}
                </span>
              ) : null}
            </div>
            <pre className="max-h-[480px] overflow-auto rounded-lg border border-border bg-code p-4 font-mono text-xs leading-6 text-foreground">
              <code>{tailoredResume.latexSource}</code>
            </pre>
          </section>
        </>
      )}
    </div>
  );
}
