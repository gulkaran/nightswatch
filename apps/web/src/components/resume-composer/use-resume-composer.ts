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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";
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

export function useResumeComposer(applicationId: string, expectedUpdatedAt: string) {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(composerReducer, initialComposerState);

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
    onSuccess: (response) => {
      queryClient.setQueryData<ApplicationDetail>(queryKeys.application(applicationId), (prev) =>
        prev ? applyCommittedTurn(prev, response) : prev,
      );
    },
  });

  const submit = (
    target: ComposerModelTarget | null,
    onCommitted: (turn: ResumeChatTurn) => void,
  ) => {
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
    mutation.mutate(request, {
      onSuccess: (response) => {
        dispatch({ type: "succeeded" });
        onCommitted(response.turn);
      },
      onError: (error) => {
        if (resumeChatConflictCode(error) === "stale") {
          void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
        }
        dispatch({ type: "failed", error: describeTurnError(error) });
      },
    });
  };

  return { state, dispatch, submit };
}
