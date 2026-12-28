import { ProblemSiteIcon, parseProblemSite } from "@/components/brand/ProblemSiteIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { fetchPrepCatalog, fetchPrepPage } from "@/lib/prep-api";
import {
  type PrepDifficulty,
  type PrepProblemSource,
  normalizePrepSlug,
  parsePrepProblemUrl,
} from "@nightswatch/shared";
import { useMutation } from "@tanstack/react-query";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { ChevronDown, CirclePlay, ExternalLink } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { ProblemHtml } from "./ProblemHtml";
import { SELECTED_BLOCK_CLASS, safeWebUrl } from "./prep-meta";

interface ProblemAttrs {
  title: string;
  source: PrepProblemSource;
  url: string | null;
  leetcodeNumber: number | null;
  difficulty: PrepDifficulty | null;
  problemHtml: string;
  videoUrl: string | null;
}

/**
 * Fills a card without creating a page: the catalog supplies the details, and a problem that is
 * already in Nightswatch supplies its statement.
 */
async function lookUpProblem(urlOrSlug: string): Promise<ProblemAttrs> {
  const parsed = parsePrepProblemUrl(urlOrSlug);
  const slug = parsed?.slug ?? normalizePrepSlug(urlOrSlug);
  if (!slug || (!parsed && urlOrSlug.includes("/"))) {
    throw new Error("Enter a LeetCode or NeetCode problem URL, or a slug like lru-cache.");
  }
  const words = slug.replace(/-/g, " ");
  const { problems } = await fetchPrepCatalog({ q: words, limit: 50 });
  const match = problems.find((problem) => problem.slug === slug);
  const source = parsed?.source ?? "leetcode";
  const existing = match?.existingPageId ? await fetchPrepPage(match.existingPageId) : null;
  return {
    title: match?.title ?? words.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
    source,
    url: parsed?.canonicalUrl ?? match?.leetcodeUrl ?? `https://leetcode.com/problems/${slug}/`,
    leetcodeNumber: match?.leetcodeNumber ?? null,
    difficulty: match?.difficulty ?? null,
    problemHtml: existing?.dsaMeta?.problemHtml ?? "",
    videoUrl: match?.videoUrl ?? null,
  };
}

/** Fills a card that `/problem` just inserted. */
function ProblemLookup({ onFound }: { onFound: (attrs: ProblemAttrs) => void }) {
  const [lookup, setLookup] = useState("");
  const lookupMutation = useMutation({ mutationFn: lookUpProblem, onSuccess: onFound });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (lookup.trim()) lookupMutation.mutate(lookup);
  };

  return (
    <form onSubmit={submit} className="space-y-1.5 p-2">
      <div className="flex gap-2">
        <Input
          variant="subtle"
          size="sm"
          className="flex-1"
          aria-label="LeetCode URL or slug"
          placeholder="LeetCode or NeetCode URL, or a slug"
          value={lookup}
          onChange={(event) => setLookup(event.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!lookup.trim() || lookupMutation.isPending}
        >
          {lookupMutation.isPending ? "Looking up..." : "Fill in"}
        </Button>
      </div>
      {lookupMutation.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {lookupMutation.error.message}
        </p>
      ) : null}
    </form>
  );
}

function ExternalIconLink({ href, label, icon }: { href: string; label: string; icon: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground outline-none [&_svg]:size-3.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {icon}
      {label}
    </a>
  );
}

export function PrepProblemCardNode({ node, selected, updateAttributes }: NodeViewProps) {
  const title = String(node.attrs.title ?? "");
  const problemHtml = String(node.attrs.problemHtml ?? "");
  const url = safeWebUrl(node.attrs.url);
  const problemSite = url ? parseProblemSite(url) : null;
  const videoUrl = safeWebUrl(node.attrs.videoUrl);
  const collapsed = node.attrs.collapsed === true;
  const contentId = useId();

  return (
    <NodeViewWrapper
      className={cn(
        "my-3 overflow-hidden rounded-lg border border-border bg-card",
        selected && SELECTED_BLOCK_CLASS,
      )}
    >
      {title ? (
        <>
          <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-expanded={!collapsed}
              aria-controls={contentId}
              aria-label={collapsed ? "Expand problem" : "Collapse problem"}
              onClick={() => updateAttributes({ collapsed: !collapsed })}
            >
              <ChevronDown className={cn(collapsed && "-rotate-90")} aria-hidden="true" />
            </Button>
            <span className="min-w-0 truncate text-[13px] font-semibold">
              {node.attrs.leetcodeNumber ? `${node.attrs.leetcodeNumber}. ` : ""}
              {title}
            </span>
            <span className="ml-auto flex items-center gap-0.5">
              {videoUrl ? (
                <ExternalIconLink
                  href={videoUrl}
                  label="Video"
                  icon={<CirclePlay aria-hidden="true" />}
                />
              ) : null}
              {url ? (
                <ExternalIconLink
                  href={url}
                  label="Open"
                  icon={
                    problemSite ? (
                      <ProblemSiteIcon site={problemSite.site} />
                    ) : (
                      <ExternalLink aria-hidden="true" />
                    )
                  }
                />
              ) : null}
            </span>
          </div>
          <div
            id={contentId}
            hidden={collapsed}
            className="cursor-text select-text border-t border-border px-4 py-3"
          >
            {problemHtml ? (
              <ProblemHtml html={problemHtml} />
            ) : (
              <p className="text-xs text-muted-foreground">No statement saved.</p>
            )}
          </div>
        </>
      ) : (
        <ProblemLookup onFound={(found) => updateAttributes({ ...found, collapsed: false })} />
      )}
    </NodeViewWrapper>
  );
}
