import { type ApplicationSummary, SOURCE_REGISTRY, formatRelativeTime } from "@nightswatch/shared";
import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { describeApplicationStatus } from "../lib/view-models";
import { useTheme } from "../theme/ThemeProvider";
import { CompanyAvatar } from "./CompanyAvatar";
import { MatchScoreBadge } from "./MatchScoreBadge";
import { toneColors } from "./StatusBadge";

export function ApplicationRow({
  app,
  onPress,
  testID,
  separated,
  detailed = false,
  action,
}: {
  app: ApplicationSummary;
  onPress: () => void;
  testID: string;
  separated: boolean;
  /** Adds the source, match score, and last update. */
  detailed?: boolean;
  action?: ReactNode;
}) {
  const { colors, typography } = useTheme();
  const status = describeApplicationStatus(app);
  return (
    <View
      style={[
        styles.row,
        separated
          ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
          : null,
      ]}
    >
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${app.title} at ${app.company}, ${status.label}`}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed ? styles.pressed : null]}
      >
        <CompanyAvatar
          company={app.company}
          companyLogoUrl={app.companyLogoUrl}
          postingUrl={app.postingUrl}
        />
        <View style={styles.body}>
          <Text numberOfLines={1} style={[typography.headline, { color: colors.foreground }]}>
            {app.title}
          </Text>
          <Text
            numberOfLines={1}
            style={[typography.subheadline, { color: colors.mutedForeground }]}
          >
            {detailed ? `${app.company} · ${SOURCE_REGISTRY[app.source].label}` : app.company}
          </Text>
          <Text
            numberOfLines={1}
            style={[typography.caption, { color: toneColors(colors, status.tone).text }]}
          >
            {status.label}
          </Text>
        </View>
        {detailed ? (
          <View style={styles.meta}>
            <MatchScoreBadge score={app.matchScore} />
            <Text style={[typography.caption, styles.time, { color: colors.secondaryLabel }]}>
              {formatRelativeTime(app.submittedAt ?? app.updatedAt)}
            </Text>
          </View>
        ) : null}
        {action ? null : (
          <SymbolView
            name="chevron.right"
            size={12}
            weight="semibold"
            tintColor={colors.secondaryLabel}
          />
        )}
      </Pressable>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  main: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 11,
  },
  pressed: {
    opacity: 0.6,
  },
  body: {
    flex: 1,
    gap: 1,
  },
  meta: {
    alignItems: "flex-end",
    gap: 5,
  },
  time: {
    fontVariant: ["tabular-nums"],
  },
});
