import { Button } from "@/components/ui/button";
import {
  createPrepDiagram,
  createPrepPage,
  deletePrepDiagram,
  updateCachedPrepPage,
} from "@/lib/prep-api";
import type { PrepDiagram, PrepPageDetail } from "@nightswatch/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { PrepEditorContext, type PrepEditorContextValue } from "./PrepEditorContext";
import { createSlashCommands } from "./PrepSlashMenu";
import { applyRemoteDoc, parsePrepDoc, prepBaseExtensions } from "./prep-extensions";
import { UNTITLED_PAGE } from "./prep-meta";
import type { PrepPageSaver } from "./usePrepPageSaver";

function withDiagram(detail: PrepPageDetail, diagram: PrepDiagram): PrepPageDetail {
  const others = detail.diagrams.filter((item) => item.id !== diagram.id);
  return { ...detail, diagrams: [...others, diagram] };
}

export interface PrepMarkdownEditorHandle {
  focus: () => void;
}

/** The page body. Give it a `key` per page: one editor holds one page's text and undo history. */
export function PrepMarkdownEditor({
  detail,
  saver,
  ref,
}: { detail: PrepPageDetail; saver: PrepPageSaver; ref?: Ref<PrepMarkdownEditorHandle> }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [actionError, setActionError] = useState<string | null>(null);
  const [createdDiagramIds] = useState(() => new Set<string>());
  const { page, children, diagrams, doc } = detail;

  const prep = useMemo<PrepEditorContextValue>(() => {
    const update = (change: (detail: PrepPageDetail) => PrepPageDetail) =>
      updateCachedPrepPage(queryClient, page.id, change);
    return {
      pageId: page.id,
      track: page.track,
      childrenById: new Map(children.map((child) => [child.id, child])),
      diagramsById: new Map(diagrams.map((diagram) => [diagram.id, diagram])),
      createChildPage: async () => {
        const created = await createPrepPage({
          parentId: page.id,
          title: UNTITLED_PAGE,
          linkInParent: false,
        });
        update((parent) => ({
          ...parent,
          children: [
            ...parent.children.filter((child) => child.id !== created.page.id),
            created.page,
          ],
        }));
        return created.page;
      },
      createDiagram: async () => {
        const diagram = await createPrepDiagram(page.id);
        createdDiagramIds.add(diagram.id);
        update((parent) => withDiagram(parent, diagram));
        return diagram;
      },
      createdDiagramIds,
      storeDiagram: (diagram) => update((parent) => withDiagram(parent, diagram)),
      deleteDiagram: async (diagramId) => {
        await deletePrepDiagram(diagramId);
        update((parent) => ({
          ...parent,
          diagrams: parent.diagrams.filter((diagram) => diagram.id !== diagramId),
        }));
      },
      openPage: (pageId) => void navigate({ to: "/prep/$pageId", params: { pageId } }),
      reportError: setActionError,
    };
  }, [children, createdDiagramIds, diagrams, navigate, page.id, page.track, queryClient]);

  // The slash commands outlive the render that created them.
  const prepRef = useRef(prep);
  prepRef.current = prep;
  const [extensions] = useState(() => [
    ...prepBaseExtensions,
    createSlashCommands(() => prepRef.current),
  ]);

  // Opening a document the schema rejects would show it empty, and autosave would then erase it.
  const [initialDoc] = useState(() => parsePrepDoc(doc)?.toJSON() ?? null);
  const readable = initialDoc !== null;

  const editor = useEditor({
    extensions,
    editable: readable,
    content: initialDoc,
    editorProps: {
      attributes: {
        class: "prep-editor",
        "aria-label": `${page.title} notes`,
      },
    },
    onCreate: ({ editor: created }) => {
      // A page that opens with a card would otherwise start with that card selected, and the
      // first key typed would replace it.
      const { doc: loaded, tr } = created.state;
      const start = Selection.findFrom(loaded.resolve(0), 1, true);
      if (start) created.view.dispatch(tr.setSelection(start).setMeta("addToHistory", false));
    },
    onUpdate: ({ editor: current }) =>
      saver.save({ doc: current.getJSON() as PrepPageDetail["doc"] }),
  });

  useImperativeHandle(ref, () => ({ focus: () => void editor.commands.focus() }), [editor]);

  // Takes in changes made elsewhere, such as a capture from the extension. Unsaved local text
  // wins, and a response from before the last known save is never applied.
  const syncedAt = useRef(Date.parse(page.updatedAt));
  useEffect(() => {
    const updatedAt = Date.parse(page.updatedAt);
    if (updatedAt <= syncedAt.current) return;
    syncedAt.current = updatedAt;
    if (!readable || saver.hasUnsavedDoc()) return;
    const next = parsePrepDoc(doc, editor.schema);
    if (next) applyRemoteDoc(editor, next);
  }, [doc, editor, page.updatedAt, readable, saver]);

  return (
    <PrepEditorContext.Provider value={prep}>
      {actionError ? (
        <div
          role="alert"
          className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-error/30 bg-error-surface px-3 py-1.5 text-xs text-error-foreground"
        >
          {actionError}
          <Button variant="ghost" size="sm" onClick={() => setActionError(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {readable ? (
        <EditorContent editor={editor} />
      ) : (
        <p role="alert" className="text-[13px] text-error-foreground">
          This page has content the editor cannot open. Nothing was changed.
        </p>
      )}
    </PrepEditorContext.Provider>
  );
}
