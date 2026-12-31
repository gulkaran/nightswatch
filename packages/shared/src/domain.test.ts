import { describe, expect, it } from "vitest";
import {
  type ApplicationBucket,
  type ApplicationStatus,
  ApplicationStatusSchema,
  HealthResponseSchema,
  KeywordSpanSchema,
  MissionControlResponseSchema,
  SOURCE_REGISTRY,
  SourceIdSchema,
  SseEventSchema,
  TailorResumeRequestSchema,
  TailoredResumeSchema,
  UpdateDaemonStateRequestSchema,
  UpdateFieldAnswerRequestSchema,
  defaultMaxRequiredExperienceYears,
  experienceCeilingYears,
  getApplicationBucket,
  isApplicationReadOnly,
} from "./index.js";

const NOW = "2026-12-05T03:00:00.000Z";

describe("SOURCE_REGISTRY submit modes", () => {
  it("submits automatically only on Greenhouse, Ashby, Lever, and Workable", () => {
    const automatic = SourceIdSchema.options.filter(
      (source) => SOURCE_REGISTRY[source].submitMode === "automatic",
    );
    expect(new Set(automatic)).toEqual(new Set(["greenhouse", "ashby", "lever", "workable"]));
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

describe("experienceCeilingYears", () => {
  it("allows two years of leeway, or half again as much for experienced candidates", () => {
    const ceilings = [0, 2, 3, 5, 8, 10].map((years) => [years, experienceCeilingYears(years)]);
    expect(ceilings).toEqual([
      [0, 2],
      [2, 4],
      [3, 5],
      [5, 7],
      [8, 12],
      [10, 15],
    ]);
    expect(experienceCeilingYears(2.5)).toBe(4);
  });

  it("defaults to no limit once the ceiling reaches 15 years", () => {
    expect(defaultMaxRequiredExperienceYears(9)).toBe(13);
    expect(defaultMaxRequiredExperienceYears(10)).toBeNull();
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
      kind: "extracted",
      category: "technology",
      importance: "required",
      startOffset: 0,
      endOffset: 10,
    });

    expect(parsed).toEqual({
      id: "kw-1",
      text: "TypeScript",
      kind: "extracted",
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
        kind: "extracted",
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
        kind: "programmatic",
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
        kind: "extracted",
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
    location: "San Francisco, CA",
    remotePolicy: "hybrid",
    salaryRange: "$210k - $250k",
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

  it("defaults omitted resumeJson and baseResumeJson on TailoredResume to null", () => {
    const parsed = TailoredResumeSchema.parse({
      id: "res-1",
      applicationId: "app-1",
      latexSource: "\\documentclass{article}",
      pdfPath: "/tmp/res-1.pdf",
      diffHunks: [],
      updatedAt: NOW,
    });

    expect(parsed.resumeJson).toBeNull();
    expect(parsed.baseResumeJson).toBeNull();
  });

  it("parses HealthResponse and rejects wrong service literal", () => {
    const health = HealthResponseSchema.parse({
      status: "ok",
      service: "nightswatch-server",
      version: "0.1.0",
      authMode: "local",
      schemaVersion: 1,
      uptimeSeconds: 42.5,
      revealFiles: false,
      mobileApiVersion: 1,
    });
    expect(health.authMode).toBe("local");
    expect(health.mobileApiVersion).toBe(1);

    expect(
      HealthResponseSchema.safeParse({
        status: "ok",
        service: "other-service",
        version: "0.1.0",
        authMode: "local",
        schemaVersion: 1,
        uptimeSeconds: 1,
        revealFiles: false,
        mobileApiVersion: 1,
      }).success,
    ).toBe(false);
  });

  it("parses MissionControlResponse findings and their match scores", () => {
    const valid = MissionControlResponseSchema.parse({
      onboarded: true,
      daemonState: "running",
      logoVersion: "hunter",
      lastVisitedAt: NOW,
      sinceLastVisited: { submitted: 2, needsInput: 1, matched: 5 },
      activity: {
        timezone: "America/Toronto",
        today: "2026-12-16",
        nextDayAt: "2026-12-17T05:00:00.000Z",
        days: [{ date: "2026-04-15", count: 2 }],
        totalSubmitted: 2,
        totalInterviews: 1,
      },
      usage: {
        totalTokens: 12000,
        totalRuns: 3,
        totalCostUsd: 0.42,
        providers: [
          {
            provider: "codex",
            runs: 2,
            inputTokens: 8000,
            outputTokens: 2000,
            totalTokens: 10000,
            costUsd: 0.35,
          },
          {
            provider: "agy",
            runs: 1,
            inputTokens: 1500,
            outputTokens: 500,
            totalTokens: 2000,
            costUsd: 0.07,
          },
        ],
        dailySeries: [
          {
            date: "2026-12-16",
            totalTokens: 12000,
            runs: 3,
            costUsd: 0.42,
            providers: [
              { provider: "codex", tokens: 10000, runs: 2, costUsd: 0.35 },
              { provider: "agy", tokens: 2000, runs: 1, costUsd: 0.07 },
            ],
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
        gmailConnected: true,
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
});

describe("SseEventSchema", () => {
  it("parses each discriminated event variant", () => {
    const events = [
      { type: "gmail.updated" },
      { type: "linq.updated" },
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
      {
        type: "tailor.trace_updated",
        applicationId: "app-1",
        trace: {
          runId: "run-1",
          applicationId: "app-1",
          provider: "claude",
          model: "claude-sonnet-4",
          status: "running",
          startedAt: NOW,
          updatedAt: NOW,
          finishedAt: null,
          durationMs: 250,
          inputTokens: 100,
          cachedInputTokens: 0,
          outputTokens: 50,
          totalTokens: 150,
          llmCalls: 1,
          toolCalls: 0,
          errors: 0,
          spans: [],
          error: null,
        },
      },
      {
        type: "resume_chat.progress",
        applicationId: "app-1",
        trace: {
          runId: "chat-1",
          applicationId: "app-1",
          provider: "claude",
          model: "claude-sonnet-4",
          status: "running",
          startedAt: NOW,
          updatedAt: NOW,
          finishedAt: null,
          durationMs: 80,
          inputTokens: 40,
          cachedInputTokens: 30,
          outputTokens: 10,
          totalTokens: 50,
          llmCalls: 1,
          toolCalls: 1,
          errors: 0,
          spans: [],
          error: null,
        },
      },
      {
        type: "onboarding.agent_updated",
        kind: "resume_conversion",
        run: {
          id: "agent-1",
          kind: "resume_conversion",
          title: "Convert Resume",
          status: "running",
          provider: "claude",
          model: "claude-sonnet-4",
          modelLabel: null,
          stepNumber: 1,
          totalSteps: 3,
          currentStepLabel: "Parsing PDF",
          sources: [],
          steps: [],
          doneLabel: null,
          warning: null,
          error: null,
          pdfAvailable: false,
          contactSuggestions: null,
          factsCount: 0,
          resumeHash: null,
          startedAt: NOW,
          updatedAt: NOW,
          finishedAt: null,
          durationMs: 120,
        },
      },
      {
        type: "eval.updated",
        entity: "run",
        id: "evr-1",
        updatedAt: NOW,
      },
      {
        type: "prep.updated",
        pageId: "prep-page-1",
        track: "dsa",
        updatedAt: NOW,
      },
      {
        type: "answers_chat.progress",
        applicationId: "app-1",
        phase: "editing",
        provider: "claude",
        model: "claude-sonnet-4-6",
      },
    ];

    const coveredTypes = new Set(events.map((event) => event.type));
    const schemaTypes = new Set(SseEventSchema.options.map((option) => option.shape.type.value));
    expect(coveredTypes).toEqual(schemaTypes);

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
