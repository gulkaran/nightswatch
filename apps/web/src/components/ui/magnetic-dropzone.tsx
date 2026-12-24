import { cn } from "@/lib/cn";
import { CheckCircle2, FilePlus2, Loader2 } from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type GridSize, drawDot, forEachDotInRing, renderDotGrid } from "./dot-grid";

export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface FileValidationResult {
  valid: File[];
  rejected: Array<{ file: File; reason: string }>;
  errorMessage: string | null;
}

export function formatSizeLimit(maxSizeBytes: number): string {
  const mb = maxSizeBytes / (1024 * 1024);
  if (mb >= 1) {
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  const kb = Math.round(maxSizeBytes / 1024);
  return `${kb} KB`;
}

export function validateUploadFiles(
  files: readonly File[],
  options: {
    maxSizeBytes?: number;
    acceptedExtensions?: readonly string[];
    multiple?: boolean;
  },
): FileValidationResult {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const acceptedExtensions = options.acceptedExtensions?.map((ext) => ext.toLowerCase());
  const candidates = options.multiple ? files : files.slice(0, 1);

  const valid: File[] = [];
  const rejected: Array<{ file: File; reason: string }> = [];

  for (const file of candidates) {
    if (file.size === 0) {
      rejected.push({ file, reason: `${file.name} is empty.` });
      continue;
    }
    if (file.size > maxSizeBytes) {
      rejected.push({
        file,
        reason: `${file.name} is larger than ${formatSizeLimit(maxSizeBytes)}.`,
      });
      continue;
    }
    if (acceptedExtensions && acceptedExtensions.length > 0) {
      const lowerName = file.name.toLowerCase();
      const matchesExtension = acceptedExtensions.some((ext) => lowerName.endsWith(ext));
      if (!matchesExtension) {
        rejected.push({
          file,
          reason: `${file.name} is not a supported file type.`,
        });
        continue;
      }
    }
    valid.push(file);
  }

  let errorMessage: string | null = null;
  if (rejected.length === 1) {
    errorMessage = rejected[0]?.reason ?? null;
  } else if (rejected.length > 1) {
    const first = rejected[0]?.reason ?? "";
    errorMessage = `${first} (+${rejected.length - 1} more skipped)`;
  }

  return { valid, rejected, errorMessage };
}

export function formatUploadSuccessMessage(filenames: readonly string[]): string | null {
  if (filenames.length === 0) {
    return null;
  }
  if (filenames.length === 1) {
    return `${filenames[0]} successfully uploaded`;
  }
  if (filenames.length === 2) {
    return `${filenames[0]} and ${filenames[1]} successfully uploaded`;
  }
  return `${filenames.length} files successfully uploaded`;
}

export interface MagneticDropzoneProps {
  accept?: string;
  acceptedExtensions?: readonly string[];
  maxSizeBytes?: number;
  multiple?: boolean;
  disabled?: boolean;
  isUploading?: boolean;
  uploadingLabel?: string;
  title: string;
  dragTitle?: string;
  subtitle: string;
  inputAriaLabel: string;
  /** External server or parent error message. */
  error?: string | null;
  /** Green status text shown inside the dropzone after a successful upload. */
  successMessage?: string | null;
  /** Increment to trigger the emerald dot-matrix ripple animation. */
  successPulse?: number;
  /** Increment to trigger the error shake + red flash animation. */
  errorPulse?: number;
  onFilesAccepted: (files: File[]) => void;
  onValidationError?: (message: string | null) => void;
  className?: string;
}

interface Ripple {
  kind: "success" | "error";
  originX: number;
  originY: number;
  /** Set on the first frame that draws the ripple, so a busy commit never skips its start. */
  startTime: number | null;
}

interface SpringState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
}

const RIPPLE_DURATION_MS: Record<Ripple["kind"], number> = { success: 950, error: 520 };
const MAGNETIC_MAX_SHIFT_PX = 7;

const DARK_PALETTE = {
  grid: { rgb: "255 255 255", alpha: 0.085 },
  errorGrid: { rgb: "248 113 113", alpha: 0.16 },
  success: { rgb: "52 211 153", dotAlpha: 0.88, washAlpha: 0.16 },
};
const LIGHT_PALETTE: typeof DARK_PALETTE = {
  grid: { rgb: "24 24 27", alpha: 0.09 },
  errorGrid: { rgb: "239 68 68", alpha: 0.14 },
  success: { rgb: "16 185 129", dotAlpha: 0.78, washAlpha: 0.11 },
};

/** Advances the magnetic pull one frame and reports whether it is still moving. */
function stepSpring(spring: SpringState): boolean {
  spring.vx = (spring.vx + (spring.targetX - spring.x) * 0.16) * 0.72;
  spring.vy = (spring.vy + (spring.targetY - spring.y) * 0.16) * 0.72;
  spring.x += spring.vx;
  spring.y += spring.vy;
  if (
    Math.abs(spring.x - spring.targetX) < 0.04 &&
    Math.abs(spring.y - spring.targetY) < 0.04 &&
    Math.abs(spring.vx) < 0.04 &&
    Math.abs(spring.vy) < 0.04
  ) {
    spring.x = spring.targetX;
    spring.y = spring.targetY;
    spring.vx = 0;
    spring.vy = 0;
    return false;
  }
  return true;
}

export function MagneticDropzone({
  accept,
  acceptedExtensions,
  maxSizeBytes = DEFAULT_MAX_UPLOAD_BYTES,
  multiple = false,
  disabled = false,
  isUploading = false,
  uploadingLabel,
  title,
  dragTitle,
  subtitle,
  inputAriaLabel,
  error = null,
  successMessage = null,
  successPulse = 0,
  errorPulse = 0,
  onFilesAccepted,
  onValidationError,
  className,
}: MagneticDropzoneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [dragFileCount, setDragFileCount] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [suppressSuccess, setSuppressSuccess] = useState(false);

  // Everything a frame needs is cached here, so drawing never reads layout or the DOM.
  const sizeRef = useRef<GridSize>({ width: 0, height: 0 });
  const restingOriginRef = useRef({ left: 0, top: 0 });
  const paletteRef = useRef(DARK_PALETTE);
  const gridRef = useRef<{ canvas: HTMLCanvasElement; dpr: number; rgb: string } | null>(null);
  const pointerRef = useRef({ x: 0, y: 0, active: false });
  const lastDropOriginRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);
  const errorActiveRef = useRef(false);
  const rippleRef = useRef<Ripple | null>(null);
  const springRef = useRef<SpringState>({ x: 0, y: 0, vx: 0, vy: 0, targetX: 0, targetY: 0 });
  const rafIdRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);

  const activeError = localError ?? error;
  const activeSuccess = !activeError && !suppressSuccess && !isDragging ? successMessage : null;

  const drawFrame = useCallback((now: number) => {
    rafIdRef.current = null;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const ctx = canvas?.getContext("2d");
    const { width, height } = sizeRef.current;
    if (!canvas || !container || !ctx || width === 0 || height === 0) {
      return;
    }

    const reducedMotion = reducedMotionRef.current;
    const spring = springRef.current;
    const springMoving = !reducedMotion && stepSpring(spring);
    container.style.transform = `translate3d(${spring.x.toFixed(2)}px, ${spring.y.toFixed(2)}px, 0)`;

    const palette = paletteRef.current;
    const base = errorActiveRef.current ? palette.errorGrid : palette.grid;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let grid = gridRef.current;
    if (
      !grid ||
      grid.dpr !== dpr ||
      grid.rgb !== base.rgb ||
      grid.canvas.width !== Math.round(width * dpr) ||
      grid.canvas.height !== Math.round(height * dpr)
    ) {
      grid = { canvas: grid?.canvas ?? document.createElement("canvas"), dpr, rgb: base.rgb };
      renderDotGrid(grid.canvas, sizeRef.current, dpr, `rgb(${base.rgb})`);
      gridRef.current = grid;
    }
    if (canvas.width !== grid.canvas.width || canvas.height !== grid.canvas.height) {
      canvas.width = grid.canvas.width;
      canvas.height = grid.canvas.height;
    }

    let ripple = rippleRef.current;
    let progress = 0;
    if (ripple) {
      ripple.startTime ??= now;
      progress = (now - ripple.startTime) / RIPPLE_DURATION_MS[ripple.kind];
      if (progress >= 1 || reducedMotion) {
        rippleRef.current = null;
        ripple = null;
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);

    const waveRadius = progress * Math.hypot(width, height) * 1.05;
    const waveBand = Math.max(96, width * 0.24);
    if (ripple?.kind === "success") {
      const wash = ctx.createRadialGradient(
        ripple.originX,
        ripple.originY,
        Math.max(0, waveRadius - waveBand),
        ripple.originX,
        ripple.originY,
        waveRadius + waveBand * 0.4,
      );
      const washAlpha = (1 - progress) * palette.success.washAlpha;
      wash.addColorStop(0, `rgb(${palette.success.rgb} / 0)`);
      wash.addColorStop(0.6, `rgb(${palette.success.rgb} / ${washAlpha.toFixed(3)})`);
      wash.addColorStop(1, `rgb(${palette.success.rgb} / 0)`);
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);
    }

    const errorFlash = ripple?.kind === "error" ? Math.sin(progress * Math.PI) * 0.25 : 0;
    ctx.globalAlpha = base.alpha + errorFlash;
    ctx.drawImage(grid.canvas, 0, 0, width, height);

    const pointer = pointerRef.current;
    if (pointer.active) {
      const dragging = draggingRef.current;
      const reach = dragging ? 150 : 105;
      const boost = dragging ? 0.34 : 0.16;
      const growth = dragging ? 0.85 : 0.45;
      const pull = reducedMotion ? 0 : dragging ? 2.4 : 1.1;
      ctx.fillStyle = `rgb(${base.rgb})`;
      forEachDotInRing(
        sizeRef.current,
        { x: pointer.x, y: pointer.y, inner: 0, outer: reach },
        (x, y, distance) => {
          const closeness = (1 - distance / reach) ** 2;
          const shift = distance > 1 ? (closeness * pull) / distance : 0;
          drawDot(
            ctx,
            x + (pointer.x - x) * shift,
            y + (pointer.y - y) * shift,
            closeness * growth,
            closeness * boost,
          );
        },
      );
    }

    if (ripple?.kind === "success") {
      const fade = 1 - progress * 0.85;
      ctx.fillStyle = `rgb(${palette.success.rgb})`;
      forEachDotInRing(
        sizeRef.current,
        {
          x: ripple.originX,
          y: ripple.originY,
          inner: waveRadius - waveBand,
          outer: waveRadius + waveBand,
        },
        (x, y, distance) => {
          const inBand = 1 - Math.abs(distance - waveRadius) / waveBand;
          const envelope = Math.sin(inBand * Math.PI * 0.5) * fade;
          drawDot(ctx, x, y, envelope * 1.45, envelope * palette.success.dotAlpha);
        },
      );
    }

    if (ripple || springMoving) {
      rafIdRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current === null) {
      rafIdRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, [drawFrame]);

  const measureRestingOrigin = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) {
      restingOriginRef.current = {
        left: rect.left - springRef.current.x,
        top: rect.top - springRef.current.y,
      };
    }
  }, []);

  // Paints both canvases before the first frame, so the first upload finds a warm layer.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const root = document.documentElement;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const syncEnvironment = () => {
      paletteRef.current = root.classList.contains("dark") ? DARK_PALETTE : LIGHT_PALETTE;
      reducedMotionRef.current = motion?.matches ?? false;
    };
    const syncSize = () => {
      sizeRef.current = { width: canvas.clientWidth, height: canvas.clientHeight };
      measureRestingOrigin();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      drawFrame(performance.now());
    };
    const handleEnvironmentChange = () => {
      syncEnvironment();
      scheduleDraw();
    };

    syncEnvironment();
    syncSize();
    const resizeObserver = new ResizeObserver(() => {
      const { width, height } = sizeRef.current;
      if (canvas.clientWidth !== width || canvas.clientHeight !== height) {
        syncSize();
      }
    });
    resizeObserver.observe(canvas);
    const themeObserver = new MutationObserver(handleEnvironmentChange);
    themeObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
    motion?.addEventListener("change", handleEnvironmentChange);

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
      motion?.removeEventListener("change", handleEnvironmentChange);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [drawFrame, measureRestingOrigin, scheduleDraw]);

  useEffect(() => {
    errorActiveRef.current = Boolean(activeError);
    scheduleDraw();
  }, [activeError, scheduleDraw]);

  const startRipple = useCallback(
    (kind: Ripple["kind"], origin = { x: 0, y: 0 }) => {
      rippleRef.current = { kind, originX: origin.x, originY: origin.y, startTime: null };
      scheduleDraw();
    },
    [scheduleDraw],
  );

  const prevSuccessPulseRef = useRef(successPulse);
  useEffect(() => {
    const triggered = successPulse > prevSuccessPulseRef.current;
    prevSuccessPulseRef.current = successPulse;
    if (!triggered || errorActiveRef.current) {
      return;
    }
    setSuppressSuccess(false);
    const { width, height } = sizeRef.current;
    startRipple("success", lastDropOriginRef.current ?? { x: width / 2, y: height / 2 });
    lastDropOriginRef.current = null;
  }, [successPulse, startRipple]);

  const triggerShake = useCallback(() => {
    setIsShaking(false);
    window.requestAnimationFrame(() => {
      setIsShaking(true);
    });
  }, []);

  const prevErrorPulseRef = useRef(errorPulse);
  useEffect(() => {
    const triggered = errorPulse > prevErrorPulseRef.current;
    prevErrorPulseRef.current = errorPulse;
    if (!triggered) {
      return;
    }
    triggerShake();
    startRipple("error");
  }, [errorPulse, startRipple, triggerShake]);

  const triggerLocalError = useCallback(
    (message: string) => {
      setLocalError(message);
      setSuppressSuccess(true);
      triggerShake();
      onValidationError?.(message);
      startRipple("error");
    },
    [onValidationError, startRipple, triggerShake],
  );

  const processSelectedFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) {
        return;
      }
      const result = validateUploadFiles(files, {
        maxSizeBytes,
        acceptedExtensions,
        multiple,
      });

      if (result.errorMessage) {
        triggerLocalError(result.errorMessage);
        if (result.valid.length > 0 && multiple) {
          onFilesAccepted(result.valid);
        }
        return;
      }

      setLocalError(null);
      setSuppressSuccess(false);
      onValidationError?.(null);
      if (result.valid.length > 0) {
        onFilesAccepted(result.valid);
      }
    },
    [
      acceptedExtensions,
      maxSizeBytes,
      multiple,
      onFilesAccepted,
      onValidationError,
      triggerLocalError,
    ],
  );

  const updatePointerFromClient = (clientX: number, clientY: number, pullStrength: number) => {
    const { width, height } = sizeRef.current;
    if (width === 0 || height === 0) {
      return;
    }
    const spring = springRef.current;
    const x = clientX - restingOriginRef.current.left - spring.x;
    const y = clientY - restingOriginRef.current.top - spring.y;
    pointerRef.current = { x, y, active: true };

    const normX = Math.max(-1, Math.min(1, (x / width - 0.5) * 2));
    const normY = Math.max(-1, Math.min(1, (y / height - 0.5) * 2));
    spring.targetX = normX * MAGNETIC_MAX_SHIFT_PX * pullStrength;
    spring.targetY = normY * MAGNETIC_MAX_SHIFT_PX * pullStrength;
    scheduleDraw();
  };

  const resetPointer = () => {
    pointerRef.current.active = false;
    springRef.current.targetX = 0;
    springRef.current.targetY = 0;
    scheduleDraw();
  };

  const handleMouseMove = (event: MouseEvent<HTMLButtonElement>) => {
    updatePointerFromClient(event.clientX, event.clientY, 0.3);
  };

  const handleMouseLeave = () => {
    if (!draggingRef.current) {
      resetPointer();
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (disabled || isUploading) {
      return;
    }
    draggingRef.current = true;
    setIsDragging(true);
    setLocalError(null);
    onValidationError?.(null);

    const itemCount = event.dataTransfer.items?.length || event.dataTransfer.files?.length || 1;
    setDragFileCount(itemCount);
    measureRestingOrigin();
    updatePointerFromClient(event.clientX, event.clientY, 1);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled || isUploading) {
      return;
    }
    if (!draggingRef.current) {
      draggingRef.current = true;
      setIsDragging(true);
    }
    event.dataTransfer.dropEffect = "copy";
    updatePointerFromClient(event.clientX, event.clientY, 1);
  };

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      draggingRef.current = false;
      setIsDragging(false);
      setDragFileCount(0);
      resetPointer();
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    draggingRef.current = false;
    setIsDragging(false);
    setDragFileCount(0);

    lastDropOriginRef.current = {
      x: event.clientX - restingOriginRef.current.left - springRef.current.x,
      y: event.clientY - restingOriginRef.current.top - springRef.current.y,
    };
    resetPointer();

    if (disabled || isUploading) {
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    processSelectedFiles(files);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    lastDropOriginRef.current = null;
    processSelectedFiles(files);
  };

  const resolvedDragTitle =
    dragTitle ??
    (multiple && dragFileCount > 1
      ? `Let go to upload ${dragFileCount} files`
      : "Let go to upload");

  return (
    <div
      ref={containerRef}
      onAnimationEnd={() => setIsShaking(false)}
      className={cn(
        "relative will-change-transform",
        isShaking ? "dropzone-shake" : null,
        className,
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple={multiple}
        accept={accept}
        onChange={handleFileInputChange}
        className="hidden"
        aria-label={inputAriaLabel}
      />

      <button
        type="button"
        disabled={disabled || isUploading}
        onClick={() => fileInputRef.current?.click()}
        onMouseEnter={measureRestingOrigin}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "group/dropzone relative flex w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed px-6 py-10 text-center transition-[border-color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none",
          disabled && "opacity-60",
          isDragging
            ? "border-foreground/45 bg-secondary/70 shadow-sm dark:border-white/30 dark:bg-white/[0.04]"
            : activeError
              ? "border-error/65 bg-error/[0.04] dark:border-error/55 dark:bg-error/[0.06]"
              : "border-input bg-card hover:border-foreground/30 dark:bg-white/[0.02] dark:hover:bg-white/[0.035]",
        )}
      >
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="pointer-events-none relative z-10 flex w-full flex-col items-center gap-2.5">
          <div
            className={cn(
              "flex h-12 w-12 items-center justify-center rounded-xl border shadow-xs transition-[transform,border-color,background-color,color] duration-200",
              isDragging
                ? "scale-110 border-foreground/25 bg-card text-foreground dark:border-white/25"
                : activeError
                  ? "border-error/45 bg-error-surface text-error-foreground"
                  : "border-input bg-card text-foreground group-hover/dropzone:scale-105",
            )}
          >
            {isUploading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : (
              <FilePlus2 className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          <div className="space-y-1">
            <p className="text-[15px] font-medium tracking-tight text-foreground transition-opacity duration-150">
              {isUploading
                ? (uploadingLabel ?? "Uploading...")
                : isDragging
                  ? resolvedDragTitle
                  : title}
            </p>
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          </div>

          {/* Reserved at one line, so a result never resizes the dropzone or its canvas. */}
          <div className="flex h-5 w-full items-center justify-center text-xs font-medium">
            {activeError ? (
              <p role="alert" title={activeError} className="truncate text-error-foreground">
                {activeError}
              </p>
            ) : activeSuccess ? (
              <output className="flex min-w-0 items-center gap-1.5 text-success-foreground">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{activeSuccess}</span>
              </output>
            ) : null}
          </div>
        </div>
      </button>
    </div>
  );
}
