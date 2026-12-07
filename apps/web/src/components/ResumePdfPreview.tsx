import { cn } from "@/lib/cn";
import { FileWarning } from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

interface RenderedPage {
  pageNumber: number;
  width: number;
  height: number;
  dataUrl: string;
}

type PreviewState =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; pages: RenderedPage[] };

export function ResumePdfPreview({
  pdfUrl,
  versionKey,
  altPrefix = "Tailored resume",
  className,
}: {
  pdfUrl: string;
  versionKey: string;
  altPrefix?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(760);
  const [state, setState] = useState<PreviewState>({ kind: "loading" });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }

    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      if (next > 120) {
        setContainerWidth((prev) => (Math.abs(prev - next) >= 24 ? next : prev));
      }
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function renderPdf() {
      setState({ kind: "loading" });

      try {
        const separator = pdfUrl.includes("?") ? "&" : "?";
        const versionedUrl = `${pdfUrl}${separator}v=${encodeURIComponent(versionKey)}`;
        const response = await fetch(versionedUrl, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          if (!cancelled) {
            setState({
              kind: "unavailable",
              message:
                response.status === 404
                  ? "Compiled PDF is not available on disk for this application yet."
                  : `Unable to load resume PDF (status ${response.status}).`,
            });
          }
          return;
        }

        const buffer = await response.arrayBuffer();
        if (cancelled) {
          return;
        }

        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        activeTask = loadingTask;
        const pdfDoc = await loadingTask.promise;
        if (cancelled) {
          return;
        }

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetCssWidth = Math.max(containerWidth, 320);
        const renderedPages: RenderedPage[] = [];

        for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) {
            return;
          }

          const baseViewport = page.getViewport({ scale: 1 });
          const cssScale = targetCssWidth / baseViewport.width;
          const renderViewport = page.getViewport({ scale: cssScale * dpr });

          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(renderViewport.width);
          canvas.height = Math.floor(renderViewport.height);

          const context = canvas.getContext("2d");
          if (!context) {
            continue;
          }

          await page.render({
            canvas,
            canvasContext: context,
            viewport: renderViewport,
          }).promise;

          if (cancelled) {
            return;
          }

          renderedPages.push({
            pageNumber,
            width: Math.round(baseViewport.width * cssScale),
            height: Math.round(baseViewport.height * cssScale),
            dataUrl: canvas.toDataURL("image/png"),
          });
        }

        if (!cancelled) {
          setState({ kind: "ready", pages: renderedPages });
        }
      } catch (error) {
        if (cancelled || controller.signal.aborted) {
          return;
        }
        const message = error instanceof Error ? error.message : "Failed to render PDF preview.";
        setState({ kind: "unavailable", message });
      }
    }

    void renderPdf();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeTask) {
        void activeTask.destroy();
      }
    };
  }, [pdfUrl, versionKey, containerWidth]);

  return (
    <div ref={containerRef} className={cn("w-full", className)}>
      {state.kind === "loading" ? (
        <div
          aria-label="Loading resume preview"
          className="aspect-[8.5/11] w-full animate-pulse rounded-lg border border-border bg-muted"
        />
      ) : state.kind === "unavailable" ? (
        <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-4 py-6 text-[13px] text-muted-foreground">
          <FileWarning className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
          <span>{state.message}</span>
        </div>
      ) : (
        <div className="space-y-4">
          {state.pages.map((page) => (
            <img
              key={page.pageNumber}
              src={page.dataUrl}
              alt={`${altPrefix} page ${page.pageNumber}`}
              width={page.width}
              height={page.height}
              className="block w-full rounded-lg border border-border bg-white shadow-sm select-none"
            />
          ))}
        </div>
      )}
    </div>
  );
}
