import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import type { StatusTone } from "../lib/view-models";
import { useTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { toneColors } from "./StatusBadge";

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors, radii } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border, borderRadius: radii.lg },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** One virtualized list row, drawn so a run of them reads as a single `Card`. */
export function ListItemFrame({
  children,
  first,
  last,
}: {
  children: ReactNode;
  first: boolean;
  last: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.listItem,
        { backgroundColor: colors.card, borderColor: colors.border },
        first ? styles.listFirst : null,
        last ? styles.listLast : null,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  const { colors, typography } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[typography.sectionHeader, { color: colors.mutedForeground }]}
    >
      {children}
    </Text>
  );
}

export function InfoCard({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  const { colors, typography } = useTheme();
  return (
    <Card style={styles.info}>
      <Text style={[typography.headline, { color: colors.foreground }]}>{title}</Text>
      {body ? (
        <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>{body}</Text>
      ) : null}
      {action ? <View style={styles.infoAction}>{action}</View> : null}
    </Card>
  );
}

export function LoadingCard() {
  const { colors } = useTheme();
  return (
    <Card style={styles.loading}>
      <ActivityIndicator color={colors.mutedForeground} />
    </Card>
  );
}

export function InlineNotice({ text, tone }: { text: string; tone: StatusTone }) {
  const { colors, radii, typography } = useTheme();
  const palette = toneColors(colors, tone);
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : "text"}
      style={[styles.notice, { backgroundColor: palette.surface, borderRadius: radii.md }]}
    >
      <Text style={[typography.subheadline, { color: palette.text }]}>{text}</Text>
    </View>
  );
}

export function PillButton({
  label,
  onPress,
  variant = "secondary",
  size = "small",
  busy = false,
  disabled = false,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
  size?: "small" | "large";
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const { colors, radii } = useTheme();
  const inactive = busy || disabled;
  const textColor = variant === "primary" ? colors.primaryForeground : colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ busy, disabled: inactive }}
      disabled={inactive}
      hitSlop={size === "small" ? 8 : 0}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        size === "small" ? styles.small : styles.large,
        {
          borderRadius: radii.pill,
          backgroundColor: variant === "primary" ? colors.primary : colors.muted,
          opacity: pressed || inactive ? 0.6 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={textColor} /> : null}
      <Text
        numberOfLines={1}
        style={[size === "small" ? styles.smallLabel : styles.largeLabel, { color: textColor }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  listItem: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  listFirst: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: RADII.lg,
    borderTopRightRadius: RADII.lg,
  },
  listLast: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomLeftRadius: RADII.lg,
    borderBottomRightRadius: RADII.lg,
  },
  info: {
    padding: 18,
    gap: 6,
  },
  infoAction: {
    flexDirection: "row",
    marginTop: 8,
  },
  loading: {
    paddingVertical: 36,
  },
  notice: {
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  small: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  large: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 18,
  },
  smallLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  largeLabel: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
});
