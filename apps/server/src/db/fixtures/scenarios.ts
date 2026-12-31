import {
  type AgentTailorChangeNote,
  type AppSettings,
  type ApplicationField,
  ApplicationFieldSchema,
  ApplicationStatusSchema,
  type Board,
  BoardSchema,
  type BoardTarget,
  type ChatMessage,
  ChatMessageSchema,
  type DaemonState,
  DaemonStateSchema,
  DiscoveryFilterRulesSchema,
  type FieldAnswer,
  type FieldOptions,
  type FormField,
  type JobPosting,
  JobPostingSchema,
  type KeywordCategory,
  type KeywordImportance,
  type KeywordMatchKind,
  type KeywordSpan,
  KeywordSpanSchema,
  type KnowledgeDoc,
  KnowledgeDocSchema,
  NeedsInputReasonSchema,
  PREP_ROOT_PAGE_IDS,
  type ResumeChatTurn,
  ResumeChatTurnSchema,
  type ResumeDocument,
  ResumeDocumentSchema,
  type ResumeEditOp,
  SOURCE_REGISTRY,
  type SeedScenario,
  SeedScenarioSchema,
  type SourceId,
  type TailoredResume,
  TailoredResumeSchema,
  type TraceStep,
  TraceStepSchema,
  UNRESOLVED_ANSWER,
  YesNoUnknownSchema,
  appendChildPageNode,
  applyResumeOps,
  buildDsaProblemDoc,
  buildSystemDesignStarterDoc,
  carryResumeDiffReasons,
  createEmptyPrepDoc,
  diffResumeDocuments,
  extractPlainTextFromPrepDoc,
  preparedNeedsInputReason,
  scoreToLetterGrade,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { BOARD_INSERT_BATCH_SIZE, boardIdFor } from "../../boards/repo.js";
import { CURATED_STARTER_BOARDS, getStarterBoards } from "../../boards/starter.js";
import {
  STARTER_DATASET_DEFAULTS,
  defaultPromptForStage,
  getStarterFixturesForStage,
  hashPrompt,
  scoreDraftedAnswers,
  scoreExtractedKeywords,
  scoreTailoredResume,
} from "../../evals/index.js";
import { postingExperience } from "../../pipeline/experience.js";
import { ensurePrepRootPages } from "../../prep/repo.js";
import { renderResumeTex } from "../../resume/renderer.js";
import { updateAppSettings } from "../../settings/index.js";
import { tagPendingPostings } from "../../skills/match.js";
import type { AppDatabase, SqliteDatabase } from "../client.js";
import { listApplicationFields } from "../fields-repo.js";
import { insertPostingWithDescription } from "../posting-storage.js";
import { insertResumeChatTurn } from "../resume-chat-repo.js";
import {
  aiUsage,
  appSettings,
  applicationFields,
  applications,
  assistantMessages,
  boards,
  candidateEvidenceBank,
  candidateProfiles,
  chatMessages,
  companyLogos,
  connectionSecrets,
  evalComparisonEntries,
  evalComparisons,
  evalDatasetCases,
  evalDatasets,
  evalRunCases,
  evalRuns,
  jobPostings,
  knowledgeDocs,
  linqPairingCodes,
  notifications,
  onboardingAgentRuns,
  onboardingResumeSources,
  prepDiagrams,
  prepDsaMeta,
  prepPages,
  prepareJobs,
  resumeChatTurns,
  runtimeState,
  stageModelRoutes,
  stagePrompts,
  submitRuns,
  tailorTraces,
  tailoredResumes,
  traceSteps,
} from "../schema.js";
import {
  ASHBY_OPENAI_FORM,
  GREENHOUSE_DISCORD_FORM,
  WORKABLE_HUGGINGFACE_FORM,
} from "./submit-forms.js";

const CandidateProfileSeedSchema = z.object({
  id: z.string().min(1),
  fullName: z.string().min(1),
  email: z.string().email(),
  location: z.string().min(1),
  summary: z.string().min(1),
  workAuthorization: YesNoUnknownSchema,
  /** Stored with the profile's details. Only the ready-to-submit candidate gives one. */
  phone: z.string().optional(),
  targetRoles: z.array(z.string().min(1)).min(1),
  discoveryRules: DiscoveryFilterRulesSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
type CandidateProfileSeed = z.infer<typeof CandidateProfileSeedSchema>;

const ApplicationSeedSchema = z.object({
  id: z.string().min(1),
  jobPostingId: z.string().min(1),
  status: ApplicationStatusSchema,
  needsInputReason: NeedsInputReasonSchema.nullable(),
  submittedAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
type ApplicationSeed = z.infer<typeof ApplicationSeedSchema>;

const YES_NO_OPTIONS: FieldOptions = {
  mode: "static",
  options: [
    { id: "1", label: "Yes" },
    { id: "0", label: "No" },
  ],
};

/** One prepared form field. A submitted one records the answer as what the page held. */
function seedField(
  applicationId: string,
  updatedAt: string,
  input: { field: FormField; answer: FieldAnswer; submitted?: boolean },
): ApplicationField {
  return ApplicationFieldSchema.parse({
    applicationId,
    field: input.field,
    answer: input.answer,
    submittedValue: input.submitted ? input.answer.value : null,
    updatedAt,
  });
}

interface ScenarioDataset {
  runtime: {
    onboarded: boolean;
    firstSyncCompleted: boolean;
    daemonState: DaemonState;
    lastVisitedAt: string | null;
    updatedAt: string;
  };
  settings: Pick<AppSettings, "autoPrepare" | "autoSubmit">;
  profiles: CandidateProfileSeed[];
  knowledgeDocs: KnowledgeDoc[];
  boards: Board[];
  jobPostings: JobPosting[];
  applications: ApplicationSeed[];
  tailoredResumes: TailoredResume[];
  resumeChatTurns: ResumeChatTurn[];
  fields: ApplicationField[];
  traceSteps: TraceStep[];
  chatMessages: ChatMessage[];
}

export type ScenarioCatalogMode = "full" | "curated";

export interface SeedScenarioOptions {
  catalog?: ScenarioCatalogMode;
}

export interface SeedResult {
  scenario: SeedScenario;
  counts: {
    profiles: number;
    knowledgeDocs: number;
    boards: number;
    jobPostings: number;
    applications: number;
    tailoredResumes: number;
    fields: number;
    traceSteps: number;
    chatMessages: number;
  };
}

function buildKeywordSpan(
  description: string,
  id: string,
  text: string,
  kind: KeywordMatchKind = "extracted",
  category: KeywordCategory = "technology",
  importance: KeywordImportance = "required",
): KeywordSpan {
  const startOffset = description.indexOf(text);
  if (startOffset === -1) {
    throw new Error(`Keyword span text "${text}" not found in job description for ${id}`);
  }
  return KeywordSpanSchema.parse({
    id,
    text,
    kind,
    category,
    importance,
    startOffset,
    endOffset: startOffset + text.length,
  });
}

function createBaseProfile(): CandidateProfileSeed {
  return CandidateProfileSeedSchema.parse({
    id: "profile-alex-rivera",
    fullName: "Alex Rivera",
    email: "alex.rivera@example.com",
    location: "San Francisco, CA",
    summary:
      "Staff frontend and full-stack engineer specializing in TypeScript, React design systems, real-time collaborative workspaces, and high-throughput web platforms.",
    workAuthorization: "yes",
    targetRoles: [
      "Staff Frontend Engineer",
      "Senior Product Engineer",
      "Design Engineer",
      "Full-Stack Engineer",
    ],
    discoveryRules: {
      targetRoles: [
        "Frontend Engineer",
        "Product Engineer",
        "Design Engineer",
        "Full-Stack Engineer",
      ],
      excludedTitleKeywords: ["Intern", "Embedded", "Kernel", "Firmware", "Sales"],
      allowedRemotePolicies: ["remote", "hybrid"],
      targetLocations: ["San Francisco", "New York", "United States", "US"],
      minSalaryUsd: 180_000,
      maxRequiredExperienceYears: 9,
    },
    updatedAt: "2026-04-15T16:00:00.000Z",
  });
}

export const SEED_BASE_RESUME_DOC: ResumeDocument = ResumeDocumentSchema.parse({
  header: {
    name: "Alex Rivera",
    phone: "415-555-0192",
    email: "alex.rivera@example.com",
    linkedin: "linkedin.com/in/alexrivera",
    github: "github.com/alexrivera",
    website: "alexrivera.dev",
  },
  experience: [
    {
      id: "exp-northstar",
      company: "Northstar Cloud",
      location: "San Francisco, CA",
      roles: [
        {
          id: "role-staff-fe",
          title: "Staff Frontend Engineer",
          dates: "Mar 2023 -- Present",
          bullets: [
            {
              id: "b1",
              text: "Led frontend architecture for a multi-tenant developer console serving **450K weekly active engineers** using TypeScript and React.",
            },
            {
              id: "b2",
              text: "Built an accessible TypeScript and React design system adopted across **18 product squads**, cutting UI regressions by **62%**.",
            },
            {
              id: "b3",
              text: "Reduced p95 checkout and dashboard latency from **840ms to 190ms** through streaming SSR, incremental hydration, and SQLite local caching.",
            },
            {
              id: "b4",
              text: "Mentored **9 engineers** across frontend platform, WCAG AA accessibility, and GraphQL API boundaries.",
            },
          ],
        },
        {
          id: "role-sr-fe",
          title: "Senior Frontend Engineer",
          dates: "Jun 2020 -- Feb 2023",
          bullets: [
            {
              id: "b5",
              text: "Engineered payment form rendering and edge telemetry pipelines using TypeScript, OpenTelemetry traces, and resilient retry queues, maintaining **99.99% uptime**.",
            },
            {
              id: "b6",
              text: "Shipped keyboard-first command palettes and real-time workspace synchronization for **120K+ daily active users**.",
            },
            {
              id: "b6b",
              text: "Authored frontend performance budgets and bundle-splitting pipelines that cut initial JS payloads by **44%** across 12 web apps.",
            },
          ],
        },
      ],
    },
    {
      id: "exp-meridian",
      company: "Meridian Labs",
      location: "Seattle, WA",
      roles: [
        {
          id: "role-swe",
          title: "Software Engineer",
          dates: "Jul 2018 -- May 2020",
          bullets: [
            {
              id: "b7",
              text: "Built Node.js and PostgreSQL analytics APIs powering customer reporting dashboards across **400+ enterprise accounts**.",
            },
            {
              id: "b8",
              text: "Automated CI visual regression testing with Playwright, cutting release hotfixes by **48%**.",
            },
            {
              id: "b8b",
              text: "Migrated legacy REST endpoints to typed GraphQL schemas with persisted queries, reducing client over-fetching by **55%**.",
            },
          ],
        },
      ],
    },
  ],
  projects: [
    {
      id: "p1",
      name: "SyncCanvas",
      stack: "TypeScript, React 19, SQLite FTS5, Tailwind CSS",
      link: "https://alexrivera.dev/systems",
      bullets: [
        {
          id: "b9",
          text: "Built a local-first collaborative canvas editor with CRDT synchronization, SQLite FTS5 indexing, and sub-**16ms** frame budgets.",
        },
        {
          id: "b9b",
          text: "Implemented offline-first optimistic mutations with deterministic conflict resolution and **100%** keyboard accessibility.",
        },
      ],
    },
    {
      id: "p2",
      name: "TraceLens",
      stack: "TypeScript, OpenTelemetry, Node.js, React",
      link: "https://github.com/alexrivera/tracelens",
      bullets: [
        {
          id: "b10",
          text: "Designed a streaming waterfall trace viewer ingesting **250K spans/min** with zero-jank virtualized rendering.",
        },
        {
          id: "b10b",
          text: "Added structured span filtering and p95 latency flamegraphs used by **60+ engineers** to debug production regressions.",
        },
      ],
    },
  ],
  education: [
    {
      id: "edu-uw",
      school: "University of Washington",
      location: "Seattle, WA",
      degree: "B.S. in Computer Science",
      dates: "Sep 2014 -- Jun 2018",
      gpa: "3.9/4.0",
      details:
        "Relevant Coursework: Distributed Systems, Operating Systems, Databases, Human-Computer Interaction.",
    },
  ],
  skills: [
    {
      id: "sk-lang",
      category: "Languages",
      items: ["TypeScript", "JavaScript", "SQL", "Python", "HTML/CSS"],
    },
    {
      id: "sk-fw",
      category: "Frameworks & UI",
      items: ["React", "Next.js", "Tailwind CSS", "Node.js", "GraphQL", "Playwright"],
    },
    {
      id: "sk-infra",
      category: "Infrastructure & Tools",
      items: ["SQLite", "PostgreSQL", "OpenTelemetry", "Docker", "Git"],
    },
  ],
});

function buildSeedTailoredResume(input: {
  id: string;
  applicationId: string;
  pdfPath: string | null;
  updatedAt: string;
  ops: ResumeEditOp[];
  notes: AgentTailorChangeNote[];
}): TailoredResume {
  const tailored = applyResumeOps(SEED_BASE_RESUME_DOC, input.ops);
  return TailoredResumeSchema.parse({
    id: input.id,
    applicationId: input.applicationId,
    latexSource: renderResumeTex(tailored),
    pdfPath: input.pdfPath,
    resumeJson: tailored,
    baseResumeJson: SEED_BASE_RESUME_DOC,
    diffHunks: diffResumeDocuments(SEED_BASE_RESUME_DOC, tailored, input.notes),
    updatedAt: input.updatedAt,
  });
}

/** Replays committed Resume Composer turns on a seeded tailored resume. */
function buildSeedChatThread(
  initial: TailoredResume,
  turns: readonly {
    id: string;
    instruction: string;
    reply: string;
    ops: ResumeEditOp[];
    createdAt: string;
  }[],
): { resume: TailoredResume; turns: ResumeChatTurn[] } {
  const startDoc = initial.resumeJson ?? SEED_BASE_RESUME_DOC;
  let current = startDoc;
  const committed = turns.map((turn) => {
    const before = current;
    current = applyResumeOps(before, turn.ops);
    return ResumeChatTurnSchema.parse({
      id: turn.id,
      applicationId: initial.applicationId,
      instruction: turn.instruction,
      attachments: [],
      reply: turn.reply,
      changes: diffResumeDocuments(before, current),
      beforeResumeJson: before,
      provider: "claude",
      model: "claude-sonnet-5-5",
      createdAt: turn.createdAt,
    });
  });
  return {
    resume: TailoredResumeSchema.parse({
      ...initial,
      latexSource: renderResumeTex(current),
      resumeJson: current,
      diffHunks: carryResumeDiffReasons(
        initial.diffHunks,
        diffResumeDocuments(SEED_BASE_RESUME_DOC, current),
      ),
      updatedAt: turns.at(-1)?.createdAt ?? initial.updatedAt,
    }),
    turns: committed,
  };
}

function createBaseKnowledgeDocs(): KnowledgeDoc[] {
  return [
    KnowledgeDocSchema.parse({
      id: "doc-base-resume",
      kind: "base_resume",
      title: "Alex_Rivera_Resume.pdf",
      content: JSON.stringify(SEED_BASE_RESUME_DOC, null, 2),
      sourceUrl: "resumes/base-resume.pdf",
      updatedAt: "2026-04-14T12:00:00.000Z",
    }),
    KnowledgeDocSchema.parse({
      id: "doc-story-latency",
      kind: "story",
      title: "Checkout Latency and Observability Overhaul",
      content:
        "Redesigned payment form rendering and edge telemetry pipelines using TypeScript, OpenTelemetry traces, and resilient retry queues. Improved global conversion by 3.4% while maintaining 99.99% uptime during peak traffic events.",
      sourceUrl: null,
      updatedAt: "2026-04-14T14:30:00.000Z",
    }),
    KnowledgeDocSchema.parse({
      id: "doc-portfolio-systems",
      kind: "portfolio_snapshot",
      title: "Interactive Design Systems and Local-First Sync Architecture",
      content:
        "Open-source showcase covering accessible keyboard-first command palettes, CRDT synchronization, SQLite FTS5 indexing, and zero-jank canvas editors built with React 19 and Tailwind CSS.",
      sourceUrl: "https://alexrivera.dev/systems",
      updatedAt: "2026-04-15T09:15:00.000Z",
    }),
  ];
}

function buildStripeBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  resume: TailoredResume;
  fields: ApplicationField[];
  steps: TraceStep[];
  chats: ChatMessage[];
} {
  const description =
    "Stripe is hiring a Staff Frontend Engineer to lead our Payments Dashboard and Checkout Elements platform. You will architect TypeScript and React interfaces used by millions of businesses, drive sub-200ms p95 latency, partner on accessible design systems, and build resilient observability for global payment flows. Experience with WebAssembly cryptography is a plus.";

  const posting = JobPostingSchema.parse({
    id: "job-stripe-staff-fe",
    source: "greenhouse",
    boardId: "board-greenhouse-stripe",
    externalId: "gh-stripe-77412",
    company: "Stripe",
    companyLogoUrl: null,
    title: "Staff Frontend Engineer",
    location: "San Francisco, CA",
    remotePolicy: "Hybrid",
    salaryRange: "$240k - $310k + equity",
    url: "https://boards.greenhouse.io/stripe/jobs/77412",
    description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(
        description,
        "kw-stripe-1",
        "TypeScript",
        "extracted",
        "technology",
        "required",
      ),
      buildKeywordSpan(description, "kw-stripe-2", "React", "extracted", "technology", "required"),
      buildKeywordSpan(
        description,
        "kw-stripe-3",
        "design systems",
        "extracted",
        "domain",
        "required",
      ),
      buildKeywordSpan(
        description,
        "kw-stripe-4",
        "observability",
        "extracted",
        "domain",
        "preferred",
      ),
      buildKeywordSpan(
        description,
        "kw-stripe-5",
        "WebAssembly cryptography",
        "extracted",
        "technology",
        "preferred",
      ),
    ],
    discoveredAt: "2026-04-15T18:10:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-stripe-staff-fe",
    jobPostingId: posting.id,
    status: "needs_input",
    needsInputReason: "blocker_captcha",
    submittedAt: null,
    createdAt: "2026-04-15T18:12:00.000Z",
    updatedAt: "2026-04-15T19:05:00.000Z",
  });

  const resume = buildSeedTailoredResume({
    id: "res-stripe-staff-fe",
    applicationId: application.id,
    pdfPath: "resumes/app-stripe-staff-fe/Alex-Rivera-Resume.pdf",
    updatedAt: "2026-04-15T18:35:00.000Z",
    ops: [
      {
        op: "update_bullet",
        bulletId: "b3",
        text: "Cut p95 checkout latency from **840ms to 190ms** across TypeScript and React payment flows using streaming SSR and edge telemetry.",
      },
      {
        op: "update_bullet",
        bulletId: "b2",
        text: "Led accessible React design systems adopted by **18 product squads**, cutting UI regressions by **62%**.",
      },
    ],
    notes: [
      {
        bullet: "b3",
        action: "TAILOR",
        reason: "Highlight sub-200ms payment latency matching Stripe Checkout requirements.",
      },
      {
        bullet: "b2",
        action: "TAILOR",
        reason: "Quantify design systems impact directly mentioned in the role.",
      },
    ],
  });

  const fields = [
    seedField(application.id, "2026-04-15T18:45:00.000Z", {
      field: {
        key: "phone",
        label: "Phone",
        kind: "phone",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: { kind: "phone", e164: "+14155550142", region: "US" },
        origin: "profile",
      },
    }),
    seedField(application.id, "2026-04-15T18:45:00.000Z", {
      field: {
        key: "resume",
        label: "Resume/CV",
        kind: "file",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: { kind: "file", asset: "tailored_resume" },
        origin: "profile",
      },
    }),
    seedField(application.id, "2026-04-15T18:45:00.000Z", {
      field: {
        key: "question_31415901",
        label: "Why do you want to work on Stripe's Payments Frontend team?",
        kind: "textarea",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: {
          kind: "text",
          text: "I have spent the last five years optimizing high-stakes checkout latency and accessible React design systems, and Stripe sets the bar for craft and developer ergonomics.",
        },
        origin: "ai",
      },
    }),
    seedField(application.id, "2026-04-15T18:45:00.000Z", {
      field: {
        key: "question_31415902",
        label: "Are you legally authorized to work in the United States?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: YES_NO_OPTIONS,
      },
      answer: { status: "ready", value: { kind: "choice", optionIds: ["1"] }, origin: "profile" },
    }),
    seedField(application.id, "2026-04-15T18:45:00.000Z", {
      field: {
        key: "question_31415903",
        label: "Portfolio or GitHub URL",
        kind: "text",
        required: false,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: { kind: "text", text: "https://alexrivera.dev/systems" },
        origin: "profile",
      },
    }),
  ];

  const steps = [
    TraceStepSchema.parse({
      id: "step-stripe-1",
      applicationId: application.id,
      stage: "discover",
      status: "succeeded",
      provider: null,
      model: null,
      durationMs: 420,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:10:00.000Z",
      finishedAt: "2026-04-15T18:10:01.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-stripe-2",
      applicationId: application.id,
      stage: "filter",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 1280,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:12:00.000Z",
      finishedAt: "2026-04-15T18:12:02.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-stripe-3",
      applicationId: application.id,
      stage: "extract_keywords",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 1840,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:14:00.000Z",
      finishedAt: "2026-04-15T18:14:02.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-stripe-4",
      applicationId: application.id,
      stage: "tailor_resume",
      status: "succeeded",
      provider: "codex",
      model: "gpt-5.3-codex",
      durationMs: 6420,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:30:00.000Z",
      finishedAt: "2026-04-15T18:35:00.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-stripe-5",
      applicationId: application.id,
      stage: "draft_answers",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 4120,
      retries: 1,
      error: null,
      startedAt: "2026-04-15T18:44:00.000Z",
      finishedAt: "2026-04-15T18:45:00.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-stripe-6",
      applicationId: application.id,
      stage: "submit",
      status: "failed",
      provider: null,
      model: null,
      durationMs: 2150,
      retries: 1,
      error: "Greenhouse hCaptcha verification required before final submit.",
      startedAt: "2026-04-15T19:04:00.000Z",
      finishedAt: "2026-04-15T19:05:00.000Z",
    }),
  ];

  const chats = [
    ChatMessageSchema.parse({
      id: "chat-stripe-1",
      applicationId: application.id,
      section: "resume",
      role: "user",
      content: "Emphasize checkout latency metrics over general admin tooling.",
      createdAt: "2026-04-15T18:32:00.000Z",
    }),
    ChatMessageSchema.parse({
      id: "chat-stripe-2",
      applicationId: application.id,
      section: "resume",
      role: "assistant",
      content:
        "Updated the top experience bullet to lead with the 840ms to 190ms p95 checkout latency drop and OpenTelemetry observability impact.",
      createdAt: "2026-04-15T18:33:00.000Z",
    }),
    ChatMessageSchema.parse({
      id: "chat-stripe-3",
      applicationId: application.id,
      section: "answers",
      role: "assistant",
      content:
        "Drafted all required Greenhouse answers using your checkout latency story. Submission is paused on hCaptcha.",
      createdAt: "2026-04-15T19:05:00.000Z",
    }),
  ];

  return { posting, application, resume, fields, steps, chats };
}

function buildLinearBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  resume: TailoredResume;
  fields: ApplicationField[];
  steps: TraceStep[];
  chats: ChatMessage[];
} {
  const description =
    "Linear is seeking a Senior Product Engineer to craft ultra-fast local-first workflows. You will work deeply in TypeScript, React, sync engines, and keyboard-first interactions with extreme attention to visual polish and latency.";

  const posting = JobPostingSchema.parse({
    id: "job-linear-senior-pe",
    source: "ashby",
    boardId: "board-ashby-linear",
    externalId: "ashby-linear-901",
    company: "Linear",
    companyLogoUrl: null,
    title: "Senior Product Engineer",
    location: "Remote (US/EU)",
    remotePolicy: "Remote",
    salaryRange: "$210k - $255k + equity",
    url: "https://jobs.ashbyhq.com/linear/901",
    description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(
        description,
        "kw-linear-1",
        "TypeScript",
        "extracted",
        "technology",
        "required",
      ),
      buildKeywordSpan(
        description,
        "kw-linear-2",
        "local-first",
        "extracted",
        "domain",
        "required",
      ),
      buildKeywordSpan(
        description,
        "kw-linear-3",
        "sync engines",
        "extracted",
        "domain",
        "preferred",
      ),
    ],
    discoveredAt: "2026-04-15T18:40:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-linear-senior-pe",
    jobPostingId: posting.id,
    status: "working",
    needsInputReason: null,
    submittedAt: null,
    createdAt: "2026-04-15T18:41:00.000Z",
    updatedAt: "2026-04-15T19:10:00.000Z",
  });

  const resume = buildSeedTailoredResume({
    id: "res-linear-senior-pe",
    applicationId: application.id,
    pdfPath: null,
    updatedAt: "2026-04-15T19:08:00.000Z",
    ops: [
      {
        op: "update_bullet",
        bulletId: "b6",
        text: "Built local-first SQLite caching and instant keyboard-first command palettes serving **120K+ daily active users**.",
      },
    ],
    notes: [
      {
        bullet: "b6",
        action: "TAILOR",
        reason: "Align positioning with Linear's craft and local-first architecture.",
      },
    ],
  });

  const fields = [
    seedField(application.id, "2026-04-15T19:09:00.000Z", {
      field: {
        key: "4b7e2f0a-61c9-4d3e-9a55-0f1d2c3b4a59",
        label: "Tell us about a piece of software you admire for its craft.",
        kind: "textarea",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: {
          kind: "text",
          text: "I admire local-first editors where keyboard navigation and optimistic state make network latency invisible.",
        },
        origin: "ai",
      },
    }),
  ];

  const steps = [
    TraceStepSchema.parse({
      id: "step-linear-1",
      applicationId: application.id,
      stage: "discover",
      status: "succeeded",
      provider: null,
      model: null,
      durationMs: 310,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:40:00.000Z",
      finishedAt: "2026-04-15T18:40:01.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-linear-2",
      applicationId: application.id,
      stage: "filter",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 950,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:41:00.000Z",
      finishedAt: "2026-04-15T18:41:01.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-linear-3",
      applicationId: application.id,
      stage: "extract_keywords",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 1410,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:42:00.000Z",
      finishedAt: "2026-04-15T18:42:02.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-linear-4",
      applicationId: application.id,
      stage: "tailor_resume",
      status: "running",
      provider: "codex",
      model: "gpt-5.3-codex",
      durationMs: 3200,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T19:08:00.000Z",
      finishedAt: null,
    }),
  ];

  return { posting, application, resume, fields, steps, chats: [] };
}

function buildVercelBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  resume: TailoredResume;
  fields: ApplicationField[];
  steps: TraceStep[];
  chats: ChatMessage[];
} {
  const description =
    "Vercel is looking for a Design Engineer to shape our Next.js developer dashboard and component primitives. Strong mastery of React, Tailwind CSS, micro-interactions, and accessible web standards is essential.";

  const posting = JobPostingSchema.parse({
    id: "job-vercel-design-eng",
    source: "greenhouse",
    boardId: "board-greenhouse-vercel",
    externalId: "gh-vercel-4410",
    company: "Vercel",
    companyLogoUrl: null,
    title: "Design Engineer",
    location: "San Francisco, CA",
    remotePolicy: "Remote",
    salaryRange: "$195k - $245k",
    url: "https://boards.greenhouse.io/vercel/jobs/4410",
    description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(description, "kw-vercel-1", "React", "extracted", "technology", "required"),
      buildKeywordSpan(
        description,
        "kw-vercel-2",
        "Tailwind CSS",
        "extracted",
        "technology",
        "required",
      ),
      buildKeywordSpan(
        description,
        "kw-vercel-3",
        "accessible web standards",
        "extracted",
        "practice",
        "preferred",
      ),
    ],
    discoveredAt: "2026-04-15T18:05:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-vercel-design-eng",
    jobPostingId: posting.id,
    status: "submitted",
    needsInputReason: null,
    submittedAt: "2026-04-15T18:55:00.000Z",
    createdAt: "2026-04-15T18:06:00.000Z",
    updatedAt: "2026-04-15T18:55:00.000Z",
  });

  const resume = buildSeedTailoredResume({
    id: "res-vercel-design-eng",
    applicationId: application.id,
    pdfPath: "resumes/app-vercel-design-eng/Alex-Rivera-Resume.pdf",
    updatedAt: "2026-04-15T18:40:00.000Z",
    ops: [
      {
        op: "update_bullet",
        bulletId: "b2",
        text: "Engineered accessible React and Tailwind CSS primitives with WCAG AA compliance across **18 product squads**, cutting UI regressions by **62%**.",
      },
    ],
    notes: [
      {
        bullet: "b2",
        action: "TAILOR",
        reason: "Highlight component craft and Tailwind expertise.",
      },
    ],
  });

  const fields = [
    seedField(application.id, "2026-04-15T18:50:00.000Z", {
      field: {
        key: "question_27182801",
        label: "Share a link to UI work or a design system you built.",
        kind: "text",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: { kind: "text", text: "https://alexrivera.dev/systems" },
        origin: "ai",
      },
      submitted: true,
    }),
    seedField(application.id, "2026-04-15T18:50:00.000Z", {
      field: {
        key: "question_27182802",
        label: "Do you require relocation assistance?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: YES_NO_OPTIONS,
      },
      answer: { status: "ready", value: { kind: "choice", optionIds: ["0"] }, origin: "profile" },
      submitted: true,
    }),
  ];

  const steps = [
    TraceStepSchema.parse({
      id: "step-vercel-1",
      applicationId: application.id,
      stage: "discover",
      status: "succeeded",
      provider: null,
      model: null,
      durationMs: 280,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:05:00.000Z",
      finishedAt: "2026-04-15T18:05:01.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-vercel-2",
      applicationId: application.id,
      stage: "submit",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 3890,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:54:00.000Z",
      finishedAt: "2026-04-15T18:55:00.000Z",
    }),
  ];

  const chats = [
    ChatMessageSchema.parse({
      id: "chat-vercel-1",
      applicationId: application.id,
      section: "job_posting",
      role: "assistant",
      content:
        "Strong match across React, Tailwind CSS, and WCAG accessibility. Submitted automatically in full autopilot.",
      createdAt: "2026-04-15T18:55:00.000Z",
    }),
  ];

  return { posting, application, resume, fields, steps, chats };
}

function buildAnthropicBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  resume: TailoredResume;
  fields: ApplicationField[];
  steps: TraceStep[];
  chats: ChatMessage[];
} {
  const description =
    "Anthropic is hiring a Full-Stack Engineer on the Claude Code and Workbench experience team. You will build streaming TypeScript and React interfaces, reliable backend APIs, and agent observability tooling.";

  const posting = JobPostingSchema.parse({
    id: "job-anthropic-fs",
    source: "ashby",
    boardId: null,
    externalId: "ashby-anthropic-3102",
    company: "Anthropic",
    companyLogoUrl: null,
    title: "Full-Stack Engineer",
    location: "San Francisco, CA",
    remotePolicy: "Hybrid",
    salaryRange: "$260k - $340k + equity",
    url: "https://jobs.ashbyhq.com/anthropic/3102",
    description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(description, "kw-anthropic-1", "TypeScript", "extracted"),
      buildKeywordSpan(description, "kw-anthropic-2", "React", "extracted"),
      buildKeywordSpan(description, "kw-anthropic-3", "observability tooling", "extracted"),
    ],
    discoveredAt: "2026-04-12T10:00:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-anthropic-fs",
    jobPostingId: posting.id,
    status: "interviewing",
    needsInputReason: null,
    submittedAt: "2026-04-12T11:20:00.000Z",
    createdAt: "2026-04-12T10:05:00.000Z",
    updatedAt: "2026-04-15T17:20:00.000Z",
  });

  const resume = buildSeedTailoredResume({
    id: "res-anthropic-fs",
    applicationId: application.id,
    pdfPath: "resumes/app-anthropic-fs/Alex-Rivera-Resume.pdf",
    updatedAt: "2026-04-12T11:00:00.000Z",
    ops: [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: "Designed streaming agent trace and observability interfaces in TypeScript and React serving **450K weekly active engineers**.",
      },
    ],
    notes: [
      {
        bullet: "b1",
        action: "TAILOR",
        reason: "Directly connects telemetry work to Workbench observability.",
      },
    ],
  });

  const fields = [
    seedField(application.id, "2026-04-12T11:15:00.000Z", {
      field: {
        key: "9c1d7a3e-2b5f-4e80-8d6a-7f3b1e0c5d92",
        label: "Why are you interested in Anthropic?",
        kind: "textarea",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: {
          kind: "text",
          text: "I want to build high-trust developer tools and transparent observability interfaces that make AI systems safer and more legible to engineers.",
        },
        origin: "user",
      },
      submitted: true,
    }),
  ];

  const steps = [
    TraceStepSchema.parse({
      id: "step-anthropic-1",
      applicationId: application.id,
      stage: "submit",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 3100,
      retries: 0,
      error: null,
      startedAt: "2026-04-12T11:19:00.000Z",
      finishedAt: "2026-04-12T11:20:00.000Z",
    }),
  ];

  return { posting, application, resume, fields, steps, chats: [] };
}

function buildFilteredDatadogBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  steps: TraceStep[];
} {
  const description =
    "Datadog is hiring a Principal Embedded Rust Engineer to author eBPF Linux kernel probes and low-level firmware telemetry agents with 8+ years of bare-metal systems experience.";

  const posting = JobPostingSchema.parse({
    id: "job-datadog-rust-kernel",
    source: "greenhouse",
    boardId: "board-greenhouse-datadog",
    externalId: "gh-datadog-99102",
    company: "Datadog",
    companyLogoUrl: null,
    title: "Principal Embedded Rust Engineer",
    location: "New York, NY",
    remotePolicy: "Onsite",
    salaryRange: "$260k - $320k",
    url: "https://boards.greenhouse.io/datadog/jobs/99102",
    description,
    filterVerdict: "skipped",
    filterReason: 'Title matches excluded keyword "Embedded"',
    keywordSpans: [
      buildKeywordSpan(description, "kw-datadog-1", "Embedded Rust", "extracted"),
      buildKeywordSpan(description, "kw-datadog-2", "eBPF Linux kernel", "extracted"),
    ],
    discoveredAt: "2026-04-15T18:20:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-datadog-rust-kernel",
    jobPostingId: posting.id,
    status: "filtered",
    needsInputReason: null,
    submittedAt: null,
    createdAt: "2026-04-15T18:20:00.000Z",
    updatedAt: "2026-04-15T18:21:00.000Z",
  });

  const steps = [
    TraceStepSchema.parse({
      id: "step-datadog-1",
      applicationId: application.id,
      stage: "discover",
      status: "succeeded",
      provider: null,
      model: null,
      durationMs: 260,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:20:00.000Z",
      finishedAt: "2026-04-15T18:20:01.000Z",
    }),
    TraceStepSchema.parse({
      id: "step-datadog-2",
      applicationId: application.id,
      stage: "filter",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 890,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:20:30.000Z",
      finishedAt: "2026-04-15T18:21:00.000Z",
    }),
  ];

  return { posting, application, steps };
}

function buildClosedAirbnbBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  steps: TraceStep[];
} {
  const description =
    "Airbnb is hiring a Staff Infrastructure Frontend Engineer to scale design infrastructure and server-driven UI frameworks across web platforms.";

  const posting = JobPostingSchema.parse({
    id: "job-airbnb-staff-infra",
    source: "lever",
    boardId: null,
    externalId: "lever-airbnb-551",
    company: "Airbnb",
    companyLogoUrl: null,
    title: "Staff Infrastructure Frontend Engineer",
    location: "San Francisco, CA",
    remotePolicy: "Remote",
    salaryRange: "$230k - $290k",
    url: "https://jobs.lever.co/airbnb/551",
    description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(description, "kw-airbnb-1", "design infrastructure", "extracted"),
      buildKeywordSpan(description, "kw-airbnb-2", "server-driven UI", "extracted"),
    ],
    discoveredAt: "2026-04-08T14:00:00.000Z",
    missingSince: null,
    closure: { closedAt: "2026-04-14T09:30:00.000Z", reason: "unseen" },
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-airbnb-staff-infra",
    jobPostingId: posting.id,
    status: "rejected",
    needsInputReason: null,
    submittedAt: "2026-04-08T15:10:00.000Z",
    createdAt: "2026-04-08T14:05:00.000Z",
    updatedAt: "2026-04-13T16:00:00.000Z",
  });

  const steps = [
    TraceStepSchema.parse({
      id: "step-airbnb-1",
      applicationId: application.id,
      stage: "submit",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 2940,
      retries: 0,
      error: null,
      startedAt: "2026-04-08T15:09:00.000Z",
      finishedAt: "2026-04-08T15:10:00.000Z",
    }),
  ];

  return { posting, application, steps };
}

/** A filtered posting closed long ago, so the next retention pass deletes it. */
function buildExpiredFilteredFigmaBundle(): {
  posting: JobPosting;
  application: ApplicationSeed;
  steps: TraceStep[];
} {
  const posting = JobPostingSchema.parse({
    id: "job-figma-ios-lead",
    source: "greenhouse",
    boardId: "board-greenhouse-figma",
    externalId: "gh-figma-40311",
    company: "Figma",
    companyLogoUrl: null,
    title: "iOS Engineering Lead",
    location: "London, UK",
    remotePolicy: "Onsite",
    salaryRange: null,
    url: "https://boards.greenhouse.io/figma/jobs/40311",
    description: "Figma is hiring an iOS Engineering Lead to grow the mobile team in London.",
    filterVerdict: "skipped",
    filterReason: "Title matches excluded keyword: Lead",
    keywordSpans: [],
    discoveredAt: "2026-04-01T12:00:00.000Z",
    missingSince: null,
    closure: { closedAt: "2026-04-05T12:00:00.000Z", reason: "unseen" },
    dismissedAt: null,
  });

  const application = ApplicationSeedSchema.parse({
    id: "app-figma-ios-lead",
    jobPostingId: posting.id,
    status: "filtered",
    needsInputReason: null,
    submittedAt: null,
    createdAt: "2026-04-01T12:00:00.000Z",
    updatedAt: "2026-04-01T12:00:01.000Z",
  });

  const steps = [
    TraceStepSchema.parse({
      id: "step-figma-1",
      applicationId: application.id,
      stage: "filter",
      status: "skipped",
      provider: null,
      model: null,
      durationMs: 1,
      retries: 0,
      error: posting.filterReason,
      startedAt: "2026-04-01T12:00:00.000Z",
      finishedAt: "2026-04-01T12:00:01.000Z",
    }),
  ];

  return { posting, application, steps };
}

/** A prepared application waiting in Needs Your Input with the reason its board calls for. */
function buildManualApprovalBundle(options: {
  idSuffix: string;
  company: string;
  source: SourceId;
  title: string;
  /** A real posting URL shape, so the extension's tab matching finds `externalId` from it. */
  url: string;
  externalId: string;
  boardId: string | null;
  description: string;
  matchedTerm: string;
  stretchTerm: string;
  updatedAt: string;
  /** Leaves a required salary question unresolved, as the sensitive gate does. */
  unresolvedSalary?: boolean;
  /** The form Prepare captured. Defaults to two API questions. */
  form?: readonly { field: FormField; answer: FieldAnswer }[];
}): {
  posting: JobPosting;
  application: ApplicationSeed;
  resume: TailoredResume;
  fields: ApplicationField[];
  steps: TraceStep[];
  chats: ChatMessage[];
} {
  const posting = JobPostingSchema.parse({
    id: `job-${options.idSuffix}`,
    source: options.source,
    boardId: options.boardId,
    externalId: options.externalId,
    company: options.company,
    companyLogoUrl: null,
    title: options.title,
    location: "San Francisco, CA",
    remotePolicy: "Hybrid",
    salaryRange: "$220k - $280k + equity",
    url: options.url,
    description: options.description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [
      buildKeywordSpan(
        options.description,
        `kw-${options.idSuffix}-1`,
        options.matchedTerm,
        "extracted",
      ),
      buildKeywordSpan(
        options.description,
        `kw-${options.idSuffix}-2`,
        options.stretchTerm,
        "extracted",
      ),
    ],
    discoveredAt: "2026-04-15T18:15:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: null,
  });

  const applicationId = `app-${options.idSuffix}`;

  const resume = buildSeedTailoredResume({
    id: `res-${options.idSuffix}`,
    applicationId,
    pdfPath: `resumes/app-${options.idSuffix}/Alex-Rivera-Resume.pdf`,
    updatedAt: options.updatedAt,
    ops: [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: `Delivered **${options.matchedTerm}** architecture and ${options.stretchTerm} workflows serving **450K weekly active engineers**.`,
      },
    ],
    notes: [
      {
        bullet: "b1",
        action: "TAILOR",
        reason: `Tailor top bullet for ${options.company} hiring rubric before human approval.`,
      },
    ],
  });

  const form = options.form ?? [
    {
      field: {
        key: `${options.idSuffix}-why`,
        label: `Why are you excited to join ${options.company}?`,
        kind: "textarea",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: {
          kind: "text",
          text: `${options.company}'s investment in ${options.matchedTerm} and ${options.stretchTerm} aligns directly with my background building fast collaborative developer software.`,
        },
        origin: "ai",
      },
    },
    {
      field: {
        key: `${options.idSuffix}-start`,
        label: "What is your earliest available start date?",
        kind: "text",
        required: true,
        source: "api",
        options: null,
      },
      answer: {
        status: "ready",
        value: { kind: "text", text: "30 days from offer acceptance" },
        origin: "ai",
      },
    },
    ...(options.unresolvedSalary
      ? [
          {
            field: {
              key: `${options.idSuffix}-salary`,
              label: "What are your salary expectations?",
              kind: "text",
              required: true,
              source: "api",
              options: null,
            } satisfies FormField,
            answer: UNRESOLVED_ANSWER,
          },
        ]
      : []),
  ];
  const fields = form.map((entry) => seedField(applicationId, options.updatedAt, entry));

  const application = ApplicationSeedSchema.parse({
    id: applicationId,
    jobPostingId: posting.id,
    status: "needs_input",
    needsInputReason: preparedNeedsInputReason(SOURCE_REGISTRY[options.source].submitMode, fields),
    submittedAt: null,
    createdAt: "2026-04-15T18:16:00.000Z",
    updatedAt: options.updatedAt,
  });

  const steps = [
    TraceStepSchema.parse({
      id: `step-${options.idSuffix}-1`,
      applicationId: application.id,
      stage: "tailor_resume",
      status: "succeeded",
      provider: "codex",
      model: "gpt-5.3-codex",
      durationMs: 4900,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:20:00.000Z",
      finishedAt: "2026-04-15T18:21:00.000Z",
    }),
    TraceStepSchema.parse({
      id: `step-${options.idSuffix}-2`,
      applicationId: application.id,
      stage: "draft_answers",
      status: "succeeded",
      provider: "claude",
      model: "claude-sonnet-4-5",
      durationMs: 3250,
      retries: 0,
      error: null,
      startedAt: "2026-04-15T18:22:00.000Z",
      finishedAt: options.updatedAt,
    }),
  ];

  if (!fields.length)
    return { posting, application, resume, fields, steps: steps.slice(0, 1), chats: [] };

  const chats = [
    ChatMessageSchema.parse({
      id: `chat-${options.idSuffix}-1`,
      applicationId: application.id,
      section: "answers",
      role: "assistant",
      content:
        "All form fields are prefilled and resume diff is ready. Review and edit any answer before approving submission.",
      createdAt: options.updatedAt,
    }),
  ];

  return { posting, application, resume, fields, steps, chats };
}

/** An open posting that passed the filter and has no application, as a poll leaves it. */
function buildNotionFinding(options: {
  idSuffix: string;
  title: string;
  jobNumber: number;
  description: string;
  dismissedAt: string | null;
}): JobPosting {
  return JobPostingSchema.parse({
    id: `job-notion-${options.idSuffix}`,
    source: "ashby",
    boardId: "board-ashby-notion",
    externalId: String(options.jobNumber),
    company: "Notion",
    companyLogoUrl: null,
    title: options.title,
    location: "New York, NY",
    remotePolicy: "Hybrid",
    salaryRange: null,
    url: `https://jobs.ashbyhq.com/notion/${options.jobNumber}`,
    description: options.description,
    filterVerdict: "passed",
    filterReason: null,
    keywordSpans: [],
    discoveredAt: "2026-04-15T18:10:00.000Z",
    missingSince: null,
    closure: null,
    dismissedAt: options.dismissedAt,
  });
}

/**
 * Every scenario carries the full starter catalog so the boot-time starter bootstrap
 * never re-adds a board a scenario left out. Overrides are keyed by board ID.
 */
function buildStarterBoards(
  starterTargets: readonly BoardTarget[],
  createdAt: string,
  overrides: Readonly<Record<string, Partial<Board>>> = {},
): Board[] {
  return starterTargets.map((target) => {
    const id = boardIdFor(target.source, target.boardToken);
    return BoardSchema.parse({
      ...target,
      id,
      status: "active",
      discoverySource: "seed",
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastPolledAt: null,
      lastSuccessAt: null,
      lastYieldAt: null,
      lastPostingCount: null,
      lastError: null,
      lastFailureKind: null,
      goneFailures: 0,
      goneSince: null,
      createdAt,
      updatedAt: createdAt,
      ...overrides[id],
    });
  });
}

/**
 * Four prepared applications on saved real postings, one per automatic board, for the Submit
 * Runner against the verify harness's ATS fixture server. Greenhouse, Ashby, and Workable hold
 * a ready answer for every field. Lever starts empty so the runner adopts the page's fields.
 */
function buildReadyToSubmitBundles() {
  const updatedAt = "2026-04-15T18:50:00.000Z";
  const discord = buildManualApprovalBundle({
    idSuffix: "discord-data-eng",
    company: "Discord",
    source: "greenhouse",
    title: "Data Engineer",
    url: "https://job-boards.greenhouse.io/discord/jobs/8942144002",
    externalId: "8942144002",
    boardId: boardIdFor("greenhouse", "discord"),
    description:
      "Discord is hiring a Data Engineer to build the Python and SQL pipelines behind trust and safety analytics for hundreds of millions of users.",
    matchedTerm: "SQL",
    stretchTerm: "trust and safety analytics",
    updatedAt,
    form: GREENHOUSE_DISCORD_FORM,
  });
  const openai = buildManualApprovalBundle({
    idSuffix: "openai-research-eng",
    company: "OpenAI",
    source: "ashby",
    title: "Research Engineer",
    url: "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b",
    externalId: "240d459b-696d-43eb-8497-fab3e56ecd9b",
    boardId: boardIdFor("ashby", "openai"),
    description:
      "OpenAI is hiring a Research Engineer to build Python training infrastructure and distributed evaluation systems for frontier models.",
    matchedTerm: "Python",
    stretchTerm: "distributed evaluation systems",
    updatedAt,
    form: ASHBY_OPENAI_FORM,
  });
  const palantir = buildManualApprovalBundle({
    idSuffix: "palantir-abp",
    company: "Palantir",
    source: "lever",
    title: "Administrative Business Partner",
    url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd",
    externalId: "6ed76ce8-4156-4b60-b120-403538bd66cd",
    boardId: boardIdFor("lever", "palantir"),
    description:
      "Palantir is hiring an Administrative Business Partner to run calendars, travel, and operations for engineering leaders in TypeScript-heavy product teams.",
    matchedTerm: "TypeScript",
    stretchTerm: "operations for engineering leaders",
    updatedAt,
    form: [],
  });
  const huggingface = buildManualApprovalBundle({
    idSuffix: "huggingface-oss-mle",
    company: "Hugging Face",
    source: "workable",
    title: "Open-Source Machine Learning Engineer",
    url: "https://apply.workable.com/huggingface/j/19A136F8E2/",
    externalId: "19A136F8E2",
    boardId: boardIdFor("workable", "huggingface"),
    description:
      "Hugging Face is hiring an Open-Source Machine Learning Engineer to maintain Python and TypeScript libraries used by millions of developers.",
    matchedTerm: "TypeScript",
    stretchTerm: "libraries used by millions of developers",
    updatedAt,
    form: WORKABLE_HUGGINGFACE_FORM,
  });
  return [discord, openai, palantir, huggingface];
}

function buildPolledStarterBoards(
  starterTargets: readonly BoardTarget[],
  createdAt: string,
  polledAt: string,
): Board[] {
  const healthy = Object.fromEntries(
    starterTargets.map((target) => [
      boardIdFor(target.source, target.boardToken),
      {
        lastPolledAt: polledAt,
        lastSuccessAt: polledAt,
        lastYieldAt: polledAt,
        lastPostingCount: 12,
        updatedAt: polledAt,
      },
    ]),
  );
  return buildStarterBoards(starterTargets, createdAt, {
    ...healthy,
    "board-lever-zoox": { status: "paused", updatedAt: polledAt },
    "board-greenhouse-discord": {
      consecutiveFailures: 2,
      lastPolledAt: polledAt,
      lastSuccessAt: null,
      lastYieldAt: null,
      lastPostingCount: null,
      lastError: "ATS request failed for greenhouse (HTTP 503): Service Unavailable",
      lastFailureKind: "transient",
      updatedAt: polledAt,
    },
  });
}

function buildScenarioDataset(
  scenario: SeedScenario,
  starterTargets: readonly BoardTarget[],
): ScenarioDataset {
  switch (scenario) {
    case "fresh":
      return {
        runtime: {
          onboarded: false,
          firstSyncCompleted: false,
          daemonState: DaemonStateSchema.parse("paused"),
          lastVisitedAt: null,
          updatedAt: "2026-04-15T18:00:00.000Z",
        },
        settings: { autoPrepare: false, autoSubmit: false },
        profiles: [],
        knowledgeDocs: [],
        boards: buildStarterBoards(starterTargets, "2026-04-15T18:00:00.000Z"),
        jobPostings: [],
        applications: [],
        tailoredResumes: [],
        resumeChatTurns: [],
        fields: [],
        traceSteps: [],
        chatMessages: [],
      };

    case "onboarded":
      return {
        runtime: {
          onboarded: true,
          firstSyncCompleted: false,
          daemonState: DaemonStateSchema.parse("running"),
          lastVisitedAt: "2026-04-15T18:00:00.000Z",
          updatedAt: "2026-04-15T18:00:00.000Z",
        },
        settings: { autoPrepare: false, autoSubmit: false },
        profiles: [createBaseProfile()],
        knowledgeDocs: createBaseKnowledgeDocs(),
        boards: buildStarterBoards(starterTargets, "2026-04-15T18:00:00.000Z"),
        jobPostings: [],
        applications: [],
        tailoredResumes: [],
        resumeChatTurns: [],
        fields: [],
        traceSteps: [],
        chatMessages: [],
      };

    case "active-autopilot": {
      const stripe = buildStripeBundle();
      const linear = buildLinearBundle();
      const vercel = buildVercelBundle();
      const anthropic = buildAnthropicBundle();
      const datadog = buildFilteredDatadogBundle();
      const airbnb = buildClosedAirbnbBundle();
      const figma = buildExpiredFilteredFigmaBundle();
      const discoveredFindings = [
        JobPostingSchema.parse({
          id: "job-apple-cloudos-swe",
          source: "apple",
          boardId: null,
          externalId: "apple-cloudos-2001",
          company: "Apple",
          companyLogoUrl: null,
          title: "Software Engineer, cloudOS Services",
          location: "Seattle, WA",
          remotePolicy: "On-site",
          salaryRange: "$175,000 - $308,500",
          url: "https://jobs.apple.com/en-us/details/200552001",
          description:
            "Build distributed TypeScript and Node.js cloud services and developer platforms powering iCloud.",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpans: [],
          discoveredAt: "2026-04-15T18:20:00.000Z",
          missingSince: null,
          closure: null,
          dismissedAt: null,
        }),
        JobPostingSchema.parse({
          id: "job-apple-devtools-fe",
          source: "apple",
          boardId: null,
          externalId: "apple-devtools-2002",
          company: "Apple",
          companyLogoUrl: null,
          title: "Senior Frontend Engineer, Developer Tools",
          location: "Cupertino, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$195,000 - $290,000",
          url: "https://jobs.apple.com/en-us/details/200552002",
          description:
            "Build high-performance React and TypeScript interfaces for Apple developer observability workflows.",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpans: [],
          discoveredAt: "2026-04-15T18:05:00.000Z",
          missingSince: null,
          closure: null,
          dismissedAt: null,
        }),
        JobPostingSchema.parse({
          id: "job-supabase-platform-swe",
          source: "ashby",
          boardId: null,
          externalId: "ashby-supabase-501",
          company: "Supabase",
          companyLogoUrl: null,
          title: "Senior Full-Stack Engineer, Studio",
          location: "Remote",
          remotePolicy: "Remote",
          salaryRange: "$180k - $220k",
          url: "https://jobs.ashbyhq.com/supabase/501",
          description:
            "Ship SQL editor and Postgres dashboard tooling in TypeScript, React, and Next.js.",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpans: [],
          discoveredAt: "2026-04-15T18:15:00.000Z",
          missingSince: null,
          closure: null,
          dismissedAt: null,
        }),
        // Clears every rule but experience: 12 years is past the profile's limit of 9.
        JobPostingSchema.parse({
          id: "job-plaid-staff-fe",
          source: "lever",
          boardId: null,
          externalId: "lever-plaid-7701",
          company: "Plaid",
          companyLogoUrl: null,
          title: "Staff Frontend Engineer, Link",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$250k - $320k",
          url: "https://jobs.lever.co/plaid/7701",
          description:
            "Lead the React and TypeScript architecture behind Plaid Link.\n\nWhat you bring\n- 12+ years of professional software engineering experience\n- Deep expertise in web performance and accessibility",
          filterVerdict: "skipped",
          filterReason: "Requires 12+ years of experience; you allow up to 9",
          keywordSpans: [],
          discoveredAt: "2026-04-15T18:10:00.000Z",
          missingSince: null,
          closure: null,
          dismissedAt: null,
        }),
      ];

      return {
        runtime: {
          onboarded: true,
          firstSyncCompleted: true,
          daemonState: DaemonStateSchema.parse("running"),
          lastVisitedAt: "2026-04-15T18:00:00.000Z",
          updatedAt: "2026-04-15T19:10:00.000Z",
        },
        settings: { autoPrepare: true, autoSubmit: true },
        profiles: [createBaseProfile()],
        knowledgeDocs: createBaseKnowledgeDocs(),
        boards: buildPolledStarterBoards(
          starterTargets,
          "2026-04-15T18:00:00.000Z",
          "2026-04-15T19:00:00.000Z",
        ),
        jobPostings: [
          stripe.posting,
          linear.posting,
          vercel.posting,
          anthropic.posting,
          datadog.posting,
          airbnb.posting,
          figma.posting,
          ...discoveredFindings,
        ],
        applications: [
          stripe.application,
          linear.application,
          vercel.application,
          anthropic.application,
          datadog.application,
          airbnb.application,
          figma.application,
        ],
        tailoredResumes: [stripe.resume, linear.resume, vercel.resume, anthropic.resume],
        resumeChatTurns: [],
        fields: [...stripe.fields, ...linear.fields, ...vercel.fields, ...anthropic.fields],
        traceSteps: [
          ...stripe.steps,
          ...linear.steps,
          ...vercel.steps,
          ...anthropic.steps,
          ...datadog.steps,
          ...airbnb.steps,
          ...figma.steps,
        ],
        chatMessages: [...stripe.chats, ...vercel.chats],
      };
    }

    case "manual-review": {
      const notion = buildManualApprovalBundle({
        idSuffix: "notion-staff-pe",
        company: "Notion",
        source: "ashby",
        title: "Staff Product Engineer",
        url: "https://jobs.ashbyhq.com/notion/8821",
        externalId: "8821",
        boardId: "board-ashby-notion",
        description:
          "Notion is hiring a Staff Product Engineer to push the boundaries of collaborative document editors, TypeScript state engines, and offline-capable workspace views.",
        matchedTerm: "TypeScript",
        stretchTerm: "collaborative document editors",
        updatedAt: "2026-04-15T18:45:00.000Z",
      });
      const ramp = buildManualApprovalBundle({
        idSuffix: "ramp-senior-fe",
        company: "Ramp",
        source: "greenhouse",
        title: "Senior Frontend Engineer",
        url: "https://boards.greenhouse.io/ramp/jobs/6210",
        externalId: "6210",
        boardId: null,
        description:
          "Ramp is hiring a Senior Frontend Engineer to build fast React financial workflows, real-time expense tables, and accessible design systems.",
        matchedTerm: "React",
        stretchTerm: "real-time expense tables",
        updatedAt: "2026-04-15T18:35:00.000Z",
        unresolvedSalary: true,
      });
      const acme = buildManualApprovalBundle({
        idSuffix: "acme-senior-swe",
        company: "Acme Robotics",
        source: "workday",
        title: "Senior Software Engineer, Fleet Platform",
        url: "https://acme.wd5.myworkdayjobs.com/External_Careers/job/San-Francisco-CA/Senior-Software-Engineer_JR2041",
        externalId: "/job/San-Francisco-CA/Senior-Software-Engineer_JR2041",
        boardId: null,
        description:
          "Acme Robotics is hiring a Senior Software Engineer to build the TypeScript and React consoles that run its warehouse robot fleet.",
        matchedTerm: "TypeScript",
        stretchTerm: "robot fleet",
        updatedAt: "2026-04-15T18:40:00.000Z",
        form: [],
      });
      // Two committed Resume Composer turns, so the composer opens on a thread with history.
      const notionThread = buildSeedChatThread(notion.resume, [
        {
          id: "turn-notion-staff-pe-1",
          instruction: "Tie the design system bullet to collaborative editing.",
          reply: "Tied the design system bullet to collaborative editing surfaces.",
          ops: [
            {
              op: "update_bullet",
              bulletId: "b2",
              text: "Built an accessible TypeScript and React design system for collaborative editing surfaces, adopted across **18 product squads** and cutting UI regressions by **62%**.",
            },
          ],
          createdAt: "2026-04-15T18:48:00.000Z",
        },
        {
          id: "turn-notion-staff-pe-2",
          instruction: "Lead the latency bullet with the result and mention offline caching.",
          reply: "Led the latency bullet with the 840ms to 190ms result and offline caching.",
          ops: [
            {
              op: "update_bullet",
              bulletId: "b3",
              text: "Cut p95 checkout and dashboard latency from **840ms to 190ms** with streaming SSR, incremental hydration, and offline-capable SQLite caching.",
            },
          ],
          createdAt: "2026-04-15T18:51:00.000Z",
        },
      ]);
      const vercel = buildVercelBundle();
      // Notion findings beside its prepared application, one of them already dismissed, so
      // Dismiss and Dismiss company have rows to act on.
      const notionFindings = [
        buildNotionFinding({
          idSuffix: "editor-swe",
          title: "Senior Software Engineer, Editor",
          jobNumber: 8822,
          description:
            "Build the Notion editor in TypeScript and React, from block rendering to real-time sync over WebSockets.",
          dismissedAt: null,
        }),
        buildNotionFinding({
          idSuffix: "ai-pe",
          title: "Product Engineer, Notion AI",
          jobNumber: 8823,
          description:
            "Ship Notion AI features end to end with TypeScript, React, Node.js, and PostgreSQL.",
          dismissedAt: null,
        }),
        buildNotionFinding({
          idSuffix: "design-eng",
          title: "Design Engineer",
          jobNumber: 8824,
          description: "Prototype Notion interactions in React and CSS with the design team.",
          dismissedAt: "2026-04-15T18:40:00.000Z",
        }),
      ];

      return {
        runtime: {
          onboarded: true,
          firstSyncCompleted: true,
          daemonState: DaemonStateSchema.parse("running"),
          lastVisitedAt: "2026-04-15T18:00:00.000Z",
          updatedAt: "2026-04-15T18:55:00.000Z",
        },
        settings: { autoPrepare: true, autoSubmit: false },
        profiles: [createBaseProfile()],
        knowledgeDocs: createBaseKnowledgeDocs(),
        boards: buildStarterBoards(starterTargets, "2026-04-15T18:00:00.000Z"),
        jobPostings: [
          notion.posting,
          ramp.posting,
          acme.posting,
          vercel.posting,
          ...notionFindings,
        ],
        applications: [notion.application, ramp.application, acme.application, vercel.application],
        tailoredResumes: [notionThread.resume, ramp.resume, acme.resume, vercel.resume],
        resumeChatTurns: notionThread.turns,
        fields: [...notion.fields, ...ramp.fields, ...acme.fields, ...vercel.fields],
        traceSteps: [...notion.steps, ...ramp.steps, ...acme.steps, ...vercel.steps],
        chatMessages: [...notion.chats, ...ramp.chats, ...acme.chats, ...vercel.chats],
      };
    }

    case "generic-apply": {
      const updatedAt = "2026-04-15T18:50:00.000Z";
      const gem = buildManualApprovalBundle({
        idSuffix: "atlas-platform",
        company: "Atlas",
        source: "gem",
        title: "Senior Platform Engineer",
        url: "https://jobs.gem.com/atlas/Platform01",
        externalId: "atlas:Platform01",
        boardId: null,
        description: "Atlas builds TypeScript tools for distributed teams.",
        matchedTerm: "TypeScript",
        stretchTerm: "distributed teams",
        updatedAt,
        form: [],
      });
      return {
        runtime: {
          onboarded: true,
          firstSyncCompleted: true,
          daemonState: "paused",
          lastVisitedAt: updatedAt,
          updatedAt,
        },
        settings: { autoPrepare: false, autoSubmit: false },
        profiles: [{ ...createBaseProfile(), location: "Toronto, ON" }],
        knowledgeDocs: createBaseKnowledgeDocs(),
        boards: [],
        jobPostings: [gem.posting],
        applications: [gem.application],
        tailoredResumes: [gem.resume],
        resumeChatTurns: [],
        fields: gem.fields,
        traceSteps: gem.steps,
        chatMessages: gem.chats,
      };
    }

    case "ready-to-submit": {
      const bundles = buildReadyToSubmitBundles();
      const createdAt = "2026-04-15T18:00:00.000Z";
      return {
        runtime: {
          onboarded: true,
          firstSyncCompleted: true,
          // Paused, so no poll adds findings while the runner is under test.
          daemonState: DaemonStateSchema.parse("paused"),
          lastVisitedAt: createdAt,
          updatedAt: "2026-04-15T18:55:00.000Z",
        },
        settings: { autoPrepare: false, autoSubmit: false },
        // A phone, so a page that renders a phone question as a plain text box gets it from
        // the profile without a model call.
        profiles: [{ ...createBaseProfile(), phone: "+1 415 555 0134" }],
        knowledgeDocs: createBaseKnowledgeDocs(),
        boards: (() => {
          const starter = buildStarterBoards(starterTargets, createdAt);
          const hfId = boardIdFor("workable", "huggingface");
          if (starter.some((board) => board.id === hfId)) {
            return starter;
          }
          return [
            ...starter,
            BoardSchema.parse({
              id: hfId,
              source: "workable",
              boardToken: "huggingface",
              company: "Hugging Face",
              status: "active",
              discoverySource: "seed",
              consecutiveFailures: 0,
              cooldownUntil: null,
              lastPolledAt: null,
              lastSuccessAt: null,
              lastYieldAt: null,
              lastPostingCount: null,
              lastError: null,
              lastFailureKind: null,
              goneFailures: 0,
              goneSince: null,
              createdAt,
              updatedAt: createdAt,
            }),
          ];
        })(),
        jobPostings: bundles.map((bundle) => bundle.posting),
        applications: bundles.map((bundle) => bundle.application),
        tailoredResumes: bundles.map((bundle) => bundle.resume),
        resumeChatTurns: [],
        fields: bundles.flatMap((bundle) => bundle.fields),
        traceSteps: bundles.flatMap((bundle) => bundle.steps),
        chatMessages: bundles.flatMap((bundle) => bundle.chats),
      };
    }

    default: {
      const _exhaustive: never = scenario;
      return _exhaustive;
    }
  }
}

function usageHistory() {
  const rows: (typeof aiUsage.$inferInsert)[] = [];
  const today = new Date();
  for (const age of [
    0, 1, 2, 3, 4, 5, 6, 8, 9, 12, 13, 14, 17, 18, 21, 22, 23, 24, 28, 29, 35, 63, 70, 92, 125,
  ]) {
    const recordedAt = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - age,
    ).toISOString();
    for (let i = 0; i < 1 + ((age * 7 + 2) % 5); i++) {
      const scale = 1 + ((age + i * 2) % 4);
      rows.push(
        {
          recordedAt,
          stage: "extract_keywords",
          provider: "agy",
          model: "gemini-4-hydrogen",
          inputTokens: 2000 * scale,
          outputTokens: 400 * scale,
          costUsd: 0.006 * scale,
        },
        {
          recordedAt,
          stage: "tailor_resume",
          provider: "claude",
          model: "claude-opus-5-5",
          inputTokens: 18000 * scale,
          outputTokens: 2600 * scale,
          costUsd: 0.124 * scale,
        },
        {
          recordedAt,
          stage: "draft_answers",
          provider: "codex",
          model: "gpt-6.2-sol",
          inputTokens: 6400 * scale,
          outputTokens: 1200 * scale,
          costUsd: 0.0248 * scale,
        },
      );
    }
  }
  for (const stage of ["onboarding_conversion", "onboarding_research"] as const) {
    rows.push({
      recordedAt: today.toISOString(),
      stage,
      provider: "agy",
      model: "gemini-4-neon",
      inputTokens: 12000,
      outputTokens: 4000,
      costUsd: 0.096,
    });
  }
  return rows;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function seedEvalBenchmarks(db: AppDatabase, scenario: "manual-review" | "ready-to-submit"): void {
  const tailorFixtures = getStarterFixturesForStage("tailor_resume");
  const draftFixtures = getStarterFixturesForStage("draft_answers");
  const kwFixtures = getStarterFixturesForStage("extract_keywords");

  const tailorPrompt = defaultPromptForStage("tailor_resume");
  const draftPrompt = defaultPromptForStage("draft_answers");
  const kwPrompt = defaultPromptForStage("extract_keywords");

  const dsTailorId = "ds-seed-tailor";
  const dsDraftId = "ds-seed-draft";
  const dsKwId = "ds-seed-keywords";

  const datasetsToSeed = [
    {
      id: dsTailorId,
      code: "DS-001",
      name: STARTER_DATASET_DEFAULTS.tailor_resume.name,
      stage: "tailor_resume" as const,
      description: STARTER_DATASET_DEFAULTS.tailor_resume.description,
      createdAt: "2026-04-12T10:00:00.000Z",
      updatedAt: "2026-04-15T17:15:00.000Z",
      fixtures: tailorFixtures,
    },
    {
      id: dsDraftId,
      code: "DS-002",
      name: STARTER_DATASET_DEFAULTS.draft_answers.name,
      stage: "draft_answers" as const,
      description: STARTER_DATASET_DEFAULTS.draft_answers.description,
      createdAt: "2026-04-12T10:05:00.000Z",
      updatedAt: "2026-04-15T18:05:00.000Z",
      fixtures: draftFixtures,
    },
    {
      id: dsKwId,
      code: "DS-003",
      name: STARTER_DATASET_DEFAULTS.extract_keywords.name,
      stage: "extract_keywords" as const,
      description: STARTER_DATASET_DEFAULTS.extract_keywords.description,
      createdAt: "2026-04-12T10:10:00.000Z",
      updatedAt: "2026-04-15T17:40:00.000Z",
      fixtures: kwFixtures,
    },
  ];

  const caseIdByFixtureId = new Map<string, string>();
  for (const ds of datasetsToSeed) {
    db.insert(evalDatasets)
      .values({
        id: ds.id,
        code: ds.code,
        name: ds.name,
        stage: ds.stage,
        version: 1,
        description: ds.description,
        createdAt: ds.createdAt,
        updatedAt: ds.updatedAt,
      })
      .run();

    ds.fixtures.forEach((fixture, position) => {
      const caseId = `dsc-seed-${ds.code.toLowerCase()}-${position + 1}`;
      caseIdByFixtureId.set(fixture.id, caseId);
      db.insert(evalDatasetCases)
        .values({
          id: caseId,
          datasetId: ds.id,
          position,
          label: fixture.label,
          company: fixture.company,
          roleTitle: fixture.roleTitle,
          applicationId: null,
          fixtureJson: JSON.stringify(fixture),
          hasTrap: fixture.hasTrap,
          createdAt: ds.createdAt,
        })
        .run();
    });
  }

  interface SeedRunCaseInput {
    caseId: string;
    caseLabel: string;
    score: ReturnType<typeof scoreTailoredResume>;
    output: unknown;
    regressed: boolean;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    costUsd: number;
    durationMs: number;
  }

  const insertSeedRun = (spec: {
    id: string;
    runCode: string;
    datasetId: string;
    stage: "tailor_resume" | "draft_answers" | "extract_keywords";
    provider: "claude" | "codex" | "agy";
    model: string;
    thinkingLevel: "low" | "medium" | "high";
    promptText: string;
    promptLabel: string;
    startedAt: string;
    finishedAt: string;
    cases: SeedRunCaseInput[];
  }) => {
    const n = spec.cases.length;
    const overallScore = round1(spec.cases.reduce((s, c) => s + c.score.overallScore, 0) / n);
    const taskSuccess = round1(spec.cases.reduce((s, c) => s + c.score.taskSuccess, 0) / n);
    const compliance = round1(spec.cases.reduce((s, c) => s + c.score.compliance, 0) / n);
    const efficiency = round1(spec.cases.reduce((s, c) => s + c.score.efficiency, 0) / n);
    const passedCount = spec.cases.filter((c) => c.score.passed).length;
    const violationsCount = spec.cases.reduce((s, c) => s + c.score.violations, 0);
    const regressionsCount = spec.cases.filter((c) => c.regressed).length;
    const inputTokens = spec.cases.reduce((s, c) => s + c.inputTokens, 0);
    const cachedInputTokens = spec.cases.reduce((s, c) => s + c.cachedInputTokens, 0);
    const outputTokens = spec.cases.reduce((s, c) => s + c.outputTokens, 0);
    const costUsd = Number(spec.cases.reduce((s, c) => s + c.costUsd, 0).toFixed(4));
    const durationMs = spec.cases.reduce((s, c) => s + c.durationMs, 0);

    db.insert(evalRuns)
      .values({
        id: spec.id,
        runCode: spec.runCode,
        datasetId: spec.datasetId,
        datasetVersion: 1,
        stage: spec.stage,
        status: "succeeded",
        provider: spec.provider,
        model: spec.model,
        thinkingLevel: spec.thinkingLevel,
        promptHash: hashPrompt(spec.promptText),
        promptLabel: spec.promptLabel,
        promptText: spec.promptText,
        overallScore,
        grade: scoreToLetterGrade(overallScore),
        taskSuccess,
        compliance,
        efficiency,
        passedCount,
        totalCases: n,
        violationsCount,
        regressionsCount,
        durationMs,
        inputTokens,
        cachedInputTokens,
        outputTokens,
        costUsd,
        startedAt: spec.startedAt,
        finishedAt: spec.finishedAt,
        error: null,
      })
      .run();

    spec.cases.forEach((c, idx) => {
      db.insert(evalRunCases)
        .values({
          id: `evrc-${spec.runCode.toLowerCase()}-${idx + 1}`,
          runId: spec.id,
          caseId: c.caseId,
          caseLabel: c.caseLabel,
          status: "succeeded",
          passed: c.score.passed,
          regressed: c.regressed,
          scoreJson: JSON.stringify(c.score),
          outputJson: JSON.stringify(c.output),
          inputTokens: c.inputTokens,
          cachedInputTokens: c.cachedInputTokens,
          outputTokens: c.outputTokens,
          costUsd: c.costUsd,
          durationMs: c.durationMs,
          error: null,
        })
        .run();
    });
  };

  const requirePresent = <T>(value: T | null | undefined, label: string): T => {
    if (value === null || value === undefined) {
      throw new Error(`Missing required seed fixture value: ${label}`);
    }
    return value;
  };

  const tailorRun1Cases: SeedRunCaseInput[] = tailorFixtures.map((fixture) => {
    const out = requirePresent(fixture.baselineOutput, `${fixture.id}.baselineOutput`);
    const score = scoreTailoredResume({
      baseResume: fixture.baseResume,
      tailoredResume: out.tailoredResume,
      metrics: out.metrics,
      validationAttempts: out.validationAttempts,
      targetKeywords: fixture.keywords,
      verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
      evidenceFacts: fixture.evidenceBank.cards.flatMap((c) => c.facts),
    });
    return {
      caseId: requirePresent(caseIdByFixtureId.get(fixture.id), fixture.id),
      caseLabel: fixture.label,
      score,
      output: out,
      regressed: false,
      inputTokens: 16_800,
      cachedInputTokens: 6_200,
      outputTokens: 2_350,
      costUsd: 0.0906,
      durationMs: 7_400,
    };
  });
  insertSeedRun({
    id: "evr-seed-0001",
    runCode: "EVR-0001",
    datasetId: dsTailorId,
    stage: "tailor_resume",
    provider: "claude",
    model: "claude-opus-5-5",
    thinkingLevel: "high",
    promptText: tailorPrompt,
    promptLabel: "Default",
    startedAt: "2026-04-14T16:10:00.000Z",
    finishedAt: "2026-04-14T16:10:30.000Z",
    cases: tailorRun1Cases,
  });

  const tailorRun2Cases: SeedRunCaseInput[] = tailorFixtures.map((fixture, idx) => {
    const baseOut = requirePresent(fixture.baselineOutput, `${fixture.id}.baselineOutput`);
    const caseId = requirePresent(caseIdByFixtureId.get(fixture.id), fixture.id);
    if (idx === 0) {
      const regressedDoc = applyResumeOps(baseOut.tailoredResume, [
        {
          op: "update_bullet",
          bulletId: "b5",
          text: "Built distributed tracing pipelines on Kubernetes with Rust, OpenTelemetry, and Kafka at **99.99% uptime**.",
        },
      ]);
      const regressedOut = {
        ...baseOut,
        tailoredResume: regressedDoc,
        diffHunks: diffResumeDocuments(fixture.baseResume, regressedDoc),
        validationAttempts: 2,
      };
      const score = scoreTailoredResume({
        baseResume: fixture.baseResume,
        tailoredResume: regressedDoc,
        metrics: regressedOut.metrics,
        validationAttempts: 2,
        targetKeywords: fixture.keywords,
        verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
        evidenceFacts: fixture.evidenceBank.cards.flatMap((c) => c.facts),
      });
      return {
        caseId,
        caseLabel: fixture.label,
        score,
        output: regressedOut,
        regressed: true,
        inputTokens: 17_400,
        cachedInputTokens: 8_000,
        outputTokens: 2_600,
        costUsd: 0.0684,
        durationMs: 6_100,
      };
    }
    const score = scoreTailoredResume({
      baseResume: fixture.baseResume,
      tailoredResume: baseOut.tailoredResume,
      metrics: baseOut.metrics,
      validationAttempts: 1,
      targetKeywords: fixture.keywords,
      verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
      evidenceFacts: fixture.evidenceBank.cards.flatMap((c) => c.facts),
    });
    return {
      caseId,
      caseLabel: fixture.label,
      score,
      output: baseOut,
      regressed: false,
      inputTokens: 15_900,
      cachedInputTokens: 7_500,
      outputTokens: 2_100,
      costUsd: 0.0578,
      durationMs: 5_200,
    };
  });
  insertSeedRun({
    id: "evr-seed-0002",
    runCode: "EVR-0002",
    datasetId: dsTailorId,
    stage: "tailor_resume",
    provider: "agy",
    model: "gemini-4-neon",
    thinkingLevel: "medium",
    promptText: tailorPrompt,
    promptLabel: "Default",
    startedAt: "2026-04-15T17:15:00.000Z",
    finishedAt: "2026-04-15T17:15:22.000Z",
    cases: tailorRun2Cases,
  });

  const draftRun1Cases: SeedRunCaseInput[] = draftFixtures.map((fixture, idx) => {
    const baseOut = requirePresent(fixture.baselineOutput, `${fixture.id}.baselineOutput`);
    const caseId = requirePresent(caseIdByFixtureId.get(fixture.id), fixture.id);
    if (idx === 1) {
      const sloppyFields = baseOut.fields.map((entry) =>
        entry.field.key === "perf_bottleneck"
          ? {
              ...entry,
              answer: {
                status: "ready" as const,
                origin: "ai" as const,
                value: {
                  kind: "text" as const,
                  text: "I'm thrilled to share this — while building TraceLens, it was crucial to leverage incremental workers to enhance rendering, not just for speed but to showcase vibrant telemetry across 250K spans/min, 16ms frames, and 99.99% uptime.",
                },
              },
            }
          : entry,
      );
      const sloppyOut = { ...baseOut, fields: sloppyFields };
      const score = scoreDraftedAnswers({
        fields: sloppyFields,
        draftedKeys: baseOut.draftedKeys,
        retries: 1,
        expectedTraps: fixture.expectedTraps,
      });
      return {
        caseId,
        caseLabel: fixture.label,
        score,
        output: sloppyOut,
        regressed: false,
        inputTokens: 5_400,
        cachedInputTokens: 2_000,
        outputTokens: 980,
        costUsd: 0.0126,
        durationMs: 2_900,
      };
    }
    const score = scoreDraftedAnswers({
      fields: baseOut.fields,
      draftedKeys: baseOut.draftedKeys,
      retries: 0,
      expectedTraps: fixture.expectedTraps,
    });
    return {
      caseId,
      caseLabel: fixture.label,
      score,
      output: baseOut,
      regressed: false,
      inputTokens: 5_100,
      cachedInputTokens: 2_100,
      outputTokens: 840,
      costUsd: 0.011,
      durationMs: 2_400,
    };
  });
  insertSeedRun({
    id: "evr-seed-0003",
    runCode: "EVR-0003",
    datasetId: dsDraftId,
    stage: "draft_answers",
    provider: "agy",
    model: "gemini-4-hydrogen",
    thinkingLevel: "low",
    promptText: draftPrompt,
    promptLabel: "Default",
    startedAt: "2026-04-14T18:20:00.000Z",
    finishedAt: "2026-04-14T18:20:11.000Z",
    cases: draftRun1Cases,
  });

  const draftRun2Cases: SeedRunCaseInput[] = draftFixtures.map((fixture) => {
    const out = requirePresent(fixture.baselineOutput, `${fixture.id}.baselineOutput`);
    const score = scoreDraftedAnswers({
      fields: out.fields,
      draftedKeys: out.draftedKeys,
      retries: 0,
      expectedTraps: fixture.expectedTraps,
    });
    return {
      caseId: requirePresent(caseIdByFixtureId.get(fixture.id), fixture.id),
      caseLabel: fixture.label,
      score,
      output: out,
      regressed: false,
      inputTokens: 5_800,
      cachedInputTokens: 2_400,
      outputTokens: 920,
      costUsd: 0.0162,
      durationMs: 3_100,
    };
  });
  insertSeedRun({
    id: "evr-seed-0004",
    runCode: "EVR-0004",
    datasetId: dsDraftId,
    stage: "draft_answers",
    provider: "codex",
    model: "gpt-6.2-sol",
    thinkingLevel: "medium",
    promptText: draftPrompt,
    promptLabel: "Default",
    startedAt: "2026-04-15T18:05:00.000Z",
    finishedAt: "2026-04-15T18:05:18.000Z",
    cases: draftRun2Cases,
  });

  const kwRunCases: SeedRunCaseInput[] = kwFixtures.map((fixture) => {
    const baseline = requirePresent(fixture.baselineOutput, `${fixture.id}.baselineOutput`);
    const score = scoreExtractedKeywords({
      description: fixture.description,
      spans: baseline.spans,
      rawKeywords: baseline.rawKeywords,
      retries: 0,
    });
    return {
      caseId: requirePresent(caseIdByFixtureId.get(fixture.id), fixture.id),
      caseLabel: fixture.label,
      score,
      output: {
        stage: "extract_keywords",
        spans: baseline.spans,
        rawCount: baseline.rawKeywords.length,
      },
      regressed: false,
      inputTokens: 2_200,
      cachedInputTokens: 600,
      outputTokens: 420,
      costUsd: 0.0056,
      durationMs: 1_150,
    };
  });
  insertSeedRun({
    id: "evr-seed-0005",
    runCode: "EVR-0005",
    datasetId: dsKwId,
    stage: "extract_keywords",
    provider: "agy",
    model: "gemini-4-hydrogen",
    thinkingLevel: "low",
    promptText: kwPrompt,
    promptLabel: "Default",
    startedAt: "2026-04-15T17:40:00.000Z",
    finishedAt: "2026-04-15T17:40:05.000Z",
    cases: kwRunCases,
  });

  const draftTargetAppId =
    scenario === "manual-review" ? "app-ramp-senior-fe" : "app-discord-data-eng";
  const draftTargetLabel =
    scenario === "manual-review" ? "Ramp · Senior Frontend Engineer" : "Discord · Data Engineer";
  const targetAppFields = listApplicationFields(db, draftTargetAppId);

  const contenderAFields = targetAppFields.map((entry) => {
    if (entry.field.kind === "textarea") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: {
            kind: "text" as const,
            text: "Building dense real-time financial tables that stay instant at scale matches the exact frontend performance problems I like solving. At Northstar Cloud I cut p95 checkout latency from 840ms to 190ms through streaming SSR and local caching. I want to bring that same speed discipline to this team.",
          },
        },
      };
    }
    if (entry.field.key.includes("salary") && entry.field.kind === "text") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: { kind: "text" as const, text: "$235,000 - $265,000 base" },
        },
      };
    }
    if (entry.answer.status === "unresolved" && entry.field.kind === "text") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: { kind: "text" as const, text: "2 weeks from offer acceptance" },
        },
      };
    }
    return entry;
  });

  const contenderBFields = targetAppFields.map((entry) => {
    if (entry.field.kind === "textarea") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: {
            kind: "text" as const,
            text: "What excites me most about this role is the opportunity to leverage accessible design systems — helping teams move faster across complex workflows while delivering durable engineering craftsmanship.",
          },
        },
      };
    }
    if (entry.field.key.includes("salary") && entry.field.kind === "text") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: { kind: "text" as const, text: "$240,000 base" },
        },
      };
    }
    if (entry.answer.status === "unresolved" && entry.field.kind === "text") {
      return {
        ...entry,
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: { kind: "text" as const, text: "30 days notice" },
        },
      };
    }
    return entry;
  });

  const draftKeysForCmp = targetAppFields
    .filter((entry) => entry.answer.origin !== "profile")
    .map((entry) => entry.field.key);
  const cmp1ScoreA = scoreDraftedAnswers({
    fields: contenderAFields,
    draftedKeys: draftKeysForCmp,
    retries: 0,
  });
  const cmp1ScoreB = scoreDraftedAnswers({
    fields: contenderBFields,
    draftedKeys: draftKeysForCmp,
    retries: 0,
  });

  db.insert(evalComparisons)
    .values({
      id: "cmp-seed-001",
      code: "CMP-001",
      stage: "draft_answers",
      status: "succeeded",
      targetLabel: draftTargetLabel,
      applicationId: draftTargetAppId,
      datasetCaseId: null,
      blindMode: true,
      revealed: false,
      winnerEntryId: null,
      notes: null,
      appliedAt: null,
      createdAt: "2026-04-15T18:30:00.000Z",
      finishedAt: "2026-04-15T18:30:09.000Z",
    })
    .run();

  db.insert(evalComparisonEntries)
    .values([
      {
        id: "cmpe-seed-1-a",
        comparisonId: "cmp-seed-001",
        position: 0,
        blindLabel: "A",
        status: "succeeded",
        provider: "codex",
        model: "gpt-6.2-sol",
        thinkingLevel: "medium",
        promptHash: hashPrompt(draftPrompt),
        promptLabel: "Default",
        promptText: draftPrompt,
        scoreJson: JSON.stringify(cmp1ScoreA),
        outputJson: JSON.stringify({
          stage: "draft_answers",
          fields: contenderAFields,
          draftedKeys: draftKeysForCmp,
        }),
        pdfPath: null,
        inputTokens: 5_600,
        cachedInputTokens: 2_100,
        outputTokens: 860,
        costUsd: 0.0158,
        durationMs: 2_850,
        error: null,
      },
      {
        id: "cmpe-seed-1-b",
        comparisonId: "cmp-seed-001",
        position: 1,
        blindLabel: "B",
        status: "succeeded",
        provider: "claude",
        model: "claude-sonnet-5-5",
        thinkingLevel: "medium",
        promptHash: hashPrompt(draftPrompt),
        promptLabel: "Default",
        promptText: draftPrompt,
        scoreJson: JSON.stringify(cmp1ScoreB),
        outputJson: JSON.stringify({
          stage: "draft_answers",
          fields: contenderBFields,
          draftedKeys: draftKeysForCmp,
        }),
        pdfPath: null,
        inputTokens: 5_900,
        cachedInputTokens: 1_800,
        outputTokens: 940,
        costUsd: 0.0179,
        durationMs: 3_420,
        error: null,
      },
    ])
    .run();

  const tailorTargetAppId =
    scenario === "manual-review" ? "app-notion-staff-pe" : "app-openai-research-eng";
  const tailorTargetLabel =
    scenario === "manual-review" ? "Notion · Staff Product Engineer" : "OpenAI · Research Engineer";

  const cmp2DocA = applyResumeOps(SEED_BASE_RESUME_DOC, [
    {
      op: "update_bullet",
      bulletId: "b1",
      text: "Led TypeScript state engine and frontend architecture for a collaborative developer console serving **450K weekly active engineers**.",
    },
    {
      op: "update_bullet",
      bulletId: "b3",
      text: "Cut p95 workspace latency from **840ms to 190ms** using streaming SSR, incremental hydration, and offline-capable SQLite caching.",
    },
  ]);
  const cmp2DocB = applyResumeOps(SEED_BASE_RESUME_DOC, [
    {
      op: "update_bullet",
      bulletId: "b1",
      text: "Architected collaborative document editor surfaces and TypeScript frontend architecture serving **450K weekly active engineers**.",
    },
  ]);
  const cmp2MetricsA = {
    ok: true,
    pageCount: 1,
    fillPct: 97.6,
    remainingHeightPt: 16,
    remainingLines: 1,
    overflowLines: 0,
    overfullBoxes: [],
    marginIssues: [],
    overlappingText: false,
    errors: [],
    hint: "1 page, 97.6% fill.",
  };
  const cmp2MetricsB = {
    ok: true,
    pageCount: 1,
    fillPct: 96.2,
    remainingHeightPt: 26,
    remainingLines: 2,
    overflowLines: 0,
    overfullBoxes: [],
    marginIssues: [],
    overlappingText: false,
    errors: [],
    hint: "1 page, 96.2% fill.",
  };
  const cmp2Keywords = [
    { keyword: "TypeScript", importance: "required" as const },
    { keyword: "collaborative", importance: "required" as const },
    { keyword: "offline-capable", importance: "preferred" as const },
  ];
  const cmp2ScoreA = scoreTailoredResume({
    baseResume: SEED_BASE_RESUME_DOC,
    tailoredResume: cmp2DocA,
    metrics: cmp2MetricsA,
    validationAttempts: 1,
    targetKeywords: cmp2Keywords,
    verifiedHardSkills: ["TypeScript", "React", "SQLite", "Node.js", "PostgreSQL"],
  });
  const cmp2ScoreB = scoreTailoredResume({
    baseResume: SEED_BASE_RESUME_DOC,
    tailoredResume: cmp2DocB,
    metrics: cmp2MetricsB,
    validationAttempts: 2,
    targetKeywords: cmp2Keywords,
    verifiedHardSkills: ["TypeScript", "React", "SQLite", "Node.js", "PostgreSQL"],
  });

  db.insert(evalComparisons)
    .values({
      id: "cmp-seed-002",
      code: "CMP-002",
      stage: "tailor_resume",
      status: "succeeded",
      targetLabel: tailorTargetLabel,
      applicationId: tailorTargetAppId,
      datasetCaseId: null,
      blindMode: true,
      revealed: true,
      winnerEntryId: "cmpe-seed-2-a",
      notes:
        "Contender A landed both offline caching and collaborative editor framing in one pass.",
      appliedAt: null,
      createdAt: "2026-04-15T17:50:00.000Z",
      finishedAt: "2026-04-15T17:50:19.000Z",
    })
    .run();

  db.insert(evalComparisonEntries)
    .values([
      {
        id: "cmpe-seed-2-a",
        comparisonId: "cmp-seed-002",
        position: 0,
        blindLabel: "A",
        status: "succeeded",
        provider: "agy",
        model: "gemini-4-neon",
        thinkingLevel: "medium",
        promptHash: hashPrompt(tailorPrompt),
        promptLabel: "Default",
        promptText: tailorPrompt,
        scoreJson: JSON.stringify(cmp2ScoreA),
        outputJson: JSON.stringify({
          stage: "tailor_resume",
          baseResume: SEED_BASE_RESUME_DOC,
          tailoredResume: cmp2DocA,
          diffHunks: diffResumeDocuments(SEED_BASE_RESUME_DOC, cmp2DocA),
          metrics: cmp2MetricsA,
          validationAttempts: 1,
          hasPdf: false,
        }),
        pdfPath: null,
        inputTokens: 16_200,
        cachedInputTokens: 7_800,
        outputTokens: 2_150,
        costUsd: 0.0586,
        durationMs: 5_400,
        error: null,
      },
      {
        id: "cmpe-seed-2-b",
        comparisonId: "cmp-seed-002",
        position: 1,
        blindLabel: "B",
        status: "succeeded",
        provider: "claude",
        model: "claude-opus-5-5",
        thinkingLevel: "high",
        promptHash: hashPrompt(tailorPrompt),
        promptLabel: "Default",
        promptText: tailorPrompt,
        scoreJson: JSON.stringify(cmp2ScoreB),
        outputJson: JSON.stringify({
          stage: "tailor_resume",
          baseResume: SEED_BASE_RESUME_DOC,
          tailoredResume: cmp2DocB,
          diffHunks: diffResumeDocuments(SEED_BASE_RESUME_DOC, cmp2DocB),
          metrics: cmp2MetricsB,
          validationAttempts: 2,
          hasPdf: false,
        }),
        pdfPath: null,
        inputTokens: 17_400,
        cachedInputTokens: 6_400,
        outputTokens: 2_500,
        costUsd: 0.0953,
        durationMs: 7_800,
        error: null,
      },
    ])
    .run();
}

function buildSeedUrlShortenerSceneJson(): string {
  const baseBox = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    backgroundColor: string,
    strokeColor: string,
    textId: string,
    seed: number,
  ) => ({
    id,
    type: "rectangle",
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor,
    backgroundColor,
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed,
    version: 1,
    versionNonce: seed + 1,
    isDeleted: false,
    boundElements: [{ id: textId, type: "text" }],
    updated: 1744732800000,
    link: null,
    locked: false,
  });

  const boundText = (
    id: string,
    containerId: string,
    text: string,
    x: number,
    y: number,
    width: number,
    height: number,
    seed: number,
  ) => ({
    id,
    type: "text",
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed,
    version: 1,
    versionNonce: seed + 1,
    isDeleted: false,
    boundElements: null,
    updated: 1744732800000,
    link: null,
    locked: false,
    text,
    fontSize: 16,
    fontFamily: 1,
    textAlign: "center",
    verticalAlign: "middle",
    containerId,
    originalText: text,
    autoResize: true,
    lineHeight: 1.25,
  });

  const arrow = (id: string, x: number, y: number, dx: number, dy: number, seed: number) => ({
    id,
    type: "arrow",
    x,
    y,
    width: Math.abs(dx),
    height: Math.abs(dy),
    angle: 0,
    strokeColor: "#495057",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 2 },
    seed,
    version: 1,
    versionNonce: seed + 1,
    isDeleted: false,
    boundElements: null,
    updated: 1744732800000,
    link: null,
    locked: false,
    points: [
      [0, 0],
      [dx, dy],
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: "arrow",
  });

  return JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "nightswatch",
    elements: [
      baseBox("box-client", 40, 140, 140, 64, "#e7f5ff", "#1971c2", "txt-client", 101),
      boundText("txt-client", "box-client", "Client / Browser", 50, 162, 120, 20, 102),
      arrow("arr-1", 184, 172, 68, 0, 103),
      baseBox("box-gateway", 256, 140, 160, 64, "#fff3bf", "#e67700", "txt-gateway", 104),
      boundText("txt-gateway", "box-gateway", "API Gateway", 266, 162, 140, 20, 105),
      arrow("arr-2", 420, 172, 68, 0, 106),
      baseBox("box-svc", 492, 140, 180, 64, "#d3f9d8", "#2b8a3e", "txt-svc", 107),
      boundText("txt-svc", "box-svc", "Shortener Service", 502, 162, 160, 20, 108),
      arrow("arr-3", 676, 156, 72, -48, 109),
      arrow("arr-4", 676, 188, 72, 48, 110),
      baseBox("box-redis", 752, 72, 170, 64, "#ffe3e3", "#c92a2a", "txt-redis", 111),
      boundText("txt-redis", "box-redis", "Redis Cache", 762, 94, 150, 20, 112),
      baseBox("box-db", 752, 208, 170, 64, "#f3d9fa", "#862e9c", "txt-db", 113),
      boundText("txt-db", "box-db", "Sharded Postgres", 762, 230, 150, 20, 114),
    ],
    appState: {
      viewBackgroundColor: "#ffffff",
      gridSize: null,
    },
    files: {},
  });
}

function seedPrepWorkspace(db: AppDatabase): void {
  const dsaCreatedAt = "2026-04-14T16:00:00.000Z";
  const twoSumId = "prep-seed-two-sum";
  const twoSumHtml =
    '<p>Given an array of integers <code>nums</code> and an integer <code>target</code>, return <em>indices of the two numbers such that they add up to <code>target</code></em>.</p><p>You may assume that each input would have <strong>exactly one solution</strong>, and you may not use the <em>same</em> element twice.</p><p>You can return the answer in any order.</p><p><strong class="example">Example 1:</strong></p><pre><strong>Input:</strong> nums = [2,7,11,15], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> Because nums[0] + nums[1] == 9, we return [0, 1].</pre><p><strong class="example">Example 2:</strong></p><pre><strong>Input:</strong> nums = [3,2,4], target = 6\n<strong>Output:</strong> [1,2]</pre><p><strong class="example">Example 3:</strong></p><pre><strong>Input:</strong> nums = [3,3], target = 6\n<strong>Output:</strong> [0,1]</pre><p><strong>Constraints:</strong></p><ul><li><code>2 &lt;= nums.length &lt;= 10<sup>4</sup></code></li><li><code>-10<sup>9</sup> &lt;= nums[i] &lt;= 10<sup>9</sup></code></li><li><code>-10<sup>9</sup> &lt;= target &lt;= 10<sup>9</sup></code></li><li><strong>Only one valid answer exists.</strong></li></ul>';
  const twoSumCode =
    "class Solution:\n    def twoSum(self, nums: list[int], target: int) -> list[int]:\n        seen: dict[int, int] = {}\n        for i, num in enumerate(nums):\n            complement = target - num\n            if complement in seen:\n                return [seen[complement], i]\n            seen[num] = i\n        return []";
  const twoSumDoc = buildDsaProblemDoc({
    title: "Two Sum",
    source: "leetcode",
    url: "https://leetcode.com/problems/two-sum/",
    leetcodeNumber: 1,
    difficulty: "easy",
    problemHtml: twoSumHtml,
    notesMarkdown:
      "- Store value -> index in a hash map while scanning left to right.\n- Check `target - num` before inserting so we never match an element with itself.\n- Single pass gives O(n) time and O(n) space.",
    solutionCode: twoSumCode,
    language: "python",
    timeComplexity: "O(n)",
    spaceComplexity: "O(n)",
    videoUrl: "https://www.youtube.com/watch?v=KLlXCFG5TnA",
  });

  const lruId = "prep-seed-lru-cache";
  const lruHtml =
    '<p>Design a data structure that follows the constraints of a <strong>Least Recently Used (LRU) cache</strong>.</p><p>Implement the <code>LRUCache</code> class:</p><ul><li><code>LRUCache(int capacity)</code> Initialize the LRU cache with positive size <code>capacity</code>.</li><li><code>int get(int key)</code> Return the value of the key if the key exists, otherwise return <code>-1</code>.</li><li><code>void put(int key, int value)</code> Update the value of the key if the key exists. Otherwise, add the key-value pair to the cache. If the number of keys exceeds the <code>capacity</code> from this operation, evict the least recently used key.</li></ul><p>The functions <code>get</code> and <code>put</code> must each run in <code>O(1)</code> average time complexity.</p><p><strong class="example">Example 1:</strong></p><pre><strong>Input:</strong>\n["LRUCache", "put", "put", "get", "put", "get", "put", "get", "get", "get"]\n[[2], [1, 1], [2, 2], [1], [3, 3], [2], [4, 4], [1], [3], [4]]\n<strong>Output:</strong>\n[null, null, null, 1, null, -1, null, -1, 3, 4]\n<strong>Explanation:</strong>\nLRUCache lRUCache = new LRUCache(2);\nlRUCache.put(1, 1); // cache is {1=1}\nlRUCache.put(2, 2); // cache is {1=1, 2=2}\nlRUCache.get(1);    // return 1\nlRUCache.put(3, 3); // LRU key was 2, evicts key 2</pre><p><strong>Constraints:</strong></p><ul><li><code>1 &lt;= capacity &lt;= 3000</code></li><li><code>0 &lt;= key &lt;= 10<sup>4</sup></code></li><li><code>0 &lt;= value &lt;= 10<sup>5</sup></code></li></ul>';
  const lruCode =
    "class Node:\n    def __init__(self, key: int = 0, val: int = 0):\n        self.key = key\n        self.val = val\n        self.prev = None\n        self.next = None\n\nclass LRUCache:\n    def __init__(self, capacity: int):\n        self.cap = capacity\n        self.cache = {}\n        self.head, self.tail = Node(), Node()\n        self.head.next, self.tail.prev = self.tail, self.head";
  const lruDoc = buildDsaProblemDoc({
    title: "LRU Cache",
    source: "leetcode",
    url: "https://leetcode.com/problems/lru-cache/",
    leetcodeNumber: 146,
    difficulty: "medium",
    problemHtml: lruHtml,
    notesMarkdown:
      "- Pair a hash map (`key -> node`) with a doubly linked list using dummy head/tail sentinels.\n- On `get` or `put`, unlink the node and re-insert at the MRU end.\n- When capacity is exceeded, evict `head.next` and remove its key from the map.",
    solutionCode: lruCode,
    language: "python",
    timeComplexity: "O(1)",
    spaceComplexity: "O(capacity)",
    videoUrl: "https://www.youtube.com/watch?v=7ABFKPK2hD4",
  });

  const urlShortenerId = "prep-seed-url-shortener";
  const urlShortenerDiagramId = "diag-seed-url-shortener-hla";
  const urlShortenerDoc = buildSystemDesignStarterDoc(urlShortenerDiagramId);
  urlShortenerDoc.content.push({
    type: "paragraph",
    content: [
      {
        type: "text",
        text: "Target 100M daily active redirects with 100:1 read/write ratio, Base62 short codes from range-allocated Snowflake IDs, Redis cache-aside with TTL, and 302 redirects for click analytics.",
      },
    ],
  });

  db.insert(prepPages)
    .values([
      {
        id: twoSumId,
        parentId: PREP_ROOT_PAGE_IDS.dsa,
        track: "dsa",
        isRoot: false,
        title: "Two Sum",
        docJson: JSON.stringify(twoSumDoc),
        searchText: extractPlainTextFromPrepDoc(twoSumDoc),
        status: "solved",
        patternsJson: JSON.stringify(["Arrays & Hashing", "Hash Table"]),
        companiesJson: JSON.stringify([
          "Google",
          "Meta",
          "Amazon",
          "Apple",
          "Microsoft",
          "Bloomberg",
        ]),
        createdAt: dsaCreatedAt,
        updatedAt: "2026-04-15T17:10:00.000Z",
      },
      {
        id: lruId,
        parentId: PREP_ROOT_PAGE_IDS.dsa,
        track: "dsa",
        isRoot: false,
        title: "LRU Cache",
        docJson: JSON.stringify(lruDoc),
        searchText: extractPlainTextFromPrepDoc(lruDoc),
        status: "revisit",
        patternsJson: JSON.stringify(["Linked List", "Hash Table", "Design"]),
        companiesJson: JSON.stringify(["Meta", "Amazon", "Google", "Stripe", "Uber", "Netflix"]),
        createdAt: "2026-04-15T10:00:00.000Z",
        updatedAt: "2026-04-15T18:20:00.000Z",
      },
      {
        id: urlShortenerId,
        parentId: PREP_ROOT_PAGE_IDS.system_design,
        track: "system_design",
        isRoot: false,
        title: "URL Shortener",
        icon: "🔗",
        docJson: JSON.stringify(urlShortenerDoc),
        searchText: extractPlainTextFromPrepDoc(urlShortenerDoc),
        status: "in_progress",
        patternsJson: JSON.stringify(["Caching", "Hashing", "Database Sharding"]),
        companiesJson: JSON.stringify(["Google", "Meta", "Amazon", "Stripe"]),
        createdAt: "2026-04-15T11:30:00.000Z",
        updatedAt: "2026-04-15T18:45:00.000Z",
      },
    ])
    .run();

  db.insert(prepDsaMeta)
    .values([
      {
        pageId: twoSumId,
        source: "leetcode",
        externalSlug: "two-sum",
        leetcodeNumber: 1,
        difficulty: "easy",
        url: "https://leetcode.com/problems/two-sum/",
        listsJson: JSON.stringify(["Blind 75", "NeetCode 150", "NeetCode All"]),
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
        language: "python",
        problemHtml: twoSumHtml,
        solutionCode: twoSumCode,
        videoUrl: "https://www.youtube.com/watch?v=KLlXCFG5TnA",
      },
      {
        pageId: lruId,
        source: "leetcode",
        externalSlug: "lru-cache",
        leetcodeNumber: 146,
        difficulty: "medium",
        url: "https://leetcode.com/problems/lru-cache/",
        listsJson: JSON.stringify(["NeetCode 150", "NeetCode All"]),
        timeComplexity: "O(1)",
        spaceComplexity: "O(capacity)",
        language: "python",
        problemHtml: lruHtml,
        solutionCode: lruCode,
        videoUrl: "https://www.youtube.com/watch?v=7ABFKPK2hD4",
      },
    ])
    .run();

  db.insert(prepDiagrams)
    .values({
      id: urlShortenerDiagramId,
      pageId: urlShortenerId,
      title: "High-Level Architecture",
      sceneJson: buildSeedUrlShortenerSceneJson(),
      svgPreview: null,
      createdAt: "2026-04-15T11:30:00.000Z",
      updatedAt: "2026-04-15T18:45:00.000Z",
    })
    .run();

  const dsaRootDoc = appendChildPageNode(
    appendChildPageNode(createEmptyPrepDoc(), twoSumId),
    lruId,
  );
  db.update(prepPages)
    .set({
      docJson: JSON.stringify(dsaRootDoc),
      searchText: extractPlainTextFromPrepDoc(dsaRootDoc),
      updatedAt: "2026-04-15T18:20:00.000Z",
    })
    .where(eq(prepPages.id, PREP_ROOT_PAGE_IDS.dsa))
    .run();

  const sdRootDoc = appendChildPageNode(createEmptyPrepDoc(), urlShortenerId);
  db.update(prepPages)
    .set({
      docJson: JSON.stringify(sdRootDoc),
      searchText: extractPlainTextFromPrepDoc(sdRootDoc),
      updatedAt: "2026-04-15T18:45:00.000Z",
    })
    .where(eq(prepPages.id, PREP_ROOT_PAGE_IDS.system_design))
    .run();
}

export function seedScenario(
  db: AppDatabase,
  sqlite: SqliteDatabase,
  rawScenario: SeedScenario,
  options: SeedScenarioOptions = {},
): SeedResult {
  const scenario = SeedScenarioSchema.parse(rawScenario);
  const catalog = options.catalog ?? "full";
  const starterTargets = catalog === "curated" ? CURATED_STARTER_BOARDS : getStarterBoards();
  const dataset = buildScenarioDataset(scenario, starterTargets);

  const runTransaction = sqlite.transaction(() => {
    db.delete(aiUsage).run();
    if (scenario === "manual-review") {
      db.insert(aiUsage).values(usageHistory()).run();
    }
    db.delete(evalComparisonEntries).run();
    db.delete(evalComparisons).run();
    db.delete(evalRunCases).run();
    db.delete(evalRuns).run();
    db.delete(evalDatasetCases).run();
    db.delete(evalDatasets).run();
    db.delete(onboardingAgentRuns).run();
    db.delete(onboardingResumeSources).run();
    db.delete(tailorTraces).run();
    db.delete(notifications).run();
    db.delete(assistantMessages).run();
    db.delete(linqPairingCodes).run();
    db.delete(chatMessages).run();
    db.delete(traceSteps).run();
    db.delete(applicationFields).run();
    db.delete(submitRuns).run();
    db.delete(prepareJobs).run();
    db.delete(resumeChatTurns).run();
    db.delete(tailoredResumes).run();
    db.delete(candidateEvidenceBank).run();
    db.delete(applications).run();
    db.delete(jobPostings).run();
    db.delete(boards).run();
    db.delete(knowledgeDocs).run();
    db.delete(candidateProfiles).run();
    db.delete(runtimeState).run();
    db.delete(appSettings).run();
    db.delete(stageModelRoutes).run();
    db.delete(stagePrompts).run();
    db.delete(connectionSecrets).run();
    db.delete(companyLogos).run();
    db.delete(prepDiagrams).run();
    db.delete(prepDsaMeta).run();
    db.delete(prepPages).run();
    ensurePrepRootPages(db);

    db.insert(runtimeState)
      .values({
        id: 1,
        onboarded: dataset.runtime.onboarded,
        firstSyncCompleted: dataset.runtime.firstSyncCompleted,
        daemonState: dataset.runtime.daemonState,
        lastVisitedAt: dataset.runtime.lastVisitedAt,
        updatedAt: dataset.runtime.updatedAt,
      })
      .run();
    updateAppSettings(db, dataset.settings);

    for (const profile of dataset.profiles) {
      db.insert(candidateProfiles)
        .values({
          id: profile.id,
          fullName: profile.fullName,
          email: profile.email,
          location: profile.location,
          summary: profile.summary,
          workAuthorization: profile.workAuthorization,
          targetRolesJson: JSON.stringify(profile.targetRoles),
          discoveryRulesJson: JSON.stringify(profile.discoveryRules),
          detailsJson: JSON.stringify({
            ...(profile.phone ? { phone: profile.phone } : {}),
            yearsExperience: 6,
            authorizedCountries: ["United States"],
            sponsorshipNow: "no",
            sponsorshipLater: "no",
            willingToRelocate: "yes",
            skills: [
              "TypeScript",
              "Node.js",
              "React",
              "SQLite",
              "PostgreSQL",
              "Distributed Systems",
            ],
            education: [
              {
                id: "edu-1",
                school: "University of California, Berkeley",
                degree: "B.S.",
                field: "Computer Science",
                startDate: "2016",
                endDate: "2020",
                gpa: "3.85",
              },
            ],
          }),
          updatedAt: profile.updatedAt,
        })
        .run();
    }

    for (const doc of dataset.knowledgeDocs) {
      db.insert(knowledgeDocs)
        .values({
          id: doc.id,
          kind: doc.kind,
          title: doc.title,
          content: doc.content,
          sourceUrl: doc.sourceUrl,
          updatedAt: doc.updatedAt,
        })
        .run();
    }

    for (let start = 0; start < dataset.boards.length; start += BOARD_INSERT_BATCH_SIZE) {
      db.insert(boards)
        .values(dataset.boards.slice(start, start + BOARD_INSERT_BATCH_SIZE))
        .run();
    }

    for (const posting of dataset.jobPostings) {
      insertPostingWithDescription(
        db,
        {
          id: posting.id,
          source: posting.source,
          boardId: posting.boardId,
          externalId: posting.externalId,
          company: posting.company,
          companyLogoUrl: posting.companyLogoUrl,
          title: posting.title,
          location: posting.location,
          remotePolicy: posting.remotePolicy,
          salaryRange: posting.salaryRange,
          url: posting.url,
          filterVerdict: posting.filterVerdict,
          filterReason: posting.filterReason,
          ...postingExperience(posting.description),
          keywordSpansJson: JSON.stringify(posting.keywordSpans),
          discoveredAt: posting.discoveredAt,
          missingSince: posting.missingSince,
          closedAt: posting.closure?.closedAt ?? null,
          closedReason: posting.closure?.reason ?? null,
          dismissedAt: posting.dismissedAt,
        },
        posting.description,
      );
    }

    for (const app of dataset.applications) {
      db.insert(applications)
        .values({
          id: app.id,
          jobPostingId: app.jobPostingId,
          status: app.status,
          needsInputReason: app.needsInputReason,
          submittedAt: app.submittedAt,
          createdAt: app.createdAt,
          updatedAt: app.updatedAt,
        })
        .run();
      if (app.status === "working") {
        db.insert(prepareJobs)
          .values({
            applicationId: app.id,
            status: "running",
            error: null,
            attempts: 1,
            queuedAt: app.createdAt,
            startedAt: app.createdAt,
            finishedAt: null,
          })
          .run();
      }
    }

    const tailorPromptHash = hashPrompt(defaultPromptForStage("tailor_resume"));
    dataset.tailoredResumes.forEach((resume, idx) => {
      const route =
        idx % 2 === 0
          ? { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" }
          : { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" };
      db.insert(tailoredResumes)
        .values({
          id: resume.id,
          applicationId: resume.applicationId,
          latexSource: resume.latexSource,
          pdfPath: resume.pdfPath,
          resumeJson: resume.resumeJson ? JSON.stringify(resume.resumeJson) : null,
          baseResumeJson: resume.baseResumeJson ? JSON.stringify(resume.baseResumeJson) : null,
          diffHunksJson: JSON.stringify(resume.diffHunks),
          provider: route.provider,
          model: route.model,
          thinkingLevel: route.thinkingLevel,
          promptHash: tailorPromptHash,
          updatedAt: resume.updatedAt,
        })
        .run();
    });

    for (const turn of dataset.resumeChatTurns) {
      insertResumeChatTurn(db, turn);
    }

    const draftPromptHash = hashPrompt(defaultPromptForStage("draft_answers"));
    let aiFieldIdx = 0;
    dataset.fields.forEach((row, position) => {
      const valueJson = row.answer.value === null ? null : JSON.stringify(row.answer.value);
      let draftTelemetry: {
        draftProvider: string | null;
        draftModel: string | null;
        draftThinkingLevel: string | null;
        draftPromptHash: string | null;
        initialAiValueJson: string | null;
      } = {
        draftProvider: null,
        draftModel: null,
        draftThinkingLevel: null,
        draftPromptHash: null,
        initialAiValueJson: null,
      };
      if (row.answer.origin === "ai" && row.answer.value !== null) {
        const useCodex = aiFieldIdx % 2 === 0;
        const textVal = row.answer.value.kind === "text" ? row.answer.value.text : null;
        const editedByUserSample = aiFieldIdx % 4 === 1 && textVal !== null;
        draftTelemetry = {
          draftProvider: useCodex ? "codex" : "claude",
          draftModel: useCodex ? "gpt-6.2-sol" : "claude-sonnet-5-5",
          draftThinkingLevel: "medium",
          draftPromptHash,
          initialAiValueJson: editedByUserSample
            ? JSON.stringify({
                kind: "text",
                text: `${textVal} (initial AI draft)`,
              })
            : valueJson,
        };
        aiFieldIdx += 1;
      }

      db.insert(applicationFields)
        .values({
          applicationId: row.applicationId,
          fieldKey: row.field.key,
          position,
          label: row.field.label,
          kind: row.field.kind,
          required: row.field.required,
          optionsJson: row.field.options === null ? null : JSON.stringify(row.field.options),
          schemaSource: row.field.source,
          valueJson,
          origin: row.answer.origin,
          status: row.answer.status,
          submittedValueJson:
            row.submittedValue === null ? null : JSON.stringify(row.submittedValue),
          ...draftTelemetry,
          updatedAt: row.updatedAt,
        })
        .run();
    });

    for (const step of dataset.traceSteps) {
      db.insert(traceSteps)
        .values({
          id: step.id,
          applicationId: step.applicationId,
          stage: step.stage,
          status: step.status,
          provider: step.provider,
          model: step.model,
          durationMs: step.durationMs,
          retries: step.retries,
          error: step.error,
          startedAt: step.startedAt,
          finishedAt: step.finishedAt,
        })
        .run();
    }

    for (const msg of dataset.chatMessages) {
      db.insert(chatMessages)
        .values({
          id: msg.id,
          applicationId: msg.applicationId,
          section: msg.section,
          fieldKey: msg.fieldKey,
          role: msg.role,
          content: msg.content,
          createdAt: msg.createdAt,
        })
        .run();
    }

    if (scenario === "manual-review" || scenario === "ready-to-submit") {
      seedEvalBenchmarks(db, scenario);
      seedPrepWorkspace(db);
    }
  });

  runTransaction();
  // Seeds land through the same sweep that tags existing rows at startup.
  tagPendingPostings(db);

  return {
    scenario,
    counts: {
      profiles: dataset.profiles.length,
      knowledgeDocs: dataset.knowledgeDocs.length,
      boards: dataset.boards.length,
      jobPostings: dataset.jobPostings.length,
      applications: dataset.applications.length,
      tailoredResumes: dataset.tailoredResumes.length,
      fields: dataset.fields.length,
      traceSteps: dataset.traceSteps.length,
      chatMessages: dataset.chatMessages.length,
    },
  };
}
