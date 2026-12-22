import { ThemePreferenceSchema } from "@nightswatch/shared";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Appearance, useColorScheme } from "react-native";
import { expoSecureStorage } from "../lib/expo-adapters";
import {
  type ColorTokens,
  RADII,
  type ResolvedThemeScheme,
  SPACING,
  TYPOGRAPHY,
  type ThemePreference,
  colorsForScheme,
} from "./tokens";

const THEME_PREFERENCE_KEY = "nightswatch.theme.v1";

export interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
  scheme: ResolvedThemeScheme;
  isDark: boolean;
  colors: ColorTokens;
  spacing: typeof SPACING;
  radii: typeof RADII;
  typography: typeof TYPOGRAPHY;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyNativeColorScheme(preference: ThemePreference): void {
  if (typeof Appearance.setColorScheme === "function") {
    try {
      Appearance.setColorScheme(preference === "system" ? "unspecified" : preference);
    } catch {}
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>("system");

  useEffect(() => {
    let active = true;
    void expoSecureStorage
      .getItemAsync(THEME_PREFERENCE_KEY)
      .then((stored) => {
        if (!active || !stored) {
          return;
        }
        const parsed = ThemePreferenceSchema.safeParse(stored);
        if (parsed.success) {
          setPreferenceState(parsed.data);
          applyNativeColorScheme(parsed.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    applyNativeColorScheme(next);
    void expoSecureStorage.setItemAsync(THEME_PREFERENCE_KEY, next).catch(() => {});
  }, []);

  const scheme: ResolvedThemeScheme =
    preference === "system" ? (systemScheme === "light" ? "light" : "dark") : preference;

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      setPreference,
      scheme,
      isDark: scheme === "dark",
      colors: colorsForScheme(scheme),
      spacing: SPACING,
      radii: RADII,
      typography: TYPOGRAPHY,
    }),
    [preference, setPreference, scheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
