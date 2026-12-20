import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

interface NavigationHistoryState {
  index: number;
  maxIndex: number;
}

function readHistoryIndex(location: { state: unknown }): number {
  const state = location.state as { __TSR_index?: unknown } | null | undefined;
  return typeof state?.__TSR_index === "number" && Number.isFinite(state.__TSR_index)
    ? Math.max(0, state.__TSR_index)
    : 0;
}

function browserCanGoForward(): boolean {
  if (typeof window === "undefined") return false;
  const nav = (window as Window & { navigation?: { canGoForward?: boolean } }).navigation;
  return Boolean(nav?.canGoForward);
}

/** Tracks in-app back/forward availability across TanStack Router history transitions. */
export function useNavigationHistory() {
  const router = useRouter();
  const [historyState, setHistoryState] = useState<NavigationHistoryState>(() => {
    const index = readHistoryIndex(router.history.location);
    return {
      index,
      maxIndex: browserCanGoForward() ? index + 1 : index,
    };
  });

  useEffect(() => {
    const syncInitial = () => {
      const index = readHistoryIndex(router.history.location);
      setHistoryState((prev) => ({
        index,
        maxIndex: browserCanGoForward()
          ? Math.max(prev.maxIndex, index + 1)
          : Math.max(prev.maxIndex, index),
      }));
    };
    syncInitial();

    return router.history.subscribe(({ location, action }) => {
      const nextIndex = readHistoryIndex(location);
      setHistoryState((prev) => {
        if (action.type === "PUSH") {
          return { index: nextIndex, maxIndex: nextIndex };
        }
        return {
          index: nextIndex,
          maxIndex: Math.max(prev.maxIndex, nextIndex),
        };
      });
    });
  }, [router]);

  const canGoBack = historyState.index > 0;
  const canGoForward = historyState.index < historyState.maxIndex || browserCanGoForward();

  const goBack = useCallback(() => {
    if (canGoBack) {
      router.history.back();
    }
  }, [canGoBack, router]);

  const goForward = useCallback(() => {
    if (canGoForward) {
      router.history.forward();
    }
  }, [canGoForward, router]);

  return { canGoBack, canGoForward, goBack, goForward };
}
