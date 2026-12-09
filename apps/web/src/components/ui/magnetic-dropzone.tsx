import { cn } from "@/lib/cn";
import { CheckCircle2, FilePlus2, Loader2 } from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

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

interface RippleState {
  active: boolean;
  startTime: number;
  originX: number;
  originY: number;
  kind: "success" | "error";
}

interface SpringState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
}

const DOT_SPACING = 15;
const SUCCESS_RIPPLE_DURATION_MS = 950;
const ERROR_FLASH_DURATION_MS = 520;
const MAGNETIC_MAX_SHIFT_PX = 7;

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

  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const lastDropOriginRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);
  const errorActiveRef = useRef(false);
  const rippleRef = useRef<RippleState>({
    active: false,
    startTime: 0,
    originX: 0,
    originY: 0,
    kind: "success",
  });
  const springRef = useRef<SpringState>({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    targetX: 0,
    targetY: 0,
  });
  const rafIdRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);

  const activeError = localError ?? error;
  const activeSuccess = !activeError && !suppressSuccess && !isDragging ? successMessage : null;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const listener = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
    };
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const drawFrame = useCallback((now: number) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) {
      rafIdRef.current = null;
      return;
    }

    const rect = container.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      rafIdRef.current = null;
      return;
    }

    // Update magnetic spring on the container transform
    const spring = springRef.current;
    const stiffness = 0.16;
    const damping = 0.72;
    if (reducedMotionRef.current) {
      spring.x = 0;
      spring.y = 0;
      spring.vx = 0;
      spring.vy = 0;
    } else {
      spring.vx = (spring.vx + (spring.targetX - spring.x) * stiffness) * damping;
      spring.vy = (spring.vy + (spring.targetY - spring.y) * stiffness) * damping;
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
      }
    }
    container.style.transform =
      spring.x !== 0 || spring.y !== 0
        ? `translate3d(${spring.x.toFixed(2)}px, ${spring.y.toFixed(2)}px, 0)`
        : "";

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const isDark = document.documentElement.classList.contains("dark");
    const baseDotRgb = isDark ? [255, 255, 255] : [24, 24, 27];
    const baseAlpha = isDark ? 0.085 : 0.09;
    const successRgb = isDark ? [52, 211, 153] : [16, 185, 129];
    const errorRgb = isDark ? [248, 113, 113] : [239, 68, 68];

    const ripple = rippleRef.current;
    let rippleProgress = 0;
    let rippleActive = false;
    if (ripple.active) {
      const duration =
        ripple.kind === "success" ? SUCCESS_RIPPLE_DURATION_MS : ERROR_FLASH_DURATION_MS;
      rippleProgress = (now - ripple.startTime) / duration;
      if (rippleProgress >= 1 || reducedMotionRef.current) {
        ripple.active = false;
      } else {
        rippleActive = true;
      }
    }

    const maxDiag = Math.hypot(width, height);
    const waveRadius = rippleActive ? rippleProgress * maxDiag * 1.05 : 0;
    const waveBandWidth = Math.max(96, width * 0.24);

    // Subtle radial wash behind the expanding success ripple
    if (rippleActive && ripple.kind === "success") {
      const glowAlpha = (1 - rippleProgress) * (isDark ? 0.16 : 0.11);
      const grad = ctx.createRadialGradient(
        ripple.originX,
        ripple.originY,
        Math.max(0, waveRadius - waveBandWidth),
        ripple.originX,
        ripple.originY,
        waveRadius + waveBandWidth * 0.4,
      );
      grad.addColorStop(0, `rgba(${successRgb[0]}, ${successRgb[1]}, ${successRgb[2]}, 0)`);
      grad.addColorStop(
        0.6,
        `rgba(${successRgb[0]}, ${successRgb[1]}, ${successRgb[2]}, ${glowAlpha.toFixed(3)})`,
      );
      grad.addColorStop(1, `rgba(${successRgb[0]}, ${successRgb[1]}, ${successRgb[2]}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    const pointer = pointerRef.current;
    const isDrag = draggingRef.current;
    const isErr = errorActiveRef.current;
    const pointerRadius = isDrag ? 150 : 105;

    const offsetX = ((width % DOT_SPACING) + DOT_SPACING) / 2;
    const offsetY = ((height % DOT_SPACING) + DOT_SPACING) / 2;

    for (let y = offsetY; y < height - 2; y += DOT_SPACING) {
      for (let x = offsetX; x < width - 2; x += DOT_SPACING) {
        let dotX = x;
        let dotY = y;
        let radius = 1.05;
        let r = baseDotRgb[0];
        let g = baseDotRgb[1];
        let b = baseDotRgb[2];
        let alpha = baseAlpha;

        if (isErr) {
          r = errorRgb[0];
          g = errorRgb[1];
          b = errorRgb[2];
          alpha = isDark ? 0.16 : 0.14;
        }

        // Pointer proximity highlight & gentle magnetic pull
        if (pointer.active) {
          const dx = pointer.x - x;
          const dy = pointer.y - y;
          const dist = Math.hypot(dx, dy);
          if (dist < pointerRadius) {
            const t = 1 - dist / pointerRadius;
            const eased = t * t;
            const boost = isDrag ? 0.34 : 0.16;
            alpha = Math.min(0.65, alpha + eased * boost);
            radius += eased * (isDrag ? 0.85 : 0.45);
            if (!reducedMotionRef.current && dist > 1) {
              const pull = eased * (isDrag ? 2.4 : 1.1);
              dotX += (dx / dist) * pull;
              dotY += (dy / dist) * pull;
            }
          }
        }

        // Expanding emerald ripple wave on upload success
        if (rippleActive && ripple.kind === "success") {
          const distToOrigin = Math.hypot(x - ripple.originX, y - ripple.originY);
          const distToWave = Math.abs(distToOrigin - waveRadius);
          if (distToWave < waveBandWidth) {
            const bandT = 1 - distToWave / waveBandWidth;
            const envelope = Math.sin(bandT * Math.PI * 0.5) * (1 - rippleProgress * 0.85);
            if (envelope > 0.01) {
              r = successRgb[0];
              g = successRgb[1];
              b = successRgb[2];
              alpha = Math.min(0.95, alpha + envelope * (isDark ? 0.88 : 0.78));
              radius += envelope * 1.45;
            }
          }
        } else if (rippleActive && ripple.kind === "error") {
          const flash = Math.sin(rippleProgress * Math.PI);
          r = errorRgb[0];
          g = errorRgb[1];
          b = errorRgb[2];
          alpha = Math.min(0.55, alpha + flash * 0.25);
        }

        ctx.beginPath();
        ctx.arc(dotX, dotY, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }
    }

    ctx.restore();

    const springMoving =
      spring.x !== spring.targetX ||
      spring.y !== spring.targetY ||
      spring.vx !== 0 ||
      spring.vy !== 0;

    if (rippleActive || springMoving || pointer.active || isDrag) {
      rafIdRef.current = window.requestAnimationFrame(drawFrame);
    } else {
      rafIdRef.current = null;
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current === null && typeof window !== "undefined") {
      rafIdRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, [drawFrame]);

  // Initial paint + resize observer + theme observer
  useEffect(() => {
    scheduleDraw();
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const resizeObserver = new ResizeObserver(() => {
      scheduleDraw();
    });
    resizeObserver.observe(container);

    const themeObserver = new MutationObserver(() => {
      scheduleDraw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [scheduleDraw]);

  // Trigger emerald ripple on upload success
  const prevSuccessPulseRef = useRef(successPulse);
  useEffect(() => {
    if (successPulse <= prevSuccessPulseRef.current) {
      prevSuccessPulseRef.current = successPulse;
      return;
    }
    prevSuccessPulseRef.current = successPulse;
    if (errorActiveRef.current) {
      return;
    }
    setSuppressSuccess(false);

    const container = containerRef.current;
    const rect = container?.getBoundingClientRect();
    const origin = lastDropOriginRef.current ?? {
      x: (rect?.width ?? 400) / 2,
      y: (rect?.height ?? 200) / 2,
    };
    lastDropOriginRef.current = null;
    rippleRef.current = {
      active: true,
      startTime: performance.now(),
      originX: origin.x,
      originY: origin.y,
      kind: "success",
    };
    scheduleDraw();
  }, [successPulse, scheduleDraw]);

  const triggerShake = useCallback(() => {
    setIsShaking(false);
    window.requestAnimationFrame(() => {
      setIsShaking(true);
    });
  }, []);

  // Trigger error flash + shake on external error pulse
  const prevErrorPulseRef = useRef(errorPulse);
  useEffect(() => {
    if (errorPulse <= prevErrorPulseRef.current) {
      prevErrorPulseRef.current = errorPulse;
      return;
    }
    prevErrorPulseRef.current = errorPulse;
    triggerShake();
    rippleRef.current = {
      active: true,
      startTime: performance.now(),
      originX: 0,
      originY: 0,
      kind: "error",
    };
    scheduleDraw();
  }, [errorPulse, scheduleDraw, triggerShake]);

  // Redraw whenever error state toggles
  useEffect(() => {
    errorActiveRef.current = Boolean(activeError);
    scheduleDraw();
  }, [activeError, scheduleDraw]);

  const triggerLocalError = useCallback(
    (message: string) => {
      setLocalError(message);
      setSuppressSuccess(true);
      triggerShake();
      onValidationError?.(message);
      rippleRef.current = {
        active: true,
        startTime: performance.now(),
        originX: 0,
        originY: 0,
        kind: "error",
      };
      scheduleDraw();
    },
    [onValidationError, scheduleDraw, triggerShake],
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
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    pointerRef.current = { x, y, active: true };

    if (pullStrength > 0 && rect.width > 0 && rect.height > 0) {
      const normX = Math.max(-1, Math.min(1, (x / rect.width - 0.5) * 2));
      const normY = Math.max(-1, Math.min(1, (y / rect.height - 0.5) * 2));
      springRef.current.targetX = normX * MAGNETIC_MAX_SHIFT_PX * pullStrength;
      springRef.current.targetY = normY * MAGNETIC_MAX_SHIFT_PX * pullStrength;
    } else {
      springRef.current.targetX = 0;
      springRef.current.targetY = 0;
    }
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

    const container = containerRef.current;
    if (container) {
      const rect = container.getBoundingClientRect();
      lastDropOriginRef.current = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    }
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
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "group/dropzone relative flex w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed px-6 py-12 text-center transition-[border-color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
          isDragging
            ? "border-foreground/45 bg-secondary/70 shadow-sm dark:border-white/30 dark:bg-white/[0.04]"
            : activeError
              ? "border-error/65 bg-error/[0.04] dark:border-error/55 dark:bg-error/[0.06]"
              : "border-border bg-secondary/30 hover:border-input hover:bg-secondary/50 dark:border-white/12 dark:bg-white/[0.015] dark:hover:border-white/20 dark:hover:bg-white/[0.025]",
        )}
      >
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="pointer-events-none relative z-10 flex flex-col items-center gap-3">
          <div
            className={cn(
              "flex h-12 w-12 items-center justify-center rounded-xl border shadow-xs transition-[transform,border-color,background-color,color] duration-200",
              isDragging
                ? "scale-110 border-foreground/25 bg-card text-foreground dark:border-white/25"
                : activeError
                  ? "border-error/45 bg-error-surface text-error-foreground"
                  : "border-border bg-card text-foreground group-hover/dropzone:scale-105 group-hover/dropzone:border-input",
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

          {activeError ? (
            <p role="alert" className="mt-1 max-w-md text-xs font-medium text-error-foreground">
              {activeError}
            </p>
          ) : activeSuccess ? (
            <output className="mt-1 inline-flex max-w-md items-center gap-1.5 text-xs font-medium text-success-foreground">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{activeSuccess}</span>
            </output>
          ) : null}
        </div>
      </button>
    </div>
  );
}
