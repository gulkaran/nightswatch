import type { ThemePreference } from "@nightswatch/shared";

const THEME_STORAGE_KEY = "nightswatch:theme";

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
}

export function initAppearanceFromStorage(): void {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const applyStoredTheme = () => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    const isDark = stored === "dark" || (stored !== "light" && mediaQuery.matches);
    document.documentElement.classList.toggle("dark", isDark);
  };
  applyStoredTheme();
  mediaQuery.addEventListener("change", applyStoredTheme);
}
