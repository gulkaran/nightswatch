import {
  ApiError,
  type FetchLike,
  completeOnboarding,
  createBoard,
  createExtensionPairingCode,
  dismissCompany,
  dismissPosting,
  fetchApplicationDetail,
  fetchApplications,
  fetchBoards,
  fetchHealth,
  fetchMissionControl,
  fetchPairedExtensions,
  ingestJobUrl,
  loginWithToken,
  markMissionControlVisited,
  openFinding,
  parseSseEvent,
  preparePosting,
  restorePostings,
  revokePairedExtension,
  submitApplication,
  submitVerificationCode,
  testGmailConnection,
  triggerBoardScan,
  updateApplicationField,
  updateDaemonState,
  updateProfileSettings,
} from "@/lib/api";
import { buildHighlightSegments } from "@/lib/highlight";
import type {
  ApplicationDetail,
  ApplicationField,
  HealthResponse,
  KeywordSpan,
  MissionControlResponse,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";

function createJsonFetch(
  status: number,
  body: unknown,
  onRequest?: (url: string, init?: RequestInit) => void,
): FetchLike {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    onRequest?.(url, init);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

describe("buildHighlightSegments", () => {
  it("returns empty array for empty description", () => {
    expect(buildHighlightSegments("", [])).toEqual([]);
  });

  it("splits text into plain and matched/missing/stretch keyword segments", () => {
    const text = "Build TypeScript systems with Rust and Kubernetes.";
    const spans: KeywordSpan[] = [
      {
        id: "k2",
        text: "Rust",
        kind: "stretch",
        category: "technology",
        importance: "preferred",
        startOffset: 30,
        endOffset: 34,
      },
      {
        id: "k1",
        text: "TypeScript",
        kind: "matched",
        category: "technology",
        importance: "required",
        startOffset: 6,
        endOffset: 16,
      },
      {
        id: "k3",
        text: "Kubernetes",
        kind: "missing",
        category: "technology",
        importance: "implied",
        startOffset: 39,
        endOffset: 49,
      },
    ];

    const segments = buildHighlightSegments(text, spans);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(segments).toEqual([
      { kind: "plain", key: "plain-0-6", text: "Build " },
      {
        kind: "keyword",
        key: "span-k1-6-16",
        spanId: "k1",
        matchKind: "matched",
        category: "technology",
        importance: "required",
        text: "TypeScript",
      },
      { kind: "plain", key: "plain-16-30", text: " systems with " },
      {
        kind: "keyword",
        key: "span-k2-30-34",
        spanId: "k2",
        matchKind: "stretch",
        category: "technology",
        importance: "preferred",
        text: "Rust",
      },
      { kind: "plain", key: "plain-34-39", text: " and " },
      {
        kind: "keyword",
        key: "span-k3-39-49",
        spanId: "k3",
        matchKind: "missing",
        category: "technology",
        importance: "implied",
        text: "Kubernetes",
      },
      { kind: "plain", key: "plain-49-50", text: "." },
    ]);
  });

  it("skips overlapping spans and clamps out-of-range offsets without losing characters", () => {
    const text = "React <script>alert(1)</script> Node";
    const spans: KeywordSpan[] = [
      {
        id: "s1",
        text: "React",
        kind: "matched",
        category: "technology",
        importance: "required",
        startOffset: 0,
        endOffset: 5,
      },
      {
        id: "s2",
        text: "act",
        kind: "missing",
        category: "domain",
        importance: "implied",
        startOffset: 2,
        endOffset: 7,
      },
      {
        id: "s3",
        text: "Node",
        kind: "stretch",
        category: "technology",
        importance: "preferred",
        startOffset: 32,
        endOffset: 99,
      },
    ];

    const segments = buildHighlightSegments(text, spans);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(segments.filter((segment) => segment.kind === "keyword")).toHaveLength(2);
    expect(segments[1]).toEqual({
      kind: "plain",
      key: "plain-5-32",
      text: " <script>alert(1)</script> ",
    });
  });
});

describe("API boundary validation", () => {
  it("validates healthy /api/health responses", async () => {
    const payload: HealthResponse = {
      status: "ok",
      service: "nightswatch-server",
      version: "0.1.0",
      authMode: "local",
      schemaVersion: 1,
      uptimeSeconds: 42,
    };

    const result = await fetchHealth(createJsonFetch(200, payload));
    expect(result).toEqual(payload);
  });

  it("throws ApiError with INVALID_RESPONSE when response violates shared schema", async () => {
    const badFetch = createJsonFetch(200, { status: "ok", service: "wrong-service" });

    let caught: unknown;
    try {
      await fetchHealth(badFetch);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    if (caught instanceof ApiError) {
      expect(caught.code).toBe("INVALID_RESPONSE");
      expect(caught.status).toBe(502);
    }
  });

  it("propagates structured HTTP errors from mission control endpoint", async () => {
    const failingFetch = createJsonFetch(503, { error: "SQLite database locked" });

    let caught: unknown;
    try {
      await fetchMissionControl(failingFetch);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    if (caught instanceof ApiError) {
      expect(caught.code).toBe("HTTP_ERROR");
      expect(caught.status).toBe(503);
      expect(caught.message).toBe("SQLite database locked");
    }
  });

  it("parses valid mission control payload", async () => {
    const payload: MissionControlResponse = {
      onboarded: true,
      daemonState: "running",
      lastVisitedAt: "2026-12-04T20:00:00Z",
      sinceLastVisited: { submitted: 2, needsInput: 1, matched: 5 },
      activity: {
        days: [{ date: "2026-12-04", count: 2 }],
        totalSubmitted: 2,
        totalMatched: 5,
        totalInterviews: 1,
      },
      usage: {
        totalTokens: 15000,
        totalRuns: 2,
        providers: [
          {
            provider: "codex",
            runs: 2,
            inputTokens: 12000,
            outputTokens: 3000,
            totalTokens: 15000,
          },
        ],
      },
      thisMonth: {
        submitted: 2,
        submittedDelta: 2,
        matched: 5,
        matchedDelta: 5,
      },
      needsInput: [],
      working: [],
      submitted: [],
      findings: [],
    };

    const result = await fetchMissionControl(createJsonFetch(200, payload));
    expect(result.daemonState).toBe("running");
    expect(result.sinceLastVisited.matched).toBe(5);
  });

  it("encodes id and validates ApplicationDetail payload", async () => {
    let seenUrl = "";
    const detail: ApplicationDetail = {
      application: {
        id: "app/1",
        jobPostingId: "job-1",
        company: "Linear",
        companyLogoUrl: null,
        title: "Staff Frontend Engineer",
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

    const result = await fetchApplicationDetail(
      "app/1",
      createJsonFetch(200, detail, (url) => {
        seenUrl = url;
      }),
    );

    expect(seenUrl).toBe("/api/applications/app%2F1");
    expect(result.application.company).toBe("Linear");
  });

  it("sends PATCH /api/runtime for daemon state updates and validates MissionControlResponse", async () => {
    let seenUrl = "";
    let seenMethod = "";
    let seenBody = "";
    const responsePayload: MissionControlResponse = {
      onboarded: true,
      daemonState: "paused",
      lastVisitedAt: "2026-12-04T20:00:00Z",
      sinceLastVisited: { submitted: 2, needsInput: 1, matched: 5 },
      activity: {
        days: [{ date: "2026-12-04", count: 2 }],
        totalSubmitted: 2,
        totalMatched: 5,
        totalInterviews: 1,
      },
      usage: {
        totalTokens: 15000,
        totalRuns: 2,
        providers: [
          {
            provider: "codex",
            runs: 2,
            inputTokens: 12000,
            outputTokens: 3000,
            totalTokens: 15000,
          },
        ],
      },
      thisMonth: {
        submitted: 2,
        submittedDelta: 2,
        matched: 5,
        matchedDelta: 5,
      },
      needsInput: [],
      working: [],
      submitted: [],
      findings: [],
    };
    const result = await updateDaemonState(
      { daemonState: "paused" },
      createJsonFetch(200, responsePayload, (url, init) => {
        seenUrl = url;
        seenMethod = init?.method ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
      }),
    );

    expect(seenUrl).toBe("/api/runtime");
    expect(seenMethod).toBe("PATCH");
    expect(JSON.parse(seenBody)).toEqual({ daemonState: "paused" });
    expect(result.daemonState).toBe("paused");
  });

  it("sends PATCH /api/settings/profile and parses profile and refiltered summary", async () => {
    let seenUrl = "";
    let seenMethod = "";
    const responsePayload = {
      profile: {
        id: "profile-1",
        fullName: "Jordan Lee",
        email: "jordan@example.com",
        phone: "",
        location: "San Francisco, CA",
        linkedin: "",
        github: "",
        website: "",
        summary: "Staff engineer",
        yearsExperience: 8,
        experienceMinYears: 5,
        experienceMaxYears: 12,
        salaryCurrency: "USD",
        workAuthorization: "US Citizen",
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
          requiredSeniority: ["Staff"],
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

    const result = await updateProfileSettings(
      {
        fullName: "Jordan Lee",
        email: "jordan@example.com",
        location: "San Francisco, CA",
        workAuthorization: "US Citizen",
        skills: ["TypeScript", "React"],
        targetRoles: ["Staff Frontend Engineer"],
        discoveryRules: {
          targetRoles: ["Staff Frontend Engineer"],
          excludedTitleKeywords: ["Intern"],
          requiredSeniority: ["Staff"],
          allowedRemotePolicies: ["remote"],
          targetLocations: ["United States"],
          minSalaryUsd: 200000,
        },
      },
      createJsonFetch(200, responsePayload, (url, init) => {
        seenUrl = url;
        seenMethod = init?.method ?? "";
      }),
    );

    expect(seenUrl).toBe("/api/settings/profile");
    expect(seenMethod).toBe("PATCH");
    expect(result.profile?.fullName).toBe("Jordan Lee");
    expect(result.refiltered).toEqual({
      evaluatedCount: 42,
      newlyPassedCount: 5,
      newlySkippedCount: 3,
    });
  });

  it("sends PATCH /api/applications/:id/fields/:fieldKey with a typed answer", async () => {
    let seenUrl = "";
    let seenMethod = "";
    let seenBody = "";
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

    const result = await updateApplicationField(
      {
        applicationId: "app-1",
        fieldKey: "question_65173355",
        value: { kind: "choice", optionIds: ["1"] },
      },
      createJsonFetch(200, updated, (url, init) => {
        seenUrl = url;
        seenMethod = init?.method ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
      }),
    );

    expect(seenUrl).toBe("/api/applications/app-1/fields/question_65173355");
    expect(seenMethod).toBe("PATCH");
    expect(JSON.parse(seenBody)).toEqual({ value: { kind: "choice", optionIds: ["1"] } });
    expect(result.answer.origin).toBe("user");
  });

  it("queues Prepare with POST /api/postings/:id/prepare", async () => {
    let seenUrl = "";
    const result = await preparePosting(
      "job-1",
      createJsonFetch(
        202,
        {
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
        },
        (url) => {
          seenUrl = url;
        },
      ),
    );
    expect(seenUrl).toBe("/api/postings/job-1/prepare");
    expect(result.prepare.status).toBe("queued");
  });

  it("queues the Submit Runner with POST /api/applications/:id/submit", async () => {
    let seen = { url: "", method: "" };
    const result = await submitApplication(
      "app/1",
      createJsonFetch(
        202,
        {
          run: {
            id: "submit-1",
            applicationId: "app/1",
            trigger: "user",
            status: "queued",
            queuedAt: "2026-12-04T20:10:00Z",
          },
        },
        (url, init) => {
          seen = { url, method: init?.method ?? "" };
        },
      ),
    );
    expect(seen).toEqual({ url: "/api/applications/app%2F1/submit", method: "POST" });
    expect(result.run.status).toBe("queued");
  });

  it("surfaces the server's refusal to submit on an assisted board", async () => {
    await expect(
      submitApplication(
        "app-1",
        createJsonFetch(409, { error: "Workday applications are submitted from your browser" }),
      ),
    ).rejects.toThrow("Workday applications are submitted from your browser");
  });

  it("serializes query filters for GET /api/applications", async () => {
    let seenUrl = "";
    const result = await fetchApplications(
      { bucket: "needs_input", source: "greenhouse", company: "Stripe", q: "staff" },
      createJsonFetch(200, [], (url) => {
        seenUrl = url;
      }),
    );
    expect(result).toEqual([]);
    expect(seenUrl).toBe(
      "/api/applications?bucket=needs_input&source=greenhouse&company=Stripe&q=staff",
    );
  });

  it("calls POST /api/scan, POST /api/runtime/visit, POST /api/jobs/ingest-url, and POST /api/auth/login", async () => {
    const scanResult = await triggerBoardScan(
      createJsonFetch(200, {
        isFirstSync: false,
        boardsPolled: 3,
        boardsCoolingDown: 0,
        discoveredCount: 2,
        existingCount: 5,
        unreadableCount: 0,
        passedCount: 1,
        skippedCount: 1,
        createdApplicationIds: ["app-1"],
        queuedPrepareIds: ["app-1"],
        boardErrors: [],
        reopenedCount: 0,
        closedCount: 0,
        deletedCount: 0,
      }),
    );
    expect(scanResult.boardsPolled).toBe(3);

    const visitResult = await markMissionControlVisited(
      createJsonFetch(200, {
        onboarded: true,
        daemonState: "running",
        lastVisitedAt: "2026-12-07T15:00:00.000Z",
        sinceLastVisited: { submitted: 0, needsInput: 0, matched: 0 },
        activity: {
          days: [],
          totalSubmitted: 0,
          totalMatched: 0,
          totalInterviews: 0,
        },
        usage: {
          totalTokens: 0,
          totalRuns: 0,
          providers: [],
        },
        thisMonth: {
          submitted: 0,
          submittedDelta: 0,
          matched: 0,
          matchedDelta: 0,
        },
        needsInput: [],
        working: [],
        submitted: [],
        findings: [],
      }),
    );
    expect(visitResult.sinceLastVisited.submitted).toBe(0);

    const loginResult = await loginWithToken(
      { token: "secret-token" },
      createJsonFetch(200, { authenticated: true, authMode: "token" }),
    );
    expect(loginResult.authenticated).toBe(true);

    let ingestBody = "";
    await expect(
      ingestJobUrl(
        "https://example.com/nope",
        createJsonFetch(400, { error: "Unsupported job board URL" }, (_url, init) => {
          ingestBody = typeof init?.body === "string" ? init.body : "";
        }),
      ),
    ).rejects.toThrow("Unsupported job board URL");
    expect(JSON.parse(ingestBody)).toEqual({ url: "https://example.com/nope" });

    let openUrl = "";
    await expect(
      openFinding(
        "job-missing",
        createJsonFetch(404, { error: "Posting not found" }, (url) => {
          openUrl = url;
        }),
      ),
    ).rejects.toThrow("Posting not found");
    expect(openUrl).toBe("/api/postings/job-missing/application");

    await expect(
      completeOnboarding({
        profile: {
          fullName: "",
          email: "not-an-email",
          location: "",
          summary: "",
          workAuthorization: "",
          targetRoles: [],
          discoveryRules: {
            targetRoles: [],
            excludedTitleKeywords: [],
            requiredSeniority: [],
            allowedRemotePolicies: [],
            targetLocations: [],
            minSalaryUsd: null,
          },
        },
        baseResume: { title: "Base", content: "" },
      }),
    ).rejects.toThrow("Invalid onboarding request");
  });
});

describe("dismissal client", () => {
  it("dismisses a posting or a company and restores the postings a dismissal returned", async () => {
    const requests: Array<{ url: string; method?: string; body?: unknown }> = [];
    const record = (url: string, init?: RequestInit) =>
      requests.push({
        url,
        method: init?.method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
    const dismissal = { postingIds: ["job/1"], dismissedAt: "2026-12-12T07:00:00.000Z" };

    expect(await dismissPosting("job/1", createJsonFetch(200, dismissal, record))).toEqual(
      dismissal,
    );
    await dismissCompany("AT&T", createJsonFetch(200, dismissal, record));
    const restored = await restorePostings(
      dismissal.postingIds,
      createJsonFetch(200, { postingIds: ["job/1"] }, record),
    );
    expect(restored.postingIds).toEqual(["job/1"]);

    expect(requests).toEqual([
      { url: "/api/postings/job%2F1/dismiss", method: "POST", body: undefined },
      { url: "/api/companies/dismiss", method: "POST", body: { company: "AT&T" } },
      { url: "/api/postings/restore", method: "POST", body: { postingIds: ["job/1"] } },
    ]);
  });

  it("surfaces the server's refusal to dismiss a submitted application", async () => {
    await expect(
      dismissPosting(
        "job-1",
        createJsonFetch(409, { error: 'The application on this posting is "submitted"' }),
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: 'The application on this posting is "submitted"',
    });
  });
});

describe("parseSseEvent", () => {
  it("parses postings.dismissal_changed for dismissals and restores", () => {
    for (const dismissedAt of ["2026-12-12T07:00:00.000Z", null]) {
      const event = { type: "postings.dismissal_changed", postingIds: ["job-1"], dismissedAt };
      expect(parseSseEvent(JSON.stringify(event))).toEqual(event);
    }
  });

  it("parses postings.updated for board poll finding updates", () => {
    const event = {
      type: "postings.updated",
      discoveredCount: 4,
      reopenedCount: 1,
      closedCount: 2,
      deletedCount: 0,
      updatedAt: "2026-12-14T23:30:00.000Z",
    };
    expect(parseSseEvent(JSON.stringify(event))).toEqual(event);
  });

  it("parses valid SSE event envelopes", () => {
    const raw = JSON.stringify({
      type: "application.updated",
      applicationId: "app-1",
      status: "submitted",
      updatedAt: "2026-12-04T20:15:00Z",
    });

    expect(parseSseEvent(raw)).toEqual({
      type: "application.updated",
      applicationId: "app-1",
      status: "submitted",
      updatedAt: "2026-12-04T20:15:00Z",
    });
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
    const urls: string[] = [];
    const fetchImpl = createJsonFetch(200, { boards: [], total: 0 }, (url) => urls.push(url));
    await fetchBoards({ q: "", limit: 50 }, fetchImpl);
    await fetchBoards({ q: "acme", status: "retired", limit: 50 }, fetchImpl);
    expect(urls).toEqual(["/api/boards?limit=50", "/api/boards?q=acme&status=retired&limit=50"]);
  });

  it("surfaces the server's error for a board that does not exist", async () => {
    const fetchImpl = createJsonFetch(404, { error: 'No Ashby board named "nope"' });
    await expect(createBoard({ url: "https://jobs.ashbyhq.com/nope" }, fetchImpl)).rejects.toThrow(
      'No Ashby board named "nope"',
    );
  });
});

describe("extension pairing client", () => {
  it("issues a pairing code, lists paired browsers, and revokes one", async () => {
    const requests: Array<{ url: string; method?: string }> = [];
    const record = (url: string, init?: RequestInit) =>
      requests.push({ url, method: init?.method });
    const extension = {
      id: "ext-1",
      deviceName: "Chrome on MacBook",
      pairedAt: "2026-12-12T07:00:00.000Z",
      lastUsedAt: null,
    };

    const code = await createExtensionPairingCode(
      createJsonFetch(201, { code: "ABCD-EFGH", expiresAt: "2026-12-12T07:10:00.000Z" }, record),
    );
    expect(code.code).toBe("ABCD-EFGH");
    const listed = await fetchPairedExtensions(
      createJsonFetch(200, { extensions: [extension] }, record),
    );
    expect(listed.extensions).toEqual([extension]);
    const afterRevoke = await revokePairedExtension(
      "ext/1",
      createJsonFetch(200, { extensions: [] }, record),
    );
    expect(afterRevoke.extensions).toEqual([]);

    expect(requests).toEqual([
      { url: "/api/connections/extensions/pairing-code", method: "POST" },
      { url: "/api/connections/extensions", method: "GET" },
      { url: "/api/connections/extensions/ext%2F1", method: "DELETE" },
    ]);
  });
});

describe("verification code & Gmail test clients", () => {
  it("posts trimmed verification code to encoded application submit-code endpoint", async () => {
    let seenUrl = "";
    let seenMethod = "";
    let seenBody = "";

    const result = await submitVerificationCode(
      "app/42",
      "  A1B2C3D4  ",
      createJsonFetch(200, { accepted: true }, (url, init) => {
        seenUrl = url;
        seenMethod = init?.method ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
      }),
    );

    expect(seenUrl).toBe("/api/applications/app%2F42/submit-code");
    expect(seenMethod).toBe("POST");
    expect(JSON.parse(seenBody)).toEqual({ code: "A1B2C3D4" });
    expect(result).toEqual({ accepted: true });
  });

  it("rejects blank verification codes before issuing a request", async () => {
    let called = false;
    await expect(
      submitVerificationCode(
        "app-1",
        "   ",
        createJsonFetch(200, { accepted: true }, () => {
          called = true;
        }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST", status: 400 });
    expect(called).toBe(false);
  });

  it("posts to /api/connections/gmail/test and parses the result", async () => {
    let seenUrl = "";
    let seenMethod = "";
    const payload = {
      ok: true,
      message: "Connected to imap.gmail.com",
      checkedAt: "2026-12-16T00:00:00Z",
    };

    const result = await testGmailConnection(
      createJsonFetch(200, payload, (url, init) => {
        seenUrl = url;
        seenMethod = init?.method ?? "";
      }),
    );

    expect(seenUrl).toBe("/api/connections/gmail/test");
    expect(seenMethod).toBe("POST");
    expect(result).toEqual(payload);
  });
});
