import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TabHeader } from "../../src/components/TabHeader";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import { useSession } from "../../src/state/SessionProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function ApplicationsScreen() {
  const { client, reportApiError } = useSession();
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
  const totalCount =
    (data?.needsInput.length ?? 0) + (data?.working.length ?? 0) + (data?.submitted.length ?? 0);

  return (
    <SafeAreaView
      testID="applications-screen"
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
          title="Applications"
          subtitle={data ? `${totalCount} tracked across all stages` : "Loading applications"}
        />

        <View style={styles.bucketRow}>
          <View
            style={[
              styles.bucketCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.caption, { color: colors.mutedForeground }]}>Needs Input</Text>
            <Text style={[styles.bucketValue, { color: colors.warning }]}>
              {data ? data.needsInput.length : "—"}
            </Text>
          </View>
          <View
            style={[
              styles.bucketCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.caption, { color: colors.mutedForeground }]}>Working</Text>
            <Text style={[styles.bucketValue, { color: colors.info }]}>
              {data ? data.working.length : "—"}
            </Text>
          </View>
          <View
            style={[
              styles.bucketCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <Text style={[typography.caption, { color: colors.mutedForeground }]}>Submitted</Text>
            <Text style={[styles.bucketValue, { color: colors.success }]}>
              {data ? data.submitted.length : "—"}
            </Text>
          </View>
        </View>

        {data && data.needsInput.length > 0 ? (
          <View style={styles.section}>
            <Text style={[typography.sectionHeader, { color: colors.mutedForeground }]}>
              Needs Your Input
            </Text>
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
              {data.needsInput.slice(0, 5).map((app, index) => (
                <View
                  key={app.id}
                  style={[
                    styles.listRow,
                    index > 0
                      ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
                      : null,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[typography.headline, { color: colors.foreground }]}
                  >
                    {app.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[typography.subheadline, { color: colors.mutedForeground }]}
                  >
                    {app.company}
                  </Text>
                </View>
              ))}
            </View>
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
    gap: 16,
  },
  bucketRow: {
    flexDirection: "row",
    gap: 10,
  },
  bucketCard: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 6,
  },
  bucketValue: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  section: {
    gap: 8,
  },
  listCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  listRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
});
