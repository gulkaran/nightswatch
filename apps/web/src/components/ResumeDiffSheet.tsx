import { computeSmartWordDiff } from "@/lib/word-diff";
import type {
  ResumeBullet,
  ResumeDiffHunk,
  ResumeDocument,
  ResumeProject,
  ResumeSkillCategory,
} from "@nightswatch/shared";
import { Info } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

interface ResumeDiffSheetProps {
  baseResume: ResumeDocument;
  tailoredResume: ResumeDocument;
  diffHunks: ResumeDiffHunk[];
}

const JAKE_SERIF_FONT =
  '"Latin Modern Roman", "CMU Serif", "Computer Modern Serif", "STIX Two Text", Georgia, "Times New Roman", serif';

function stripBold(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1");
}

function renderMarkdownBold(text: string): ReactNode {
  const parts = text.split(/(\*\*.+?\*\*)/g);
  let offset = 0;
  return parts.map((part) => {
    const key = `${offset}-${part.slice(0, 12)}`;
    offset += part.length;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function RationaleNote({ hunk }: { hunk: ResumeDiffHunk | undefined }) {
  const [open, setOpen] = useState(false);
  if (!hunk || !hunk.reason) {
    return null;
  }

  return (
    <span className="ml-1.5 inline-flex items-center align-middle font-sans">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={hunk.reason}
        aria-label={`Change rationale: ${hunk.reason}`}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-neutral-100/90 px-1.5 py-0.5 text-[10px] font-medium leading-none text-neutral-700 transition-colors hover:bg-neutral-200/90"
      >
        <Info className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
        <span>Why</span>
      </button>
      {open ? (
        <span className="ml-1.5 inline-block rounded border border-neutral-300 bg-amber-50 px-2 py-0.5 text-[11px] font-normal leading-snug text-neutral-800 shadow-xs">
          {hunk.reason}
        </span>
      ) : null}
    </span>
  );
}

function InlineBulletDiff({
  before,
  after,
  hunk,
}: {
  before: string;
  after: string;
  hunk: ResumeDiffHunk | undefined;
}) {
  const diff = useMemo(
    () => computeSmartWordDiff(stripBold(before), stripBold(after)),
    [before, after],
  );

  if (diff.mode === "split") {
    return (
      <div className="space-y-0.5">
        {diff.before ? (
          <div className="rounded-[2px] bg-red-100/90 px-1 text-red-900 line-through decoration-red-500/80">
            {diff.before}
          </div>
        ) : null}
        {diff.after ? (
          <div className="rounded-[2px] bg-emerald-100/90 px-1 text-emerald-950">
            {renderMarkdownBold(after)}
            <RationaleNote hunk={hunk} />
          </div>
        ) : null}
      </div>
    );
  }

  let segOffset = 0;
  return (
    <span>
      {diff.segments.map((segment) => {
        const key = `${segment.kind}-${segOffset}-${segment.text.slice(0, 12)}`;
        segOffset += segment.text.length;
        if (segment.kind === "equal") {
          return <span key={key}>{segment.text}</span>;
        }
        if (segment.kind === "removed") {
          return (
            <del
              key={key}
              className="rounded-[2px] bg-red-100/90 px-0.5 text-red-900 line-through decoration-red-500/80"
            >
              {segment.text}
            </del>
          );
        }
        return (
          <ins
            key={key}
            className="rounded-[2px] bg-emerald-100/90 px-0.5 text-emerald-950 no-underline"
          >
            {segment.text}
          </ins>
        );
      })}
      <RationaleNote hunk={hunk} />
    </span>
  );
}

function BulletListDiff({
  baseBullets,
  tailoredBullets,
  hunkByTargetId,
}: {
  baseBullets: ResumeBullet[];
  tailoredBullets: ResumeBullet[];
  hunkByTargetId: Map<string, ResumeDiffHunk>;
}) {
  const baseById = useMemo(() => new Map(baseBullets.map((b) => [b.id, b])), [baseBullets]);
  const tailoredIds = useMemo(() => new Set(tailoredBullets.map((b) => b.id)), [tailoredBullets]);
  const removedBullets = useMemo(
    () => baseBullets.filter((b) => !tailoredIds.has(b.id)),
    [baseBullets, tailoredIds],
  );

  if (tailoredBullets.length === 0 && removedBullets.length === 0) {
    return null;
  }

  return (
    <ul className="mt-1 list-disc space-y-1 pl-4 text-[12.5px] leading-[1.38] text-neutral-900">
      {tailoredBullets.map((bullet) => {
        const baseBullet = baseById.get(bullet.id);
        const hunk = hunkByTargetId.get(bullet.id);

        if (!baseBullet) {
          return (
            <li key={bullet.id} className="rounded-[2px] bg-emerald-100/85 px-1 text-emerald-950">
              {renderMarkdownBold(bullet.text)}
              <RationaleNote hunk={hunk} />
            </li>
          );
        }

        if (baseBullet.text !== bullet.text) {
          return (
            <li key={bullet.id}>
              <InlineBulletDiff before={baseBullet.text} after={bullet.text} hunk={hunk} />
            </li>
          );
        }

        return <li key={bullet.id}>{renderMarkdownBold(bullet.text)}</li>;
      })}

      {removedBullets.map((bullet) => {
        const hunk = hunkByTargetId.get(bullet.id);
        return (
          <li
            key={`removed-${bullet.id}`}
            className="rounded-[2px] bg-red-100/85 px-1 text-red-900 line-through decoration-red-500/80"
          >
            {renderMarkdownBold(bullet.text)}
            <RationaleNote hunk={hunk} />
          </li>
        );
      })}
    </ul>
  );
}

function SkillRowDiff({
  baseSkill,
  tailoredSkill,
  hunk,
}: {
  baseSkill: ResumeSkillCategory | undefined;
  tailoredSkill: ResumeSkillCategory;
  hunk: ResumeDiffHunk | undefined;
}) {
  const baseSet = useMemo(
    () => new Set((baseSkill?.items ?? []).map((item) => item.toLowerCase())),
    [baseSkill],
  );
  const tailoredSet = useMemo(
    () => new Set(tailoredSkill.items.map((item) => item.toLowerCase())),
    [tailoredSkill],
  );
  const removedItems = useMemo(
    () => (baseSkill?.items ?? []).filter((item) => !tailoredSet.has(item.toLowerCase())),
    [baseSkill, tailoredSet],
  );

  const isChanged =
    !baseSkill ||
    baseSkill.items.join(", ") !== tailoredSkill.items.join(", ") ||
    removedItems.length > 0;

  return (
    <div className="text-[12.5px] leading-[1.42] text-neutral-900">
      <span className="font-bold">{tailoredSkill.category}: </span>
      {tailoredSkill.items.map((item, idx) => {
        const isAdded = !baseSkill || !baseSet.has(item.toLowerCase());
        return (
          <span key={`${tailoredSkill.id}-${item}-${idx}`}>
            {idx > 0 ? ", " : ""}
            {isAdded ? (
              <ins className="rounded-[2px] bg-emerald-100/90 px-0.5 text-emerald-950 no-underline">
                {item}
              </ins>
            ) : (
              <span>{item}</span>
            )}
          </span>
        );
      })}
      {removedItems.length > 0 ? (
        <span className="ml-1.5">
          {removedItems.map((item, idx) => (
            <del
              key={`rem-${tailoredSkill.id}-${item}-${idx}`}
              className="mr-1 rounded-[2px] bg-red-100/90 px-0.5 text-red-900 line-through decoration-red-500/80"
            >
              {item}
            </del>
          ))}
        </span>
      ) : null}
      {isChanged ? <RationaleNote hunk={hunk} /> : null}
    </div>
  );
}

function ProjectHeader({ project }: { project: ResumeProject }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[13px] leading-snug text-neutral-950">
      <div>
        {project.link ? (
          <a
            href={project.link}
            target="_blank"
            rel="noreferrer"
            className="font-bold underline decoration-neutral-400 underline-offset-2 hover:decoration-neutral-900"
          >
            {project.name}
          </a>
        ) : (
          <span className="font-bold">{project.name}</span>
        )}
        <span className="mx-1.5 text-neutral-500">|</span>
        <span className="italic">{project.stack}</span>
      </div>
    </div>
  );
}

function SectionHeading({ title }: { title: string }) {
  return (
    <h2
      className="mt-4 mb-1.5 border-b border-neutral-900 pb-0.5 text-[14px] font-semibold tracking-[0.06em] text-neutral-950 uppercase"
      style={{ fontVariant: "small-caps" }}
    >
      {title}
    </h2>
  );
}

export function ResumeDiffSheet({ baseResume, tailoredResume, diffHunks }: ResumeDiffSheetProps) {
  const hunkByTargetId = useMemo(() => {
    const map = new Map<string, ResumeDiffHunk>();
    for (const hunk of diffHunks) {
      if (hunk.targetId) {
        map.set(hunk.targetId, hunk);
      }
    }
    return map;
  }, [diffHunks]);

  const baseExpById = useMemo(
    () => new Map(baseResume.experience.map((e) => [e.id, e])),
    [baseResume.experience],
  );
  const baseProjById = useMemo(
    () => new Map(baseResume.projects.map((p) => [p.id, p])),
    [baseResume.projects],
  );
  const tailoredProjIds = useMemo(
    () => new Set(tailoredResume.projects.map((p) => p.id)),
    [tailoredResume.projects],
  );
  const removedProjects = useMemo(
    () => baseResume.projects.filter((p) => !tailoredProjIds.has(p.id)),
    [baseResume.projects, tailoredProjIds],
  );
  const baseSkillById = useMemo(
    () => new Map(baseResume.skills.map((s) => [s.id, s])),
    [baseResume.skills],
  );

  const { header } = tailoredResume;
  const contactItems: Array<{ label: string; href?: string }> = [
    { label: header.phone },
    { label: header.email, href: `mailto:${header.email}` },
    ...[header.linkedin, header.github, header.website]
      .filter((u): u is string => Boolean(u && u.trim().length > 0))
      .map((u) => {
        const trimmed = u.trim();
        return {
          label: trimmed.replace(/^https?:\/\//i, ""),
          href: /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
        };
      }),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-emerald-200 ring-1 ring-emerald-500/40" />
            Added / tailored
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-red-200 ring-1 ring-red-500/40" />
            Removed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Info className="h-3 w-3" aria-hidden="true" />
            Click “Why” on any edit for agent rationale
          </span>
        </div>
        <span className="tabular-nums">
          {diffHunks.length} {diffHunks.length === 1 ? "change" : "changes"}
        </span>
      </div>

      {/* 8.5 x 11 Jake Gutierrez paper sheet */}
      <article
        aria-label="Tailored resume inline diff sheet"
        className="mx-auto w-full max-w-[816px] rounded-sm border border-neutral-300 bg-white px-9 py-8 text-neutral-950 shadow-md"
        style={{ fontFamily: JAKE_SERIF_FONT }}
      >
        {/* Locked Header (never mutated) */}
        <header className="text-center">
          <h1
            className="text-[28px] font-bold tracking-[0.04em] text-neutral-950"
            style={{ fontVariant: "small-caps" }}
          >
            {header.name}
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[12px] text-neutral-800">
            {contactItems.map((item, idx) => (
              <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-2">
                {idx > 0 ? <span className="text-neutral-400">|</span> : null}
                {item.href ? (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-neutral-400 underline-offset-2 hover:decoration-neutral-900"
                  >
                    {item.label}
                  </a>
                ) : (
                  <span>{item.label}</span>
                )}
              </span>
            ))}
          </div>
        </header>

        {/* Experience */}
        {tailoredResume.experience.length > 0 ? (
          <section aria-label="Experience">
            <SectionHeading title="Experience" />
            <div className="space-y-3">
              {tailoredResume.experience.map((company) => {
                const baseCompany = baseExpById.get(company.id);
                const isAddedCompany = !baseCompany;
                const companyHunk = hunkByTargetId.get(company.id);

                return (
                  <div
                    key={company.id}
                    className={
                      isAddedCompany
                        ? "rounded-[3px] bg-emerald-50/90 px-2 py-1 ring-1 ring-emerald-300/70"
                        : undefined
                    }
                  >
                    {company.roles.map((role, roleIdx) => {
                      const baseRole = baseCompany?.roles.find((r) => r.id === role.id);
                      return (
                        <div key={role.id} className={roleIdx > 0 ? "mt-2" : undefined}>
                          {roleIdx === 0 ? (
                            <div>
                              <div className="flex items-baseline justify-between gap-2 text-[13.5px] font-bold text-neutral-950">
                                <span>
                                  {company.company}
                                  {isAddedCompany ? <RationaleNote hunk={companyHunk} /> : null}
                                </span>
                                <span className="shrink-0 font-normal text-[12.5px]">
                                  {role.dates}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 text-[12.5px] italic text-neutral-800">
                                <span>{role.title}</span>
                                <span className="shrink-0">{company.location}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-baseline justify-between gap-2 text-[12.5px] italic text-neutral-800">
                              <span>{role.title}</span>
                              <span className="shrink-0 not-italic">{role.dates}</span>
                            </div>
                          )}

                          <BulletListDiff
                            baseBullets={baseRole?.bullets ?? []}
                            tailoredBullets={role.bullets}
                            hunkByTargetId={hunkByTargetId}
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Projects */}
        {tailoredResume.projects.length > 0 || removedProjects.length > 0 ? (
          <section aria-label="Projects">
            <SectionHeading title="Projects" />
            <div className="space-y-2.5">
              {tailoredResume.projects.map((project) => {
                const baseProject = baseProjById.get(project.id);
                const projHunk = hunkByTargetId.get(project.id);
                const isAdded = !baseProject;
                const isReplaced =
                  baseProject !== undefined &&
                  (baseProject.name !== project.name || baseProject.stack !== project.stack);

                if (isReplaced && baseProject) {
                  return (
                    <div key={project.id} className="space-y-1.5">
                      <div className="rounded-[3px] bg-red-50/90 px-2 py-1 text-red-900/90 line-through decoration-red-500/70 ring-1 ring-red-200">
                        <ProjectHeader project={baseProject} />
                        <ul className="mt-0.5 list-disc pl-4 text-[12px] leading-[1.35]">
                          {baseProject.bullets.map((b) => (
                            <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-[3px] bg-emerald-50/90 px-2 py-1 ring-1 ring-emerald-300/70">
                        <div className="flex flex-wrap items-center gap-1">
                          <ProjectHeader project={project} />
                          <RationaleNote hunk={projHunk} />
                        </div>
                        <ul className="mt-0.5 list-disc pl-4 text-[12.5px] leading-[1.38] text-emerald-950">
                          {project.bullets.map((b) => (
                            <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={project.id}
                    className={
                      isAdded
                        ? "rounded-[3px] bg-emerald-50/90 px-2 py-1 ring-1 ring-emerald-300/70"
                        : undefined
                    }
                  >
                    <div className="flex flex-wrap items-center gap-1">
                      <ProjectHeader project={project} />
                      {isAdded ? <RationaleNote hunk={projHunk} /> : null}
                    </div>
                    <BulletListDiff
                      baseBullets={baseProject?.bullets ?? []}
                      tailoredBullets={project.bullets}
                      hunkByTargetId={hunkByTargetId}
                    />
                  </div>
                );
              })}

              {removedProjects.map((project) => {
                const projHunk = hunkByTargetId.get(project.id);
                return (
                  <div
                    key={`removed-${project.id}`}
                    className="rounded-[3px] bg-red-50/90 px-2 py-1 text-red-900 line-through decoration-red-500/70 ring-1 ring-red-200"
                  >
                    <div className="flex flex-wrap items-center gap-1">
                      <ProjectHeader project={project} />
                      <RationaleNote hunk={projHunk} />
                    </div>
                    <ul className="mt-0.5 list-disc pl-4 text-[12px] leading-[1.35]">
                      {project.bullets.map((b) => (
                        <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Education */}
        {tailoredResume.education.length > 0 ? (
          <section aria-label="Education">
            <SectionHeading title="Education" />
            <div className="space-y-1.5">
              {tailoredResume.education.map((edu) => {
                const rightMeta = [edu.location, edu.gpa ? `GPA: ${edu.gpa}` : null]
                  .filter(Boolean)
                  .join(", ");
                return (
                  <div key={edu.id}>
                    <div className="flex items-baseline justify-between gap-2 text-[13.5px] font-bold text-neutral-950">
                      <span>{edu.school}</span>
                      <span className="shrink-0 font-normal text-[12.5px]">{edu.dates}</span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 text-[12.5px] italic text-neutral-800">
                      <span>{edu.degree}</span>
                      <span className="shrink-0">{rightMeta}</span>
                    </div>
                    {edu.details ? (
                      <p className="mt-0.5 pl-4 text-[12px] text-neutral-800">
                        {renderMarkdownBold(edu.details)}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Technical Skills */}
        {tailoredResume.skills.length > 0 ? (
          <section aria-label="Technical Skills">
            <SectionHeading title="Technical Skills" />
            <div className="space-y-0.5 pl-2">
              {tailoredResume.skills.map((skill) => (
                <SkillRowDiff
                  key={skill.id}
                  baseSkill={baseSkillById.get(skill.id)}
                  tailoredSkill={skill}
                  hunk={hunkByTargetId.get(skill.id)}
                />
              ))}
            </div>
          </section>
        ) : null}
      </article>
    </div>
  );
}
