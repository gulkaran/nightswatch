// @vitest-environment jsdom
import type { ApplicationDetail } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingContextCard } from "./FloatingContextCard";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; className?: string }) => (
    <a href="#mock" className={props.className}>
      {children}
    </a>
  ),
}));

const NOW = "2026-12-30T18:00:00.000Z";

function makeDetail(options: {
  readOnly?: boolean;
  dismissedAt?: string | null;
  closed?: boolean;
  prepareError?: string | null;
}): ApplicationDetail {
  return {
    application: {
      id: "app-mfp-1",
      jobPostingId: "job-mfp-1",
      company: "MyFitnessPal",
      companyLogoUrl: null,
      title: "Software Engineer 2, Backend - AI Products",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      source: "greenhouse",
      postingUrl: "https://job-boards.greenhouse.io/myfitnesspal/jobs/8517760",
      status: options.readOnly ? "submitted" : "working",
      needsInputReason: null,
      filterReason: null,
      updatedAt: NOW,
      submittedAt: options.readOnly ? NOW : null,
      dismissedAt: options.dismissedAt ?? null,
      prepareStatus: "failed",
      submitStatus: null,
      matchScore: 72,
      latestStep: null,
    },
    readOnly: options.readOnly ?? false,
    jobPosting: {
      id: "job-mfp-1",
      source: "greenhouse",
      boardId: "board-gh-mfp",
      externalId: "8517760",
      company: "MyFitnessPal",
      companyLogoUrl: null,
      title: "Software Engineer 2, Backend - AI Products",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      url: "https://job-boards.greenhouse.io/myfitnesspal/jobs/8517760",
      description: "Backend engineer role",
      filterVerdict: "passed",
      filterReason: null,
      keywordSpans: [],
      discoveredAt: NOW,
      missingSince: null,
      closure: options.closed ? { closedAt: NOW, reason: "unseen" } : null,
      dismissedAt: options.dismissedAt ?? null,
    },
    tailoredResume: null,
    resumeScore: null,
    resumeChatTurns: [],
    answersChatTurns: [],
    fields: [],
    prepare: {
      applicationId: "app-mfp-1",
      status: "failed",
      error: options.prepareError ?? "ATS posting not found",
      attempts: 1,
      queuedAt: NOW,
      startedAt: NOW,
      finishedAt: NOW,
    },
    submitRun: null,
    traceSteps: [],
    chatCounts: { job_posting: 0, resume: 0, answers: 0 },
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let calls: Array<{ url: string; method: string; body?: string }>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? String(init.body) : undefined,
      });
      const payload = url.endsWith("/dismiss")
        ? { postingIds: ["job-mfp-1"], dismissedAt: NOW }
        : { postingIds: ["job-mfp-1"] };
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
});

function renderCard(detail: ApplicationDetail) {
  return act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <FloatingContextCard
          detail={detail}
          prepareAction={null}
          unprepared={true}
          activeSection="job_posting"
          onSelectSection={vi.fn()}
        />
      </QueryClientProvider>,
    );
  });
}

describe("FloatingContextCard dismiss and restore", () => {
  it("shows failed prepare error and lets the user dismiss a stuck working application", async () => {
    await renderCard(makeDetail({ closed: true }));
    expect(container.textContent).toContain("ATS posting not found");
    expect(container.textContent).not.toContain("Prepare again");

    const dismissButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Dismiss",
    );
    if (!dismissButton) throw new Error("Expected Dismiss button");

    await act(async () => {
      dismissButton.click();
    });
    expect(calls).toEqual([
      { url: "/api/postings/job-mfp-1/dismiss", method: "POST", body: undefined },
    ]);
  });

  it("offers Restore when the posting is already dismissed and hides both on read-only apps", async () => {
    await renderCard(makeDetail({ closed: true, dismissedAt: NOW }));
    const restoreButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Restore",
    );
    if (!restoreButton) throw new Error("Expected Restore button");

    await act(async () => {
      restoreButton.click();
    });
    expect(calls).toEqual([
      {
        url: "/api/postings/restore",
        method: "POST",
        body: JSON.stringify({ postingIds: ["job-mfp-1"] }),
      },
    ]);

    await renderCard(makeDetail({ readOnly: true }));
    const buttons = Array.from(container.querySelectorAll("button")).map((b) =>
      b.textContent?.trim(),
    );
    expect(buttons).not.toContain("Dismiss");
    expect(buttons).not.toContain("Restore");
  });
});
