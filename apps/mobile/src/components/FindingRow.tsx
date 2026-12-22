import {
  type Finding,
  formatLocationPill,
  formatRelativeTime,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { SymbolView } from "expo-symbols";
import { memo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { usePreparePosting } from "../state/queries";
import { useTheme } from "../theme/ThemeProvider";
import { CompanyAvatar } from "./CompanyAvatar";
import { MatchScoreBadge } from "./MatchScoreBadge";
import { StatusBadge } from "./StatusBadge";
import { PillButton } from "./primitives";

export const FindingRow = memo(function FindingRow({
  finding,
  separated,
  opening,
  onOpen,
  onDismiss,
}: {
  finding: Finding;
  separated: boolean;
  opening: boolean;
  onOpen: (finding: Finding) => void;
  onDismiss: (finding: Finding) => void;
}) {
  const { colors, typography } = useTheme();
  const prepare = usePreparePosting();
  const { postingId } = finding;

  const details = [
    finding.company,
    formatLocationPill(finding.location, finding.remotePolicy),
    formatRelativeTime(finding.publishedAt ?? finding.discoveredAt),
  ]
    .filter(Boolean)
    .join(" · ");
  const prepareStatus = prepare.isPending
    ? "queued"
    : (finding.prepareStatus ?? prepare.data?.prepare.status);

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
        testID={`finding-row-${postingId}`}
        accessibilityRole="button"
        accessibilityLabel={`${finding.title}, ${details}`}
        accessibilityState={{ busy: opening }}
        onPress={() => onOpen(finding)}
        style={({ pressed }) => [styles.main, pressed ? styles.pressed : null]}
      >
        <CompanyAvatar
          company={finding.company}
          companyLogoUrl={finding.companyLogoUrl}
          postingUrl={finding.postingUrl}
        />
        <View style={styles.body}>
          <Text numberOfLines={2} style={[typography.headline, { color: colors.foreground }]}>
            {finding.title}
          </Text>
          <Text
            numberOfLines={1}
            style={[typography.subheadline, styles.tabular, { color: colors.mutedForeground }]}
          >
            {details}
          </Text>
        </View>
        {opening ? <ActivityIndicator size="small" color={colors.mutedForeground} /> : null}
        <MatchScoreBadge score={finding.match.score} />
      </Pressable>
      <View style={styles.actions}>
        {prepareStatus === "queued" ? (
          <StatusBadge label="Queued" tone="info" />
        ) : prepareStatus === "running" ? (
          <StatusBadge label="Preparing" tone="info" />
        ) : prepareStatus === "succeeded" ? (
          <StatusBadge label="Prepared" tone="success" />
        ) : (
          <PillButton
            testID={`finding-prepare-${postingId}`}
            label={prepareStatus === "failed" ? "Prepare again" : "Prepare"}
            accessibilityLabel={`Prepare ${finding.title} at ${finding.company}`}
            onPress={() => prepare.mutate(postingId)}
          />
        )}
        {finding.applicationStatus && isApplicationReadOnly(finding.applicationStatus) ? null : (
          <Pressable
            testID={`finding-dismiss-${postingId}`}
            accessibilityRole="button"
            accessibilityLabel={`Dismiss ${finding.title} at ${finding.company}`}
            hitSlop={8}
            onPress={() => onDismiss(finding)}
            style={({ pressed }) => [styles.dismiss, pressed ? styles.pressed : null]}
          >
            <SymbolView
              name="xmark"
              size={13}
              weight="semibold"
              tintColor={colors.secondaryLabel}
            />
          </Pressable>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  main: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 12,
    paddingBottom: 6,
  },
  pressed: {
    opacity: 0.6,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  tabular: {
    fontVariant: ["tabular-nums"],
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 30,
    paddingLeft: 48,
  },
  dismiss: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
});
