import type { LogoTheme, ThemePreference } from "@nightswatch/shared";
import { useSyncExternalStore } from "react";

const THEME_STORAGE_KEY = "nightswatch:theme";
const GLASS_OPACITY_STORAGE_KEY = "nightswatch:glass-opacity";

export const DEFAULT_GLASS_OPACITY = 75;
export const MIN_GLASS_OPACITY = 20;
export const MAX_GLASS_OPACITY = 100;

const themeListeners = new Set<() => void>();
let classObserver: MutationObserver | null = null;

function readResolvedTheme(): LogoTheme {
  if (typeof document === "undefined") {
    return "light";
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerTheme(): LogoTheme {
  return "light";
}

function notifyThemeListeners(): void {
  for (const listener of themeListeners) {
    listener();
  }
}

function subscribeResolvedTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  if (
    themeListeners.size === 1 &&
    typeof document !== "undefined" &&
    typeof MutationObserver !== "undefined"
  ) {
    classObserver = new MutationObserver(() => {
      notifyThemeListeners();
    });
    classObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0 && classObserver !== null) {
      classObserver.disconnect();
      classObserver = null;
    }
  };
}

export function useResolvedTheme(): LogoTheme {
  return useSyncExternalStore(subscribeResolvedTheme, readResolvedTheme, getServerTheme);
}

export function clampGlassOpacity(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_GLASS_OPACITY;
  }
  return Math.min(MAX_GLASS_OPACITY, Math.max(MIN_GLASS_OPACITY, Math.round(value)));
}

export function applyThemePreference(theme: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  const prefersDark =
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
  notifyThemeListeners();
}

export function applyGlassOpacity(opacity: number): void {
  const clamped = clampGlassOpacity(opacity);
  try {
    localStorage.setItem(GLASS_OPACITY_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  document.documentElement.style.setProperty("--glass-opacity", `${clamped}%`);
}

export function initAppearanceFromStorage(): void {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const applyStoredTheme = () => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    const isDark = stored === "dark" || (stored !== "light" && mediaQuery.matches);
    document.documentElement.classList.toggle("dark", isDark);
    notifyThemeListeners();
  };
  applyStoredTheme();
  mediaQuery.addEventListener("change", applyStoredTheme);

  try {
    const storedOpacity = localStorage.getItem(GLASS_OPACITY_STORAGE_KEY);
    if (storedOpacity !== null) {
      const parsed = Number(storedOpacity);
      if (Number.isFinite(parsed)) {
        document.documentElement.style.setProperty(
          "--glass-opacity",
          `${clampGlassOpacity(parsed)}%`,
        );
      }
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}
