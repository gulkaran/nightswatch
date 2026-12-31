// @vitest-environment jsdom
import { queryKeys } from "@/lib/api";
import type { AnswerChatTurn, AnswersChatResponse, ApplicationDetail } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnswersComposer } from "./AnswersComposer";
import type { TargetFieldRef } from "./composer-state";

const NOW = "2026-12-04T20:00:00.000Z";
const LATER = "2026-12-04T20:05:00.000Z";

function sampleTurn(id: string, instruction: string, reply: string): AnswerChatTurn {
  return {
    id,
    applicationId: "app-1",
    instruction,
    targetFieldKey: "why_us",
    attachments: [],
    reply,
    changes: [
      {
        fieldKey: "why_us",
        fieldLabel: "Why us?",
        before: { kind: "text", text: "Old text" },
        after: { kind: "text", text: "New concise text" },
      },
    ],
    provider: "claude",
    model: "claude-sonnet-4-6",
    createdAt: LATER,
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let respond: (response: Response) => void;
let requests: unknown[];
let onCommitted: ReturnType<typeof vi.fn>;
let onHighlightChanges: ReturnType<typeof vi.fn>;
let onRequestedTargetHandled: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return new Promise<Response>((resolve) => {
        respond = resolve;
      });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient();
  client.setQueryData(queryKeys.settings, {
    modelRoutes: [
      {
        stage: "draft_answers",
        provider: "claude",
        model: "claude-sonnet-4-6",
        thinkingLevel: "medium",
      },
    ],
  });
  client.setQueryData(queryKeys.providers, { providers: [] });
  client.setQueryData(queryKeys.application("app-1"), {
    application: { id: "app-1", updatedAt: NOW },
    fields: [],
    answersChatTurns: [],
  } as unknown as ApplicationDetail);
  onCommitted = vi.fn();
  onHighlightChanges = vi.fn();
  onRequestedTargetHandled = vi.fn();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
});

async function render(props?: {
  turns?: AnswerChatTurn[];
  disabledReason?: string | null;
  requestedTargetField?: TargetFieldRef | null;
}) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AnswersComposer
          applicationId="app-1"
          expectedUpdatedAt={NOW}
          turns={props?.turns ?? []}
          fieldLabelByKey={new Map([["why_us", "Why us?"]])}
          requestedTargetField={props?.requestedTargetField ?? null}
          onRequestedTargetHandled={onRequestedTargetHandled}
          disabledReason={props?.disabledReason ?? null}
          onCommitted={onCommitted}
          onHighlightChanges={onHighlightChanges}
        />
      </QueryClientProvider>,
    );
  });
}

it("targets a requested field, sends the edit with expectedUpdatedAt, and updates cached fields", async () => {
  await render({ requestedTargetField: { key: "why_us", label: "Why us?" } });
  expect(onRequestedTargetHandled).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Why us?");

  const textarea = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Ask for an answer edit"]',
  );
  if (!textarea) throw new Error("Missing composer textarea");

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(textarea, "Make this two sentences.");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const sendButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send answer edit"]',
  );
  if (!sendButton) throw new Error("Missing send button");
  expect(sendButton.disabled).toBe(false);

  await act(async () => {
    sendButton.click();
  });

  expect(requests).toEqual([
    {
      instruction: "Make this two sentences.",
      attachments: [],
      expectedUpdatedAt: NOW,
      targetFieldKey: "why_us",
      provider: "claude",
      model: "claude-sonnet-4-6",
      thinkingLevel: "medium",
    },
  ]);

  const committed = sampleTurn("aturn-1", "Make this two sentences.", "Tightened Why us?.");
  const payload: AnswersChatResponse = {
    turn: committed,
    fields: [
      {
        applicationId: "app-1",
        field: {
          key: "why_us",
          label: "Why us?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
        answer: {
          status: "ready",
          origin: "ai",
          value: { kind: "text", text: "New concise text" },
        },
        submittedValue: null,
        updatedAt: LATER,
      },
    ],
    updatedAt: LATER,
  };

  await act(async () => {
    respond(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(onCommitted).toHaveBeenCalledWith(committed);
  const cached = client.getQueryData<ApplicationDetail>(queryKeys.application("app-1"));
  expect(cached?.answersChatTurns).toEqual([committed]);
  expect(cached?.fields).toEqual(payload.fields);
  expect(cached?.application.updatedAt).toBe(LATER);
});

it("highlights changed fields when clicking the changes chip", async () => {
  const turn = sampleTurn("aturn-1", "Shorten it", "Trimmed to two sentences.");
  await render({ turns: [turn] });

  const textarea = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Ask for an answer edit"]',
  );
  if (!textarea) throw new Error("Missing textarea");
  await act(async () => {
    textarea.focus();
  });

  const chip = Array.from(container.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes("1 change"),
  );
  if (!chip) throw new Error("Missing changes chip");
  await act(async () => {
    chip.click();
  });
  expect(onHighlightChanges).toHaveBeenCalledWith(["why_us"]);
});
