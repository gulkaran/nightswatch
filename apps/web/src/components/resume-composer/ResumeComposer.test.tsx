// @vitest-environment jsdom
import { queryKeys } from "@/lib/api";
import type {
  ApplicationDetail,
  ResumeChatResponse,
  ResumeChatTurn,
  ResumeDocument,
} from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResumeComposer } from "./ResumeComposer";

const NOW = "2026-12-04T20:00:00.000Z";
const LATER = "2026-12-04T20:05:00.000Z";

function resume(text: string): ResumeDocument {
  return {
    header: { name: "Alex", phone: "555", email: "alex@example.org" },
    experience: [],
    education: [],
    projects: [{ id: "p", name: "Editor", stack: "TS", bullets: [{ id: "b1", text }] }],
    skills: [],
  };
}

function turn(id: string, instruction: string, reply: string): ResumeChatTurn {
  return {
    id,
    applicationId: "app-1",
    instruction,
    attachments: [],
    reply,
    changes: [
      {
        id: `diff-${id}`,
        section: "Projects · Editor",
        before: "Built the editor",
        after: "Built the collaborative editor",
        reason: "Edited on request.",
        targetId: "b1",
        targetKind: "bullet",
        changeKind: "modified",
      },
    ],
    beforeResumeJson: resume("Built the editor"),
    provider: "claude",
    model: "claude-sonnet-5-5",
    createdAt: NOW,
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let respond: (response: Response) => void;
let requests: unknown[];
let onCommitted: ReturnType<typeof vi.fn>;
let onShowLastEdit: ReturnType<typeof vi.fn>;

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
        stage: "tailor_resume",
        provider: "claude",
        model: "claude-sonnet-5-5",
        thinkingLevel: "high",
      },
    ],
  });
  client.setQueryData(queryKeys.providers, { providers: [] });
  client.setQueryData(queryKeys.application("app-1"), {
    tailoredResume: { resumeJson: resume("Built the editor"), updatedAt: NOW },
    resumeChatTurns: [],
  } as unknown as ApplicationDetail);
  onCommitted = vi.fn();
  onShowLastEdit = vi.fn();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(turns: ResumeChatTurn[] = [], disabledReason: string | null = null) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ResumeComposer
          applicationId="app-1"
          expectedUpdatedAt={NOW}
          turns={turns}
          disabledReason={disabledReason}
          onCommitted={onCommitted}
          onShowLastEdit={onShowLastEdit}
        />
      </QueryClientProvider>,
    ),
  );
}

function textarea(): HTMLTextAreaElement {
  const element = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Ask for a resume edit"]',
  );
  if (!element) {
    throw new Error("composer textarea missing");
  }
  return element;
}

function panel(): HTMLElement | null {
  return container.querySelector('section[aria-label="Resume edits"]');
}

async function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    textarea().focus();
    setValue?.call(textarea(), text);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pressKey(key: string, options: KeyboardEventInit = {}) {
  await act(async () => {
    textarea().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...options }));
  });
}

/** Answers the pending request and lets React Query deliver its batched cache notifications. */
async function settle(response: Response) {
  await act(async () => {
    respond(response);
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

it("sends on Enter, shows the running turn, then the reply and its change count", async () => {
  await render();
  await type("Tighten the editor bullet.");
  await pressKey("Enter", { shiftKey: true });
  expect(requests).toHaveLength(0);

  await pressKey("Enter");
  expect(requests).toEqual([
    {
      instruction: "Tighten the editor bullet.",
      attachments: [],
      expectedUpdatedAt: NOW,
      provider: "claude",
      model: "claude-sonnet-5-5",
      thinkingLevel: "high",
    },
  ]);
  expect(textarea().value).toBe("");
  expect(panel()?.textContent).toContain("Tighten the editor bullet.");
  expect(panel()?.textContent).toMatch(/Working for/);

  const committed = turn("turn-1", "Tighten the editor bullet.", "Tightened the editor bullet.");
  const response: ResumeChatResponse = {
    turn: committed,
    tailoredResume: {
      id: "tr-1",
      applicationId: "app-1",
      latexSource: "",
      pdfPath: null,
      resumeJson: resume("Built the collaborative editor"),
      baseResumeJson: resume("Built the editor"),
      diffHunks: committed.changes,
      updatedAt: LATER,
    },
  };
  await settle(json(200, response));
  await render([committed]);

  expect(onCommitted).toHaveBeenCalledWith(committed);
  const cached = client.getQueryData<ApplicationDetail>(queryKeys.application("app-1"));
  expect(cached?.tailoredResume?.updatedAt).toBe(LATER);
  expect(cached?.resumeChatTurns.map((entry) => entry.id)).toEqual(["turn-1"]);
  expect(panel()?.textContent).toContain("Tightened the editor bullet.");
  expect(panel()?.textContent).toContain("1 change");
});

it("picks a running turn back up after the composer remounts mid-turn", async () => {
  await render();
  await type("Tighten the editor bullet.");
  await pressKey("Enter");
  act(() => root.unmount());
  root = createRoot(container);

  await render();
  expect(panel()?.textContent).toContain("Tighten the editor bullet.");
  expect(panel()?.textContent).toMatch(/Working for/);

  const committed = turn("turn-1", "Tighten the editor bullet.", "Tightened the editor bullet.");
  await settle(
    json(200, {
      turn: committed,
      tailoredResume: {
        id: "tr-1",
        applicationId: "app-1",
        latexSource: "",
        pdfPath: null,
        resumeJson: resume("Built the collaborative editor"),
        baseResumeJson: resume("Built the editor"),
        diffHunks: committed.changes,
        updatedAt: LATER,
      },
    }),
  );
  await render([committed]);

  expect(onCommitted).toHaveBeenCalledWith(committed);
  expect(panel()?.textContent).toContain("Tightened the editor bullet.");
});

it("restores the instruction with a one-line error when the resume went stale", async () => {
  await render();
  await type("Shorten the summary.");
  await pressKey("Enter");
  await settle(json(409, { error: "Resume changed", code: "stale" }));

  expect(panel()?.querySelector('[role="alert"]')?.textContent).toBe(
    "The resume changed since it loaded. It is reloaded now, so send again.",
  );
  expect(textarea().value).toBe("Shorten the summary.");
});

it("folds earlier turns under a count and collapses on Escape or a click outside", async () => {
  const turns = [
    turn("turn-1", "First edit.", "Did the first edit."),
    turn("turn-2", "Second edit.", "Did the second edit."),
  ];
  await render(turns);
  expect(panel()).toBeNull();

  await act(async () => textarea().focus());
  expect(panel()?.textContent).toContain("1 earlier edit");
  expect(panel()?.textContent).toContain("Did the second edit.");
  expect(panel()?.textContent).not.toContain("Did the first edit.");

  const earlier = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("earlier edit"),
  );
  await act(async () => earlier?.click());
  expect(panel()?.textContent).toContain("Did the first edit.");

  await pressKey("Escape");
  expect(panel()).toBeNull();

  await act(async () => textarea().blur());
  await act(async () => textarea().focus());
  expect(panel()).not.toBeNull();
  await act(async () => {
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  });
  expect(panel()).toBeNull();
});

it("jumps to the last edit from its change count and collapses the panel", async () => {
  await render([turn("turn-1", "First edit.", "Did the first edit.")]);
  await act(async () => textarea().focus());
  const chip = Array.from(panel()?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent === "1 change",
  );
  await act(async () => chip?.click());
  expect(onShowLastEdit).toHaveBeenCalledOnce();
  expect(panel()).toBeNull();
});

it("locks the textarea and send button with the reason when disabled", async () => {
  await render([], "Tailoring in progress");
  expect(textarea().disabled).toBe(true);
  expect(textarea().placeholder).toBe("Tailoring in progress");
  const send = container.querySelector<HTMLButtonElement>('button[aria-label="Send edit"]');
  expect(send?.disabled).toBe(true);
});
