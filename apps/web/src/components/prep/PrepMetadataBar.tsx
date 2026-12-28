import { ProblemSiteIcon, parseProblemSite } from "@/components/brand/ProblemSiteIcon";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { PrepPageDetail, PrepPageSummary } from "@nightswatch/shared";
import { ExternalLink } from "lucide-react";
import { PrepCompanyStack } from "./PrepCompanyStack";
import { safeWebUrl } from "./prep-meta";

/** Opens a DSA page's problem on the site it came from. */
export function PrepProblemLink({ detail }: { detail: PrepPageDetail }) {
  const url = detail.page.track === "dsa" ? safeWebUrl(detail.dsaMeta?.url) : null;
  if (!url) return null;
  const problemSite = parseProblemSite(url);
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {problemSite ? (
        <ProblemSiteIcon site={problemSite.site} />
      ) : (
        <ExternalLink className="size-3.5" aria-hidden="true" />
      )}
      <span className="max-sm:sr-only">{problemSite?.label ?? "Open problem"}</span>
    </a>
  );
}

/** Read-only tags under the title. `PrepTagEditor` changes them. */
export function PrepMetadataBar({ page }: { page: PrepPageSummary }) {
  const { patterns, companies } = page;
  if (patterns.length === 0 && companies.length === 0) return null;
  return (
    <section
      aria-label="Page details"
      className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-2"
    >
      {patterns.length > 0 ? (
        <ul aria-label="Patterns" className="flex min-w-0 flex-wrap items-center gap-1.5">
          {patterns.map((pattern) => (
            <li key={pattern} className="flex max-w-full">
              <Badge variant="info">{pattern}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <PrepCompanyStack companies={companies} focusable />
    </section>
  );
}
