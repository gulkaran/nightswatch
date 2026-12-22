import {
  type ApplicationDetail,
  ResumeChatConflictCodeSchema,
  type TailoredResume,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { MobileApiError } from "../lib/api";
import { mobileQueryKeys } from "../lib/query-keys";
import { useSession } from "./SessionProvider";
import { useApiClient } from "./queries";

function describeChatError(error: Error): string {
  if (!(error instanceof MobileApiError)) {
    return error.message;
  }
  if (error.kind === "network") {
    return "The connection dropped. If the edit finished on your server, it appears here shortly.";
  }
  const payload = error.payload;
  const code = ResumeChatConflictCodeSchema.safeParse(
    typeof payload === "object" && payload !== null && "code" in payload ? payload.code : null,
  );
  switch (code.data) {
    case "stale":
      return "The resume changed since it loaded. It is reloaded now, so send again.";
    case "tailor_running":
      return "A full tailor is running. Send again when it finishes.";
    case "no_tailored_resume":
      return "Prepare the application before editing its resume.";
    default:
      return error.message;
  }
}

/** Lives on the screen, not the Resume section, so a turn survives switching sections. */
export function useResumeChat(applicationId: string) {
  const queryClient = useQueryClient();
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const [draft, setDraft] = useState("");

  const mutation = useMutation({
    mutationFn: (request: { instruction: string; expectedUpdatedAt: string }) =>
      requireClient().sendResumeChat(applicationId, request),
    onSuccess: ({ turn, tailoredResume }) => {
      queryClient.setQueryData<ApplicationDetail>(
        mobileQueryKeys.application(applicationId),
        (previous) =>
          previous && {
            ...previous,
            tailoredResume,
            resumeChatTurns: [
              ...previous.resumeChatTurns.filter((entry) => entry.id !== turn.id),
              turn,
            ],
          },
      );
    },
    onError: (error, { instruction }) => {
      reportApiError(error);
      setDraft((current) => current || instruction);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: mobileQueryKeys.application(applicationId) }),
  });

  return {
    draft,
    setDraft,
    pendingInstruction: mutation.isPending ? mutation.variables.instruction : null,
    error: mutation.error ? describeChatError(mutation.error) : null,
    send: (resume: TailoredResume) => {
      const instruction = draft.trim();
      if (instruction.length === 0 || mutation.isPending) {
        return;
      }
      setDraft("");
      mutation.mutate({ instruction, expectedUpdatedAt: resume.updatedAt });
    },
  };
}

export type ResumeChat = ReturnType<typeof useResumeChat>;
