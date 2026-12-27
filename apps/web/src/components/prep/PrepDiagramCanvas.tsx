import {
  Excalidraw,
  convertToExcalidrawElements,
  exportToSvg,
  getNonDeletedElements,
  hashElementsVersion,
  serializeAsJSON,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useResolvedTheme } from "@/lib/appearance";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { systemDesignLibrary } from "./system-design-stencils";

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

  return (
    <Excalidraw
      name={name}
      theme={theme}
      initialData={{ ...initialData, scrollToContent: true }}
      excalidrawAPI={setApi}
      onChange={handleChange}
      UIOptions={{ canvasActions: { toggleTheme: false, saveToActiveFile: false } }}
    />
  );
}
