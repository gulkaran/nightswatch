import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SseStatusPill, TabHeader } from "../../src/components/TabHeader";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import { useSession } from "../../src/state/SessionProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function DiscoverScreen() {
  const { client, sseState, reportApiError } = useSession();
  const { colors, radii, typography } = useTheme();

  const query = useQuery({
    queryKey: mobileQueryKeys.missionControl,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getMissionControl();
    },
    enabled: Boolean(client),
  });

  useEffect(() => {
    if (query.error) {
      reportApiError(query.error);
    }
  }, [query.error, reportApiError]);

  const data = query.data;

  return (
    <SafeAreaView
      testID="discover-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.primary}
          />
        }
      >
        <TabHeader
          title="Discover"
          subtitle={
            data
              ? `${data.findings.length} open findings • ${data.daemonState === "running" ? "Scanning active" : "Paused"}`
              : "Connecting to your Nightswatch server"
          }
          rightSlot={<SseStatusPill state={sseState} />}
        />

        <View style={styles.metricsGrid}>
          <View
            style={[
              styles.metricCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.caption, { color: colors.mutedForeground }]}>Findings</Text>
            <Text style={[styles.metricValue, { color: colors.foreground }]}>
              {data ? data.findings.length : "—"}
            </Text>
          </View>
          <View
            style={[
              styles.metricCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.caption, { color: colors.mutedForeground }]}>Needs Input</Text>
            <Text
              style={[
                styles.metricValue,
                { color: (data?.needsInput.length ?? 0) > 0 ? colors.warning : colors.foreground },
              ]}
            >
              {data ? data.needsInput.length : "—"}
            </Text>
          </View>
        </View>

        {data && data.findings.length > 0 ? (
          <View
            style={[
              styles.listCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            {data.findings.slice(0, 5).map((finding, index) => (
              <View
                key={finding.postingId}
                style={[
                  styles.listRow,
                  index > 0
                    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
                    : null,
                ]}
              >
                <View style={styles.listRowBody}>
                  <Text
                    numberOfLines={1}
                    style={[typography.headline, { color: colors.foreground }]}
                  >
                    {finding.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[typography.subheadline, { color: colors.mutedForeground }]}
                  >
                    {finding.company}
                    {finding.location ? ` · ${finding.location}` : ""}
                  </Text>
                </View>
                <View
                  style={[
                    styles.scorePill,
                    { backgroundColor: colors.successSurface, borderRadius: radii.pill },
                  ]}
                >
                  <Text style={[styles.scoreText, { color: colors.success }]}>
                    {finding.match.score}%
                  </Text>
                </View>
              </View>
            ))}
          </View>
        ) : !query.isLoading ? (
          <View
            style={[
              styles.emptyCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.headline, { color: colors.foreground }]}>
              No open findings yet
            </Text>
            <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
              Pull down to refresh or enable background work in Settings.
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
    gap: 14,
  },
  metricsGrid: {
    flexDirection: "row",
    gap: 10,
  },
  metricCard: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 6,
  },
  metricValue: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  listCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  listRowBody: {
    flex: 1,
    gap: 2,
  },
  scorePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  scoreText: {
    fontSize: 12,
    fontWeight: "700",
  },
  emptyCard: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 6,
  },
});
