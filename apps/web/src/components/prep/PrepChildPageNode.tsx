import { cn } from "@/lib/cn";
import { Link } from "@tanstack/react-router";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { FileX, GripVertical } from "lucide-react";
import { PrepPageRowContent } from "./PrepBadges";
import { usePrepEditor } from "./PrepEditorContext";
import { SELECTED_BLOCK_CLASS } from "./prep-meta";

const ROW_CLASS = "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2";

const stopPropagation = (event: Event) => event.stopPropagation();

/**
 * Keeps presses on the row away from ProseMirror, which would select the block and handle the
 * click itself. React's own handlers run too late for that. The drag handle sits outside the row.
 */
function keepPressFromEditor(link: HTMLAnchorElement | null) {
  link?.addEventListener("mousedown", stopPropagation);
}

export function PrepChildPageNode({ node, selected }: NodeViewProps) {
  const { childrenById } = usePrepEditor();
  const page = childrenById.get(String(node.attrs.pageId));

  return (
    <NodeViewWrapper className="group/page relative my-0.5 flex items-center">
      <span
        data-drag-handle=""
        aria-hidden="true"
        className="absolute -left-5 flex cursor-grab text-icon-muted opacity-0 group-hover/page:opacity-100"
      >
        <GripVertical className="size-4" />
      </span>
      {page ? (
        <Link
          ref={keepPressFromEditor}
          to="/prep/$pageId"
          params={{ pageId: page.id }}
          draggable={false}
          className={cn(
            ROW_CLASS,
            "outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
            selected && SELECTED_BLOCK_CLASS,
          )}
        >
          <PrepPageRowContent page={page} />
        </Link>
      ) : (
        <span
          className={cn(
            ROW_CLASS,
            "text-[13px] text-muted-foreground",
            selected && SELECTED_BLOCK_CLASS,
          )}
        >
          <FileX className="size-4 shrink-0" aria-hidden="true" />
          Page not found
        </span>
      )}
    </NodeViewWrapper>
  );
}
