// @vitest-environment jsdom
import { queryKeys } from "@/lib/api";
import { router } from "@/router";
import type {
  ApplicationDetail,
  ResumeChatTurn,
  ResumeDocument,
  TailorTraceSnapshot,
} from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const NOW = "2026-12-04T20:00:00.000Z";

function resume(text: string): ResumeDocument {
  return {
    header: { name: "Alex", phone: "555", email: "alex@example.org" },
    experience: [],
    education: [{ id: "e", school: "College", degree: "BA", dates: "2020", location: "" }],
    projects: [{ id: "p", name: "Editor", stack: "TS", bullets: [{ id: "b1", text }] }],
    skills: [],
  };
}

function lastEditTurn(): ResumeChatTurn {
  return {
    id: "turn-1",
    applicationId: "app-1",
    instruction: "Say collaborative.",
    attachments: [],
    reply: "Called the editor collaborative.",
    changes: [
      {
        id: "diff-turn-1",
        section: "Projects · Editor",
        before: "Built the shared editor",
        after: "Built the collaborative editor",
        reason: "Edited on request.",
        targetId: "b1",
        targetKind: "bullet",
        changeKind: "modified",
      },
    ],
    beforeResumeJson: resume("Built the shared editor"),
    provider: "claude",
    model: "claude-sonnet-5-5",
    createdAt: NOW,
  };
}

function detail(options: {
  tailored: boolean;
  readOnly?: boolean;
  id?: string;
  turns?: ResumeChatTurn[];
  pdfPath?: string;
  prepareStatus?: "queued" | "running" | "succeeded" | "failed" | null;
}): ApplicationDetail {
  const prepare =
    options.prepareStatus != null
      ? {
          applicationId: options.id ?? "app-1",
          status: options.prepareStatus,
          attempts: 1,
          error: null,
          queuedAt: NOW,
          startedAt: options.prepareStatus === "queued" ? null : NOW,
          finishedAt:
            options.prepareStatus === "succeeded" || options.prepareStatus === "failed"
              ? NOW
              : null,
          updatedAt: NOW,
        }
      : null;
  return {
    application: {
      id: options.id ?? "app-1",
      jobPostingId: "job-1",
      company: "Linear",
      companyLogoUrl: null,
      title: "Staff Frontend Engineer",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      source: "ashby",
      postingUrl: "https://jobs.ashbyhq.com/linear/1",
      status: options.readOnly ? "submitted" : "needs_input",
      needsInputReason: options.readOnly ? null : "review_before_submit",
      filterReason: null,
      updatedAt: NOW,
      submittedAt: null,
      dismissedAt: null,
      prepareStatus: options.prepareStatus ?? "succeeded",
      submitStatus: null,
      matchScore: 88,
      latestStep: null,
    },
    readOnly: options.readOnly ?? false,
    jobPosting: {
      id: "job-1",
      source: "ashby",
      boardId: "board-ashby-linear",
      externalId: "ext-1",
      company: "Linear",
      companyLogoUrl: null,
      title: "Staff Frontend Engineer",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      url: "https://jobs.ashbyhq.com/linear/1",
      description: "TypeScript and React",
      filterVerdict: "passed",
      filterReason: null,
      keywordSpans: [],
      discoveredAt: NOW,
      missingSince: null,
      closure: null,
      dismissedAt: null,
    },
    tailoredResume: options.tailored
      ? {
          id: "tr-1",
          applicationId: options.id ?? "app-1",
          latexSource: "",
          pdfPath: options.pdfPath ?? null,
          resumeJson: resume("Built the collaborative editor"),
          baseResumeJson: resume("Built the editor"),
          diffHunks: [],
          updatedAt: NOW,
        }
      : null,
    resumeScore: options.tailored
      ? {
          before: 65,
          after: 81,
          beforeBreakdown: { skills: 20, relevance: 15, title: 15, freshness: 15 },
          afterBreakdown: { skills: 32, relevance: 19, title: 15, freshness: 15 },
        }
      : null,
    resumeChatTurns: options.turns ?? [],
    answersChatTurns: [],
    fields: [],
    prepare,
    submitRun: null,
    traceSteps: [],
    chatCounts: { job_posting: 0, resume: 0, answers: 0 },
  };
}

async function setup(
  apps: ApplicationDetail[],
  trace: TailorTraceSnapshot | null = null,
  initialPath?: string,
) {
  const instance = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({
      initialEntries: [initialPath ?? `/apps/${apps[0]?.application.id}/resume`],
    }),
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.missionControl, {
    onboarded: true,
    logoVersion: "hunter",
    needsInput: [],
    working: [],
    submitted: [],
  });
  client.setQueryData(queryKeys.settings, {
    logoVersion: "hunter",
    settings: { connections: {} },
    connectionSecrets: {},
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
  for (const app of apps) {
    client.setQueryData(queryKeys.application(app.application.id), app);
    client.setQueryData(queryKeys.tailorTrace(app.application.id), { trace });
  }
  await instance.load();
  return { instance, client };
}

async function renderResume(app: ApplicationDetail, trace: TailorTraceSnapshot | null = null) {
  const { instance, client } = await setup([app], trace);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RouterProvider router={instance} />
    </QueryClientProvider>,
  );
}

function composerTextarea(html: string): string | undefined {
  return html.match(/<textarea[^>]*aria-label="Ask for a resume edit"[^>]*>/)?.[0];
}

it("offers the composer on an editable tailored resume, routed to the tailor_resume model", async () => {
  const html = await renderResume(detail({ tailored: true }));
  const textarea = composerTextarea(html);
  expect(textarea).toBeDefined();
  expect(textarea).not.toMatch(/ disabled=""/);
  expect(textarea).toContain('placeholder="Ask for an edit…"');
  expect(html).toContain('aria-label="Attach text files"');
  expect(html).toContain('aria-label="Send edit"');
  expect(html).toContain("claude-sonnet-5-5");
  expect(html).not.toMatch(/mic|voice/i);
});

it("hides the composer until the resume is tailored", async () => {
  const html = await renderResume(detail({ tailored: false }));
  expect(html).toContain("No tailored resume");
  expect(composerTextarea(html)).toBeUndefined();
});

it("disables the composer with a reason on a read-only application", async () => {
  const textarea = composerTextarea(await renderResume(detail({ tailored: true, readOnly: true })));
  expect(textarea).toMatch(/ disabled=""/);
  expect(textarea).toContain('placeholder="This application is read-only"');
});

it("disables the composer while a full tailor runs", async () => {
  const trace = {
    runId: "run-1",
    applicationId: "app-1",
    provider: "claude",
    model: null,
    status: "running",
    startedAt: NOW,
    updatedAt: NOW,
    finishedAt: null,
    durationMs: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    llmCalls: 0,
    toolCalls: 0,
    errors: 0,
    spans: [],
    error: null,
  } satisfies TailorTraceSnapshot;
  const textarea = composerTextarea(await renderResume(detail({ tailored: true }), trace));
  expect(textarea).toMatch(/ disabled=""/);
  expect(textarea).toContain('placeholder="Tailoring in progress"');
});

async function mountResume(
  apps: ApplicationDetail[],
  fetch: (url: string, init?: RequestInit) => Promise<Response> = () => new Promise(() => {}),
  options?: { trace?: TailorTraceSnapshot | null; initialPath?: string },
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  vi.stubGlobal("fetch", fetch);
  const { instance, client } = await setup(apps, options?.trace ?? null, options?.initialPath);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={instance} />
      </QueryClientProvider>,
    ),
  );
  const button = (name: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (element) => element.textContent?.trim() === name,
    );
  return {
    instance,
    client,
    container,
    button,
    click: (name: string) => act(async () => button(name)?.click()),
    diffText: () =>
      container.querySelector('section[aria-label="Inline resume diff"]')?.textContent,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

it("offers the diff against the last edit only once there is an edit", async () => {
  const view = await mountResume([detail({ tailored: true })]);
  try {
    expect(view.button("vs base")?.getAttribute("aria-pressed")).toBe("true");
    expect(view.button("vs last edit")?.disabled).toBe(true);
  } finally {
    view.unmount();
  }
});

it("switches the diff between the base and the last edit", async () => {
  const view = await mountResume([detail({ tailored: true, turns: [lastEditTurn()] })]);
  try {
    expect(view.diffText()).not.toContain("shared");
    await view.click("vs last edit");
    expect(view.button("vs last edit")?.getAttribute("aria-pressed")).toBe("true");
    expect(view.diffText()).toContain("shared");
    await view.click("vs base");
    expect(view.diffText()).not.toContain("shared");
  } finally {
    view.unmount();
  }
});

it("jumps from the composer's change count to the diff against the last edit", async () => {
  const view = await mountResume([detail({ tailored: true, turns: [lastEditTurn()] })]);
  try {
    await view.click("PDF");
    expect(view.diffText()).toBeUndefined();
    const textarea = view.container.querySelector("textarea");
    await act(async () => textarea?.focus());
    await view.click("1 change");
    expect(view.button("Diff")?.getAttribute("aria-selected")).toBe("true");
    expect(view.button("vs last edit")?.getAttribute("aria-pressed")).toBe("true");
    expect(view.diffText()).toContain("shared");
  } finally {
    view.unmount();
  }
});

it("compares against the base again on another application", async () => {
  const view = await mountResume([
    detail({ tailored: true, turns: [lastEditTurn()] }),
    detail({ tailored: true, id: "app-2", turns: [lastEditTurn()] }),
  ]);
  try {
    await view.click("vs last edit");
    await act(async () => {
      await view.instance.navigate({ to: "/apps/$id/resume", params: { id: "app-2" } });
    });
    expect(view.button("vs base")?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    view.unmount();
  }
});

it("shows the resume PDF in Finder only when the server shares this Mac", async () => {
  const pdfPath = "resumes/app-1/Alex-Rivera-Resume.pdf";
  const server = (revealFiles: boolean) =>
    vi.fn(async (url: string, _init?: RequestInit) =>
      url === "/api/health"
        ? Response.json({
            status: "ok",
            service: "nightswatch-server",
            version: "0.1.0",
            authMode: "local",
            schemaVersion: 1,
            uptimeSeconds: 1,
            revealFiles,
            mobileApiVersion: 1,
          })
        : new Promise<Response>(() => {}),
    );

  const remote = await mountResume([detail({ tailored: true, pdfPath })], server(false));
  try {
    await remote.click("PDF");
    expect(remote.button("Show in Finder")).toBeUndefined();
  } finally {
    remote.unmount();
  }

  const fetch = server(true);
  const local = await mountResume([detail({ tailored: true, pdfPath })], fetch);
  try {
    expect(local.button("Show in Finder")).toBeUndefined();
    await local.click("PDF");
    expect(local.button("Show in Finder")).toBeDefined();
    await local.click("Show in Finder");
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/applications/app-1/resume/reveal", {
        method: "POST",
      }),
    );
  } finally {
    local.unmount();
  }
});

it("shows preparing state instead of empty state while Prepare is queued or running", async () => {
  const html = await renderResume(detail({ tailored: false, prepareStatus: "running" }));
  expect(html).toContain("Preparing application");
  expect(html).not.toContain("No tailored resume has been generated");
});

it("refetches application detail when a succeeded trace lands without observing running first", async () => {
  const succeededTrace: TailorTraceSnapshot = {
    runId: "run-done",
    applicationId: "app-1",
    provider: "claude",
    model: null,
    status: "succeeded",
    startedAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    durationMs: 1200,
    inputTokens: 100,
    cachedInputTokens: 0,
    outputTokens: 50,
    totalTokens: 150,
    llmCalls: 1,
    toolCalls: 0,
    errors: 0,
    spans: [],
    error: null,
  };
  const refreshed = detail({ tailored: true, pdfPath: "resumes/app-1/Alex.pdf" });
  const requestedUrls: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    requestedUrls.push(url);
    if (url === "/api/applications/app-1") {
      return Response.json(refreshed);
    }
    if (url === "/api/applications/app-1/tailor/trace") {
      return Response.json({ trace: succeededTrace });
    }
    return new Promise<Response>(() => {});
  });

  const view = await mountResume([detail({ tailored: false })], fetchMock, {
    trace: succeededTrace,
  });
  try {
    await vi.waitFor(() => {
      expect(requestedUrls).toContain("/api/applications/app-1");
      expect(view.button("PDF")).toBeDefined();
    });
    expect(view.container.textContent).not.toContain("No tailored resume has been generated");
  } finally {
    view.unmount();
  }
});

it("shows the programmatic tailoring score delta beside the Tailored Resume header", async () => {
  const fetchMock = vi.fn(async () => new Promise<Response>(() => {}));
  const view = await mountResume([detail({ tailored: true })], fetchMock);
  try {
    expect(view.container.textContent).toContain("Tailored Resume");
    expect(view.container.textContent).toContain("65");
    expect(view.container.textContent).toContain("81");
    expect(view.container.textContent).toContain("(+16)");
  } finally {
    view.unmount();
  }
});

it("does not mount ResumeSection or fetch /tailor/trace while viewing only the job posting", async () => {
  const requestedUrls: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    requestedUrls.push(url);
    return new Promise<Response>(() => {});
  });

  const view = await mountResume([detail({ tailored: true })], fetchMock, {
    initialPath: "/apps/app-1",
  });
  try {
    expect(requestedUrls.some((url) => url.includes("/tailor/trace"))).toBe(false);
    expect(view.container.textContent).not.toContain("Tailored Resume");
  } finally {
    view.unmount();
  }
});
