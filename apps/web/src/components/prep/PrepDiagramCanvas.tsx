import {
  CaptureUpdateAction,
  Excalidraw,
  convertToExcalidrawElements,
  exportToSvg,
  getNonDeletedElements,
  hashElementsVersion,
  serializeAsJSON,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { Button } from "@/components/ui/button";
import { useResolvedTheme } from "@/lib/appearance";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import {
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  SYSTEM_DESIGN_STENCILS,
  type Stencil,
  stampStencil,
  systemDesignLibrary,
} from "./system-design-stencils";

const SAVE_DELAY_MS = 900;
/** Server limit on `svgPreview`. */
const MAX_PREVIEW_LENGTH = 2_000_000;

type Scene = Parameters<NonNullable<ExcalidrawProps["onChange"]>>;

export interface DiagramDrawing {
  sceneJson: string;
  svgPreview: string | null;
}

export interface PrepDiagramCanvasHandle {
  /** Saves unsaved strokes now. Resolves to false when the save failed. */
  save: () => Promise<boolean>;
}

function parseScene(sceneJson: string): ImportedDataState {
  try {
    const scene: ImportedDataState | null = JSON.parse(sceneJson);
    const { collaborators: _collaborators, ...appState } = scene?.appState ?? {};
    return { elements: scene?.elements ?? [], appState, files: scene?.files };
  } catch {
    return { elements: [] };
  }
}

async function exportDrawing([elements, appState, files]: Scene): Promise<DiagramDrawing> {
  const visible = getNonDeletedElements(elements);
  const sceneJson = serializeAsJSON(elements, appState, files, "local");
  if (visible.length === 0) return { sceneJson, svgPreview: null };
  const svg: SVGSVGElement = await exportToSvg({
    elements: visible,
    // One transparent light preview serves both themes. The dark theme inverts it with CSS.
    appState: { ...appState, exportBackground: false, exportWithDarkMode: false },
    files,
    exportPadding: 16,
    // Inlining downloads a 1.8 MB font subsetter. `embedPreviewFonts` adds the fonts on display.
    skipInliningFonts: true,
  });
  const svgPreview = svg.outerHTML;
  return { sceneJson, svgPreview: svgPreview.length > MAX_PREVIEW_LENGTH ? null : svgPreview };
}

/** One row of stencils that each add a copy to the middle of the visible canvas. */
function ComponentStrip({
  disabled,
  onInsert,
}: { disabled: boolean; onInsert: (stencil: Stencil, event: MouseEvent) => void }) {
  return (
    <div
      role="toolbar"
      aria-label="Components"
      className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-border px-1.5 py-1 [scrollbar-width:none]"
    >
      {SYSTEM_DESIGN_STENCILS.map((stencil) => (
        <Button
          key={stencil.id}
          variant="ghost"
          size="sm"
          className="shrink-0"
          disabled={disabled}
          title={`Add ${stencil.name}`}
          onClick={(event) => onInsert(stencil, event)}
        >
          <stencil.icon className="size-3.5" aria-hidden="true" />
          {stencil.label}
        </Button>
      ))}
    </div>
  );
}

export default function PrepDiagramCanvas({
  name,
  sceneJson,
  hasPreview,
  fullscreen,
  onSave,
  ref,
}: {
  name: string;
  sceneJson: string;
  hasPreview: boolean;
  fullscreen: boolean;
  /** Resolves to false when the drawing could not be stored. */
  onSave: (drawing: DiagramDrawing) => Promise<boolean>;
  ref: Ref<PrepDiagramCanvasHandle>;
}) {
  const theme = useResolvedTheme();
  const [initialData] = useState(() => parseScene(sceneJson));
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const savedVersion = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const save = useCallback(() => {
    window.clearTimeout(timer.current);
    saving.current = saving.current.then(async () => {
      if (!scene.current) return true;
      const version = hashElementsVersion(scene.current[0]);
      if (version === savedVersion.current) return true;
      const saved = await exportDrawing(scene.current)
        .then((drawing) => onSaveRef.current(drawing))
        .catch(() => false);
      if (saved) savedVersion.current = version;
      return saved;
    });
    return saving.current;
  }, []);

  useImperativeHandle(ref, () => ({ save }), [save]);
  useEffect(() => () => void save(), [save]);

  useEffect(() => {
    void api?.updateLibrary({
      libraryItems: systemDesignLibrary(convertToExcalidrawElements),
      merge: true,
    });
  }, [api]);

  // The canvas moves on screen when it enters or leaves fullscreen, so its pointer offsets change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the layout switches.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      api?.refresh();
      api?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.8, maxZoom: 1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [api, fullscreen]);

  const handleChange = (...next: Scene) => {
    const [elements, appState] = next;
    if (appState.isLoading) return;
    const first = scene.current === null;
    if (first && elements.length === 0 && (initialData.elements?.length ?? 0) > 0) return;
    scene.current = next;
    const version = hashElementsVersion(elements);
    // Opening a drawing is not an edit, unless its preview still has to be made.
    if (first && (hasPreview || elements.length === 0)) savedVersion.current = version;
    if (version === savedVersion.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  const insert = (stencil: Stencil, event: MouseEvent) => {
    if (!api) return;
    const { width, height, scrollX, scrollY, zoom } = api.getAppState();
    const center = {
      x: width / 2 / zoom.value - scrollX,
      y: height / 2 / zoom.value - scrollY,
    };
    const current = api.getSceneElementsIncludingDeleted();
    const { groupId, elements } = stampStencil(
      stencil,
      convertToExcalidrawElements,
      center,
      current,
    );
    if (!groupId) return;
    api.setActiveTool({ type: "selection" });
    api.updateScene({
      elements: [...current, ...elements],
      appState: {
        // Excalidraw selects a container and leaves out the text bound to it.
        selectedElementIds: Object.fromEntries(
          elements
            .filter((element) => !(element.type === "text" && element.containerId))
            .map((element) => [element.id, true as const]),
        ),
        selectedGroupIds: { [groupId]: true },
        editingGroupId: null,
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    // After a pointer click, Delete, arrows, and undo should act on the new shape. A click from
    // the keyboard has no detail and keeps focus on the strip.
    if (event.detail > 0) {
      canvasRef.current
        ?.querySelector<HTMLElement>(".excalidraw-container")
        ?.focus({ preventScroll: true });
    }
  };

  return (
    <div className="flex size-full flex-col">
      <ComponentStrip disabled={!api} onInsert={insert} />
      <div ref={canvasRef} className="relative min-h-0 flex-1">
        <Excalidraw
          name={name}
          theme={theme}
          initialData={{ ...initialData, scrollToContent: true }}
          excalidrawAPI={setApi}
          onChange={handleChange}
          UIOptions={{ canvasActions: { toggleTheme: false, saveToActiveFile: false } }}
        />
      </div>
    </div>
  );
}
