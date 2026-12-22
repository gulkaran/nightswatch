import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SseConnectionState } from "../lib/sse";
import { useSession } from "../state/SessionProvider";
import { useTheme } from "../theme/ThemeProvider";

export function SseStatusPill({
  state,
  testID,
}: {
  state: SseConnectionState;
  testID?: string;
}) {
  const { colors, radii } = useTheme();

  const meta = (() => {
    switch (state) {
      case "connected":
        return {
          label: "Connected",
          dotColor: colors.success,
          textColor: colors.success,
          backgroundColor: colors.successSurface,
        };
      case "connecting":
        return {
          label: "Connecting",
          dotColor: colors.info,
          textColor: colors.info,
          backgroundColor: colors.infoSurface,
        };
      case "reconnecting":
        return {
          label: "Reconnecting",
          dotColor: colors.warning,
          textColor: colors.warning,
          backgroundColor: colors.warningSurface,
        };
      case "offline":
        return {
          label: "Offline",
          dotColor: colors.error,
          textColor: colors.error,
          backgroundColor: colors.errorSurface,
        };
    }
  })();

  return (
    <View
      testID={testID}
      accessibilityRole="text"
      accessibilityLabel={`Connection status: ${meta.label}`}
      style={[
        styles.statusPill,
        {
          backgroundColor: meta.backgroundColor,
          borderRadius: radii.pill,
        },
      ]}
    >
      <View style={[styles.statusDot, { backgroundColor: meta.dotColor }]} />
      <Text style={[styles.statusText, { color: meta.textColor }]}>{meta.label}</Text>
    </View>
  );
}

export function TabHeader({
  title,
  subtitle,
  statusSlot,
  rightSlot,
}: {
  title: string;
  subtitle?: string;
  statusSlot?: ReactNode;
  rightSlot?: ReactNode;
}) {
  const router = useRouter();
  const { colors, radii, typography } = useTheme();
  const { authIssue } = useSession();

  return (
    <View style={styles.headerBlock}>
      <View style={styles.titleRow}>
        <View style={styles.titleTextWrap}>
          <Text style={[typography.largeTitle, { color: colors.foreground }]}>{title}</Text>
          {subtitle || statusSlot ? (
            <View style={styles.subtitleRow}>
              {statusSlot}
              {subtitle ? (
                <Text
                  numberOfLines={1}
                  style={[
                    typography.subheadline,
                    styles.subtitle,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
        {rightSlot ? <View style={styles.rightSlot}>{rightSlot}</View> : null}
      </View>

      {authIssue ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.issueBanner,
            {
              backgroundColor:
                authIssue.kind === "unauthorized" ? colors.errorSurface : colors.warningSurface,
              borderColor: authIssue.kind === "unauthorized" ? colors.error : colors.warning,
              borderRadius: radii.lg,
            },
          ]}
        >
          <View style={styles.issueHeader}>
            <SymbolView
              name="exclamationmark.triangle.fill"
              size={16}
              tintColor={authIssue.kind === "unauthorized" ? colors.error : colors.warning}
            />
            <Text
              style={[
                styles.issueTitle,
                {
                  color: authIssue.kind === "unauthorized" ? colors.error : colors.warning,
                },
              ]}
            >
              {authIssue.kind === "unauthorized" ? "Device unpaired" : "Server update required"}
            </Text>
          </View>
          <Text style={[typography.subheadline, { color: colors.foreground }]}>
            {authIssue.message}
          </Text>
          {authIssue.kind === "unauthorized" ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/pair?mode=add")}
              style={[
                styles.issueAction,
                {
                  backgroundColor: colors.primary,
                  borderRadius: radii.md,
                },
              ]}
            >
              <Text style={[styles.issueActionText, { color: colors.primaryForeground }]}>
                Pair again
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    gap: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  titleTextWrap: {
    flex: 1,
  },
  subtitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  subtitle: {
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
  rightSlot: {
    flexDirection: "row",
    gap: 8,
    paddingBottom: 4,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  issueBanner: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 8,
  },
  issueHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  issueTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  issueAction: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 2,
  },
  issueActionText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
