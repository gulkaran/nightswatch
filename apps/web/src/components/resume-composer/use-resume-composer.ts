import {
  queryKeys,
  resumeChatConflictCode,
  sendResumeChat,
  subscribeResumeChatProgress,
} from "@/lib/api";
import type {
  ApplicationDetail,
  CliProvider,
  ResumeChatRequest,
  ResumeChatResponse,
  ResumeChatTurn,
  ThinkingLevel,
} from "@nightswatch/shared";
import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef } from "react";
import { canSubmit, composerReducer, initialComposerState } from "./composer-state";

export const resumeChatMutationKey = (applicationId: string) =>
  ["resume-chat", applicationId] as const;

export interface ComposerModelTarget {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export function describeTurnError(error: unknown): string {
  switch (resumeChatConflictCode(error)) {
    case "stale":
      return "The resume changed since it loaded. It is reloaded now, so send again.";
    case "tailor_running":
      return "A full tailor is running. Send again when it finishes.";
    case "no_tailored_resume":
      return "Tailor the resume before editing it here.";
    case null:
      return error instanceof Error ? error.message : "The edit failed.";
  }
}

/** Puts a committed turn and its resume into the cached application, oldest turn first. */
export function applyCommittedTurn(
  detail: ApplicationDetail,
  response: ResumeChatResponse,
): ApplicationDetail {
  return {
    ...detail,
    tailoredResume: response.tailoredResume,
    resumeChatTurns: [
      ...detail.resumeChatTurns.filter((turn) => turn.id !== response.turn.id),
      response.turn,
    ],
  };
}

export function useResumeComposer(
  applicationId: string,
  expectedUpdatedAt: string,
  onCommitted: (turn: ResumeChatTurn) => void,
) {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(composerReducer, initialComposerState);
  const onCommittedRef = useRef(onCommitted);
  onCommittedRef.current = onCommitted;

  useEffect(
    () =>
      subscribeResumeChatProgress((event) => {
        if (event.applicationId === applicationId) {
          dispatch({ type: "progress", trace: event.trace });
        }
      }),
    [applicationId],
  );

  const mutation = useMutation({
    mutationKey: resumeChatMutationKey(applicationId),
    mutationFn: (request: ResumeChatRequest) => sendResumeChat(applicationId, request),
    // Mutation-level callbacks run even if the composer unmounted mid-turn.
    onSuccess: (response) => {
      queryClient.setQueryData<ApplicationDetail>(queryKeys.application(applicationId), (prev) =>
        prev ? applyCommittedTurn(prev, response) : prev,
      );
    },
    onError: (error) => {
      if (resumeChatConflictCode(error) === "stale") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
      }
    },
  });

  // The mutation cache outlives this component, so it is the source of truth for the turn in
  // flight: a composer that remounts mid-turn picks the turn back up and sees it settle.
  const latest = useMutationState({
    filters: { mutationKey: resumeChatMutationKey(applicationId) },
    select: (entry) => entry.state,
  }).at(-1);
  const settledAt = useRef<number | null>(null);
  const turnKind = state.turn.kind;

  useEffect(() => {
    if (!latest) {
      return;
    }
    const request = latest.variables as ResumeChatRequest | undefined;
    if (latest.status === "pending") {
      if (turnKind !== "running" && request) {
        dispatch({
          type: "resumed",
          instruction: request.instruction,
          attachments: request.attachments ?? [],
          startedAt: latest.submittedAt,
        });
      }
      return;
    }
    if (turnKind !== "running" || settledAt.current === latest.submittedAt) {
      return;
    }
    settledAt.current = latest.submittedAt;
    if (latest.status === "success") {
      dispatch({ type: "succeeded" });
      onCommittedRef.current((latest.data as ResumeChatResponse).turn);
    } else if (latest.status === "error") {
      dispatch({ type: "failed", error: describeTurnError(latest.error) });
    }
  }, [latest, turnKind]);

  const submit = (target: ComposerModelTarget | null) => {
    if (!canSubmit(state)) {
      return;
    }
    const request: ResumeChatRequest = {
      instruction: state.draft.trim(),
      attachments: state.attachments,
      expectedUpdatedAt,
      ...target,
    };
    dispatch({ type: "submitted", startedAt: Date.now() });
    mutation.mutate(request);
  };

  return { state, dispatch, submit };
}
