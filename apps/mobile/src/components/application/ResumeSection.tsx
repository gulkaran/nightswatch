import {
  type ApplicationDetail,
  RESUME_CHAT_INSTRUCTION_MAX_CHARS,
  type ResumeChatTurn,
  type ResumeDiffHunk,
  type TailoredResume,
} from "@nightswatch/shared";
import { useMutation } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { openResumePdf } from "../../lib/open-resume-pdf";
import { useApiClient, useSettings } from "../../state/queries";
import type { ResumeChat } from "../../state/use-resume-chat";
import { useTheme } from "../../theme/ThemeProvider";
import { GlassPillButton } from "../GlassSurface";
import { MatchScoreBadge } from "../MatchScoreBadge";
import { StatusBadge } from "../StatusBadge";
import { Card, InfoCard, InlineNotice, PillButton, SectionTitle } from "../primitives";

export function ResumeSection({
  detail,
  chat,
  onPrepare,
  preparing,
}: {
  detail: ApplicationDetail;
  chat: ResumeChat;
  /** Null when Prepare can't start now. */
  onPrepare: (() => void) | null;
  preparing: boolean;
}) {
  const { tailoredResume, resumeScore, readOnly, application, prepare } = detail;

  if (!tailoredResume) {
    return (
      <InfoCard
        title={preparing ? "Tailoring your resume" : "No tailored resume yet"}
        body={
          preparing
            ? "It appears here when Prepare finishes."
            : "Prepare tailors your base resume to this posting."
        }
        action={
          onPrepare ? (
            <PillButton
              testID="app-resume-prepare"
              variant="primary"
              size="large"
              label="Prepare Application"
              onPress={onPrepare}
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <View style={styles.section}>
      {resumeScore ? <ScoreDelta before={resumeScore.before} after={resumeScore.after} /> : null}
      {tailoredResume.pdfPath ? (
        <ViewPdfButton applicationId={application.id} resume={tailoredResume} />
      ) : null}
      {readOnly ? null : (
        <Composer
          turns={detail.resumeChatTurns}
          chat={chat}
          resume={tailoredResume}
          tailoring={prepare?.status === "running"}
        />
      )}
      <SectionTitle>{`Changes vs base · ${tailoredResume.diffHunks.length}`}</SectionTitle>
      {tailoredResume.diffHunks.length > 0 ? (
        <Card>
          {tailoredResume.diffHunks.map((hunk, index) => (
            <DiffHunk key={hunk.id} hunk={hunk} separated={index > 0} />
          ))}
        </Card>
      ) : (
        <InfoCard title="No changes" body="This resume matches your base resume." />
      )}
    </View>
  );
}

function ScoreDelta({ before, after }: { before: number; after: number }) {
  const { colors, typography } = useTheme();
  const delta = after - before;
  return (
    <Card style={styles.score}>
      <Text style={[typography.headline, styles.flex, { color: colors.foreground }]}>
        Match score
      </Text>
      <MatchScoreBadge score={before} />
      <SymbolView name="arrow.right" size={12} tintColor={colors.secondaryLabel} />
      <MatchScoreBadge score={after} />
      <Text
        style={[
          styles.delta,
          {
            color: delta > 0 ? colors.success : delta < 0 ? colors.error : colors.mutedForeground,
          },
        ]}
      >
        {delta > 0 ? `+${delta}` : delta}
      </Text>
    </Card>
  );
}

function ViewPdfButton({
  applicationId,
  resume,
}: {
  applicationId: string;
  resume: TailoredResume;
}) {
  const requireClient = useApiClient();
  const settings = useSettings();
  const open = useMutation({
    mutationFn: () =>
      openResumePdf({
        client: requireClient(),
        applicationId,
        version: resume.updatedAt,
        candidateName: settings.data?.profile?.fullName,
      }),
    onError: (error) => Alert.alert("Couldn't open the PDF", error.message),
  });
  return (
    <GlassPillButton
      testID="app-resume-pdf-button"
      label={open.isPending ? "Opening PDF…" : "View PDF"}
      disabled={open.isPending}
      onPress={() => open.mutate()}
    />
  );
}

function Composer({
  turns,
  chat,
  resume,
  tailoring,
}: {
  turns: readonly ResumeChatTurn[];
  chat: ResumeChat;
  resume: TailoredResume;
  tailoring: boolean;
}) {
  const { colors, radii, typography } = useTheme();
  const [showEarlier, setShowEarlier] = useState(false);
  const visible = showEarlier ? turns : turns.slice(-1);
  const earlier = turns.length - 1;
  const locked = tailoring || chat.pendingInstruction !== null;
  const canSend = !locked && chat.draft.trim().length > 0;

  return (
    <Card style={styles.composer}>
      <Text style={[typography.headline, { color: colors.foreground }]}>Ask for an edit</Text>
      {earlier > 0 && !showEarlier ? (
        <Pressable accessibilityRole="button" onPress={() => setShowEarlier(true)} hitSlop={8}>
          <Text style={[typography.caption, { color: colors.primary }]}>
            {earlier} earlier {earlier === 1 ? "edit" : "edits"}
          </Text>
        </Pressable>
      ) : null}
      {visible.map((turn) => (
        <View key={turn.id} style={styles.turn}>
          <Instruction text={turn.instruction} />
          <Text style={[typography.subheadline, { color: colors.foreground }]}>{turn.reply}</Text>
          <StatusBadge
            tone={turn.changes.length > 0 ? "success" : "muted"}
            label={
              turn.changes.length === 0
                ? "No changes"
                : `${turn.changes.length} ${turn.changes.length === 1 ? "change" : "changes"}`
            }
          />
        </View>
      ))}
      {chat.pendingInstruction ? (
        <View style={styles.turn}>
          <Instruction text={chat.pendingInstruction} />
          <View style={styles.working}>
            <ActivityIndicator size="small" color={colors.mutedForeground} />
            <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
              Editing your resume…
            </Text>
          </View>
        </View>
      ) : null}
      {chat.error ? <InlineNotice tone="error" text={chat.error} /> : null}
      <View
        style={[
          styles.inputRow,
          {
            backgroundColor: colors.inputBackground,
            borderColor: colors.inputBorder,
            borderRadius: radii.xl,
          },
        ]}
      >
        <TextInput
          testID="app-resume-chat-input"
          accessibilityLabel="Resume edit instruction"
          multiline
          editable={!locked}
          maxLength={RESUME_CHAT_INSTRUCTION_MAX_CHARS}
          placeholder={tailoring ? "Tailoring in progress" : "Tighten the second bullet…"}
          placeholderTextColor={colors.secondaryLabel}
          value={chat.draft}
          onChangeText={chat.setDraft}
          style={[styles.input, { color: colors.foreground }]}
        />
        <Pressable
          testID="app-resume-chat-send"
          accessibilityRole="button"
          accessibilityLabel="Send edit"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          hitSlop={6}
          onPress={() => chat.send(resume)}
          style={[styles.send, { backgroundColor: canSend ? colors.primary : colors.muted }]}
        >
          <SymbolView
            name="arrow.up"
            size={15}
            weight="semibold"
            tintColor={canSend ? colors.primaryForeground : colors.secondaryLabel}
          />
        </Pressable>
      </View>
    </Card>
  );
}

function Instruction({ text }: { text: string }) {
  const { colors, radii, typography } = useTheme();
  return (
    <View style={[styles.instruction, { backgroundColor: colors.muted, borderRadius: radii.lg }]}>
      <Text style={[typography.subheadline, { color: colors.foreground }]}>{text}</Text>
    </View>
  );
}

function DiffHunk({ hunk, separated }: { hunk: ResumeDiffHunk; separated: boolean }) {
  const { colors, radii, typography } = useTheme();
  const before = hunk.before.replaceAll("**", "").trim();
  const after = hunk.after.replaceAll("**", "").trim();
  return (
    <View
      style={[
        styles.hunk,
        separated
          ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
          : null,
      ]}
    >
      <Text style={[typography.caption, { color: colors.mutedForeground }]}>{hunk.section}</Text>
      {before ? (
        <Text
          accessibilityLabel={`Removed: ${before}`}
          style={[
            typography.subheadline,
            styles.change,
            styles.removed,
            {
              color: colors.error,
              backgroundColor: colors.errorSurface,
              borderRadius: radii.sm,
            },
          ]}
        >
          {before}
        </Text>
      ) : null}
      {after ? (
        <Text
          accessibilityLabel={`Added: ${after}`}
          style={[
            typography.subheadline,
            styles.change,
            {
              color: colors.success,
              backgroundColor: colors.successSurface,
              borderRadius: radii.sm,
            },
          ]}
        >
          {after}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 14,
  },
  flex: {
    flex: 1,
  },
  score: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  delta: {
    minWidth: 30,
    textAlign: "right",
    fontSize: 14,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  composer: {
    padding: 14,
    gap: 10,
  },
  turn: {
    gap: 7,
  },
  instruction: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  working: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
    gap: 8,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    paddingTop: 6,
    paddingBottom: 6,
    fontSize: 15,
  },
  send: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  hunk: {
    padding: 14,
    gap: 6,
  },
  change: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    overflow: "hidden",
  },
  removed: {
    textDecorationLine: "line-through",
  },
});
