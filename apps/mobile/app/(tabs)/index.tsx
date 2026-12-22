import type { Finding, MissionControlResponse, ScanNowResponse } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { Alert, FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApplicationRow } from "../../src/components/ApplicationRow";
import { CollapsibleSection } from "../../src/components/CollapsibleSection";
import { FindingRow } from "../../src/components/FindingRow";
import { ABOVE_TAB_BAR, GlassActionBar } from "../../src/components/GlassActionBar";
import { GlassIconButton } from "../../src/components/GlassIconButton";
import { GlassPillButton } from "../../src/components/GlassSurface";
import { PasteJobUrlSheet } from "../../src/components/PasteJobUrlSheet";
import { SseStatusPill, TabHeader } from "../../src/components/TabHeader";
import {
  Card,
  InfoCard,
  InlineNotice,
  ListItemFrame,
  LoadingCard,
  PillButton,
  SectionTitle,
} from "../../src/components/primitives";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import {
  type FindingsSortBy,
  type SortDirection,
  canSubmitFromMobile,
  filterAndSortFindings,
} from "../../src/lib/view-models";
import { useSession } from "../../src/state/SessionProvider";
import {
  useApiClient,
  useMissionControl,
  usePullToRefresh,
  useSubmitApplication,
} from "../../src/state/queries";
import { useDismissFinding } from "../../src/state/use-dismiss-finding";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function DiscoverScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { sseState, reportApiError } = useSession();
  const { colors, radii } = useTheme();
  const query = useMissionControl();
  const { refreshing, onRefresh } = usePullToRefresh(query.refetch);
  const { hidden, dismiss, undoable, undo, undoing } = useDismissFinding();

  const [pasting, setPasting] = useState(false);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<FindingsSortBy>("newest");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const deferredSearch = useDeferredValue(search);

  const scan = useMutation({
    mutationFn: () => requireClient().scanNow(),
    onError: (error) => reportApiError(error),
    onSettled: () => queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl }),
  });

  const { mutate: openFinding, ...opening } = useMutation({
    mutationFn: (finding: Finding) => requireClient().openFinding(finding.postingId),
    onSuccess: ({ applicationId, detail }) => {
      queryClient.setQueryData(mobileQueryKeys.application(applicationId), detail);
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
      router.push(`/apps/${applicationId}`);
    },
    onError: (error) => {
      reportApiError(error);
      Alert.alert("Couldn't open this posting", error.message);
    },
  });
  const openingId = opening.isPending ? opening.variables.postingId : null;

  const handleOpen = useCallback(
    (finding: Finding) => {
      if (finding.applicationId) {
        router.push(`/apps/${finding.applicationId}`);
      } else if (openingId === null) {
        openFinding(finding);
      }
    },
    [openFinding, openingId, router],
  );

  const data = query.data;
  const openFindings = useMemo(
    () => (data?.findings ?? []).filter((finding) => !hidden.has(finding.postingId)),
    [data?.findings, hidden],
  );
  const findings = useMemo(
    () => filterAndSortFindings(openFindings, { query: deferredSearch, sortBy, direction }),
    [openFindings, deferredSearch, sortBy, direction],
  );

  const selectSort = (next: FindingsSortBy) => {
    setSortBy(next);
    setDirection("desc");
  };

  return (
    <SafeAreaView
      testID="discover-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <FlatList
        data={findings}
        keyExtractor={(finding) => finding.postingId}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <TabHeader
              title="Discover"
              subtitle={data ? `${openFindings.length} open` : undefined}
              statusSlot={<SseStatusPill state={sseState} />}
              rightSlot={
                <>
                  <GlassIconButton
                    testID="discover-paste-url-button"
                    icon="plus"
                    label="Paste job URL"
                    onPress={() => setPasting(true)}
                  />
                  <GlassIconButton
                    testID="discover-scan-button"
                    icon="arrow.clockwise"
                    label="Scan now"
                    busy={scan.isPending}
                    onPress={() => scan.mutate()}
                  />
                </>
              }
            />
            {scan.data ? (
              <InlineNotice
                tone={scan.data.boardErrors.length > 0 ? "warning" : "success"}
                text={describeScan(scan.data)}
              />
            ) : null}
            {scan.error ? <InlineNotice tone="error" text={scan.error.message} /> : null}
            {data ? <MissionControlSections data={data} /> : null}
            <View style={styles.findingsHeading}>
              <SectionTitle>Recent Findings</SectionTitle>
              <View
                style={[
                  styles.search,
                  {
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <SymbolView name="magnifyingglass" size={15} tintColor={colors.secondaryLabel} />
                <TextInput
                  testID="discover-search-input"
                  accessibilityLabel="Search findings"
                  autoCapitalize="none"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                  returnKeyType="search"
                  placeholder="Title, company, location, or skill"
                  placeholderTextColor={colors.secondaryLabel}
                  value={search}
                  onChangeText={setSearch}
                  style={[styles.searchInput, { color: colors.foreground }]}
                />
              </View>
              <View style={styles.sortRow}>
                <GlassPillButton
                  testID="discover-sort-newest"
                  label="Newest"
                  selected={sortBy === "newest"}
                  onPress={() => selectSort("newest")}
                />
                <GlassPillButton
                  testID="discover-sort-score"
                  label="Best Match"
                  selected={sortBy === "score"}
                  onPress={() => selectSort("score")}
                />
                <GlassIconButton
                  testID="discover-sort-direction"
                  icon={direction === "desc" ? "arrow.down" : "arrow.up"}
                  label={direction === "desc" ? "Sorted descending" : "Sorted ascending"}
                  onPress={() => setDirection(direction === "desc" ? "asc" : "desc")}
                />
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          !data && query.error ? (
            <InfoCard
              title="Couldn't load Discover"
              body={query.error.message}
              action={<PillButton label="Retry" onPress={() => void query.refetch()} />}
            />
          ) : !data ? (
            <LoadingCard />
          ) : openFindings.length > 0 ? (
            <InfoCard title="No matching findings" body="Try a different search." />
          ) : (
            <InfoCard
              title="No open findings"
              body="Scan now, or paste a job URL to add one yourself."
            />
          )
        }
        renderItem={({ item, index }) => (
          <ListItemFrame first={index === 0} last={index === findings.length - 1}>
            <FindingRow
              finding={item}
              separated={index > 0}
              opening={openingId === item.postingId}
              onOpen={handleOpen}
              onDismiss={dismiss}
            />
          </ListItemFrame>
        )}
      />

      {undoable ? (
        <GlassActionBar
          key={undoable.finding.postingId}
          testID="undo-dismiss-toast"
          bottom={ABOVE_TAB_BAR}
        >
          <Text numberOfLines={1} style={[styles.toastText, { color: colors.foreground }]}>
            Dismissed {undoable.finding.title}
          </Text>
          <PillButton size="large" label="Undo" busy={undoing} onPress={undo} />
        </GlassActionBar>
      ) : null}

      <PasteJobUrlSheet visible={pasting} onClose={() => setPasting(false)} />
    </SafeAreaView>
  );
}

function describeScan(result: ScanNowResponse): string {
  const matches = `${result.passedCount} new ${result.passedCount === 1 ? "match" : "matches"}`;
  const boards = `${result.boardsPolled} ${result.boardsPolled === 1 ? "board" : "boards"} scanned`;
  const failed = result.boardErrors.length > 0 ? ` · ${result.boardErrors.length} failed` : "";
  return `${matches} · ${boards}${failed}`;
}

function MissionControlSections({ data }: { data: MissionControlResponse }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const { colors, typography } = useTheme();
  const { confirmAndSubmit, isPending: submitting } = useSubmitApplication();

  const resume = useMutation({
    mutationFn: () => requireClient().updateDaemonState("running"),
    onSuccess: (next) => {
      queryClient.setQueryData(mobileQueryKeys.missionControl, next);
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.settings });
    },
    onError: (error) => {
      reportApiError(error);
      Alert.alert("Couldn't resume", error.message);
    },
  });

  const { matched, needsInput, submitted } = data.sinceLastVisited;
  const stats = [
    { label: "Matched", value: matched },
    { label: "Needs Action", value: needsInput },
    { label: "Submitted", value: submitted },
  ];

  return (
    <>
      {data.daemonState === "paused" ? (
        <Card style={styles.paused}>
          <SymbolView name="pause.circle.fill" size={18} tintColor={colors.warning} />
          <Text style={[typography.subheadline, styles.flex, { color: colors.foreground }]}>
            Background work is paused
          </Text>
          <PillButton
            testID="discover-resume-daemon"
            label="Resume"
            busy={resume.isPending}
            onPress={() => resume.mutate()}
          />
        </Card>
      ) : null}

      <View style={styles.section}>
        <SectionTitle>Since You Last Visited</SectionTitle>
        <Card style={styles.stats}>
          {stats.map((stat, index) => (
            <View
              key={stat.label}
              accessible
              style={[
                styles.stat,
                index > 0
                  ? { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }
                  : null,
              ]}
            >
              <Text style={[styles.statValue, { color: colors.foreground }]}>{stat.value}</Text>
              <Text
                numberOfLines={1}
                style={[typography.caption, { color: colors.mutedForeground }]}
              >
                {stat.label}
              </Text>
            </View>
          ))}
        </Card>
      </View>

      {data.needsInput.length > 0 ? (
        <CollapsibleSection
          title="Needs Your Action"
          count={data.needsInput.length}
          testID="discover-needs-action-toggle"
        >
          <Card>
            {data.needsInput.map((app, index) => (
              <ApplicationRow
                key={app.id}
                app={app}
                separated={index > 0}
                testID={`needs-input-row-${app.id}`}
                onPress={() => router.push(`/apps/${app.id}`)}
                action={
                  canSubmitFromMobile(app) ? (
                    <PillButton
                      testID={`needs-input-submit-${app.id}`}
                      variant="primary"
                      label="Submit"
                      accessibilityLabel={`Submit ${app.title} at ${app.company}`}
                      disabled={submitting}
                      onPress={() => confirmAndSubmit(app)}
                    />
                  ) : undefined
                }
              />
            ))}
          </Card>
        </CollapsibleSection>
      ) : null}

      {data.working.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>Working</SectionTitle>
          <Card>
            {data.working.map((app, index) => (
              <ApplicationRow
                key={app.id}
                app={app}
                separated={index > 0}
                testID={`working-row-${app.id}`}
                onPress={() => router.push(`/apps/${app.id}`)}
              />
            ))}
          </Card>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
  },
  header: {
    gap: 18,
    marginBottom: 12,
  },
  section: {
    gap: 8,
  },
  paused: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  stats: {
    flexDirection: "row",
    paddingVertical: 12,
  },
  stat: {
    flex: 1,
    paddingHorizontal: 14,
    gap: 2,
  },
  statValue: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
  },
  findingsHeading: {
    gap: 10,
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 11,
    fontSize: 15,
  },
  sortRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  toastText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
});
