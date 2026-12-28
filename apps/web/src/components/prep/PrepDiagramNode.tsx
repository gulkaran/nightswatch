import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { updatePrepDiagram } from "@/lib/prep-api";
import type { PrepDiagram, UpdatePrepDiagramRequest } from "@nightswatch/shared";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { LoaderCircle, Maximize2, Minimize2, Network, Pencil, Trash2 } from "lucide-react";
import {
  Component,
  type ReactNode,
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PrepDiagramCanvasHandle } from "./PrepDiagramCanvas";
import { usePrepEditor } from "./PrepEditorContext";
import {
  embedPreviewFonts,
  loadDiagramCanvas,
  preloadDiagramCanvas,
  sceneHasElements,
} from "./diagram-canvas";
import { SELECTED_BLOCK_CLASS } from "./prep-meta";
import { useSyncedDraft } from "./useSyncedDraft";

type Mode = "preview" | "inline" | "fullscreen";

const createCanvas = () => lazy(loadDiagramCanvas);

function DiagramPreview({ svg, title }: { svg: string; title: string }) {
  const [shown, setShown] = useState(svg);
  useEffect(() => {
    let current = true;
    setShown(svg);
    void embedPreviewFonts(svg).then((embedded) => {
      if (current) setShown(embedded);
    });
    return () => {
      current = false;
    };
  }, [svg]);
  // An image element cannot run scripts, whatever the stored SVG holds.
  const src = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(shown)}`,
    [shown],
  );
  return (
    <img
      src={src}
      alt={title}
      draggable={false}
      className="mx-auto max-h-[32rem] w-auto max-w-full p-3 dark:hue-rotate-180 dark:invert-93"
    />
  );
}

class CanvasErrorBoundary extends Component<
  { onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    this.props.onRetry();
    this.setState({ failed: false });
  };

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex size-full flex-col items-center justify-center gap-3 text-xs text-error-foreground"
      >
        The whiteboard could not be opened.
        <Button size="sm" variant="outline" onClick={this.retry}>
          Retry
        </Button>
      </div>
    );
  }
}

function DiagramCard({
  diagram,
  deleteNode,
  updateAttributes,
}: { diagram: PrepDiagram } & Pick<NodeViewProps, "deleteNode" | "updateAttributes">) {
  const { createdDiagramIds, storeDiagram, deleteDiagram } = usePrepEditor();
  const hasElements = useMemo(() => sceneHasElements(diagram.sceneJson), [diagram.sceneJson]);
  // A drawing without a preview has nothing to show until the canvas opens and makes one.
  const [mode, setMode] = useState<Mode>(() =>
    diagram.svgPreview === null && (hasElements || createdDiagramIds.has(diagram.id))
      ? "inline"
      : "preview",
  );
  // `lazy` remembers a failed load, so a retry needs a new one.
  const [PrepDiagramCanvas, setCanvas] = useState(createCanvas);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useSyncedDraft(diagram.title);
  const canvasRef = useRef<PrepDiagramCanvasHandle>(null);
  const editing = mode !== "preview";
  const fullscreen = mode === "fullscreen";

  const patch = async (changes: UpdatePrepDiagramRequest) => {
    setStatus("saving");
    try {
      storeDiagram(await updatePrepDiagram(diagram.id, changes));
      setStatus("saved");
      setError(null);
      return true;
    } catch (cause) {
      setStatus("idle");
      setError(cause instanceof Error ? cause.message : "Request failed");
      return false;
    }
  };

  const commitTitle = async () => {
    const next = title.trim();
    if (!next) setTitle(diagram.title);
    else if (next !== diagram.title && (await patch({ title: next }))) {
      updateAttributes({ title: next });
    }
  };

  const changeMode = async (next: Mode) => {
    const saved = (await canvasRef.current?.save()) ?? true;
    // A failed save keeps the canvas open, since closing it would lose the drawing.
    if (saved || next !== "preview") setMode(next);
  };

  const remove = async () => {
    try {
      await deleteDiagram(diagram.id);
      deleteNode();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed");
      setConfirming(false);
    }
  };

  useEffect(() => {
    if (!fullscreen) return;
    const root = document.documentElement;
    root.classList.add("overflow-hidden");
    return () => root.classList.remove("overflow-hidden");
  }, [fullscreen]);

  return (
    // The same elements hold the canvas inline and fullscreen, so switching keeps its undo history.
    <div
      className={cn(
        fullscreen &&
          "fixed inset-0 z-50 flex items-center justify-center bg-black/25 dark:bg-black/70",
      )}
      {...(fullscreen ? { role: "dialog", "aria-modal": true, "aria-label": diagram.title } : {})}
    >
      <div
        className={cn(
          "flex flex-col overflow-hidden border border-border bg-card",
          fullscreen ? "h-[90vh] w-[94vw] rounded-xl shadow-2xl" : "rounded-lg",
        )}
      >
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
          <Input
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1"
            aria-label="Diagram title"
            maxLength={160}
            startIcon={<Network />}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void commitTitle()}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          {error ? (
            <span role="alert" className="truncate text-xs text-error-foreground">
              Not saved. {error}
            </span>
          ) : status === "idle" ? null : (
            <output className="text-xs text-muted-foreground">
              {status === "saving" ? "Saving..." : "Saved"}
            </output>
          )}
          {confirming ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="destructive" onClick={() => void remove()}>
                Delete diagram
              </Button>
            </>
          ) : (
            <>
              {editing ? (
                <Button size="sm" onClick={() => void changeMode("preview")}>
                  Done
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setMode("inline")}>
                  <Pencil className="size-3.5" aria-hidden="true" />
                  Edit Diagram
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                onClick={() => void changeMode(fullscreen ? "inline" : "fullscreen")}
              >
                {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </Button>
              {fullscreen ? null : (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Delete diagram"
                  title="Delete diagram"
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
        {editing ? (
          <div className={cn("relative w-full", fullscreen ? "min-h-0 flex-1" : "h-[32rem]")}>
            <CanvasErrorBoundary onRetry={() => setCanvas(createCanvas)}>
              <Suspense
                fallback={
                  <output className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                    Loading whiteboard...
                  </output>
                }
              >
                <PrepDiagramCanvas
                  ref={canvasRef}
                  name={diagram.title}
                  sceneJson={diagram.sceneJson}
                  hasPreview={diagram.svgPreview !== null}
                  fullscreen={fullscreen}
                  onSave={patch}
                />
              </Suspense>
            </CanvasErrorBoundary>
          </div>
        ) : diagram.svgPreview !== null ? (
          <DiagramPreview svg={diagram.svgPreview} title={diagram.title} />
        ) : (
          <button
            type="button"
            className="w-full cursor-pointer py-10 text-center text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => setMode("inline")}
          >
            Click "Edit Diagram" to {hasElements ? "see this drawing" : "start drawing"}
          </button>
        )}
      </div>
    </div>
  );
}

export function PrepDiagramNode({ node, selected, deleteNode, updateAttributes }: NodeViewProps) {
  const { diagramsById } = usePrepEditor();
  const diagram = diagramsById.get(String(node.attrs.diagramId));
  useEffect(preloadDiagramCanvas, []);
  return (
    <NodeViewWrapper className={cn("my-3 rounded-lg", selected && SELECTED_BLOCK_CLASS)}>
      {diagram ? (
        <DiagramCard
          diagram={diagram}
          deleteNode={deleteNode}
          updateAttributes={updateAttributes}
        />
      ) : (
        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
          This diagram was deleted.
          <Button size="sm" variant="ghost" onClick={deleteNode}>
            Remove
          </Button>
        </div>
      )}
    </NodeViewWrapper>
  );
}
