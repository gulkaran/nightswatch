import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Modal, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { mobileQueryKeys } from "../lib/query-keys";
import { parseJobUrlInput } from "../lib/view-models";
import { useSession } from "../state/SessionProvider";
import { useApiClient, usePreparePosting } from "../state/queries";
import { useTheme } from "../theme/ThemeProvider";
import { SheetHeader } from "./SheetHeader";
import { InlineNotice, PillButton } from "./primitives";

export function PasteJobUrlSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <PasteJobUrlForm onClose={onClose} />
    </Modal>
  );
}

function PasteJobUrlForm({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const { colors, radii, typography } = useTheme();
  const prepare = usePreparePosting();
  const [text, setText] = useState("");
  const [prepareNow, setPrepareNow] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const ingest = useMutation({
    mutationFn: (url: string) => requireClient().ingestJobUrl(url),
    onSuccess: ({ detail }) => {
      const { id, prepareStatus } = detail.application;
      queryClient.setQueryData(mobileQueryKeys.application(id), detail);
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
      if (!mounted.current) {
        return;
      }
      if (prepareNow && !detail.readOnly && (!prepareStatus || prepareStatus === "failed")) {
        prepare.mutate(detail.jobPosting.id);
      }
      onClose();
      router.push(`/apps/${id}`);
    },
    onError: (error) => reportApiError(error),
  });

  const submit = () => {
    const url = parseJobUrlInput(text);
    if (!url) {
      setValidationError("Enter a full job posting link, such as https://jobs.lever.co/acme/123.");
      return;
    }
    setValidationError(null);
    ingest.mutate(url);
  };

  const error = validationError ?? ingest.error?.message;

  return (
    <View
      testID="paste-job-url-sheet"
      style={[styles.sheet, { backgroundColor: colors.background }]}
    >
      <SheetHeader title="Paste job URL" onClose={onClose} />
      <TextInput
        testID="paste-job-url-input"
        accessibilityLabel="Job URL"
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        editable={!ingest.isPending}
        keyboardType="url"
        textContentType="URL"
        returnKeyType="go"
        placeholder="https://"
        placeholderTextColor={colors.secondaryLabel}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setValidationError(null);
          ingest.reset();
        }}
        onSubmitEditing={submit}
        style={[
          styles.input,
          {
            color: colors.foreground,
            backgroundColor: colors.inputBackground,
            borderColor: error ? colors.error : colors.inputBorder,
            borderRadius: radii.md,
          },
        ]}
      />
      {error ? <InlineNotice tone="error" text={error} /> : null}
      <View style={styles.option}>
        <View style={styles.optionText}>
          <Text style={[typography.body, { color: colors.foreground }]}>Prepare right away</Text>
          <Text style={[typography.subheadline, { color: colors.mutedForeground }]}>
            Tailors your resume and drafts answers.
          </Text>
        </View>
        <Switch
          testID="paste-job-url-prepare"
          accessibilityLabel="Prepare right away"
          value={prepareNow}
          onValueChange={setPrepareNow}
          disabled={ingest.isPending}
          trackColor={{ true: colors.primary }}
        />
      </View>
      <PillButton
        testID="paste-job-url-submit"
        variant="primary"
        size="large"
        label={ingest.isPending ? "Reading posting…" : "Add job"}
        busy={ingest.isPending}
        disabled={text.trim().length === 0}
        onPress={submit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    padding: 18,
    gap: 14,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  optionText: {
    flex: 1,
    gap: 1,
  },
});
