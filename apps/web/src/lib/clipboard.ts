import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "failed";

export interface CopyState {
  status: CopyStatus;
  count: number;
}

function copyWithExecCommand(text: string): boolean {
  if (typeof document === "undefined" || !document.body) {
    return false;
  }
  if (typeof document.execCommand !== "function") {
    return false;
  }

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.tabIndex = -1;
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return copyWithExecCommand(text);
    }
  }
  return copyWithExecCommand(text);
}

export function useCopyFeedback(resetMs = 2000): {
  state: CopyState;
  copy: (text: string) => Promise<boolean>;
} {
  const [state, setState] = useState<CopyState>({ status: "idle", count: 0 });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      const requestId = ++requestIdRef.current;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }

      const copied = await copyToClipboard(text);
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return copied;
      }

      setState((prev) =>
        copied
          ? { status: "copied", count: prev.count + 1 }
          : { status: "failed", count: prev.count },
      );

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) {
          setState((prev) => ({ status: "idle", count: prev.count }));
        }
      }, resetMs);

      return copied;
    },
    [resetMs],
  );

  return { state, copy };
}
