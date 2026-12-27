import { PrepBreadcrumbs, PrepPageShell } from "@/components/prep/PrepBreadcrumbs";
import {
  PrepMarkdownEditor,
  type PrepMarkdownEditorHandle,
} from "@/components/prep/PrepMarkdownEditor";
import { PrepMetadataBar } from "@/components/prep/PrepMetadataBar";
import { PrepSaveStatus } from "@/components/prep/PrepSaveStatus";
import { UnlinkedPages } from "@/components/prep/UnlinkedPages";
import { PREP_TRACK_META, UNTITLED_PAGE, safeWebUrl } from "@/components/prep/prep-meta";
import { type PrepPageSaver, usePrepPageSaver } from "@/components/prep/usePrepPageSaver";
import { useSyncedDraft } from "@/components/prep/useSyncedDraft";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import {
  applyPrepPatch,
  deletePrepPage,
  fetchPrepPage,
  prepQueryKeys,
  unlinkCachedPrepPage,
} from "@/lib/prep-api";
import type { PrepPageDetail } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useParams } from "@tanstack/react-router";
import { ExternalLink, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";

function TitleInput({
  title,
  saver,
  onDone,
}: { title: string; saver: PrepPageSaver; onDone: () => void }) {
  const [draft, setDraft] = useSyncedDraft(title);
  return (
    <input
      aria-label="Page title"
      value={draft}
      maxLength={200}
      placeholder={UNTITLED_PAGE}
      // biome-ignore lint/a11y/noAutofocus: a page nobody has named yet opens ready to be named.
      autoFocus={title === UNTITLED_PAGE}
      onFocus={(event) => {
        if (title === UNTITLED_PAGE) event.currentTarget.select();
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = event.target.value.trim();
        if (next) saver.save({ title: next });
      }}
      onBlur={() => {
        if (draft.trim()) void saver.flush();
        else setDraft(title);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onDone();
      }}
      className="w-full bg-transparent text-[28px] font-semibold leading-tight tracking-tight text-foreground outline-none placeholder:text-placeholder"
    />
  );
}

function DeletePageButton({ detail, saver }: { detail: PrepPageDetail; saver: PrepPageSaver }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const { page } = detail;
  const deleteMutation = useMutation({
    mutationFn: () => deletePrepPage(page.id),
    onSuccess: async () => {
      saver.discard();
      unlinkCachedPrepPage(queryClient, detail);
      const parent = detail.ancestors.find((ancestor) => ancestor.id === page.parentId);
      await (parent && !parent.isRoot
        ? navigate({ to: "/prep/$pageId", params: { pageId: parent.id }, replace: true })
        : navigate({ to: PREP_TRACK_META[page.track].path, replace: true }));
      queryClient.removeQueries({ queryKey: prepQueryKeys.page(page.id) });
    },
  });

  if (!confirming) {
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Delete page"
        title="Delete page"
        onClick={() => setConfirming(true)}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-1.5">
      {deleteMutation.isError ? (
        <span role="alert" className="text-xs text-error-foreground">
          {deleteMutation.error.message}
        </span>
      ) : page.childCount > 0 ? (
        <span className="text-xs text-muted-foreground">Also deletes its subpages.</span>
      ) : null}
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
      <Button
        variant="destructive"
        size="sm"
        disabled={deleteMutation.isPending}
        onClick={() => deleteMutation.mutate()}
      >
        Delete page
      </Button>
    </span>
  );
}

function PrepPageView({ detail: saved }: { detail: PrepPageDetail }) {
  const saver = usePrepPageSaver(saved.page.id);
  const editorRef = useRef<PrepMarkdownEditorHandle>(null);
  const detail = useMemo(
    () => applyPrepPatch(saved, saver.unsavedFields),
    [saved, saver.unsavedFields],
  );
  const { page, dsaMeta } = detail;
  const problemUrl = safeWebUrl(dsaMeta?.url);

  return (
    <PrepPageShell
      breadcrumbs={
        <PrepBreadcrumbs track={page.track} ancestors={detail.ancestors} title={page.title} />
      }
      actions={
        <>
          <PrepSaveStatus saver={saver} />
          {problemUrl ? (
            <a
              href={problemUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
              {problemUrl.includes("neetcode.io") ? "NeetCode" : "LeetCode"}
            </a>
          ) : null}
          <DeletePageButton detail={detail} saver={saver} />
        </>
      }
    >
      <div className="space-y-4">
        <TitleInput title={page.title} saver={saver} onDone={() => editorRef.current?.focus()} />
        <PrepMetadataBar detail={detail} saver={saver} />
        <PrepMarkdownEditor ref={editorRef} detail={saved} saver={saver} />
        <UnlinkedPages detail={saved} />
      </div>
    </PrepPageShell>
  );
}

export function PrepDetailPage() {
  const { pageId } = useParams({ from: "/prep/$pageId" });
  const pageQuery = useQuery({
    queryKey: prepQueryKeys.page(pageId),
    queryFn: () => fetchPrepPage(pageId),
    retry: (failures, error) =>
      !(error instanceof ApiError && error.status === 404) && failures < 1,
  });
  const { data, error } = pageQuery;

  if (data) {
    return data.page.isRoot ? (
      <Navigate to={PREP_TRACK_META[data.page.track].path} replace />
    ) : (
      <PrepPageView key={pageId} detail={data} />
    );
  }
  if (!error) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-8 pt-20">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <div role="alert" className="rounded-xl border border-border bg-card p-5">
        <p className="text-sm font-semibold">
          {missing ? "This page no longer exists" : "Unable to load this page"}
        </p>
        {missing ? null : <p className="mt-1 text-[13px] text-muted-foreground">{error.message}</p>}
        <div className="mt-4 flex items-center gap-3">
          {missing ? null : (
            <Button variant="outline" size="sm" onClick={() => void pageQuery.refetch()}>
              Retry
            </Button>
          )}
          <Link to="/prep/dsa" className="text-[13px] font-medium underline underline-offset-4">
            Back to Interview Prep
          </Link>
        </div>
      </div>
    </div>
  );
}
