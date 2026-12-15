import { describe, expect, it } from "vitest";
import {
  type ApplicationBucket,
  ApplicationDetailSchema,
  type ApplicationStatus,
  ApplicationStatusSchema,
  HealthResponseSchema,
  KeywordSpanSchema,
  MissionControlResponseSchema,
  ResumeValidationMetricsSchema,
  SOURCE_REGISTRY,
  SourceIdSchema,
  SseEventSchema,
  TailorResumeRequestSchema,
  TailorResumeResultSchema,
  UpdateDaemonStateRequestSchema,
  UpdateFieldAnswerRequestSchema,
  getApplicationBucket,
  isApplicationReadOnly,
} from "./index.js";

const NOW = "2026-12-05T03:00:00.000Z";

describe("SOURCE_REGISTRY submit modes", () => {
  it("submits automatically only on Greenhouse, Ashby, Lever, and Workable", () => {
    const automatic = SourceIdSchema.options.filter(
      (source) => SOURCE_REGISTRY[source].submitMode === "automatic",
    );
    expect(automatic).toEqual(["greenhouse", "ashby", "lever", "workable"]);
  });
});

describe("getApplicationBucket", () => {
  it("maps every application status to its expected bucket when prepare has started", () => {
    const expected: Record<ApplicationStatus, ApplicationBucket> = {
      needs_input: "needs_input",
      working: "working",
      submitted: "submitted",
      screening: "active",
      interviewing: "active",
      post_interview: "active",
      offer: "active",
      filtered: "filtered",
      rejected: "closed",
      withdrawn: "closed",
    };

    for (const status of ApplicationStatusSchema.options) {
      expect(getApplicationBucket({ status, dismissedAt: null, prepareStatus: "queued" })).toBe(
        expected[status],
      );
    }
  });

  it("excludes merely viewed working applications until prepare or submit starts", () => {
    expect(
      getApplicationBucket({
        status: "working",
        dismissedAt: null,
        prepareStatus: null,
        submitStatus: null,
      }),
    ).toBeNull();
    expect(
      getApplicationBucket({
        status: "working",
        dismissedAt: null,
        prepareStatus: "queued",
        submitStatus: null,
      }),
    ).toBe("working");
    expect(
      getApplicationBucket({
        status: "working",
        dismissedAt: null,
        prepareStatus: null,
        submitStatus: "queued",
      }),
    ).toBe("working");
  });

  it("closes the application of a dismissed posting whatever its status", () => {
    for (const status of ApplicationStatusSchema.options) {
      expect(getApplicationBucket({ status, dismissedAt: NOW, prepareStatus: "queued" })).toBe(
        "closed",
      );
    }
  });
});

describe("isApplicationReadOnly", () => {
  it("returns false for editable pre-submission states and true from submitted onward", () => {
    const expectedReadOnly: Record<ApplicationStatus, boolean> = {
      working: false,
      needs_input: false,
      filtered: false,
      submitted: true,
      screening: true,
      interviewing: true,
      post_interview: true,
      offer: true,
      rejected: true,
      withdrawn: true,
    };

    for (const status of ApplicationStatusSchema.options) {
      expect(isApplicationReadOnly(status)).toBe(expectedReadOnly[status]);
    }
  });
});

describe("KeywordSpanSchema", () => {
  it("accepts a span with non-negative startOffset and strictly greater endOffset", () => {
    const parsed = KeywordSpanSchema.parse({
      id: "kw-1",
      text: "TypeScript",
      kind: "matched",
      category: "technology",
      importance: "required",
      startOffset: 0,
      endOffset: 10,
    });

    expect(parsed).toEqual({
      id: "kw-1",
      text: "TypeScript",
      kind: "matched",
      category: "technology",
      importance: "required",
      startOffset: 0,
      endOffset: 10,
    });
  });

  it("rejects negative startOffset or endOffset not greater than startOffset", () => {
    expect(
      KeywordSpanSchema.safeParse({
        id: "kw-neg",
        text: "Go",
        kind: "missing",
        category: "technology",
        importance: "required",
        startOffset: -1,
        endOffset: 2,
      }).success,
    ).toBe(false);

    expect(
      KeywordSpanSchema.safeParse({
        id: "kw-equal",
        text: "Go",
        kind: "missing",
        category: "technology",
        importance: "required",
        startOffset: 5,
        endOffset: 5,
      }).success,
    ).toBe(false);

    expect(
      KeywordSpanSchema.safeParse({
        id: "kw-inverted",
        text: "Go",
        kind: "stretch",
        category: "technology",
        importance: "preferred",
        startOffset: 12,
        endOffset: 8,
      }).success,
    ).toBe(false);
  });
});

describe("API schemas", () => {
  const sampleSummary = {
    id: "app-1",
    jobPostingId: "job-1",
    company: "Acme Corp",
    companyLogoUrl: null,
    title: "Staff Software Engineer",
    source: "greenhouse" as const,
    postingUrl: "https://job-boards.greenhouse.io/acme/jobs/1",
    status: "needs_input" as const,
    needsInputReason: "review_before_submit" as const,
    filterReason: null,
    updatedAt: NOW,
    submittedAt: null,
    dismissedAt: null,
    latestStep: {
      stage: "tailor_resume" as const,
      status: "succeeded" as const,
      provider: "claude" as const,
    },
    prepareStatus: "succeeded" as const,
    submitStatus: null,
    matchScore: 84,
  };

  it("parses a complete ApplicationDetail payload", () => {
    const detail = ApplicationDetailSchema.parse({
      application: sampleSummary,
      readOnly: false,
      jobPosting: {
        id: "job-1",
        source: "greenhouse",
        boardId: null,
        externalId: "gh-991",
        company: "Acme Corp",
        companyLogoUrl: null,
        title: "Staff Software Engineer",
        location: "San Francisco, CA",
        remotePolicy: "Hybrid",
        salaryRange: "$210k - $250k",
        url: "https://boards.greenhouse.io/acme/jobs/991",
        description: "Build TypeScript services and React apps.",
        filterVerdict: "passed",
        filterReason: null,
        keywordSpans: [
          {
            id: "kw-1",
            text: "TypeScript",
            kind: "matched",
            category: "technology",
            importance: "required",
            startOffset: 6,
            endOffset: 16,
          },
        ],
        discoveredAt: NOW,
        missingSince: null,
        closure: null,
        dismissedAt: null,
      },
      tailoredResume: {
        id: "res-1",
        applicationId: "app-1",
        latexSource: "\\documentclass{article}",
        pdfPath: "/tmp/res-1.pdf",
        diffHunks: [
          {
            id: "hunk-1",
            section: "Experience",
            before: "Built backend APIs",
            after: "Built TypeScript services handling 50k RPS",
            reason: "Highlights TypeScript experience",
          },
        ],
        updatedAt: NOW,
      },
      fields: [
        {
          applicationId: "app-1",
          field: {
            key: "question_70262902",
            label: "Are you authorized to work in the US?",
            kind: "single_choice",
            required: true,
            source: "api",
            options: {
              mode: "static",
              options: [
                { id: "758609868", label: "Yes" },
                { id: "758609869", label: "No" },
              ],
            },
          },
          answer: {
            status: "ready",
            value: { kind: "choice", optionIds: ["758609868"] },
            origin: "profile",
          },
          submittedValue: null,
          updatedAt: NOW,
        },
      ],
      prepare: {
        applicationId: "app-1",
        status: "succeeded",
        error: null,
        attempts: 1,
        queuedAt: NOW,
        startedAt: NOW,
        finishedAt: NOW,
      },
      submitRun: null,
      traceSteps: [
        {
          id: "step-1",
          applicationId: "app-1",
          stage: "tailor_resume",
          status: "succeeded",
          provider: "claude",
          model: "claude-sonnet-4",
          durationMs: 1420,
          retries: 0,
          error: null,
          startedAt: NOW,
          finishedAt: NOW,
        },
      ],
      chatCounts: {
        job_posting: 1,
        resume: 2,
        answers: 0,
      },
    });

    expect(detail.application.id).toBe("app-1");
    expect(detail.chatCounts.resume).toBe(2);
  });

  it("parses HealthResponse and rejects wrong service literal", () => {
    const health = HealthResponseSchema.parse({
      status: "ok",
      service: "nightswatch-server",
      version: "0.1.0",
      authMode: "local",
      schemaVersion: 1,
      uptimeSeconds: 42.5,
    });
    expect(health.authMode).toBe("local");

    expect(
      HealthResponseSchema.safeParse({
        status: "ok",
        service: "other-service",
        version: "0.1.0",
        authMode: "local",
        schemaVersion: 1,
        uptimeSeconds: 1,
      }).success,
    ).toBe(false);
  });

  it("parses MissionControlResponse findings and their match scores", () => {
    const valid = MissionControlResponseSchema.parse({
      onboarded: true,
      daemonState: "running",
      lastVisitedAt: NOW,
      sinceLastVisited: { submitted: 2, needsInput: 1, matched: 5 },
      activity: {
        days: [{ date: "2026-04-15", count: 2 }],
        totalSubmitted: 2,
        totalMatched: 5,
        totalInterviews: 1,
      },
      usage: {
        totalTokens: 12000,
        totalRuns: 3,
        providers: [
          {
            provider: "codex",
            runs: 2,
            inputTokens: 8000,
            outputTokens: 2000,
            totalTokens: 10000,
          },
          {
            provider: "agy",
            runs: 1,
            inputTokens: 1500,
            outputTokens: 500,
            totalTokens: 2000,
          },
        ],
      },
      thisMonth: {
        submitted: 2,
        submittedDelta: 2,
        matched: 5,
        matchedDelta: 3,
      },
      needsInput: [sampleSummary],
      working: [],
      submitted: [],
      findings: [
        {
          postingId: "job-1",
          applicationId: null,
          applicationStatus: null,
          prepareStatus: null,
          company: "Stripe",
          companyLogoUrl: null,
          title: "Software Engineer, Payments",
          location: "Remote",
          remotePolicy: "remote",
          salaryRange: "$190k - $230k",
          source: "greenhouse",
          discoveredAt: NOW,
          publishedAt: null,
          match: {
            score: 72,
            breakdown: { skills: 30, relevance: 20, title: 20, freshness: 2 },
            matchedSkills: [{ slug: "typescript", label: "Typescript" }],
            missingSkills: [],
          },
        },
      ],
    });
    expect(valid.findings[0]?.match.score).toBe(72);

    const overScored = MissionControlResponseSchema.safeParse({
      ...valid,
      findings: [{ ...valid.findings[0], match: { ...valid.findings[0]?.match, score: 101 } }],
    });
    expect(overScored.success).toBe(false);
  });

  it("validates mutation request payloads", () => {
    expect(UpdateDaemonStateRequestSchema.parse({ daemonState: "paused" })).toEqual({
      daemonState: "paused",
    });
    expect(UpdateDaemonStateRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateDaemonStateRequestSchema.safeParse({ daemonState: "invalid" }).success).toBe(
      false,
    );

    expect(UpdateFieldAnswerRequestSchema.parse({ value: null })).toEqual({ value: null });
    expect(
      UpdateFieldAnswerRequestSchema.safeParse({ value: { kind: "choice", optionIds: [] } })
        .success,
    ).toBe(false);
    expect(UpdateFieldAnswerRequestSchema.safeParse({ value: "Yes" }).success).toBe(false);

    expect(TailorResumeRequestSchema.parse({})).toEqual({});
    expect(
      TailorResumeRequestSchema.parse({ provider: "claude", model: "claude-sonnet-4" }),
    ).toEqual({
      provider: "claude",
      model: "claude-sonnet-4",
    });
    expect(TailorResumeRequestSchema.safeParse({ provider: "unknown" }).success).toBe(false);
  });

  it("parses TailorResumeResult and ResumeValidationMetrics payloads", () => {
    const metrics = ResumeValidationMetricsSchema.parse({
      ok: true,
      pageCount: 1,
      fillPct: 96.4,
      remainingHeightPt: 25.9,
      remainingLines: 2,
      overflowLines: 0,
      overfullBoxes: [],
      marginIssues: [],
      overlappingText: false,
      errors: [],
      hint: "PASS: 1 page, 96.4% filled.",
    });
    expect(metrics.ok).toBe(true);

    const sampleDoc = {
      header: { name: "Alex Rivera", phone: "555-123-4567", email: "alex@example.com" },
      experience: [
        {
          id: "exp-1",
          company: "Acme",
          location: "Remote",
          roles: [
            {
              id: "role-1",
              title: "Software Engineer",
              dates: "2023 -- Present",
              bullets: [{ id: "b1", text: "Built backend APIs" }],
            },
          ],
        },
      ],
      projects: [],
      education: [],
      skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript"] }],
    };

    const result = TailorResumeResultSchema.parse({
      applicationId: "app-1",
      pdfPath: "/data/resumes/app-1.pdf",
      latexSource: "\\documentclass{article}\\begin{document}Hi\\end{document}",
      resumeJson: sampleDoc,
      baseResumeJson: sampleDoc,
      metrics,
      diffHunks: [
        {
          id: "hunk-1",
          section: "Experience",
          before: "Built backend APIs",
          after: "Built distributed TypeScript APIs",
          reason: "TAILOR: highlights TypeScript",
        },
      ],
      skippedHardSkills: [{ keyword: "Rust", reason: "Not present in candidate sources" }],
      validationAttempts: [
        {
          attempt: 1,
          ok: true,
          durationMs: 420,
          pageCount: 1,
          fillPct: 96.4,
          errors: [],
          timestamp: NOW,
        },
      ],
      toolTrace: [
        {
          kind: "validate",
          name: "resume_validate",
          summary: "PASS: 1 page, 96.4% filled",
          timestamp: NOW,
          durationMs: 420,
        },
      ],
      provider: "claude",
      model: "claude-sonnet-4",
      durationMs: 4200,
    });
    expect(result.skippedHardSkills).toHaveLength(1);
    expect(result.validationAttempts).toHaveLength(1);
  });
});

describe("SseEventSchema", () => {
  it("parses each discriminated event variant", () => {
    const events = [
      {
        type: "connected",
        timestamp: NOW,
        daemonState: "running",
      },
      {
        type: "heartbeat",
        timestamp: NOW,
      },
      {
        type: "application.updated",
        applicationId: "app-1",
        status: "submitted",
        updatedAt: NOW,
      },
      {
        type: "daemon.state_changed",
        daemonState: "paused",
        updatedAt: NOW,
      },
      {
        type: "postings.dismissal_changed",
        postingIds: ["job-1", "job-2"],
        dismissedAt: NOW,
      },
      {
        type: "postings.dismissal_changed",
        postingIds: ["job-1"],
        dismissedAt: null,
      },
      {
        type: "postings.updated",
        discoveredCount: 3,
        reopenedCount: 1,
        closedCount: 2,
        deletedCount: 0,
        updatedAt: NOW,
      },
    ];

    for (const event of events) {
      expect(SseEventSchema.parse(event)).toEqual(event);
    }
  });

  it("rejects unknown event types and mismatched variant fields", () => {
    expect(
      SseEventSchema.safeParse({
        type: "unknown.event",
        timestamp: NOW,
      }).success,
    ).toBe(false);

    expect(
      SseEventSchema.safeParse({
        type: "application.updated",
        applicationId: "app-1",
        status: "not_a_status",
        updatedAt: NOW,
      }).success,
    ).toBe(false);
  });
});
