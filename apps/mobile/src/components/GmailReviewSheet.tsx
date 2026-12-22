import {
  type GmailCategory,
  type GmailFeed,
  type GmailMessage,
  type GmailReview,
  formatRelativeTime,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { mobileQueryKeys } from "../lib/query-keys";
import {
  describeGmailCategory,
  rankApplicationsForMessage,
  senderDisplayName,
} from "../lib/view-models";
import { useSession } from "../state/SessionProvider";
import { useApiClient } from "../state/queries";
import { useTheme } from "../theme/ThemeProvider";
import { CompanyAvatar } from "./CompanyAvatar";
import { GlassSegments } from "./GlassSegments";
import { SheetHeader } from "./SheetHeader";
import { InfoCard, InlineNotice, ListItemFrame, PillButton, SectionTitle } from "./primitives";

const CATEGORIES = ["confirmation", "assessment", "interview", "offer", "rejection"] as const;

export function GmailReviewSheet({
  visible,
  message,
  applications,
  onClose,
}: {
  visible: boolean;
  /** Stays set while the sheet slides away. */
  message: GmailMessage | null;
  applications: GmailFeed["applications"];
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {message ? (
        <ReviewForm
          key={message.id}
          message={message}
          applications={applications}
          onClose={onClose}
        />
      ) : null}
    </Modal>
  );
}

function ReviewForm({
  message,
  applications,
  onClose,
}: {
  message: GmailMessage;
  applications: GmailFeed["applications"];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const { colors, radii, typography } = useTheme();
  const [applicationId, setApplicationId] = useState(message.applicationId);
  const [category, setCategory] = useState<GmailCategory>(message.category);
  const [search, setSearch] = useState("");

  const review = useMutation({
    mutationFn: (input: GmailReview) => requireClient().reviewGmailMessage(message.id, input),
    onSuccess: (feed) => {
      queryClient.setQueryData(mobileQueryKeys.gmail, feed);
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.applicationsRoot });
      onClose();
    },
    onError: (error) => reportApiError(error),
  });

  const ranked = useMemo(
    () => rankApplicationsForMessage(message, applications, search),
    [message, applications, search],
  );
  const canLink = applicationId !== null && category !== "unknown";

  return (
    <View
      testID="gmail-review-sheet"
      style={[styles.sheet, { backgroundColor: colors.background }]}
    >
      <FlatList
        data={ranked}
        keyExtractor={(app) => app.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <SheetHeader title="Review email" onClose={onClose} />
            <View style={styles.message}>
              <Text style={[typography.headline, { color: colors.foreground }]}>
                {message.subject || "(No subject)"}
              </Text>
              <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
                {senderDisplayName(message.sender)} · {formatRelativeTime(message.receivedAt)}
              </Text>
              {message.snippet ? (
                <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
                  {message.snippet}
                </Text>
              ) : null}
            </View>
            <SectionTitle>Category</SectionTitle>
            <GlassSegments<GmailCategory>
              segments={CATEGORIES.map((value) => ({
                value,
                label: describeGmailCategory(value).label,
                testID: `gmail-review-category-${value}`,
              }))}
              selected={category}
              onSelect={setCategory}
            />
            <SectionTitle>Submitted application</SectionTitle>
            {applications.length > 0 ? (
              <TextInput
                testID="gmail-review-search"
                accessibilityLabel="Search submitted applications"
                autoCorrect={false}
                clearButtonMode="while-editing"
                placeholder="Company or title"
                placeholderTextColor={colors.secondaryLabel}
                value={search}
                onChangeText={setSearch}
                style={[
                  styles.search,
                  {
                    color: colors.foreground,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                    borderRadius: radii.md,
                  },
                ]}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <InfoCard
            title={applications.length > 0 ? "No matching applications" : "Nothing to link yet"}
            body={
              applications.length > 0
                ? "Try a different search."
                : "Emails link to applications you have submitted."
            }
          />
        }
        renderItem={({ item, index }) => {
          const selected = item.id === applicationId;
          return (
            <ListItemFrame first={index === 0} last={index === ranked.length - 1}>
              <Pressable
                testID={`gmail-review-application-${item.id}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${item.title} at ${item.company}`}
                onPress={() => setApplicationId(item.id)}
                style={({ pressed }) => [
                  styles.application,
                  index > 0
                    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
                    : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <CompanyAvatar
                  size={30}
                  company={item.company}
                  companyLogoUrl={item.companyLogoUrl}
                  postingUrl={item.postingUrl}
                />
                <View style={styles.flex}>
                  <Text numberOfLines={1} style={[typography.body, { color: colors.foreground }]}>
                    {item.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[typography.subheadline, { color: colors.mutedForeground }]}
                  >
                    {item.company}
                  </Text>
                </View>
                {selected ? (
                  <SymbolView
                    name="checkmark"
                    size={15}
                    weight="semibold"
                    tintColor={colors.primary}
                  />
                ) : null}
              </Pressable>
            </ListItemFrame>
          );
        }}
      />
      <View
        style={[
          styles.footer,
          { borderTopColor: colors.border, backgroundColor: colors.background },
        ]}
      >
        {review.error ? <InlineNotice tone="error" text={review.error.message} /> : null}
        <View style={styles.actions}>
          <PillButton
            testID="gmail-review-dismiss"
            size="large"
            label="Dismiss email"
            disabled={review.isPending}
            onPress={() => review.mutate({ action: "dismiss" })}
          />
          <PillButton
            testID="gmail-review-link"
            variant="primary"
            size="large"
            label="Link"
            busy={review.isPending}
            disabled={!canLink}
            onPress={() => review.mutate({ action: "link", applicationId, category })}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  content: {
    padding: 18,
    paddingBottom: 32,
  },
  header: {
    gap: 14,
    marginBottom: 12,
  },
  message: {
    gap: 4,
  },
  search: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
  },
  application: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pressed: {
    opacity: 0.6,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 34,
    gap: 10,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
});
