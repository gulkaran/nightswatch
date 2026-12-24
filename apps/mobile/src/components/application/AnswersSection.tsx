import {
  type AnswerValue,
  type ApplicationDetail,
  type ApplicationField,
  type FieldOption,
  answerKindForField,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileQueryKeys } from "../../lib/query-keys";
import {
  answerInputText,
  formatAnswerSummary,
  isAutomaticBoard,
  parseAnswerInput,
  sameAnswer,
} from "../../lib/view-models";
import { useSession } from "../../state/SessionProvider";
import { useApiClient, useInvalidateApplication } from "../../state/queries";
import { useTheme } from "../../theme/ThemeProvider";
import { StatusBadge } from "../StatusBadge";
import { Card, InfoCard, InlineNotice, PillButton } from "../primitives";

/** A longer option list gets a search box instead of a wall of pills. */
const MAX_OPTION_PILLS = 12;

const BROWSER_CAPTION =
  "Best-effort autofill on iPhone. If a page acts up, finish later on your Mac.";

export const answerMutationKey = (applicationId: string) =>
  ["mobile", "answer", applicationId] as const;

export function AnswersSection({
  detail,
  onUnsavedChange,
}: {
  detail: ApplicationDetail;
  /** Reports fields whose typed text isn't saved, so Submit can wait for them. */
  onUnsavedChange: (fieldKey: string, unsaved: boolean) => void;
}) {
  const { application, fields, readOnly } = detail;
  if (fields.length === 0) {
    return !readOnly && !isAutomaticBoard(application.source) ? (
      <InfoCard
        title="No form fields"
        body={`This board doesn't share its form with Nightswatch. ${BROWSER_CAPTION}`}
        action={<TryBrowserAction applicationId={application.id} />}
      />
    ) : (
      <InfoCard
        title="No form fields"
        body="No API form fields for this board. After Prepare finishes, complete the application in Nightswatch on desktop."
      />
    );
  }

  const editable = !readOnly && isAutomaticBoard(application.source);
  return (
    <View style={styles.section}>
      {readOnly || editable ? null : (
        <>
          <InlineNotice tone="muted" text="Finish on desktop to change these answers." />
          <TryBrowserCard applicationId={application.id} />
        </>
      )}
      {fields.map((row) => (
        <Card key={row.field.key} style={styles.field}>
          <FieldHeader row={row} readOnly={readOnly} />
          {editable && row.field.kind !== "file" ? (
            <AnswerEditor
              applicationId={application.id}
              row={row}
              onUnsavedChange={onUnsavedChange}
            />
          ) : (
            <ReadOnlyAnswer row={row} />
          )}
        </Card>
      ))}
      {editable ? <TryBrowserCard applicationId={application.id} /> : null}
    </View>
  );
}

function TryBrowserCard({ applicationId }: { applicationId: string }) {
  const { colors, typography } = useTheme();
  return (
    <Card style={styles.field}>
      <TryBrowserAction applicationId={applicationId} />
      <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
        {BROWSER_CAPTION}
      </Text>
    </Card>
  );
}

function TryBrowserAction({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  return (
    <View style={styles.browserAction}>
      <PillButton
        testID="app-try-browser"
        label="Try in-app browser"
        onPress={() => {
          // Blurring commits the focused answer before the browser covers it.
          Keyboard.dismiss();
          router.push({ pathname: "/apps/browser", params: { id: applicationId } });
        }}
      />
      <View>
        <StatusBadge label="Beta" tone="muted" />
      </View>
    </View>
  );
}

function FieldHeader({ row, readOnly }: { row: ApplicationField; readOnly: boolean }) {
  const { colors, typography } = useTheme();
  const { field, answer } = row;
  return (
    <View style={styles.header}>
      <Text style={[typography.body, styles.label, { color: colors.foreground }]}>
        {field.label}
      </Text>
      <View style={styles.badges}>
        {field.required ? <StatusBadge label="Required" tone="muted" /> : null}
        {readOnly ? null : answer.status === "ready" ? (
          <StatusBadge label="Ready" tone="success" />
        ) : (
          <StatusBadge label="Needs input" tone={field.required ? "warning" : "muted"} />
        )}
      </View>
    </View>
  );
}

function ReadOnlyAnswer({ row }: { row: ApplicationField }) {
  const { colors, typography } = useTheme();
  return (
    <Text
      selectable
      style={[
        typography.body,
        { color: row.answer.value ? colors.foreground : colors.mutedForeground },
      ]}
    >
      {formatAnswerSummary(row)}
    </Text>
  );
}

function AnswerEditor({
  applicationId,
  row,
  onUnsavedChange,
}: {
  applicationId: string;
  row: ApplicationField;
  onUnsavedChange: (fieldKey: string, unsaved: boolean) => void;
}) {
  const { colors, typography } = useTheme();
  const { field, answer } = row;
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const invalidateApplication = useInvalidateApplication();
  const { reportApiError } = useSession();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const save = useMutation({
    mutationKey: answerMutationKey(applicationId),
    // Saves to one field run in order, so the last tap wins.
    scope: { id: `${applicationId}:${field.key}` },
    mutationFn: (value: AnswerValue | null) =>
      requireClient().updateFieldAnswer(applicationId, field.key, value),
    onSuccess: (saved) => {
      queryClient.setQueryData<ApplicationDetail>(
        mobileQueryKeys.application(applicationId),
        (previous) =>
          previous && {
            ...previous,
            fields: previous.fields.map((entry) =>
              entry.field.key === saved.field.key ? saved : entry,
            ),
          },
      );
      invalidateApplication(applicationId);
    },
    onError: (error) => {
      reportApiError(error);
      if (!mounted.current) {
        Alert.alert(`Couldn't save “${field.label}”`, error.message);
      }
    },
  });

  const value = save.isPending ? save.variables : answer.value;
  const choose = (next: AnswerValue | null) => {
    void Haptics.selectionAsync().catch(() => {});
    save.mutate(next);
  };

  let editor: ReactNode;
  if (field.kind === "boolean") {
    const checked = value?.kind === "boolean" ? value.value : null;
    editor = (
      <View style={styles.switchRow}>
        <Text style={[typography.body, styles.flex, { color: colors.mutedForeground }]}>
          {checked === null ? "Not answered" : checked ? "Yes" : "No"}
        </Text>
        {checked === null ? (
          <PillButton
            label="Answer No"
            accessibilityLabel={`Answer No to ${field.label}`}
            onPress={() => choose({ kind: "boolean", value: false })}
          />
        ) : null}
        <Switch
          testID={`answer-switch-${field.key}`}
          accessibilityLabel={field.label}
          value={checked === true}
          onValueChange={(next) => choose({ kind: "boolean", value: next })}
          trackColor={{ true: colors.primary }}
        />
      </View>
    );
  } else if (answerKindForField(field) === "choice") {
    editor = <ChoiceEditor row={row} value={value} onChoose={choose} />;
  } else {
    editor = (
      <TextAnswerEditor
        row={row}
        value={value}
        onSave={(next, onSaved) => save.mutate(next, { onSuccess: onSaved })}
        onUnsavedChange={onUnsavedChange}
      />
    );
  }

  return (
    <View style={styles.editor}>
      {editor}
      {save.error ? <InlineNotice tone="error" text={save.error.message} /> : null}
    </View>
  );
}

function TextAnswerEditor({
  row,
  value,
  onSave,
  onUnsavedChange,
}: {
  row: ApplicationField;
  value: AnswerValue | null;
  onSave: (value: AnswerValue | null, onSaved: () => void) => void;
  onUnsavedChange: (fieldKey: string, unsaved: boolean) => void;
}) {
  const { colors, radii } = useTheme();
  const { field } = row;
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);

  const changeDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
    onUnsavedChange(field.key, next !== null);
  };

  const commit = () => {
    const text = draftRef.current;
    if (text === null) {
      return;
    }
    if (text === answerInputText(value)) {
      setProblem(null);
      changeDraft(null);
      return;
    }
    const parsed = parseAnswerInput(field, text, value);
    if (!parsed.ok) {
      setProblem(parsed.message);
      return;
    }
    setProblem(null);
    if (sameAnswer(parsed.value, value)) {
      changeDraft(null);
      return;
    }
    onSave(parsed.value, () => {
      if (draftRef.current === text) {
        changeDraft(null);
      }
    });
  };

  // Switching sections or going back unmounts the input without a blur.
  const flush = useRef(commit);
  flush.current = commit;
  const clearUnsaved = useRef(() => onUnsavedChange(field.key, false));
  useEffect(() => {
    const clear = clearUnsaved.current;
    return () => {
      flush.current();
      clear();
    };
  }, []);

  return (
    <>
      <TextInput
        testID={`answer-input-${field.key}`}
        accessibilityLabel={field.label}
        multiline={field.kind === "textarea"}
        keyboardType={
          field.kind === "phone"
            ? "phone-pad"
            : field.kind === "date"
              ? "numbers-and-punctuation"
              : "default"
        }
        placeholder={field.kind === "date" ? "YYYY-MM-DD" : "Add answer…"}
        placeholderTextColor={colors.secondaryLabel}
        value={draft ?? answerInputText(value)}
        onChangeText={(next) => {
          setProblem(null);
          changeDraft(next);
        }}
        onBlur={commit}
        style={[
          styles.input,
          field.kind === "textarea" ? styles.textarea : null,
          {
            color: colors.foreground,
            backgroundColor: colors.inputBackground,
            borderColor: problem ? colors.error : colors.inputBorder,
            borderRadius: radii.md,
          },
        ]}
      />
      {problem ? <InlineNotice tone="error" text={problem} /> : null}
    </>
  );
}

function ChoiceEditor({
  row: { field },
  value,
  onChoose,
}: {
  row: ApplicationField;
  value: AnswerValue | null;
  onChoose: (value: AnswerValue | null) => void;
}) {
  const { colors, radii, typography } = useTheme();
  const [query, setQuery] = useState("");
  if (
    (field.kind !== "single_choice" && field.kind !== "multi_choice") ||
    field.options.mode !== "static"
  ) {
    return null;
  }

  const options = field.options.options;
  const selected = value?.kind === "choice" ? value.optionIds : [];
  const searchable = options.length > MAX_OPTION_PILLS;
  const needle = query.trim().toLowerCase();
  const matches = searchable
    ? [
        ...options.filter((option) => selected.includes(option.id)),
        ...options.filter(
          (option) => !selected.includes(option.id) && option.label.toLowerCase().includes(needle),
        ),
      ]
    : options;
  const visible = searchable
    ? matches.slice(0, Math.max(MAX_OPTION_PILLS, selected.length))
    : matches;

  const toggle = (option: FieldOption) => {
    let next: string[];
    if (selected.includes(option.id)) {
      if (field.kind === "single_choice" && field.required) {
        return;
      }
      next = selected.filter((id) => id !== option.id);
    } else {
      next = field.kind === "single_choice" ? [option.id] : [...selected, option.id];
    }
    onChoose(next.length > 0 ? { kind: "choice", optionIds: next } : null);
  };

  return (
    <>
      {searchable ? (
        <TextInput
          testID={`answer-search-${field.key}`}
          accessibilityLabel={`Search options for ${field.label}`}
          autoCorrect={false}
          clearButtonMode="while-editing"
          placeholder={`Search ${options.length} options`}
          placeholderTextColor={colors.secondaryLabel}
          value={query}
          onChangeText={setQuery}
          style={[
            styles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.inputBackground,
              borderColor: colors.inputBorder,
              borderRadius: radii.md,
            },
          ]}
        />
      ) : null}
      <View style={styles.options}>
        {visible.map((option) => {
          const isSelected = selected.includes(option.id);
          return (
            <Pressable
              key={option.id}
              accessibilityRole={field.kind === "single_choice" ? "radio" : "checkbox"}
              accessibilityState={{ checked: isSelected }}
              accessibilityLabel={option.label}
              onPress={() => toggle(option)}
              style={({ pressed }) => [
                styles.option,
                {
                  borderRadius: radii.xl,
                  backgroundColor: isSelected ? colors.primary : colors.muted,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Text
                style={[
                  typography.subheadline,
                  styles.optionLabel,
                  { color: isSelected ? colors.primaryForeground : colors.foreground },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {matches.length > visible.length ? (
        <Text style={[typography.caption, { color: colors.mutedForeground }]}>
          {matches.length - visible.length} more. Search to narrow the list.
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  flex: {
    flex: 1,
  },
  field: {
    padding: 14,
    gap: 10,
  },
  browserAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  header: {
    gap: 7,
  },
  label: {
    fontWeight: "500",
  },
  badges: {
    flexDirection: "row",
    gap: 6,
  },
  editor: {
    gap: 8,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  textarea: {
    minHeight: 84,
    maxHeight: 220,
    paddingTop: 10,
  },
  options: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  option: {
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  optionLabel: {
    fontWeight: "500",
  },
});
