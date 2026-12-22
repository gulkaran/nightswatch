import type { Finding, MissionControlResponse } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-native";
import { mobileQueryKeys } from "../lib/query-keys";
import { useSession } from "./SessionProvider";
import { useApiClient } from "./queries";

const UNDO_WINDOW_MS = 8_000;
const EMPTY: ReadonlySet<string> = new Set();

interface UndoableDismissal {
  finding: Finding;
  /** Resolves once the server has the dismissal, so Undo never overtakes it. */
  settled: Promise<unknown>;
}

export function useDismissFinding() {
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(EMPTY);
  const [undoable, setUndoable] = useState<UndoableDismissal | null>(null);

  const unhide = useCallback((postingId: string) => {
    setHidden((previous) => new Set([...previous].filter((id) => id !== postingId)));
  }, []);

  useEffect(() => {
    if (!undoable) {
      return;
    }
    const timer = setTimeout(() => setUndoable(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [undoable]);

  const { mutateAsync } = useMutation({
    mutationFn: (postingId: string) => requireClient().dismissPosting(postingId),
    onSuccess: async (_dismissal, postingId) => {
      // A refetch that began before the dismissal would bring the row back.
      await queryClient.cancelQueries({ queryKey: mobileQueryKeys.missionControl });
      queryClient.setQueryData<MissionControlResponse>(
        mobileQueryKeys.missionControl,
        (previous) =>
          previous && {
            ...previous,
            findings: previous.findings.filter((finding) => finding.postingId !== postingId),
          },
      );
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.applicationsRoot });
    },
    onError: (error, postingId) => {
      reportApiError(error);
      setUndoable((current) => (current?.finding.postingId === postingId ? null : current));
      Alert.alert("Couldn't dismiss", error.message);
    },
    onSettled: (_data, _error, postingId) => unhide(postingId),
  });

  const restore = useMutation({
    mutationFn: async (dismissal: UndoableDismissal) => {
      await dismissal.settled;
      return requireClient().restorePostings([dismissal.finding.postingId]);
    },
    onSuccess: async () => {
      setUndoable(null);
      await queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
    },
    onError: (error) => {
      reportApiError(error);
      Alert.alert("Couldn't undo", error.message);
    },
  });

  const dismiss = useCallback(
    (finding: Finding) => {
      setHidden((previous) => new Set(previous).add(finding.postingId));
      const settled = mutateAsync(finding.postingId).catch(() => {});
      setUndoable({ finding, settled });
    },
    [mutateAsync],
  );

  return {
    hidden,
    dismiss,
    undoable,
    undoing: restore.isPending,
    undo: () => {
      if (undoable) {
        restore.mutate(undoable);
      }
    },
  };
}
