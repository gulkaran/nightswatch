import { Badge } from "@/components/ui/badge";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import { FileCode2, GitCompare, Lock } from "lucide-react";

export function ResumeSection() {
  const { tailoredResume, readOnly } = useApplicationDetail();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <div>
          <h1 className="text-[18px] font-semibold tracking-tight text-[var(--fg)]">
            Tailored Resume
          </h1>
          <p className="text-[12px] text-[var(--fg-subtle)]">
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
        <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-6 text-[13px] text-[var(--fg-muted)]">
          No tailored resume has been generated for this application yet.
        </section>
      ) : (
        <>
          <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[var(--fg)]">
                <GitCompare className="h-4 w-4 text-[var(--fg-muted)]" aria-hidden="true" />
                Diff Against Base Resume
              </h2>
              <Badge variant="secondary">
                <span className="tabular-nums">{tailoredResume.diffHunks.length}</span> changes
              </Badge>
            </div>

            {tailoredResume.diffHunks.length === 0 ? (
              <p className="text-[13px] text-[var(--fg-subtle)]">
                No edits were required relative to your base resume.
              </p>
            ) : (
              <div className="space-y-3">
                {tailoredResume.diffHunks.map((hunk) => (
                  <div
                    key={hunk.id}
                    className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2">
                      <span className="text-[12px] font-semibold text-[var(--fg)]">
                        {hunk.section}
                      </span>
                      <span className="text-[11px] text-[var(--fg-muted)]">{hunk.reason}</span>
                    </div>
                    <div className="divide-y divide-[var(--border)] font-mono text-[12px] leading-relaxed">
                      <div className="bg-[var(--missing-bg)] px-3 py-2 text-[var(--missing-fg)]">
                        <span className="mr-2 select-none font-semibold">-</span>
                        {hunk.before}
                      </div>
                      <div className="bg-[var(--matched-bg)] px-3 py-2 text-[var(--matched-fg)]">
                        <span className="mr-2 select-none font-semibold">+</span>
                        {hunk.after}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-[var(--fg)]">
                <FileCode2 className="h-4 w-4 text-[var(--fg-muted)]" aria-hidden="true" />
                LaTeX Source
              </h2>
              {tailoredResume.pdfPath ? (
                <span className="font-mono text-[11px] text-[var(--fg-subtle)]">
                  {tailoredResume.pdfPath}
                </span>
              ) : null}
            </div>
            <pre className="max-h-[480px] overflow-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-4 font-mono text-[12px] leading-6 text-[var(--fg)]">
              <code>{tailoredResume.latexSource}</code>
            </pre>
          </section>
        </>
      )}
    </div>
  );
}
