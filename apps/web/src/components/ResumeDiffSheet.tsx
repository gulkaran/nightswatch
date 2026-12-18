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
  /** Targets a Resume Composer turn just changed. They flash once. */
  highlightTargetIds?: ReadonlySet<string>;
}

const NO_HIGHLIGHTS: ReadonlySet<string> = new Set();
const FLASH = "resume-edit-flash";

const addition =
  "rounded-sm bg-success-surface px-0.5 text-[color-mix(in_srgb,var(--success-foreground)_65%,var(--foreground))] no-underline";
const deletion =
  "rounded-sm bg-error-surface px-0.5 text-[color-mix(in_srgb,var(--error-foreground)_55%,var(--foreground))] line-through decoration-error/60";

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
        <strong key={key} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function Edit({ reason, children }: { reason?: string; children: ReactNode }) {
  const explanation = reason?.trim().replace(/^(?:(?:KEEP|TAILOR|REPLACE)\b[:\s]*)+:\s*/i, "");
  if (!explanation) return children;

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild tabIndex={0}>
        <div className="-mx-1.5 -my-0.5 cursor-help rounded-md px-1.5 py-0.5 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {children}
        </div>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-w-xs rounded-md bg-zinc-100 px-3 py-1.5 text-xs leading-relaxed text-foreground shadow-md dark:bg-neutral-800"
        >
          {renderMarkdownBold(explanation)}
          <Tooltip.Arrow className="fill-zinc-100 dark:fill-neutral-800" />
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
        {diff.before ? <div className={deletion}>{diff.before}</div> : null}
        {diff.after ? <div className={addition}>{renderMarkdownBold(after)}</div> : null}
      </div>
    );
  }

  let segOffset = 0;
  return (
    <span className="[&>del+ins]:ml-0.5">
      {diff.segments.map((segment) => {
        const key = `${segment.kind}-${segOffset}-${segment.text.slice(0, 12)}`;
        segOffset += segment.text.length;
        if (segment.kind === "equal") {
          return <span key={key}>{segment.text}</span>;
        }
        if (segment.kind === "removed") {
          return (
            <del key={key} className={deletion}>
              {segment.text}
            </del>
          );
        }
        return (
          <ins key={key} className={addition}>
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
  highlighted,
}: {
  baseBullets: ResumeBullet[];
  tailoredBullets: ResumeBullet[];
  hunkByTargetId: Map<string, ResumeDiffHunk>;
  highlighted: ReadonlySet<string>;
}) {
  const baseById = new Map(baseBullets.map((b) => [b.id, b]));
  const tailoredIds = new Set(tailoredBullets.map((b) => b.id));
  const removed = baseBullets.filter((b) => !tailoredIds.has(b.id));

  return (
    <ul className="mt-1.5 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
      {tailoredBullets.map((bullet) => {
        const base = baseById.get(bullet.id);
        const flash = highlighted.has(bullet.id) ? FLASH : undefined;
        if (base && stripBold(base.text).trim() === stripBold(bullet.text).trim()) {
          return (
            <li key={bullet.id} className={flash}>
              {renderMarkdownBold(bullet.text)}
            </li>
          );
        }
        return (
          <li key={bullet.id} className={flash}>
            <Edit reason={hunkByTargetId.get(bullet.id)?.reason}>
              {base ? (
                <InlineBulletDiff before={base.text} after={bullet.text} />
              ) : (
                <div className={addition}>{renderMarkdownBold(bullet.text)}</div>
              )}
            </Edit>
          </li>
        );
      })}
      {removed.map((bullet) => (
        <li key={bullet.id} className={highlighted.has(bullet.id) ? FLASH : undefined}>
          <Edit reason={hunkByTargetId.get(bullet.id)?.reason}>
            <div className={deletion}>{renderMarkdownBold(bullet.text)}</div>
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
    <div>
      <span className="font-semibold">{tailoredSkill.category}: </span>
      {tailoredSkill.items.map((item, idx) => {
        const isAdded = !baseSkill || !baseSet.has(item.toLowerCase());
        return (
          <span key={`${tailoredSkill.id}-${item}-${idx}`}>
            {idx > 0 ? ", " : ""}
            {isAdded ? <ins className={addition}>{item}</ins> : <span>{item}</span>}
          </span>
        );
      })}
      {removedItems.length > 0 ? (
        <span className="ml-1.5 space-x-1">
          {removedItems.map((item, idx) => (
            <del key={`rem-${tailoredSkill.id}-${item}-${idx}`} className={deletion}>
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
    <div>
      {project.link ? (
        <a
          href={project.link}
          target="_blank"
          rel="noreferrer"
          className="font-semibold underline decoration-border underline-offset-2 hover:decoration-current"
        >
          {project.name}
        </a>
      ) : (
        <span className="font-semibold">{project.name}</span>
      )}
      <span className="mx-1.5 text-muted-foreground">|</span>
      <span className="text-muted-foreground">{project.stack}</span>
    </div>
  );
}

function SectionHeading({ title }: { title: string }) {
  return <h2 className="mb-2 text-base font-semibold tracking-tight">{title}</h2>;
}

export function ResumeDiffSheet({
  baseResume,
  tailoredResume,
  diffHunks,
  highlightTargetIds = NO_HIGHLIGHTS,
}: ResumeDiffSheetProps) {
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
        className="space-y-6 text-sm leading-relaxed text-foreground"
      >
        {experience.length || removedCompanies.length ? (
          <section aria-label="Experience">
            <SectionHeading title="Experience" />
            <div className="space-y-4">
              {experience.map((company) => {
                const baseCompany = baseExpById.get(company.id);
                const isAddedCompany = !baseCompany;

                return (
                  <div
                    key={company.id}
                    className={isAddedCompany ? "text-success-foreground" : undefined}
                  >
                    {company.roles.map((role, roleIdx) => {
                      const baseRole = baseCompany?.roles.find((r) => r.id === role.id);
                      return (
                        <div key={role.id} className={roleIdx > 0 ? "mt-2" : undefined}>
                          {roleIdx === 0 ? (
                            <div>
                              <div className="flex items-baseline justify-between gap-2 font-semibold">
                                <span>{company.company}</span>
                                <span className="shrink-0 font-normal text-xs text-muted-foreground">
                                  {role.dates}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 text-muted-foreground">
                                <span>{role.title}</span>
                                <span className="shrink-0 text-xs">{company.location}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-baseline justify-between gap-2 text-muted-foreground">
                              <span>{role.title}</span>
                              <span className="shrink-0 text-xs">{role.dates}</span>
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
                              highlighted={highlightTargetIds}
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
                  <div className="text-error-foreground line-through">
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

        {projects.length || removedProjects.length ? (
          <section aria-label="Projects">
            <SectionHeading title="Projects" />
            <div className="space-y-4">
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
                      <div className="mb-1.5 text-error-foreground line-through decoration-error/60">
                        <ProjectHeader project={base} />
                        <ul className="mt-1.5 list-disc pl-5">
                          {base.bullets.map((b) => (
                            <li key={b.id}>{renderMarkdownBold(b.text)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {!removed ? (
                      <div className={wholeProject ? "text-success-foreground" : undefined}>
                        <ProjectHeader project={project} />
                        <BulletListDiff
                          baseBullets={wholeProject ? [] : (base?.bullets ?? [])}
                          tailoredBullets={project.bullets}
                          hunkByTargetId={hunkByTargetId}
                          highlighted={highlightTargetIds}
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
            <div className="space-y-1.5">
              {skills.map((skill) => (
                <div
                  key={skill.id}
                  className={highlightTargetIds.has(skill.id) ? FLASH : undefined}
                >
                  <Edit reason={hunkByTargetId.get(skill.id)?.reason}>
                    <SkillRowDiff baseSkill={baseSkillById.get(skill.id)} tailoredSkill={skill} />
                  </Edit>
                </div>
              ))}
              {removedSkills.map((skill) => (
                <Edit key={skill.id} reason={hunkByTargetId.get(skill.id)?.reason}>
                  <del className={deletion}>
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
