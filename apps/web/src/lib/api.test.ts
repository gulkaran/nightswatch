import {
  ApiError,
  type ApiErrorCode,
  type FetchLike,
  completeOnboarding,
  createBoard,
  createExtensionPairingCode,
  createLinqPairingCode,
  createMobilePairingCode,
  dismissPosting,
  fetchApplicationDetail,
  fetchBoards,
  fetchGmail,
  fetchMissionControl,
  fetchNotifications,
  fetchPairedExtensions,
  fetchPairedMobileDevices,
  ingestJobUrl,
  loginWithToken,
  openFinding,
  parseSseEvent,
  preparePosting,
  replaceBaseResume,
  restorePostings,
  resumeChatConflictCode,
  reviewGmail,
  revokePairedExtension,
  revokePairedMobileDevice,
  sendLinqTestMessage,
  sendResumeChat,
  submitApplication,
  submitVerificationCode,
  syncGmail,
  testGmailConnection,
  testLinqConnection,
  updateApplicationField,
  updateDaemonState,
  updateProfileSettings,
} from "@/lib/api";
import { buildHighlightSegments } from "@/lib/highlight";
import type {
  ApplicationDetail,
  ApplicationField,
  KeywordSpan,
  MissionControlResponse,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";

interface RecordedRequest {
  url: string;
  method: string;
  body: unknown;
}

function createRecordedFetch(
  status: number,
  body: unknown,
): { fetchImpl: FetchLike; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchImpl, requests };
}

async function expectApiError(
  promise: Promise<unknown>,
  expected: { status: number; code: ApiErrorCode; message?: string | RegExp },
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  if (caught instanceof ApiError) {
    expect(caught.status).toBe(expected.status);
    expect(caught.code).toBe(expected.code);
    if (typeof expected.message === "string") {
      expect(caught.message).toBe(expected.message);
    } else if (expected.message instanceof RegExp) {
      expect(caught.message).toMatch(expected.message);
    }
  }
}

function makeMissionControlResponse(
  overrides: Partial<MissionControlResponse> = {},
): MissionControlResponse {
  return {
    onboarded: true,
    daemonState: "running",
    logoVersion: "hunter",
    lastVisitedAt: "2026-12-04T20:00:00Z",
    sinceLastVisited: { submitted: 2, needsInput: 1, matched: 5 },
    activity: {
      timezone: "America/Toronto",
      today: "2026-12-16",
      nextDayAt: "2026-12-17T05:00:00.000Z",
      days: [{ date: "2026-12-04", count: 2 }],
      totalSubmitted: 2,
      totalInterviews: 1,
    },
    usage: {
      totalTokens: 15000,
      totalRuns: 2,
      totalCostUsd: 0.25,
      providers: [
        {
          provider: "codex",
          runs: 2,
          inputTokens: 12000,
          outputTokens: 3000,
          totalTokens: 15000,
          costUsd: 0.25,
        },
      ],
      dailySeries: [
        {
          date: "2026-12-16",
          totalTokens: 15000,
          runs: 2,
          costUsd: 0.25,
          providers: [{ provider: "codex", tokens: 15000, runs: 2, costUsd: 0.25 }],
        },
      ],
    },
    thisMonth: {
      submitted: 2,
      submittedDelta: 2,
    },
    funnel: {
      submitted: 2,
      awaiting: 1,
      screening: 0,
      interviewing: 1,
      offer: 0,
      rejected: 0,
      gmailConnected: false,
    },
    needsInput: [],
    working: [],
    submitted: [],
    findings: [],
    ...overrides,
  };
}

describe("buildHighlightSegments", () => {
  it("returns empty array for empty description", () => {
    expect(buildHighlightSegments("", [])).toEqual([]);
  });

  it("splits text into plain and programmatic/extracted keyword segments with unique keys", () => {
    const text = "Build TypeScript systems with Rust and Kubernetes.";
    const spans: KeywordSpan[] = [
      {
        id: "k2",
        text: "Rust",
        kind: "programmatic",
        category: "technology",
        importance: "preferred",
        startOffset: 30,
        endOffset: 34,
      },
      {
        id: "k1",
        text: "TypeScript",
        kind: "extracted",
        category: "technology",
        importance: "required",
        startOffset: 6,
        endOffset: 16,
      },
      {
        id: "k3",
        text: "Kubernetes",
        kind: "extracted",
        category: "technology",
        importance: "implied",
        startOffset: 39,
        endOffset: 49,
      },
    ];

    const segments = buildHighlightSegments(text, spans);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);

    const keys = segments.map((segment) => segment.key);
    expect(keys.every((key) => key.length > 0)).toBe(true);
    expect(new Set(keys).size).toBe(segments.length);

    expect(segments.map(({ key: _key, ...rest }) => rest)).toEqual([
      { kind: "plain", text: "Build " },
      {
        kind: "keyword",
        spanId: "k1",
        matchKind: "extracted",
        category: "technology",
        importance: "required",
        text: "TypeScript",
      },
      { kind: "plain", text: " systems with " },
      {
        kind: "keyword",
        spanId: "k2",
        matchKind: "programmatic",
        category: "technology",
        importance: "preferred",
        text: "Rust",
      },
      { kind: "plain", text: " and " },
      {
        kind: "keyword",
        spanId: "k3",
        matchKind: "extracted",
        category: "technology",
        importance: "implied",
        text: "Kubernetes",
      },
      { kind: "plain", text: "." },
    ]);
  });

  it("skips overlapping spans and clamps out-of-range offsets without losing characters", () => {
    const text = "React <script>alert(1)</script> Node";
    const spans: KeywordSpan[] = [
      {
        id: "s1",
        text: "React",
        kind: "extracted",
        category: "technology",
        importance: "required",
        startOffset: 0,
        endOffset: 5,
      },
      {
        id: "s2",
        text: "act",
        kind: "programmatic",
        category: "domain",
        importance: "implied",
        startOffset: 2,
        endOffset: 7,
      },
      {
        id: "s3",
        text: "Node",
        kind: "programmatic",
        category: "technology",
        importance: "preferred",
        startOffset: 32,
        endOffset: 99,
      },
    ];

    const segments = buildHighlightSegments(text, spans);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(new Set(segments.map((segment) => segment.key)).size).toBe(segments.length);
    expect(segments.map(({ key: _key, ...rest }) => rest)).toEqual([
      {
        kind: "keyword",
        spanId: "s1",
        matchKind: "extracted",
        category: "technology",
        importance: "required",
        text: "React",
      },
      { kind: "plain", text: " <script>alert(1)</script> " },
      {
        kind: "keyword",
        spanId: "s3",
        matchKind: "programmatic",
        category: "technology",
        importance: "preferred",
        text: "Node",
      },
    ]);
  });
});

describe("API boundary validation", () => {
  it("throws ApiError with INVALID_RESPONSE when response violates shared schema", async () => {
    const { fetchImpl, requests } = createRecordedFetch(200, { onboarded: "not-a-boolean" });

    await expectApiError(fetchMissionControl(fetchImpl), {
      status: 502,
      code: "INVALID_RESPONSE",
      message: /Invalid mission control response/,
    });
    expect(requests).toEqual([{ url: "/api/mission-control", method: "GET", body: undefined }]);
  });

  it("propagates structured HTTP errors from mission control endpoint", async () => {
    const { fetchImpl, requests } = createRecordedFetch(503, { error: "SQLite database locked" });

    await expectApiError(fetchMissionControl(fetchImpl), {
      status: 503,
      code: "HTTP_ERROR",
      message: "SQLite database locked",
    });
    expect(requests).toEqual([{ url: "/api/mission-control", method: "GET", body: undefined }]);
  });

  it("parses valid mission control payload", async () => {
    const payload = makeMissionControlResponse();
    const { fetchImpl, requests } = createRecordedFetch(200, payload);

    const result = await fetchMissionControl(fetchImpl);
    expect(requests).toEqual([{ url: "/api/mission-control", method: "GET", body: undefined }]);
    expect(result.daemonState).toBe("running");
    expect(result.sinceLastVisited.matched).toBe(5);
  });

  it("encodes id and validates ApplicationDetail payload", async () => {
    const detail: ApplicationDetail = {
      application: {
        id: "app/1",
        jobPostingId: "job-1",
        company: "Linear",
        companyLogoUrl: null,
        title: "Staff Frontend Engineer",
        location: "Remote",
        remotePolicy: "Remote",
        salaryRange: "$210k - $250k",
        source: "ashby",
        postingUrl: "https://jobs.ashbyhq.com/linear/1",
        status: "needs_input",
        needsInputReason: "review_before_submit",
        filterReason: null,
        updatedAt: "2026-12-04T20:00:00Z",
        submittedAt: null,
        dismissedAt: null,
        prepareStatus: "succeeded",
        submitStatus: null,
        matchScore: 88,
        latestStep: null,
      },
      readOnly: false,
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
        salaryRange: "$210k - $250k",
        url: "https://jobs.ashbyhq.com/linear/1",
        description: "TypeScript and React",
        filterVerdict: "passed",
        filterReason: null,
        keywordSpans: [],
        discoveredAt: "2026-12-04T19:00:00Z",
        missingSince: null,
        closure: null,
        dismissedAt: null,
      },
      tailoredResume: null,
      resumeScore: null,
      resumeChatTurns: [],
      answersChatTurns: [],
      fields: [],
      prepare: {
        applicationId: "app/1",
        status: "succeeded",
        error: null,
        attempts: 1,
        queuedAt: "2026-12-04T19:30:00Z",
        startedAt: "2026-12-04T19:30:01Z",
        finishedAt: "2026-12-04T19:32:00Z",
      },
      submitRun: null,
      traceSteps: [],
      chatCounts: { job_posting: 0, resume: 0, answers: 0 },
    };
    const { fetchImpl, requests } = createRecordedFetch(200, detail);

    const result = await fetchApplicationDetail("app/1", fetchImpl);

    expect(requests).toEqual([
      { url: "/api/applications/app%2F1", method: "GET", body: undefined },
    ]);
    expect(result.application.company).toBe("Linear");
  });

  it("posts a Resume Composer turn and reads the code of a refused one", async () => {
    const { fetchImpl, requests } = createRecordedFetch(409, { error: "changed", code: "stale" });
    const request = {
      instruction: "Tighten the second bullet.",
      expectedUpdatedAt: "2026-12-04T20:00:00Z",
      attachments: [{ name: "notes.md", text: "Offline sync." }],
    };
    const error = await sendResumeChat("app/1", request, fetchImpl).catch((err: unknown) => err);
    expect(requests).toEqual([
      { url: "/api/applications/app%2F1/resume/chat", method: "POST", body: request },
    ]);
    expect(resumeChatConflictCode(error)).toBe("stale");

    const failed = createRecordedFetch(502, { error: "Claude exited" });
    const other = await sendResumeChat("app/1", request, failed.fetchImpl).catch((err) => err);
    expect(other).toBeInstanceOf(ApiError);
    expect(resumeChatConflictCode(other)).toBeNull();
  });

  it("sends PATCH /api/runtime for daemon state updates and validates MissionControlResponse", async () => {
    const { fetchImpl, requests } = createRecordedFetch(
      200,
      makeMissionControlResponse({ daemonState: "paused" }),
    );
    const result = await updateDaemonState({ daemonState: "paused" }, fetchImpl);

    expect(requests).toEqual([
      { url: "/api/runtime", method: "PATCH", body: { daemonState: "paused" } },
    ]);
    expect(result.daemonState).toBe("paused");
  });

  it("sends PATCH /api/settings/profile and parses profile and refiltered summary", async () => {
    const profileInput = {
      address: {
        line1: "12 Example Rd",
        line2: "Unit 3",
        city: "San Francisco",
        region: "CA",
        postalCode: "94103",
        country: "US",
        county: "San Francisco",
      },
      conflictOfInterest: "no" as const,
      fullName: "Jordan Lee",
      email: "jordan@example.com",
      location: "San Francisco, CA",
      workAuthorization: "yes" as const,
      skills: ["TypeScript", "React"],
      targetRoles: ["Staff Frontend Engineer"],
      discoveryRules: {
        targetRoles: ["Staff Frontend Engineer"],
        excludedTitleKeywords: ["Intern"],
        allowedRemotePolicies: ["remote" as const],
        targetLocations: ["United States"],
        minSalaryUsd: 200000,
      },
    };
    const responsePayload = {
      profile: {
        id: "profile-1",
        address: profileInput.address,
        conflictOfInterest: profileInput.conflictOfInterest,
        fullName: "Jordan Lee",
        email: "jordan@example.com",
        phone: "",
        location: "San Francisco, CA",
        linkedin: "",
        github: "",
        website: "",
        summary: "Staff engineer",
        yearsExperience: 8,
        salaryCurrency: "USD",
        workAuthorization: "yes",
        authorizedCountries: ["US"],
        sponsorshipNow: "no",
        sponsorshipLater: "no",
        willingToRelocate: "no",
        noticePeriod: "",
        education: [],
        skills: ["TypeScript", "React"],
        targetRoles: ["Staff Frontend Engineer"],
        discoveryRules: {
          targetRoles: ["Staff Frontend Engineer"],
          excludedTitleKeywords: ["Intern"],
          allowedRemotePolicies: ["remote"],
          targetLocations: ["United States"],
          minSalaryUsd: 200000,
        },
        updatedAt: "2026-12-15T12:00:00.000Z",
      },
      refiltered: {
        evaluatedCount: 42,
        newlyPassedCount: 5,
        newlySkippedCount: 3,
      },
    };
    const { fetchImpl, requests } = createRecordedFetch(200, responsePayload);

    const result = await updateProfileSettings(profileInput, fetchImpl);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/api/settings/profile");
    expect(requests[0]?.method).toBe("PATCH");
    expect(requests[0]?.body).toMatchObject(profileInput);
    expect(result.profile?.fullName).toBe("Jordan Lee");
    expect(result.profile?.address?.postalCode).toBe("94103");
    expect(result.profile?.conflictOfInterest).toBe("no");
    expect(result.refiltered).toEqual({
      evaluatedCount: 42,
      newlyPassedCount: 5,
      newlySkippedCount: 3,
    });
  });

  it("sends PATCH /api/applications/:id/fields/:fieldKey with a typed answer", async () => {
    const updated: ApplicationField = {
      applicationId: "app-1",
      field: {
        key: "question_65173355",
        label: "Are you legally work authorized to work in the US?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: {
          mode: "static",
          options: [
            { id: "1", label: "Yes" },
            { id: "0", label: "No" },
          ],
        },
      },
      answer: { status: "ready", value: { kind: "choice", optionIds: ["1"] }, origin: "user" },
      submittedValue: null,
      updatedAt: "2026-12-04T20:10:00Z",
    };
    const { fetchImpl, requests } = createRecordedFetch(200, updated);

    const result = await updateApplicationField(
      {
        applicationId: "app-1",
        fieldKey: "question_65173355",
        value: { kind: "choice", optionIds: ["1"] },
      },
      fetchImpl,
    );

    expect(requests).toEqual([
      {
        url: "/api/applications/app-1/fields/question_65173355",
        method: "PATCH",
        body: { value: { kind: "choice", optionIds: ["1"] } },
      },
    ]);
    expect(result.answer.origin).toBe("user");
  });

  it("queues Prepare with POST /api/postings/:id/prepare", async () => {
    const { fetchImpl, requests } = createRecordedFetch(202, {
      applicationId: "app-1",
      prepare: {
        applicationId: "app-1",
        status: "queued",
        error: null,
        attempts: 0,
        queuedAt: "2026-12-04T20:10:00Z",
        startedAt: null,
        finishedAt: null,
      },
    });
    const result = await preparePosting("job-1", fetchImpl);
    expect(requests).toEqual([
      { url: "/api/postings/job-1/prepare", method: "POST", body: undefined },
    ]);
    expect(result.prepare.status).toBe("queued");
  });

  it("queues the Submit Runner with POST /api/applications/:id/submit", async () => {
    const { fetchImpl, requests } = createRecordedFetch(202, {
      run: {
        id: "submit-1",
        applicationId: "app/1",
        trigger: "user",
        status: "queued",
        queuedAt: "2026-12-04T20:10:00Z",
      },
    });
    const result = await submitApplication("app/1", fetchImpl);
    expect(requests).toEqual([
      { url: "/api/applications/app%2F1/submit", method: "POST", body: undefined },
    ]);
    expect(result.run.status).toBe("queued");
  });

  it("surfaces the server's refusal to submit on an assisted board", async () => {
    const { fetchImpl, requests } = createRecordedFetch(409, {
      error: "Workday applications are submitted from your browser",
    });
    await expectApiError(submitApplication("app-1", fetchImpl), {
      status: 409,
      code: "HTTP_ERROR",
      message: "Workday applications are submitted from your browser",
    });
    expect(requests).toEqual([
      { url: "/api/applications/app-1/submit", method: "POST", body: undefined },
    ]);
  });

  it("sends POST /api/auth/login, POST /api/jobs/ingest-url, and POST /api/postings/:id/application, and rejects invalid onboarding before fetch", async () => {
    const login = createRecordedFetch(200, { authenticated: true, authMode: "token" });
    const loginResult = await loginWithToken({ token: "secret-token" }, login.fetchImpl);
    expect(login.requests).toEqual([
      { url: "/api/auth/login", method: "POST", body: { token: "secret-token" } },
    ]);
    expect(loginResult.authenticated).toBe(true);

    const ingest = createRecordedFetch(400, { error: "Unsupported job board URL" });
    await expectApiError(ingestJobUrl("https://example.com/nope", ingest.fetchImpl), {
      status: 400,
      code: "HTTP_ERROR",
      message: "Unsupported job board URL",
    });
    expect(ingest.requests).toEqual([
      { url: "/api/jobs/ingest-url", method: "POST", body: { url: "https://example.com/nope" } },
    ]);

    const open = createRecordedFetch(404, { error: "Posting not found" });
    await expectApiError(openFinding("job-missing", open.fetchImpl), {
      status: 404,
      code: "HTTP_ERROR",
      message: "Posting not found",
    });
    expect(open.requests).toEqual([
      { url: "/api/postings/job-missing/application", method: "POST", body: undefined },
    ]);

    const onboarding = createRecordedFetch(200, makeMissionControlResponse());
    await expectApiError(
      completeOnboarding(
        {
          profile: {
            fullName: "",
            email: "not-an-email",
            location: "",
            summary: "",
            workAuthorization: "yes",
            targetRoles: [],
            discoveryRules: {
              targetRoles: [],
              excludedTitleKeywords: [],
              allowedRemotePolicies: [],
              targetLocations: [],
              minSalaryUsd: null,
            },
          },
          baseResume: { title: "Base", content: "" },
        },
        onboarding.fetchImpl,
      ),
      {
        status: 400,
        code: "INVALID_REQUEST",
        message: /Invalid onboarding request/,
      },
    );
    expect(onboarding.requests).toEqual([]);
  });
});

describe("base resume client", () => {
  it("uploads the replacement PDF and surfaces a conversion already in progress", async () => {
    const now = "2026-12-12T07:00:00.000Z";
    const file = new File(["%PDF-1.7"], "Resume.pdf", { type: "application/pdf" });
    const accepted = createRecordedFetch(202, {
      doc: {
        id: "resume",
        kind: "base_resume",
        title: "Resume.pdf",
        content: "Jordan Lee",
        sourceUrl: null,
        updatedAt: now,
      },
      conversion: {
        id: "conv-1",
        kind: "resume_conversion",
        title: "Convert resume to LaTeX",
        status: "queued",
        provider: null,
        model: null,
        startedAt: now,
        updatedAt: now,
      },
    });
    const response = await replaceBaseResume(file, accepted.fetchImpl);
    expect(response.doc.title).toBe("Resume.pdf");
    expect(response.conversion.status).toBe("queued");
    const [request] = accepted.requests;
    expect(request).toMatchObject({ url: "/api/settings/base-resume", method: "POST" });
    expect((request?.body as FormData).get("file")).toMatchObject({ name: "Resume.pdf" });

    const refused = createRecordedFetch(409, {
      error: "Resume conversion is already in progress.",
    });
    await expectApiError(replaceBaseResume(file, refused.fetchImpl), {
      status: 409,
      code: "HTTP_ERROR",
      message: "Resume conversion is already in progress.",
    });
  });
});

describe("dismissal client", () => {
  it("dismisses a posting and restores the postings a dismissal returned", async () => {
    const dismissal = { postingIds: ["job/1"], dismissedAt: "2026-12-12T07:00:00.000Z" };
    const dismiss = createRecordedFetch(200, dismissal);
    const restore = createRecordedFetch(200, { postingIds: ["job/1"] });

    expect(await dismissPosting("job/1", dismiss.fetchImpl)).toEqual(dismissal);
    const restored = await restorePostings(dismissal.postingIds, restore.fetchImpl);
    expect(restored.postingIds).toEqual(["job/1"]);

    expect(dismiss.requests).toEqual([
      { url: "/api/postings/job%2F1/dismiss", method: "POST", body: undefined },
    ]);
    expect(restore.requests).toEqual([
      { url: "/api/postings/restore", method: "POST", body: { postingIds: ["job/1"] } },
    ]);
  });

  it("surfaces the server's refusal to dismiss a submitted application", async () => {
    const { fetchImpl, requests } = createRecordedFetch(409, {
      error: 'The application on this posting is "submitted"',
    });
    await expectApiError(dismissPosting("job-1", fetchImpl), {
      status: 409,
      code: "HTTP_ERROR",
      message: 'The application on this posting is "submitted"',
    });
    expect(requests).toEqual([
      { url: "/api/postings/job-1/dismiss", method: "POST", body: undefined },
    ]);
  });
});

describe("parseSseEvent", () => {
  it("decodes a valid JSON SSE event", () => {
    const event = {
      type: "application.updated",
      applicationId: "app-1",
      status: "submitted",
      updatedAt: "2026-12-04T20:15:00Z",
    };

    expect(parseSseEvent(JSON.stringify(event))).toEqual(event);
  });

  it("parses onboarding.agent_updated SSE events", () => {
    const raw = JSON.stringify({
      type: "onboarding.agent_updated",
      kind: "resume_research",
      run: {
        id: "res-123",
        kind: "resume_research",
        title: "Research online profiles",
        status: "running",
        provider: "claude",
        model: "claude-sonnet-4-6",
        modelLabel: "Claude Sonnet 4.6",
        stepNumber: 2,
        totalSteps: 4,
        currentStepLabel: "Reading GitHub profile",
        sources: [
          {
            id: "gh-1",
            kind: "github",
            label: "GitHub – @jordan",
            url: "https://github.com/jordan",
            status: "done",
          },
        ],
        steps: [
          {
            id: "s-1",
            label: "Reading GitHub profile",
            status: "running",
            detail: null,
            timestamp: "2026-12-07T17:00:00Z",
          },
        ],
        doneLabel: null,
        warning: null,
        error: null,
        pdfAvailable: false,
        contactSuggestions: null,
        factsCount: 0,
        resumeHash: "abc123",
        startedAt: "2026-12-07T17:00:00Z",
        updatedAt: "2026-12-07T17:00:05Z",
        finishedAt: null,
        durationMs: 5000,
      },
    });

    const parsed = parseSseEvent(raw);
    expect(parsed?.type).toBe("onboarding.agent_updated");
    if (parsed?.type === "onboarding.agent_updated") {
      expect(parsed.kind).toBe("resume_research");
      expect(parsed.run.sources).toHaveLength(1);
    }
  });

  it("returns null for malformed JSON or unknown event types", () => {
    expect(parseSseEvent("{not valid json")).toBeNull();
    expect(parseSseEvent(JSON.stringify({ type: "unknown.event" }))).toBeNull();
  });
});

describe("board catalog client", () => {
  it("sends only the set filters as query parameters", async () => {
    const { fetchImpl, requests } = createRecordedFetch(200, { boards: [], total: 0 });
    await fetchBoards({ q: "", limit: 50 }, fetchImpl);
    await fetchBoards({ q: "acme", status: "retired", limit: 50 }, fetchImpl);

    expect(
      requests.map((req) => {
        const parsed = new URL(req.url, "http://localhost");
        return {
          method: req.method,
          pathname: parsed.pathname,
          params: Object.fromEntries(parsed.searchParams.entries()),
          body: req.body,
        };
      }),
    ).toEqual([
      { method: "GET", pathname: "/api/boards", params: { limit: "50" }, body: undefined },
      {
        method: "GET",
        pathname: "/api/boards",
        params: { q: "acme", status: "retired", limit: "50" },
        body: undefined,
      },
    ]);
  });

  it("surfaces the server's error for a board that does not exist", async () => {
    const { fetchImpl, requests } = createRecordedFetch(404, {
      error: 'No Ashby board named "nope"',
    });
    await expectApiError(createBoard({ url: "https://jobs.ashbyhq.com/nope" }, fetchImpl), {
      status: 404,
      code: "HTTP_ERROR",
      message: 'No Ashby board named "nope"',
    });
    expect(requests).toEqual([
      { url: "/api/boards", method: "POST", body: { url: "https://jobs.ashbyhq.com/nope" } },
    ]);
  });
});

describe("extension pairing client", () => {
  it("issues a pairing code, lists paired browsers, and revokes one", async () => {
    const extension = {
      id: "ext-1",
      deviceName: "Chrome on MacBook",
      pairedAt: "2026-12-12T07:00:00.000Z",
      lastUsedAt: null,
    };

    const issue = createRecordedFetch(201, {
      code: "ABCD-EFGH",
      expiresAt: "2026-12-12T07:10:00.000Z",
    });
    const code = await createExtensionPairingCode(issue.fetchImpl);
    expect(code.code).toBe("ABCD-EFGH");

    const list = createRecordedFetch(200, { extensions: [extension] });
    const listed = await fetchPairedExtensions(list.fetchImpl);
    expect(listed.extensions).toEqual([extension]);

    const revoke = createRecordedFetch(200, { extensions: [] });
    const afterRevoke = await revokePairedExtension("ext/1", revoke.fetchImpl);
    expect(afterRevoke.extensions).toEqual([]);

    expect([...issue.requests, ...list.requests, ...revoke.requests]).toEqual([
      { url: "/api/connections/extensions/pairing-code", method: "POST", body: undefined },
      { url: "/api/connections/extensions", method: "GET", body: undefined },
      { url: "/api/connections/extensions/ext%2F1", method: "DELETE", body: undefined },
    ]);
  });
});

describe("mobile pairing client", () => {
  it("issues a pairing code, lists paired mobile devices, and revokes one", async () => {
    const device = {
      id: "mob-1",
      deviceName: "Alex's iPhone",
      platform: "ios" as const,
      pairedAt: "2026-12-22T02:00:00.000Z",
      lastUsedAt: null,
    };

    const issue = createRecordedFetch(201, {
      engineUrl: "https://mac.tailnet.ts.net",
      code: "WXYZ-2345",
      expiresAt: "2026-12-22T02:10:00.000Z",
    });
    const code = await createMobilePairingCode(issue.fetchImpl);
    expect(code).toEqual({
      engineUrl: "https://mac.tailnet.ts.net",
      code: "WXYZ-2345",
      expiresAt: "2026-12-22T02:10:00.000Z",
    });

    const list = createRecordedFetch(200, { devices: [device] });
    const listed = await fetchPairedMobileDevices(list.fetchImpl);
    expect(listed.devices).toEqual([device]);

    const revoke = createRecordedFetch(200, { devices: [] });
    const afterRevoke = await revokePairedMobileDevice("mob/1", revoke.fetchImpl);
    expect(afterRevoke.devices).toEqual([]);

    expect([...issue.requests, ...list.requests, ...revoke.requests]).toEqual([
      { url: "/api/connections/mobile/pairing-code", method: "POST", body: undefined },
      { url: "/api/connections/mobile", method: "GET", body: undefined },
      { url: "/api/connections/mobile/mob%2F1", method: "DELETE", body: undefined },
    ]);
  });
});

describe("verification code & Gmail test clients", () => {
  it("posts trimmed verification code to encoded application submit-code endpoint", async () => {
    const { fetchImpl, requests } = createRecordedFetch(200, { accepted: true });

    const result = await submitVerificationCode("app/42", "  A1B2C3D4  ", fetchImpl);

    expect(requests).toEqual([
      {
        url: "/api/applications/app%2F42/submit-code",
        method: "POST",
        body: { code: "A1B2C3D4" },
      },
    ]);
    expect(result).toEqual({ accepted: true });
  });

  it("rejects blank verification codes before issuing a request", async () => {
    const { fetchImpl, requests } = createRecordedFetch(200, { accepted: true });
    await expectApiError(submitVerificationCode("app-1", "   ", fetchImpl), {
      status: 400,
      code: "INVALID_REQUEST",
      message: /Invalid verification code/,
    });
    expect(requests).toEqual([]);
  });

  it("posts to /api/connections/gmail/test and parses the result", async () => {
    const payload = {
      ok: true,
      message: "Connected to imap.gmail.com",
      checkedAt: "2026-12-16T00:00:00Z",
    };
    const { fetchImpl, requests } = createRecordedFetch(200, payload);

    const result = await testGmailConnection(fetchImpl);

    expect(requests).toEqual([
      { url: "/api/connections/gmail/test", method: "POST", body: undefined },
    ]);
    expect(result).toEqual(payload);
  });
});

describe("Gmail feed", () => {
  it("fetches, syncs, links and dismisses email through the recruiting feed", async () => {
    const feed = { messages: [], applications: [] };
    const { fetchImpl, requests } = createRecordedFetch(200, feed);
    expect(await fetchGmail(fetchImpl)).toEqual(feed);
    expect(await syncGmail(fetchImpl)).toEqual(feed);
    await reviewGmail(
      "a/b",
      { action: "link", applicationId: "app-42", category: "interview" },
      fetchImpl,
    );
    await reviewGmail("a/b", { action: "dismiss" }, fetchImpl);
    expect(requests).toEqual([
      { url: "/api/gmail", method: "GET" },
      { url: "/api/gmail/sync", method: "POST" },
      {
        url: "/api/gmail/a%2Fb/review",
        method: "POST",
        body: { action: "link", applicationId: "app-42", category: "interview" },
      },
      { url: "/api/gmail/a%2Fb/review", method: "POST", body: { action: "dismiss" } },
    ]);
    expect(parseSseEvent('{"type":"gmail.updated"}')).toEqual({ type: "gmail.updated" });
  });
});

describe("Linq and Raven", () => {
  it("validates line tests, one-time codes, and test sends", async () => {
    const senderPhoneNumber = "+15550102030";
    const line = createRecordedFetch(200, {
      ok: true,
      linq: { enabled: true, senderPhoneNumber, status: "connected" },
    });
    expect((await testLinqConnection(line.fetchImpl)).linq.senderPhoneNumber).toBe(
      senderPhoneNumber,
    );
    const pairing = { code: "ABCD-1234", expiresAt: "2026-12-16T15:20:00Z", senderPhoneNumber };
    const code = createRecordedFetch(201, pairing);
    expect(await createLinqPairingCode(code.fetchImpl)).toEqual(pairing);
    const send = createRecordedFetch(200, { ok: true });
    expect(await sendLinqTestMessage(send.fetchImpl)).toEqual({ ok: true });
    expect([...line.requests, ...code.requests, ...send.requests]).toEqual(
      ["test", "pairing-code", "send-test"].map((path) => ({
        method: "POST",
        url: `/api/connections/linq/${path}`,
        body: undefined,
      })),
    );
    expect(parseSseEvent('{"type":"linq.updated"}')).toEqual({ type: "linq.updated" });
  });

  it("reports pairing failures and rejects malformed codes", async () => {
    await expectApiError(
      createLinqPairingCode(createRecordedFetch(409, { error: "Enable Linq first." }).fetchImpl),
      { status: 409, code: "HTTP_ERROR", message: "Enable Linq first." },
    );
    await expect(
      createLinqPairingCode(
        createRecordedFetch(201, {
          code: "bad",
          expiresAt: "2026-12-16T15:20:00Z",
          senderPhoneNumber: "+15550102030",
        }).fetchImpl,
      ),
    ).rejects.toThrow();
  });

  it("loads notification history", async () => {
    const recent = createRecordedFetch(200, { notifications: [] });
    expect(await fetchNotifications(recent.fetchImpl)).toEqual({ notifications: [] });
    expect(recent.requests).toEqual([
      { method: "GET", url: "/api/notifications", body: undefined },
    ]);
  });
});
