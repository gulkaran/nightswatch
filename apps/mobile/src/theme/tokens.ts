import type { ThemePreference } from "@nightswatch/shared";
import { Platform } from "react-native";

export type { ThemePreference };
export type ResolvedThemeScheme = "dark" | "light";

export interface ColorTokens {
  background: string;
  card: string;
  elevated: string;
  logoBacking: string;
  foreground: string;
  muted: string;
  mutedForeground: string;
  secondaryLabel: string;
  border: string;
  inputBorder: string;
  inputBackground: string;
  primary: string;
  primaryForeground: string;
  primarySurface: string;
  success: string;
  successSurface: string;
  warning: string;
  warningSurface: string;
  error: string;
  errorSurface: string;
  info: string;
  infoSurface: string;
  glassFallbackBackground: string;
  glassFallbackBorder: string;
}

export const DARK_COLORS: ColorTokens = {
  background: "#000000",
  card: "#0c0c0e",
  elevated: "#16161a",
  logoBacking: "#f4f4f5",
  foreground: "#f5f5f5",
  muted: "rgba(255, 255, 255, 0.06)",
  mutedForeground: "#a3a3a3",
  secondaryLabel: "#8f8f8f",
  border: "rgba(255, 255, 255, 0.10)",
  inputBorder: "rgba(255, 255, 255, 0.14)",
  inputBackground: "#111114",
  primary: "#4f77ff",
  primaryForeground: "#ffffff",
  primarySurface: "rgba(79, 119, 255, 0.18)",
  success: "#34d399",
  successSurface: "rgba(16, 185, 129, 0.16)",
  warning: "#fbbf24",
  warningSurface: "rgba(245, 158, 11, 0.16)",
  error: "#f87171",
  errorSurface: "rgba(239, 68, 68, 0.16)",
  info: "#60a5fa",
  infoSurface: "rgba(59, 130, 246, 0.16)",
  glassFallbackBackground: "rgba(22, 22, 26, 0.86)",
  glassFallbackBorder: "rgba(255, 255, 255, 0.12)",
};

export const LIGHT_COLORS: ColorTokens = {
  background: "#fafafa",
  card: "#ffffff",
  elevated: "#f4f4f5",
  logoBacking: "#f4f4f5",
  foreground: "#18181b",
  muted: "#f4f4f5",
  mutedForeground: "#71717a",
  secondaryLabel: "#71717a",
  border: "#e4e4e7",
  inputBorder: "#d4d4d8",
  inputBackground: "#ffffff",
  primary: "#3b5bdb",
  primaryForeground: "#ffffff",
  primarySurface: "rgba(59, 91, 219, 0.10)",
  success: "#047857",
  successSurface: "rgba(16, 185, 129, 0.12)",
  warning: "#b45309",
  warningSurface: "rgba(245, 158, 11, 0.12)",
  error: "#b91c1c",
  errorSurface: "rgba(239, 68, 68, 0.09)",
  info: "#1d4ed8",
  infoSurface: "rgba(59, 130, 246, 0.11)",
  glassFallbackBackground: "rgba(255, 255, 255, 0.88)",
  glassFallbackBorder: "rgba(24, 24, 27, 0.10)",
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADII = {
  sm: 8,
  md: 10,
  lg: 14,
  xl: 18,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  monoFamily: Platform.select({
    ios: "Menlo",
    default: "monospace",
  }),
  largeTitle: {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: "700" as const,
    letterSpacing: -0.6,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "600" as const,
    letterSpacing: -0.35,
  },
  sectionHeader: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600" as const,
    letterSpacing: 0.4,
    textTransform: "uppercase" as const,
  },
  headline: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "600" as const,
    letterSpacing: -0.2,
  },
  body: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "400" as const,
  },
  subheadline: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "400" as const,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500" as const,
  },
} as const;

export function colorsForScheme(scheme: ResolvedThemeScheme): ColorTokens {
  return scheme === "dark" ? DARK_COLORS : LIGHT_COLORS;
}
