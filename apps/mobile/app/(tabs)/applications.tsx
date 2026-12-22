import type { ApplicationSummary, MissionControlResponse } from "@nightswatch/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApplicationRow } from "../../src/components/ApplicationRow";
import { GlassSegments } from "../../src/components/GlassSegments";
import { TabHeader } from "../../src/components/TabHeader";
import { InfoCard, ListItemFrame, LoadingCard, PillButton } from "../../src/components/primitives";
import { useMissionControl, usePullToRefresh } from "../../src/state/queries";
import { useTheme } from "../../src/theme/ThemeProvider";

type Segment = "needs_input" | "working" | "submitted";

const SEGMENTS: Record<
  Segment,
  {
    label: string;
    select: (data: MissionControlResponse) => ApplicationSummary[];
    emptyTitle: string;
    emptyBody: string;
  }
> = {
  needs_input: {
    label: "Needs Action",
    select: (data) => data.needsInput,
    emptyTitle: "Nothing needs you",
    emptyBody: "Prepared applications waiting on your review appear here.",
  },
  working: {
    label: "Working",
    select: (data) => data.working,
    emptyTitle: "Nothing in progress",
    emptyBody: "Press Prepare on a finding in Discover to start one.",
  },
  submitted: {
    label: "Submitted",
    select: (data) => data.submitted,
    emptyTitle: "No submitted applications yet",
    emptyBody: "Applications move here once they are submitted.",
  },
};

export default function ApplicationsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const query = useMissionControl();
  const { refreshing, onRefresh } = usePullToRefresh(query.refetch);
  const [segment, setSegment] = useState<Segment>("needs_input");

  const data = query.data;
  const active = SEGMENTS[segment];
  const applications = data ? active.select(data) : [];
  const total = data ? data.needsInput.length + data.working.length + data.submitted.length : 0;

  return (
    <SafeAreaView
      testID="applications-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <FlatList
        data={applications}
        keyExtractor={(app) => app.id}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <TabHeader title="Applications" subtitle={data ? `${total} tracked` : undefined} />
            <GlassSegments
              segments={(Object.keys(SEGMENTS) as Segment[]).map((value) => ({
                value,
                label: data
                  ? `${SEGMENTS[value].label} ${SEGMENTS[value].select(data).length}`
                  : SEGMENTS[value].label,
                testID: `applications-segment-${value}`,
              }))}
              selected={segment}
              onSelect={setSegment}
            />
          </View>
        }
        ListEmptyComponent={
          data ? (
            <InfoCard title={active.emptyTitle} body={active.emptyBody} />
          ) : query.error ? (
            <InfoCard
              title="Couldn't load applications"
              body={query.error.message}
              action={<PillButton label="Retry" onPress={() => void query.refetch()} />}
            />
          ) : (
            <LoadingCard />
          )
        }
        renderItem={({ item, index }) => (
          <ListItemFrame first={index === 0} last={index === applications.length - 1}>
            <ApplicationRow
              app={item}
              detailed
              separated={index > 0}
              testID={`application-row-${item.id}`}
              onPress={() => router.push(`/apps/${item.id}`)}
            />
          </ListItemFrame>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
  },
  header: {
    gap: 16,
    marginBottom: 14,
  },
});
