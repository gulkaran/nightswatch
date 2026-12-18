import { queryKeys } from "@/lib/api";
import { router } from "@/router";
import type { ApplicationDetail, ResumeDocument, TailorTraceSnapshot } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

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

function detail(options: { tailored: boolean; readOnly?: boolean }): ApplicationDetail {
  return {
    application: {
      id: "app-1",
      jobPostingId: "job-1",
      company: "Linear",
      companyLogoUrl: null,
      title: "Staff Frontend Engineer",
      source: "ashby",
      postingUrl: "https://jobs.ashbyhq.com/linear/1",
      status: options.readOnly ? "submitted" : "needs_input",
      needsInputReason: options.readOnly ? null : "review_before_submit",
      filterReason: null,
      updatedAt: NOW,
      submittedAt: null,
      dismissedAt: null,
      prepareStatus: "succeeded",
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
          applicationId: "app-1",
          latexSource: "",
          pdfPath: null,
          resumeJson: resume("Built the collaborative editor"),
          baseResumeJson: resume("Built the editor"),
          diffHunks: [],
          updatedAt: NOW,
        }
      : null,
    resumeChatTurns: [],
    fields: [],
    prepare: null,
    submitRun: null,
    traceSteps: [],
    chatCounts: { job_posting: 0, resume: 0, answers: 0 },
  };
}

async function renderResume(app: ApplicationDetail, trace: TailorTraceSnapshot | null = null) {
  const instance = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: ["/apps/app-1/resume"] }),
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.missionControl, {
    onboarded: true,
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
  client.setQueryData(queryKeys.application("app-1"), app);
  client.setQueryData(queryKeys.tailorTrace("app-1"), { trace });
  await instance.load();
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
