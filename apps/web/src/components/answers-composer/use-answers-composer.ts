import {
  answersChatConflictCode,
  queryKeys,
  sendAnswersChat,
  subscribeAnswersChatProgress,
} from "@/lib/api";
import type {
  AnswerChatTurn,
  AnswersChatRequest,
  AnswersChatResponse,
  ApplicationDetail,
  CliProvider,
  ThinkingLevel,
} from "@nightswatch/shared";
import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef } from "react";
import {
  type TargetFieldRef,
  answersComposerReducer,
  canSubmitAnswers,
  initialAnswersComposerState,
} from "./composer-state";

export const answersChatMutationKey = (applicationId: string) =>
  ["answers-chat", applicationId] as const;

export interface AnswersComposerModelTarget {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export function describeAnswersTurnError(error: unknown): string {
  switch (answersChatConflictCode(error)) {
    case "stale":
      return "The answers changed since they loaded. They are reloaded now, so send again.";
    case "no_fields":
      return "No form fields are captured for this application yet.";
    case null:
      return error instanceof Error ? error.message : "The edit failed.";
  }
}

/** Puts a committed turn and its updated fields into the cached application, oldest turn first. */
export function applyCommittedAnswersTurn(
  detail: ApplicationDetail,
  response: AnswersChatResponse,
): ApplicationDetail {
  return {
    ...detail,
    application: {
      ...detail.application,
      updatedAt: response.updatedAt,
    },
    fields: response.fields,
    answersChatTurns: [
      ...detail.answersChatTurns.filter((turn) => turn.id !== response.turn.id),
      response.turn,
    ],
  };
}

export function useAnswersComposer(
  applicationId: string,
  expectedUpdatedAt: string,
  fieldLabelByKey: ReadonlyMap<string, string>,
  onCommitted: (turn: AnswerChatTurn) => void,
) {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(answersComposerReducer, initialAnswersComposerState);
  const onCommittedRef = useRef(onCommitted);
  onCommittedRef.current = onCommitted;
  const fieldLabelRef = useRef(fieldLabelByKey);
  fieldLabelRef.current = fieldLabelByKey;

  useEffect(
    () =>
      subscribeAnswersChatProgress((event) => {
        if (event.applicationId === applicationId) {
          dispatch({
            type: "progress",
            progress: { phase: event.phase, provider: event.provider, model: event.model },
          });
        }
      }),
    [applicationId],
  );

  const mutation = useMutation({
    mutationKey: answersChatMutationKey(applicationId),
    mutationFn: (request: AnswersChatRequest) => sendAnswersChat(applicationId, request),
    onSuccess: (response) => {
      queryClient.setQueryData<ApplicationDetail>(queryKeys.application(applicationId), (prev) =>
        prev ? applyCommittedAnswersTurn(prev, response) : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
    onError: (error) => {
      if (answersChatConflictCode(error) === "stale") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
      }
    },
  });

  const latest = useMutationState({
    filters: { mutationKey: answersChatMutationKey(applicationId) },
    select: (entry) => entry.state,
  }).at(-1);
  const settledAt = useRef<number | null>(null);
  const turnKind = state.turn.kind;

  useEffect(() => {
    if (!latest) {
      return;
    }
    const request = latest.variables as AnswersChatRequest | undefined;
    if (latest.status === "pending") {
      if (turnKind !== "running" && request) {
        const targetField: TargetFieldRef | null = request.targetFieldKey
          ? {
              key: request.targetFieldKey,
              label: fieldLabelRef.current.get(request.targetFieldKey) ?? request.targetFieldKey,
            }
          : null;
        dispatch({
          type: "resumed",
          instruction: request.instruction,
          targetField,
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
      onCommittedRef.current((latest.data as AnswersChatResponse).turn);
    } else if (latest.status === "error") {
      dispatch({ type: "failed", error: describeAnswersTurnError(latest.error) });
    }
  }, [latest, turnKind]);

  const submit = (target: AnswersComposerModelTarget | null) => {
    if (!canSubmitAnswers(state)) {
      return;
    }
    const request: AnswersChatRequest = {
      instruction: state.draft.trim(),
      attachments: state.attachments,
      expectedUpdatedAt,
      ...(state.targetField ? { targetFieldKey: state.targetField.key } : {}),
      ...target,
    };
    dispatch({ type: "submitted", startedAt: Date.now() });
    mutation.mutate(request);
  };

  return { state, dispatch, submit };
}
