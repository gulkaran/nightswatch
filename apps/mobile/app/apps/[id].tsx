import { type ApplicationDetail, SOURCE_REGISTRY, formatLocationPill } from "@nightswatch/shared";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CompanyAvatar } from "../../src/components/CompanyAvatar";
import { GlassActionBar } from "../../src/components/GlassActionBar";
import { GlassSegments } from "../../src/components/GlassSegments";
import { StatusBadge } from "../../src/components/StatusBadge";
import { AnswersSection, answerMutationKey } from "../../src/components/application/AnswersSection";
import { PostingSection } from "../../src/components/application/PostingSection";
import { ResumeSection } from "../../src/components/application/ResumeSection";
import { InfoCard, LoadingCard, PillButton } from "../../src/components/primitives";
import {
  type DetailAction,
  describeApplicationStatus,
  describeSubmitOutcome,
  resolveDetailAction,
} from "../../src/lib/view-models";
import {
  isNotFound,
  useApplication,
  useMissionControl,
  usePreparePosting,
  usePullToRefresh,
  useSubmitApplication,
} from "../../src/state/queries";
import { useResumeChat } from "../../src/state/use-resume-chat";
import { useTheme } from "../../src/theme/ThemeProvider";

type Section = "posting" | "resume" | "answers";

const SECTIONS = [
  { value: "posting", label: "Posting", testID: "app-section-posting" },
  { value: "resume", label: "Resume", testID: "app-section-resume" },
  { value: "answers", label: "Answers", testID: "app-section-answers" },
] as const;

function openPosting(url: string): void {
  WebBrowser.openBrowserAsync(url).catch((error: unknown) => {
    Alert.alert(
      "Couldn't open the posting",
      error instanceof Error ? error.message : "The link isn't valid.",
    );
  });
}

export default function ApplicationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ApplicationDetailView key={id} id={id} />;
}

function ApplicationDetailView({ id }: { id: string }) {
  const { colors } = useTheme();
  const router = useRouter();
  const query = useApplication(id);
  const { refreshing, onRefresh } = usePullToRefresh(query.refetch);
  const [section, setSection] = useState<Section>("posting");
  const detail = query.data;

  return (
    <View
      testID="application-detail-screen"
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <Stack.Screen
        options={{
          headerRight: detail
            ? () => (
                <View style={styles.headerActions}>
                  {detail.readOnly ? null : (
                    <Pressable
                      testID="app-open-in-app-browser"
                      accessibilityRole="button"
                      accessibilityLabel="Try in-app browser"
                      onPress={() => {
                        // Blurring commits the focused answer before the browser covers it.
                        Keyboard.dismiss();
                        router.push({
                          pathname: "/apps/browser",
                          params: { id: detail.application.id },
                        });
                      }}
                      style={styles.headerButton}
                    >
                      <SymbolView name="globe" size={21} tintColor={colors.foreground} />
                    </Pressable>
                  )}
                  <Pressable
                    testID="app-open-posting"
                    accessibilityRole="link"
                    accessibilityLabel="Open original posting"
                    onPress={() => openPosting(detail.jobPosting.url)}
                    style={styles.headerButton}
                  >
                    <SymbolView name="safari" size={21} tintColor={colors.foreground} />
                  </Pressable>
                </View>
              )
            : undefined,
        }}
      />
      {detail ? (
        <LoadedDetail
          detail={detail}
          section={section}
          onSelectSection={setSection}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
            />
          }
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          {isNotFound(query.error) ? (
            <InfoCard
              title="This posting is no longer available"
              body="The job board closed it, and Nightswatch cleared it out after the retention period."
            />
          ) : query.error ? (
            <InfoCard
              title="Couldn't load this application"
              body={query.error.message}
              action={<PillButton label="Retry" onPress={() => void query.refetch()} />}
            />
          ) : (
            <LoadingCard />
          )}
        </ScrollView>
      )}
    </View>
  );
}

function LoadedDetail({
  detail,
  section,
  onSelectSection,
  refreshControl,
}: {
  detail: ApplicationDetail;
  section: Section;
  onSelectSection: (section: Section) => void;
  refreshControl: React.ReactElement<React.ComponentProps<typeof RefreshControl>>;
}) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const missionControl = useMissionControl();
  const prepare = usePreparePosting();
  const submit = useSubmitApplication();
  const chat = useResumeChat(detail.application.id);
  const unsavedFields = useRef(new Set<string>());
  const savingAnswers =
    useIsMutating({ mutationKey: answerMutationKey(detail.application.id) }) > 0;

  const { application, jobPosting } = detail;
  const action = resolveDetailAction(detail);
  const findingMatch =
    missionControl.data?.findings.find((finding) => finding.postingId === jobPosting.id)?.match ??
    null;

  const handleUnsavedChange = useCallback((fieldKey: string, unsaved: boolean) => {
    if (unsaved) {
      unsavedFields.current.add(fieldKey);
    } else {
      unsavedFields.current.delete(fieldKey);
    }
  }, []);

  const startPrepare = () => prepare.mutate(jobPosting.id);

  const answersAreSaved = () => {
    const saving = queryClient.isMutating({ mutationKey: answerMutationKey(application.id) }) > 0;
    if (!saving && unsavedFields.current.size === 0) {
      return true;
    }
    Alert.alert(
      "Your answers aren't saved yet",
      "Wait for the save to finish or fix the marked answer, then submit again.",
    );
    return false;
  };

  const handleSubmit = () => {
    // Blurring commits the focused answer, so its save starts before the confirmation.
    Keyboard.dismiss();
    submit.confirmAndSubmit(application, answersAreSaved);
  };

  return (
    <>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        refreshControl={refreshControl}
      >
        <SummaryHeader detail={detail} />
        <GlassSegments segments={SECTIONS} selected={section} onSelect={onSelectSection} />
        {section === "posting" ? (
          <PostingSection detail={detail} findingMatch={findingMatch} />
        ) : section === "resume" ? (
          <ResumeSection
            detail={detail}
            chat={chat}
            preparing={prepare.isPending || action.kind === "progress"}
            onPrepare={action.kind === "prepare" && !prepare.isPending ? startPrepare : null}
          />
        ) : (
          <AnswersSection detail={detail} onUnsavedChange={handleUnsavedChange} />
        )}
      </ScrollView>
      <ActionBar
        detail={detail}
        action={action}
        section={section}
        bottom={Math.max(insets.bottom, 16)}
        preparing={prepare.isPending}
        submitting={submit.isPending}
        savingAnswers={savingAnswers}
        onPrepare={startPrepare}
        onSubmit={handleSubmit}
        onShowAnswers={() => onSelectSection("answers")}
      />
    </>
  );
}

function SummaryHeader({ detail }: { detail: ApplicationDetail }) {
  const { colors, typography } = useTheme();
  const { application, jobPosting } = detail;
  const facts = [
    SOURCE_REGISTRY[application.source].label,
    formatLocationPill(jobPosting.location, jobPosting.remotePolicy),
    jobPosting.salaryRange?.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={styles.summary}>
      <View style={styles.summaryTop}>
        <CompanyAvatar
          size={48}
          company={application.company}
          companyLogoUrl={application.companyLogoUrl}
          postingUrl={jobPosting.url}
        />
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={[typography.title, { color: colors.foreground }]}>
            {application.title}
          </Text>
          <Text style={[typography.body, { color: colors.mutedForeground }]}>
            {application.company}
          </Text>
        </View>
      </View>
      <Text style={[typography.subheadline, styles.tabular, { color: colors.mutedForeground }]}>
        {facts}
      </Text>
      <View style={styles.badges}>
        <StatusBadge {...describeApplicationStatus(application)} />
        {jobPosting.closure ? <StatusBadge label="Posting closed" tone="error" /> : null}
        {jobPosting.dismissedAt ? <StatusBadge label="Dismissed" tone="muted" /> : null}
      </View>
    </View>
  );
}

function describeAction(detail: ApplicationDetail, action: DetailAction): string {
  switch (action.kind) {
    case "none":
      return "Last submission";
    case "prepare":
      return action.retry
        ? (detail.prepare?.error ?? "The last Prepare failed")
        : "Tailor your resume and draft answers";
    case "progress":
      return action.label;
    case "submit":
      return "Ready when you are";
    case "answer_fields":
      return "Required answers are missing";
    case "open_posting":
      return "Finish on desktop";
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

function ActionBar({
  detail,
  action,
  section,
  bottom,
  preparing,
  submitting,
  savingAnswers,
  onPrepare,
  onSubmit,
  onShowAnswers,
}: {
  detail: ApplicationDetail;
  action: DetailAction;
  section: Section;
  bottom: number;
  preparing: boolean;
  submitting: boolean;
  savingAnswers: boolean;
  onPrepare: () => void;
  onSubmit: () => void;
  onShowAnswers: () => void;
}) {
  const { colors } = useTheme();
  const outcome =
    detail.submitRun?.status === "finished"
      ? describeSubmitOutcome(detail.submitRun.outcome)
      : null;
  if (action.kind === "none" && !outcome) {
    return null;
  }
  if (action.kind === "answer_fields" && section === "answers" && !outcome) {
    return null;
  }
  return (
    <GlassActionBar bottom={bottom} testID="app-action-bar">
      {action.kind === "progress" ? (
        <ActivityIndicator size="small" color={colors.mutedForeground} />
      ) : null}
      <View style={styles.flex}>
        <Text numberOfLines={2} style={[styles.actionText, { color: colors.foreground }]}>
          {describeAction(detail, action)}
        </Text>
      </View>
      {outcome ? <StatusBadge {...outcome} testID="app-submit-outcome" /> : null}
      {action.kind === "prepare" ? (
        <PillButton
          testID="app-action-prepare"
          variant="primary"
          size="large"
          label={action.retry ? "Prepare again" : "Prepare"}
          busy={preparing}
          onPress={onPrepare}
        />
      ) : action.kind === "submit" ? (
        <PillButton
          testID="app-action-submit"
          variant="primary"
          size="large"
          label="Submit Application"
          busy={submitting || savingAnswers}
          onPress={onSubmit}
        />
      ) : action.kind === "answer_fields" ? (
        <PillButton
          testID="app-action-answers"
          size="large"
          label="Review answers"
          onPress={onShowAnswers}
        />
      ) : action.kind === "open_posting" ? (
        <PillButton
          testID="app-action-open-posting"
          size="large"
          label="Open posting"
          onPress={() => openPosting(detail.jobPosting.url)}
        />
      ) : null}
    </GlassActionBar>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  headerActions: {
    flexDirection: "row",
  },
  headerButton: {
    width: 40,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
    gap: 18,
  },
  summary: {
    gap: 10,
  },
  summaryTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  tabular: {
    fontVariant: ["tabular-nums"],
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  actionText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "500",
  },
});
