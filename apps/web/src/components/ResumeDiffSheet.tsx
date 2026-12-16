import { computeSmartWordDiff } from "@/lib/word-diff";
import type {
  ResumeBullet,
  ResumeDiffHunk,
  ResumeDocument,
  ResumeProject,
  ResumeSkillCategory,
} from "@nightswatch/shared";
import { diffResumeDocuments } from "@nightswatch/shared";
import * as Tooltip from "@radix-ui/react-tooltip";
import { type ReactNode, useMemo } from "react";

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

function Edit({ reason, children }: { reason?: string; children: ReactNode }) {
  if (!reason?.trim()) return children;

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild tabIndex={0}>
        <div className="cursor-help rounded-sm focus-visible:outline-ring">{children}</div>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-w-sm rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
        >
          {reason}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function InlineBulletDiff({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const diff = useMemo(
    () => computeSmartWordDiff(stripBold(before), stripBold(after)),
    [before, after],
  );

  if (diff.mode === "split") {
    return (
      <div className="space-y-0.5">
        {diff.before ? (
          <div className="rounded-[2px] bg-red-100/90 px-1 text-red-900 dark:bg-red-900/60 dark:text-red-100 line-through decoration-red-500/80">
            {diff.before}
          </div>
        ) : null}
        {diff.after ? (
          <div className="rounded-[2px] bg-emerald-100/90 px-1 text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-100">
            {renderMarkdownBold(after)}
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
              className="rounded-[2px] bg-red-100/90 px-0.5 text-red-900 dark:bg-red-900/60 dark:text-red-100 line-through decoration-red-500/80"
            >
              {segment.text}
            </del>
          );
        }
        return (
          <ins
            key={key}
            className="rounded-[2px] bg-emerald-100/90 px-0.5 text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-100 no-underline"
          >
            {segment.text}
          </ins>
        );
      })}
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
  const baseById = new Map(baseBullets.map((b) => [b.id, b]));
  const tailoredIds = new Set(tailoredBullets.map((b) => b.id));
  const removed = baseBullets.filter((b) => !tailoredIds.has(b.id));

  return (
    <ul className="mt-1 list-disc space-y-1 pl-4 text-[12.5px] leading-[1.38]">
      {tailoredBullets.map((bullet) => {
        const base = baseById.get(bullet.id);
        if (base && stripBold(base.text).trim() === stripBold(bullet.text).trim()) {
          return <li key={bullet.id}>{renderMarkdownBold(bullet.text)}</li>;
        }
        return (
          <li key={bullet.id}>
            <Edit reason={hunkByTargetId.get(bullet.id)?.reason}>
              {base ? (
                <InlineBulletDiff before={base.text} after={bullet.text} />
              ) : (
                <div className="rounded-[2px] bg-emerald-100/90 px-1 text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-100">
                  {renderMarkdownBold(bullet.text)}
                </div>
              )}
            </Edit>
          </li>
        );
      })}
      {removed.map((bullet) => (
        <li key={bullet.id}>
          <Edit reason={hunkByTargetId.get(bullet.id)?.reason}>
            <div className="rounded-[2px] bg-red-100/90 px-1 text-red-900 dark:bg-red-900/60 dark:text-red-100 line-through decoration-red-500/80">
              {renderMarkdownBold(bullet.text)}
            </div>
          </Edit>
        </li>
      ))}
    </ul>
  );
}

function SkillRowDiff({
  baseSkill,
  tailoredSkill,
}: {
  baseSkill: ResumeSkillCategory | undefined;
  tailoredSkill: ResumeSkillCategory;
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

  return (
    <div className="text-[12.5px] leading-[1.42]">
      <span className="font-bold">{tailoredSkill.category}: </span>
      {tailoredSkill.items.map((item, idx) => {
        const isAdded = !baseSkill || !baseSet.has(item.toLowerCase());
        return (
          <span key={`${tailoredSkill.id}-${item}-${idx}`}>
            {idx > 0 ? ", " : ""}
            {isAdded ? (
              <ins className="rounded-[2px] bg-emerald-100/90 px-0.5 text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-100 no-underline">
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
              className="mr-1 rounded-[2px] bg-red-100/90 px-0.5 text-red-900 dark:bg-red-900/60 dark:text-red-100 line-through decoration-red-500/80"
            >
              {item}
            </del>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function ProjectHeader({ project }: { project: ResumeProject }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[13px] leading-snug">
      <div>
        {project.link ? (
          <a
            href={project.link}
            target="_blank"
            rel="noreferrer"
            className="font-bold underline decoration-neutral-400 underline-offset-2 hover:decoration-current"
          >
            {project.name}
          </a>
        ) : (
          <span className="font-bold">{project.name}</span>
        )}
        <span className="mx-1.5 text-muted-foreground">|</span>
        <span className="italic">{project.stack}</span>
      </div>
    </div>
  );
}

function SectionHeading({ title }: { title: string }) {
  return (
    <h2
      className="mb-1.5 border-b border-current pb-0.5 text-[14px] font-semibold tracking-[0.06em] uppercase"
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

  const changed = useMemo(
    () =>
      new Set(
        diffResumeDocuments(baseResume, tailoredResume)
          .filter((hunk) => hunk.before.trim() !== hunk.after.trim())
          .map((hunk) => hunk.targetId),
      ),
    [baseResume, tailoredResume],
  );
  const experience = tailoredResume.experience
    .map((company) => ({
      ...company,
      roles: company.roles.filter(
        (role) =>
          changed.has(company.id) ||
          changed.has(role.id) ||
          role.bullets.some((b) => changed.has(b.id)) ||
          baseExpById
            .get(company.id)
            ?.roles.find((r) => r.id === role.id)
            ?.bullets.some((b) => changed.has(b.id)),
      ),
    }))
    .filter((company) => company.roles.length);
  const projects = tailoredResume.projects.filter(
    (project) =>
      changed.has(project.id) ||
      project.bullets.some((b) => changed.has(b.id)) ||
      baseProjById.get(project.id)?.bullets.some((b) => changed.has(b.id)),
  );
  const skills = tailoredResume.skills.filter((skill) => changed.has(skill.id));
  const removedSkills = baseResume.skills.filter(
    (skill) => !tailoredResume.skills.some((s) => s.id === skill.id),
  );
  const removedCompanies = baseResume.experience.filter(
    (company) => !tailoredResume.experience.some((c) => c.id === company.id),
  );

  if (!changed.size) return <p className="text-sm text-muted-foreground">No changes to show.</p>;

  return (
    <Tooltip.Provider delayDuration={200}>
      <article
        aria-label="Tailored resume inline diff sheet"
        className="mx-auto w-full max-w-[816px] space-y-4 rounded-sm border border-border bg-card px-9 py-8 text-card-foreground shadow-md"
        style={{ fontFamily: JAKE_SERIF_FONT }}
      >
        {/* Experience */}
        {experience.length || removedCompanies.length ? (
          <section aria-label="Experience">
            <SectionHeading title="Experience" />
            <div className="space-y-3">
              {experience.map((company) => {
                const baseCompany = baseExpById.get(company.id);
                const isAddedCompany = !baseCompany;

                return (
                  <div
                    key={company.id}
                    className={
                      isAddedCompany
                        ? "rounded-[3px] bg-success-surface px-2 py-1 ring-1 ring-success/30"
                        : undefined
                    }
                  >
                    {company.roles.map((role, roleIdx) => {
                      const baseRole = baseCompany?.roles.find((r) => r.id === role.id);
                      return (
                        <div key={role.id} className={roleIdx > 0 ? "mt-2" : undefined}>
                          {roleIdx === 0 ? (
                            <div>
                              <div className="flex items-baseline justify-between gap-2 text-[13.5px] font-bold">
                                <span>{company.company}</span>
                                <span className="shrink-0 font-normal text-[12.5px]">
                                  {role.dates}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 text-[12.5px] italic text-foreground/90">
                                <span>{role.title}</span>
                                <span className="shrink-0">{company.location}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-baseline justify-between gap-2 text-[12.5px] italic text-foreground/90">
                              <span>{role.title}</span>
                              <span className="shrink-0 not-italic">{role.dates}</span>
                            </div>
                          )}

                          <Edit
                            reason={
                              !baseRole
                                ? hunkByTargetId.get(baseCompany ? role.id : company.id)?.reason
                                : undefined
                            }
                          >
                            <BulletListDiff
                              baseBullets={baseRole?.bullets ?? []}
                              tailoredBullets={role.bullets}
                              hunkByTargetId={hunkByTargetId}
                            />
                          </Edit>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {removedCompanies.map((company) => (
                <Edit key={company.id} reason={hunkByTargetId.get(company.id)?.reason}>
                  <div className="rounded-[3px] bg-error-surface px-2 py-1 text-[12.5px] text-error-foreground line-through">
                    <strong>{company.company}</strong>
                    {company.roles.map((role) => (
                      <div key={role.id}>
                        {role.title}
                        <ul className="list-disc pl-4">
                          {role.bullets.map((b) => (
                            <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </Edit>
              ))}
            </div>
          </section>
        ) : null}

        {/* Projects */}
        {projects.length || removedProjects.length ? (
          <section aria-label="Projects">
            <SectionHeading title="Projects" />
            <div className="space-y-2.5">
              {[...projects, ...removedProjects].map((project) => {
                const base = baseProjById.get(project.id);
                const removed = !tailoredProjIds.has(project.id);
                const wholeProject = changed.has(project.id);
                return (
                  <Edit
                    key={project.id}
                    reason={wholeProject ? hunkByTargetId.get(project.id)?.reason : undefined}
                  >
                    {wholeProject && base ? (
                      <div className="mb-1.5 rounded-[3px] bg-error-surface px-2 py-1 text-error-foreground line-through decoration-error/70 ring-1 ring-error/30">
                        <ProjectHeader project={base} />
                        <ul className="mt-0.5 list-disc pl-4 text-[12px] leading-[1.35]">
                          {base.bullets.map((b) => (
                            <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {!removed ? (
                      <div
                        className={
                          wholeProject
                            ? "rounded-[3px] bg-success-surface px-2 py-1 ring-1 ring-success/30"
                            : undefined
                        }
                      >
                        <ProjectHeader project={project} />
                        <BulletListDiff
                          baseBullets={wholeProject ? [] : (base?.bullets ?? [])}
                          tailoredBullets={project.bullets}
                          hunkByTargetId={hunkByTargetId}
                        />
                      </div>
                    ) : null}
                  </Edit>
                );
              })}
            </div>
          </section>
        ) : null}

        {skills.length || removedSkills.length ? (
          <section aria-label="Technical Skills">
            <SectionHeading title="Technical Skills" />
            <div className="space-y-0.5 pl-2">
              {skills.map((skill) => (
                <Edit key={skill.id} reason={hunkByTargetId.get(skill.id)?.reason}>
                  <SkillRowDiff baseSkill={baseSkillById.get(skill.id)} tailoredSkill={skill} />
                </Edit>
              ))}
              {removedSkills.map((skill) => (
                <Edit key={skill.id} reason={hunkByTargetId.get(skill.id)?.reason}>
                  <del className="bg-error-surface text-[12.5px] text-error-foreground">
                    {skill.category}: {skill.items.join(", ")}
                  </del>
                </Edit>
              ))}
            </div>
          </section>
        ) : null}
      </article>
    </Tooltip.Provider>
  );
}
