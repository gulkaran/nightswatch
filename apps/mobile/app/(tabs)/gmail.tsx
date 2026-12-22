import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TabHeader } from "../../src/components/TabHeader";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import { useSession } from "../../src/state/SessionProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function GmailScreen() {
  const { client, reportApiError } = useSession();
  const { colors, radii, typography } = useTheme();

  const query = useQuery({
    queryKey: mobileQueryKeys.gmail,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getGmail();
    },
    enabled: Boolean(client),
  });

  useEffect(() => {
    if (query.error) {
      reportApiError(query.error);
    }
  }, [query.error, reportApiError]);

  const visibleMessages = (query.data?.messages ?? []).filter((msg) => !msg.hidden);
  const unlinkedCount = visibleMessages.filter((msg) => msg.applicationId === null).length;

  return (
    <SafeAreaView
      testID="gmail-screen"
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
          title="Gmail"
          subtitle={
            query.data
              ? `${visibleMessages.length} synced updates · ${unlinkedCount} unlinked`
              : "Loading application email feed"
          }
        />

        {visibleMessages.length > 0 ? (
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
            {visibleMessages.slice(0, 6).map((msg, index) => (
              <View
                key={msg.id}
                style={[
                  styles.listRow,
                  index > 0
                    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
                    : null,
                ]}
              >
                <View style={styles.rowHeader}>
                  <Text
                    numberOfLines={1}
                    style={[typography.headline, styles.rowTitle, { color: colors.foreground }]}
                  >
                    {msg.subject || "(No subject)"}
                  </Text>
                  <Text style={[typography.caption, { color: colors.info }]}>{msg.category}</Text>
                </View>
                <Text
                  numberOfLines={1}
                  style={[typography.subheadline, { color: colors.mutedForeground }]}
                >
                  {msg.sender}
                </Text>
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
              No Gmail updates yet
            </Text>
            <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
              Connect Gmail in Nightswatch on your Mac to track confirmations, interviews, and
              offers here.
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
  listCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  listRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 3,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowTitle: {
    flex: 1,
  },
  emptyCard: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 6,
  },
});
