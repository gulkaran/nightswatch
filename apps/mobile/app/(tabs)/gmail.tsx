import { type GmailFeed, type GmailMessage, formatRelativeTime } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CompanyAvatar } from "../../src/components/CompanyAvatar";
import { GlassIconButton } from "../../src/components/GlassIconButton";
import { GlassSegments } from "../../src/components/GlassSegments";
import { GmailReviewSheet } from "../../src/components/GmailReviewSheet";
import { StatusBadge } from "../../src/components/StatusBadge";
import { TabHeader } from "../../src/components/TabHeader";
import {
  Card,
  InfoCard,
  InlineNotice,
  LoadingCard,
  PillButton,
} from "../../src/components/primitives";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import {
  type GmailFilter,
  describeGmailCategory,
  filterGmailMessages,
  needsGmailReview,
  senderDisplayName,
} from "../../src/lib/view-models";
import { useSession } from "../../src/state/SessionProvider";
import { useApiClient, useGmailFeed, usePullToRefresh, useSettings } from "../../src/state/queries";
import { useTheme } from "../../src/theme/ThemeProvider";

const NO_MESSAGES: GmailMessage[] = [];

export default function GmailScreen() {
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const { colors } = useTheme();
  const settings = useSettings();
  const connection = settings.data?.settings.connections.gmail;
  const enabled = connection?.enabled ?? false;
  const feed = useGmailFeed(enabled);
  const { refreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([settings.refetch(), enabled ? feed.refetch() : null]),
  );
  const [filter, setFilter] = useState<GmailFilter>("all");
  const [reviewing, setReviewing] = useState<GmailMessage | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  const sync = useMutation({
    mutationFn: () => requireClient().syncGmail(),
    onSuccess: (next) => queryClient.setQueryData(mobileQueryKeys.gmail, next),
    onError: (error) => reportApiError(error),
    onSettled: () => queryClient.invalidateQueries({ queryKey: mobileQueryKeys.settings }),
  });

  const messages = feed.data?.messages ?? NO_MESSAGES;
  const visible = useMemo(() => filterGmailMessages(messages, filter), [messages, filter]);
  const reviewCount = useMemo(() => messages.filter(needsGmailReview).length, [messages]);
  const applications = useMemo(
    () => new Map(feed.data?.applications.map((app) => [app.id, app])),
    [feed.data?.applications],
  );

  const loadError = settings.data ? feed.error : settings.error;
  const syncError = sync.error?.message ?? connection?.error;

  return (
    <SafeAreaView
      testID="gmail-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <FlatList
        data={enabled ? visible : NO_MESSAGES}
        keyExtractor={(message) => message.id}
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
            <TabHeader
              title="Gmail"
              subtitle={
                enabled && connection?.lastSyncAt
                  ? `Synced ${formatSyncAge(connection.lastSyncAt)}`
                  : undefined
              }
              rightSlot={
                enabled ? (
                  <GlassIconButton
                    testID="gmail-sync-button"
                    icon="arrow.clockwise"
                    label="Sync Gmail"
                    busy={sync.isPending}
                    onPress={() => sync.mutate()}
                  />
                ) : undefined
              }
            />
            {enabled && syncError ? <InlineNotice tone="error" text={syncError} /> : null}
            {enabled ? (
              <GlassSegments<GmailFilter>
                segments={[
                  { value: "all", label: "All", testID: "gmail-filter-all" },
                  {
                    value: "review",
                    label: reviewCount > 0 ? `Needs Review ${reviewCount}` : "Needs Review",
                    testID: "gmail-filter-review",
                  },
                  {
                    value: "highlights",
                    label: "Interviews & Offers",
                    testID: "gmail-filter-highlights",
                  },
                ]}
                selected={filter}
                onSelect={setFilter}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          settings.data && !enabled ? (
            <InfoCard
              title="Gmail isn't connected"
              body="Connect Gmail in Nightswatch on your Mac, under Connections, to track confirmations, interviews, and offers here."
            />
          ) : loadError && !feed.data ? (
            <InfoCard
              title="Couldn't load Gmail"
              body={loadError.message}
              action={<PillButton label="Retry" onPress={onRefresh} />}
            />
          ) : !feed.data ? (
            <LoadingCard />
          ) : (
            <InfoCard
              title={
                filter === "review"
                  ? "Nothing to review"
                  : filter === "highlights"
                    ? "No interviews or offers yet"
                    : "No job emails yet"
              }
            />
          )
        }
        renderItem={({ item }) => (
          <MessageCard
            message={item}
            application={item.applicationId ? applications.get(item.applicationId) : undefined}
            onReview={(message) => {
              setReviewing(message);
              setReviewOpen(true);
            }}
          />
        )}
      />
      <GmailReviewSheet
        visible={reviewOpen}
        message={reviewing}
        applications={feed.data?.applications ?? []}
        onClose={() => setReviewOpen(false)}
      />
    </SafeAreaView>
  );
}

function formatSyncAge(timestamp: string): string {
  const age = formatRelativeTime(timestamp);
  return /^\d+[mhdw]$/.test(age) ? `${age} ago` : age === "now" ? "just now" : age;
}

function MessageCard({
  message,
  application,
  onReview,
}: {
  message: GmailMessage;
  application: GmailFeed["applications"][number] | undefined;
  onReview: (message: GmailMessage) => void;
}) {
  const router = useRouter();
  const { colors, radii, typography } = useTheme();
  const review = needsGmailReview(message);
  return (
    <Card style={styles.message}>
      <View style={styles.row}>
        <StatusBadge {...describeGmailCategory(message.category)} />
        <Text
          numberOfLines={1}
          style={[typography.caption, styles.flex, { color: colors.mutedForeground }]}
        >
          {senderDisplayName(message.sender)}
        </Text>
        <Text style={[typography.caption, styles.tabular, { color: colors.secondaryLabel }]}>
          {formatRelativeTime(message.receivedAt)}
        </Text>
      </View>
      <Text numberOfLines={2} style={[typography.headline, { color: colors.foreground }]}>
        {message.subject || "(No subject)"}
      </Text>
      {message.snippet ? (
        <Text numberOfLines={2} style={[typography.subheadline, { color: colors.mutedForeground }]}>
          {message.snippet}
        </Text>
      ) : null}
      {application || review ? (
        <View style={styles.footer}>
          {application ? (
            <Pressable
              testID={`gmail-application-${message.id}`}
              accessibilityRole="link"
              accessibilityLabel={`Open ${application.title} at ${application.company}`}
              hitSlop={6}
              onPress={() => router.push(`/apps/${application.id}`)}
              style={({ pressed }) => [
                styles.application,
                {
                  backgroundColor: colors.muted,
                  borderRadius: radii.pill,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <CompanyAvatar
                size={20}
                company={application.company}
                companyLogoUrl={application.companyLogoUrl}
                postingUrl={application.postingUrl}
              />
              <Text
                numberOfLines={1}
                style={[typography.caption, styles.shrink, { color: colors.foreground }]}
              >
                {application.company} · {application.title}
              </Text>
            </Pressable>
          ) : null}
          {review ? (
            <View style={styles.review}>
              <PillButton
                testID={`gmail-review-${message.id}`}
                variant="primary"
                label="Review"
                accessibilityLabel={`Review ${message.subject || "email"}`}
                onPress={() => onReview(message)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  shrink: {
    flexShrink: 1,
  },
  tabular: {
    fontVariant: ["tabular-nums"],
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
    gap: 10,
  },
  header: {
    gap: 14,
    marginBottom: 4,
  },
  message: {
    padding: 14,
    gap: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
  },
  application: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingLeft: 5,
    paddingRight: 11,
    paddingVertical: 4,
  },
  review: {
    marginLeft: "auto",
  },
});
