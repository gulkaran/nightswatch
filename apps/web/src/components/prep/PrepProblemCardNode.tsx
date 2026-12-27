import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import { fetchPrepCatalog, fetchPrepPage } from "@/lib/prep-api";
import {
  type PrepDifficulty,
  PrepDifficultySchema,
  type PrepProblemSource,
  PrepProblemSourceSchema,
  normalizePrepSlug,
  parsePrepProblemUrl,
} from "@nightswatch/shared";
import { useMutation } from "@tanstack/react-query";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { ChevronDown, CirclePlay, ExternalLink, Pencil } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { DifficultyBadge } from "./PrepBadges";
import { ProblemHtml, statementToHtml } from "./ProblemHtml";
import { PREP_DIFFICULTY_OPTIONS, SELECTED_BLOCK_CLASS, safeWebUrl } from "./prep-meta";

const SOURCE_LABELS: Record<PrepProblemSource, string> = {
  leetcode: "LeetCode",
  neetcode: "NeetCode",
  custom: "Custom",
};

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

function ProblemEditor({
  attrs,
  onSave,
  onCancel,
}: {
  attrs: ProblemAttrs;
  onSave: (attrs: Partial<ProblemAttrs>) => void;
  onCancel: (() => void) | null;
}) {
  const [draft, setDraft] = useState(attrs);
  const [lookup, setLookup] = useState("");
  const set = (patch: Partial<ProblemAttrs>) => setDraft((prev) => ({ ...prev, ...patch }));
  const lookupMutation = useMutation({ mutationFn: lookUpProblem, onSuccess: onSave });

  const submitLookup = (event: FormEvent) => {
    event.preventDefault();
    if (lookup.trim()) lookupMutation.mutate(lookup);
  };
  const submitDraft = (event: FormEvent) => {
    event.preventDefault();
    onSave({
      ...draft,
      title: draft.title.trim(),
      url: safeWebUrl(draft.url),
      problemHtml: statementToHtml(draft.problemHtml),
    });
  };

  return (
    <div className="space-y-3 p-3">
      <form onSubmit={submitLookup} className="flex gap-2">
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
      </form>
      {lookupMutation.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {lookupMutation.error.message}
        </p>
      ) : null}
      <form onSubmit={submitDraft} className="space-y-2">
        <div className="flex gap-2">
          <Input
            variant="subtle"
            size="sm"
            className="flex-1"
            aria-label="Problem title"
            placeholder="Title"
            maxLength={200}
            value={draft.title}
            onChange={(event) => set({ title: event.target.value })}
          />
          <Select
            value={draft.difficulty ?? ""}
            onValueChange={(value) =>
              set({ difficulty: PrepDifficultySchema.safeParse(value).data ?? null })
            }
          >
            <SelectTrigger variant="subtle" size="sm" aria-label="Problem difficulty">
              <SelectValue placeholder="Difficulty" />
            </SelectTrigger>
            <SelectContent>
              {PREP_DIFFICULTY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Input
          variant="subtle"
          size="sm"
          type="url"
          aria-label="Problem link"
          placeholder="Link"
          value={draft.url ?? ""}
          onChange={(event) => set({ url: event.target.value })}
        />
        <Textarea
          variant="subtle"
          size="sm"
          rows={6}
          aria-label="Problem statement"
          placeholder="Problem statement"
          value={draft.problemHtml}
          onChange={(event) => set({ problemHtml: event.target.value })}
        />
        <div className="flex justify-end gap-2">
          {onCancel ? (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <Button type="submit" size="sm" disabled={!draft.title.trim()}>
            Save problem
          </Button>
        </div>
      </form>
    </div>
  );
}

function ExternalIconLink({
  href,
  label,
  icon: Icon,
}: { href: string; label: string; icon: typeof ExternalLink }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </a>
  );
}

export function PrepProblemCardNode({ node, selected, updateAttributes }: NodeViewProps) {
  const attrs: ProblemAttrs = {
    title: String(node.attrs.title ?? ""),
    source: PrepProblemSourceSchema.safeParse(node.attrs.source).data ?? "custom",
    url: safeWebUrl(node.attrs.url),
    leetcodeNumber:
      typeof node.attrs.leetcodeNumber === "number" ? node.attrs.leetcodeNumber : null,
    difficulty: PrepDifficultySchema.safeParse(node.attrs.difficulty).data ?? null,
    problemHtml: String(node.attrs.problemHtml ?? ""),
    videoUrl: safeWebUrl(node.attrs.videoUrl),
  };
  const [editing, setEditing] = useState(false);
  const collapsed = node.attrs.collapsed === true;
  const contentId = useId();

  return (
    <NodeViewWrapper
      className={cn(
        "my-3 overflow-hidden rounded-lg border border-border bg-card",
        selected && SELECTED_BLOCK_CLASS,
      )}
    >
      {editing || !attrs.title ? (
        <ProblemEditor
          attrs={attrs}
          onSave={(patch) => {
            updateAttributes({ ...patch, collapsed: false });
            setEditing(false);
          }}
          onCancel={attrs.title ? () => setEditing(false) : null}
        />
      ) : (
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
              {attrs.leetcodeNumber ? `${attrs.leetcodeNumber}. ` : ""}
              {attrs.title}
            </span>
            {attrs.difficulty ? <DifficultyBadge difficulty={attrs.difficulty} /> : null}
            <Badge variant="secondary">{SOURCE_LABELS[attrs.source]}</Badge>
            <span className="ml-auto flex items-center gap-0.5">
              {attrs.videoUrl ? (
                <ExternalIconLink href={attrs.videoUrl} label="Video" icon={CirclePlay} />
              ) : null}
              {attrs.url ? (
                <ExternalIconLink href={attrs.url} label="Open" icon={ExternalLink} />
              ) : null}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Edit problem"
                onClick={() => setEditing(true)}
              >
                <Pencil aria-hidden="true" />
              </Button>
            </span>
          </div>
          <div id={contentId} hidden={collapsed} className="border-t border-border px-4 py-3">
            {attrs.problemHtml ? (
              <ProblemHtml html={attrs.problemHtml} />
            ) : (
              <p className="text-xs text-muted-foreground">No statement saved.</p>
            )}
          </div>
        </>
      )}
    </NodeViewWrapper>
  );
}
