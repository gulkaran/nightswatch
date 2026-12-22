import { StyleSheet, Text, View } from "react-native";
import type { StatusLabel, StatusTone } from "../lib/view-models";
import { useTheme } from "../theme/ThemeProvider";
import type { ColorTokens } from "../theme/tokens";

export function toneColors(
  colors: ColorTokens,
  tone: StatusTone,
): { text: string; surface: string } {
  switch (tone) {
    case "success":
      return { text: colors.success, surface: colors.successSurface };
    case "info":
      return { text: colors.info, surface: colors.infoSurface };
    case "warning":
      return { text: colors.warning, surface: colors.warningSurface };
    case "error":
      return { text: colors.error, surface: colors.errorSurface };
    case "muted":
      return { text: colors.mutedForeground, surface: colors.muted };
    default: {
      const _exhaustive: never = tone;
      return _exhaustive;
    }
  }
}

export function StatusBadge({ label, tone, testID }: StatusLabel & { testID?: string }) {
  const { colors, radii } = useTheme();
  const { text, surface } = toneColors(colors, tone);
  return (
    <View
      testID={testID}
      style={[styles.badge, { backgroundColor: surface, borderRadius: radii.pill }]}
    >
      <Text numberOfLines={1} style={[styles.label, { color: text }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  label: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
