import type {
  ApplicationStatus,
  CliProvider,
  GmailCategory,
  NotificationKind,
  PrepDifficulty,
  PrepProblemSource,
  PrepStatus,
  PrepTrack,
  RoutableStage,
} from "@nightswatch/shared";
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  blob,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const runtimeState = sqliteTable("runtime_state", {
  id: integer("id").primaryKey(),
  onboarded: integer("onboarded", { mode: "boolean" }).notNull().default(false),
  firstSyncCompleted: integer("first_sync_completed", { mode: "boolean" }).notNull().default(false),
  daemonState: text("daemon_state").notNull(),
  lastVisitedAt: text("last_visited_at"),
  updatedAt: text("updated_at").notNull(),
});

export const candidateProfiles = sqliteTable("candidate_profiles", {
  id: text("id").primaryKey(),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  location: text("location").notNull(),
  summary: text("summary").notNull(),
  workAuthorization: text("work_authorization").notNull(),
  targetRolesJson: text("target_roles_json").notNull(),
  discoveryRulesJson: text("discovery_rules_json").notNull().default("{}"),
  detailsJson: text("details_json").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
});

export const providerPreferences = sqliteTable("provider_preferences", {
  provider: text("provider").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  favoriteModelsJson: text("favorite_models_json").notNull().default("[]"),
  updatedAt: text("updated_at").notNull(),
});

export const knowledgeDocs = sqliteTable(
  "knowledge_docs",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    sourceUrl: text("source_url"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_knowledge_docs_kind").on(table.kind)],
);

export const boards = sqliteTable(
  "boards",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    boardToken: text("board_token").notNull(),
    company: text("company").notNull(),
    companyLogoUrl: text("company_logo_url"),
    status: text("status").notNull().default("active"),
    discoverySource: text("discovery_source").notNull(),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    cooldownUntil: text("cooldown_until"),
    lastPolledAt: text("last_polled_at"),
    lastSuccessAt: text("last_success_at"),
    lastYieldAt: text("last_yield_at"),
    lastPostingCount: integer("last_posting_count"),
    lastError: text("last_error"),
    lastFailureKind: text("last_failure_kind"),
    goneFailures: integer("gone_failures").notNull().default(0),
    goneSince: text("gone_since"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    lastReconciledAt: text("last_reconciled_at"),
    pollRing: integer("poll_ring").notNull().default(1),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_boards_source_token").on(table.source, table.boardToken),
    index("idx_boards_status_cooldown").on(table.status, table.cooldownUntil),
    index("idx_boards_due_order").on(
      table.status,
      table.source,
      table.pollRing,
      table.lastPolledAt,
    ),
  ],
);

export const boardHarvestRuns = sqliteTable(
  "board_harvest_runs",
  {
    id: text("id").primaryKey(),
    trigger: text("trigger").notNull(),
    sourcesJson: text("sources_json").notNull(),
    dryRun: integer("dry_run", { mode: "boolean" }).notNull(),
    status: text("status").notNull(),
    reportsJson: text("reports_json").notNull().default("[]"),
    error: text("error"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => [index("idx_board_harvest_runs_started_at").on(table.startedAt)],
);

export const jobPostings = sqliteTable(
  "job_postings",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    boardId: text("board_id").references(() => boards.id, { onDelete: "set null" }),
    externalId: text("external_id").notNull(),
    company: text("company").notNull(),
    companyLogoUrl: text("company_logo_url"),
    title: text("title").notNull(),
    location: text("location").notNull(),
    remotePolicy: text("remote_policy").notNull(),
    salaryRange: text("salary_range"),
    url: text("url").notNull(),
    hasDescription: integer("has_description", { mode: "boolean" }).notNull().default(false),
    filterVerdict: text("filter_verdict").notNull(),
    filterReason: text("filter_reason"),
    keywordSpansJson: text("keyword_spans_json").notNull(),
    /** Canonical skill slugs, written when the posting passes the filter. */
    skillTagsJson: text("skill_tags_json"),
    /** The `SKILL_TAGGER_VERSION` that wrote `skillTagsJson`. */
    skillTagsVersion: text("skill_tags_version"),
    /** Fewest years of experience the description requires, or null when it states none. */
    requiredExperienceYears: real("required_experience_years"),
    /** The description text the requirement came from, about 200 characters. */
    requiredExperienceEvidence: text("required_experience_evidence"),
    /** The `EXPERIENCE_PARSER_VERSION` that wrote the two columns above. */
    experienceParserVersion: text("experience_parser_version"),
    publishedAt: text("published_at"),
    discoveredAt: text("discovered_at").notNull(),
    /** First time a proven board poll omitted this open posting. Null while listed or closed. */
    missingSince: text("missing_since"),
    closedAt: text("closed_at"),
    closedReason: text("closed_reason"),
    /** Set by Dismiss. The posting leaves findings; any application on it is kept. */
    dismissedAt: text("dismissed_at"),
    /** Set on initial-sync / first-board-poll backlog postings so they stay in the seen-set without surfacing in Recent Findings. */
    baselined: integer("baselined", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    uniqueIndex("idx_job_postings_source_external").on(table.source, table.externalId),
    index("idx_job_postings_seen")
      .on(table.source, table.hasDescription, table.discoveredAt, table.externalId)
      .where(sql`${table.closedAt} IS NULL`),
    index("idx_job_postings_board_open")
      .on(
        table.boardId,
        table.hasDescription,
        table.filterVerdict,
        table.discoveredAt,
        table.externalId,
        table.missingSince,
      )
      .where(sql`${table.closedAt} IS NULL`),
    index("idx_job_postings_closed_at")
      .on(table.closedAt)
      .where(sql`${table.closedAt} IS NOT NULL`),
    index("idx_job_postings_source_closed")
      .on(table.source, table.externalId)
      .where(sql`${table.closedAt} IS NOT NULL`),
    index("idx_job_postings_passed")
      .on(table.baselined, table.closedAt, table.dismissedAt, table.discoveredAt)
      .where(sql`${table.filterVerdict} = 'passed'`),
    index("idx_job_postings_company_open")
      .on(table.company)
      .where(sql`${table.closedAt} IS NULL AND ${table.dismissedAt} IS NULL`),
    index("idx_job_postings_missing_published")
      .on(table.source, table.externalId, table.id)
      .where(sql`${table.publishedAt} IS NULL`),
    index("idx_job_postings_unlinked")
      .on(table.source, table.externalId)
      .where(sql`${table.boardId} IS NULL`),
    index("idx_job_postings_open_unbaselined")
      .on(table.id)
      .where(sql`${table.closedAt} IS NULL AND ${table.baselined} = 0`),
    index("idx_job_postings_experience_pending")
      .on(table.experienceParserVersion)
      .where(
        sql`${table.closedAt} IS NULL AND (${table.filterVerdict} = 'passed' OR ${table.filterReason} GLOB 'Requires *')`,
      ),
    check(
      "job_postings_closure",
      sql`(${table.closedAt} IS NULL) = (${table.closedReason} IS NULL)`,
    ),
  ],
);

/** Zstd-compressed posting descriptions stored outside `job_postings` to keep metadata rows compact. */
export const jobPostingDescriptions = sqliteTable("job_posting_descriptions", {
  postingId: text("posting_id")
    .primaryKey()
    .references(() => jobPostings.id, { onDelete: "cascade" }),
  descriptionZstd: blob("description_zstd", { mode: "buffer" }).notNull(),
});

export const applications = sqliteTable(
  "applications",
  {
    id: text("id").primaryKey(),
    jobPostingId: text("job_posting_id")
      .notNull()
      .references(() => jobPostings.id, { onDelete: "restrict" }),
    status: text("status").notNull(),
    needsInputReason: text("needs_input_reason"),
    submittedAt: text("submitted_at"),
    confirmationUrl: text("confirmation_url"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_applications_job_posting_id").on(table.jobPostingId),
    index("idx_applications_confirmation_url").on(table.confirmationUrl),
    index("idx_applications_status").on(table.status),
    index("idx_applications_updated_at").on(table.updatedAt),
  ],
);

export const tailoredResumes = sqliteTable("tailored_resumes", {
  id: text("id").primaryKey(),
  applicationId: text("application_id")
    .notNull()
    .unique()
    .references(() => applications.id, { onDelete: "cascade" }),
  latexSource: text("latex_source").notNull(),
  pdfPath: text("pdf_path"),
  resumeJson: text("resume_json"),
  baseResumeJson: text("base_resume_json"),
  diffHunksJson: text("diff_hunks_json").notNull(),
  provider: text("provider"),
  model: text("model"),
  thinkingLevel: text("thinking_level"),
  promptHash: text("prompt_hash"),
  updatedAt: text("updated_at").notNull(),
});

/** One committed Resume Composer turn. A full re-tailor deletes every turn of the application. */
export const resumeChatTurns = sqliteTable(
  "resume_chat_turns",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    instruction: text("instruction").notNull(),
    attachmentsJson: text("attachments_json").notNull().default("[]"),
    reply: text("reply").notNull(),
    changesJson: text("changes_json").notNull(),
    beforeResumeJson: text("before_resume_json").notNull(),
    provider: text("provider").notNull(),
    model: text("model"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("resume_chat_turns_application").on(table.applicationId, table.createdAt)],
);

/** One committed Answers Composer turn. */
export const answersChatTurns = sqliteTable(
  "answers_chat_turns",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    instruction: text("instruction").notNull(),
    targetFieldKey: text("target_field_key"),
    attachmentsJson: text("attachments_json").notNull().default("[]"),
    reply: text("reply").notNull(),
    changesJson: text("changes_json").notNull(),
    provider: text("provider").notNull(),
    model: text("model"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("answers_chat_turns_application").on(table.applicationId, table.createdAt)],
);

export const candidateEvidenceBank = sqliteTable(
  "candidate_evidence_bank",
  {
    id: integer("id").primaryKey(),
    bankJson: text("bank_json").notNull(),
    sourceHash: text("source_hash").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [check("candidate_evidence_bank_single", sql`${table.id} = 1`)],
);

/** One row per form field of an application, with its typed answer. */
export const applicationFields = sqliteTable(
  "application_fields",
  {
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    /** The platform id when one exists, otherwise a hash of label, kind, and options. */
    fieldKey: text("field_key").notNull(),
    /** Order on the form. */
    position: integer("position").notNull(),
    label: text("label").notNull(),
    kind: text("kind").notNull(),
    required: integer("required", { mode: "boolean" }).notNull(),
    optionsJson: text("options_json"),
    helpText: text("help_text"),
    schemaSource: text("schema_source").notNull(),
    valueJson: text("value_json"),
    origin: text("origin"),
    status: text("status").notNull(),
    submittedValueJson: text("submitted_value_json"),
    draftProvider: text("draft_provider"),
    draftModel: text("draft_model"),
    draftThinkingLevel: text("draft_thinking_level"),
    draftPromptHash: text("draft_prompt_hash"),
    initialAiValueJson: text("initial_ai_value_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.applicationId, table.fieldKey] }),
    index("idx_application_fields_app_pos").on(table.applicationId, table.position),
    check(
      "application_fields_options",
      sql`(${table.kind} IN ('single_choice', 'multi_choice')) = (${table.optionsJson} IS NOT NULL)`,
    ),
    check(
      "application_fields_answer",
      sql`(${table.status} = 'unresolved' AND ${table.origin} IS NULL AND ${table.valueJson} IS NULL) OR (${table.status} = 'ready' AND ${table.origin} IS NOT NULL AND (${table.required} = 0 OR ${table.valueJson} IS NOT NULL))`,
    ),
  ],
);

/** The durable Prepare queue: one job per application. */
export const prepareJobs = sqliteTable(
  "prepare_jobs",
  {
    applicationId: text("application_id")
      .primaryKey()
      .references(() => applications.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    queuedAt: text("queued_at").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [index("idx_prepare_jobs_status_queued").on(table.status, table.queuedAt)],
);

/** One Submit Runner run. At most one unfinished run per application. */
export const submitRuns = sqliteTable(
  "submit_runs",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    outcome: text("outcome"),
    detail: text("detail"),
    finalUrl: text("final_url"),
    fillReportJson: text("fill_report_json"),
    /** Relative to the data directory. */
    screenshotPath: text("screenshot_path"),
    queuedAt: text("queued_at").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [
    index("idx_submit_runs_status_queued").on(table.status, table.queuedAt),
    index("idx_submit_runs_application").on(table.applicationId, table.queuedAt),
    uniqueIndex("idx_submit_runs_active")
      .on(table.applicationId)
      .where(sql`${table.status} != 'finished'`),
    check("submit_runs_trigger", sql`${table.trigger} IN ('auto', 'user')`),
    check(
      "submit_runs_status",
      sql`${table.status} IN ('queued', 'running', 'submitting', 'awaiting_verification_code', 'finished')`,
    ),
    check(
      "submit_runs_outcome",
      sql`(${table.status} = 'finished') = (${table.outcome} IS NOT NULL) AND (${table.status} = 'finished') = (${table.finishedAt} IS NOT NULL) AND (${table.status} = 'queued') = (${table.startedAt} IS NULL)`,
    ),
  ],
);

export const traceSteps = sqliteTable(
  "trace_steps",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    provider: text("provider"),
    model: text("model"),
    durationMs: integer("duration_ms").notNull(),
    retries: integer("retries").notNull(),
    error: text("error"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => [
    index("idx_trace_steps_application_id").on(table.applicationId),
    index("idx_trace_steps_app_latest").on(table.applicationId, table.startedAt),
  ],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    fieldKey: text("field_key"),
    role: text("role").notNull(),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_chat_messages_application_section_field").on(
      table.applicationId,
      table.section,
      table.fieldKey,
    ),
  ],
);

export const tailorTraces = sqliteTable("tailor_traces", {
  applicationId: text("application_id")
    .primaryKey()
    .references(() => applications.id, { onDelete: "cascade" }),
  runId: text("run_id").notNull(),
  status: text("status").notNull(),
  snapshotJson: text("snapshot_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const onboardingResumeSources = sqliteTable("onboarding_resume_sources", {
  id: integer("id").primaryKey(),
  resumeHash: text("resume_hash").notNull(),
  title: text("title").notNull(),
  rawText: text("raw_text").notNull(),
  linksJson: text("links_json").notNull().default("[]"),
  storedPath: text("stored_path"),
  convertedPdfPath: text("converted_pdf_path"),
  updatedAt: text("updated_at").notNull(),
});

export const onboardingAgentRuns = sqliteTable("onboarding_agent_runs", {
  kind: text("kind").primaryKey(),
  runId: text("run_id").notNull(),
  status: text("status").notNull(),
  resumeHash: text("resume_hash"),
  snapshotJson: text("snapshot_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const appSettings = sqliteTable("app_settings", {
  id: integer("id").primaryKey(),
  timezone: text("timezone").notNull().default("UTC"),
  language: text("language").notNull().default("en-US"),
  theme: text("theme").notNull().default("system"),
  font: text("font").notNull().default("sf-pro"),
  glassOpacity: integer("glass_opacity").notNull().default(75),
  pollingIntervalMinutes: integer("polling_interval_minutes").notNull().default(15),
  dailySubmissionCap: integer("daily_submission_cap"),
  deleteClosedPostingsAfterDays: integer("delete_closed_postings_after_days").notNull().default(7),
  notificationsJson: text("notifications_json").notNull().default("{}"),
  autoPrepare: integer("auto_prepare", { mode: "boolean" }).notNull().default(false),
  autoSubmit: integer("auto_submit", { mode: "boolean" }).notNull().default(false),
  schedulesEnabled: integer("schedules_enabled", { mode: "boolean" }).notNull().default(false),
  schedulesJson: text("schedules_json").notNull().default("[]"),
  connectionsJson: text("connections_json").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
});

export const stageModelRoutes = sqliteTable("stage_model_routes", {
  stage: text("stage").primaryKey(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  thinkingLevel: text("thinking_level").notNull().default("medium"),
  updatedAt: text("updated_at").notNull(),
});

export const stagePrompts = sqliteTable("stage_prompts", {
  stage: text("stage").primaryKey(),
  prompt: text("prompt").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const connectionSecrets = sqliteTable("connection_secrets", {
  id: text("id").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** The one pairing code Settings last showed. A new code replaces it; pairing consumes it. */
export const extensionPairingCodes = sqliteTable(
  "extension_pairing_codes",
  {
    id: integer("id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [check("extension_pairing_codes_single", sql`${table.id} = 1`)],
);

/** One row per paired browser. Only the SHA-256 of its token is stored; revoking deletes it. */
export const extensionTokens = sqliteTable(
  "extension_tokens",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    deviceName: text("device_name").notNull(),
    pairedAt: text("paired_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (table) => [uniqueIndex("idx_extension_tokens_token_hash").on(table.tokenHash)],
);

export const mobilePairingCodes = sqliteTable(
  "mobile_pairing_codes",
  {
    id: integer("id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [check("mobile_pairing_codes_single", sql`${table.id} = 1`)],
);

export const mobileTokens = sqliteTable(
  "mobile_tokens",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    deviceName: text("device_name").notNull(),
    platform: text("platform").notNull().default("ios"),
    pairedAt: text("paired_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (table) => [uniqueIndex("idx_mobile_tokens_token_hash").on(table.tokenHash)],
);

export const companyLogos = sqliteTable(
  "company_logos",
  {
    domain: text("domain").notNull(),
    theme: text("theme").notNull(),
    provider: text("provider"),
    contentType: text("content_type"),
    bytes: blob("bytes", { mode: "buffer" }),
    fetchedAt: text("fetched_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.domain, table.theme] }),
    check("company_logos_theme", sql`${table.theme} IN ('light', 'dark')`),
    check(
      "company_logos_image",
      sql`(${table.provider} IS NULL) = (${table.bytes} IS NULL) AND (${table.contentType} IS NULL) = (${table.bytes} IS NULL)`,
    ),
  ],
);

export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: integer("id").primaryKey(),
    recordedAt: text("recorded_at").notNull(),
    stage: text("stage").$type<RoutableStage>().notNull(),
    provider: text("provider").$type<CliProvider>().notNull(),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: real("cost_usd"),
  },
  (table) => [index("ai_usage_recorded_at").on(table.recordedAt)],
);

export const gmailMessages = sqliteTable(
  "gmail_messages",
  {
    id: text("id").primaryKey(),
    account: text("account").notNull(),
    messageId: text("message_id").notNull(),
    threadId: text("thread_id").notNull(),
    receivedAt: text("received_at").notNull(),
    sender: text("sender").notNull(),
    subject: text("subject").notNull(),
    snippet: text("snippet").notNull(),
  },
  (t) => [unique().on(t.account, t.messageId)],
);

export const gmailEvents = sqliteTable(
  "gmail_events",
  {
    id: integer("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => gmailMessages.id, { onDelete: "cascade" }),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    category: text("category").$type<GmailCategory>().notNull(),
    decision: text("decision", { enum: ["automatic", "review", "link", "dismiss"] }).notNull(),
    priorStatus: text("prior_status").$type<ApplicationStatus>(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("gmail_events_message").on(t.messageId, t.id)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<NotificationKind>().notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    metadata: text("metadata_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    channel: text("channel").notNull(),
    pairedAt: text("paired_at"),
    status: text("status", { enum: ["pending", "sent", "skipped", "failed"] }).notNull(),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    sentAt: text("sent_at"),
  },
  (t) => [index("notification_queue").on(t.status, t.createdAt)],
);
export const assistantMessages = sqliteTable(
  "assistant_messages",
  {
    id: integer("id").primaryKey(),
    channel: text("channel", { enum: ["linq", "in_app"] }).notNull(),
    chatId: text("chat_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    metadata: text("metadata_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    externalId: text("external_id").unique(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("assistant_history").on(t.channel, t.chatId, t.id)],
);
export const linqPairingCodes = sqliteTable("linq_pairing_codes", {
  id: integer("id").primaryKey(),
  hash: text("hash").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const evalDatasets = sqliteTable(
  "eval_datasets",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    stage: text("stage").notNull(),
    version: integer("version").notNull().default(1),
    description: text("description").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_eval_datasets_code").on(table.code),
    index("idx_eval_datasets_stage").on(table.stage, table.updatedAt),
  ],
);

export const evalDatasetCases = sqliteTable(
  "eval_dataset_cases",
  {
    id: text("id").primaryKey(),
    datasetId: text("dataset_id")
      .notNull()
      .references(() => evalDatasets.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    label: text("label").notNull(),
    company: text("company").notNull().default(""),
    roleTitle: text("role_title").notNull().default(""),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    fixtureJson: text("fixture_json").notNull(),
    hasTrap: integer("has_trap", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_eval_dataset_cases_dataset_pos").on(table.datasetId, table.position)],
);

export const evalRuns = sqliteTable(
  "eval_runs",
  {
    id: text("id").primaryKey(),
    runCode: text("run_code").notNull(),
    datasetId: text("dataset_id")
      .notNull()
      .references(() => evalDatasets.id, { onDelete: "cascade" }),
    datasetVersion: integer("dataset_version").notNull(),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    provider: text("provider").$type<CliProvider>().notNull(),
    model: text("model").notNull(),
    thinkingLevel: text("thinking_level").notNull(),
    promptHash: text("prompt_hash").notNull(),
    promptLabel: text("prompt_label").notNull(),
    promptText: text("prompt_text").notNull(),
    overallScore: real("overall_score"),
    grade: text("grade"),
    taskSuccess: real("task_success"),
    compliance: real("compliance"),
    efficiency: real("efficiency"),
    passedCount: integer("passed_count").notNull().default(0),
    totalCases: integer("total_cases").notNull().default(0),
    violationsCount: integer("violations_count").notNull().default(0),
    regressionsCount: integer("regressions_count").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: real("cost_usd"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    error: text("error"),
  },
  (table) => [
    uniqueIndex("idx_eval_runs_code").on(table.runCode),
    index("idx_eval_runs_dataset_started").on(table.datasetId, table.startedAt),
    index("idx_eval_runs_stage_started").on(table.stage, table.startedAt),
  ],
);

export const evalRunCases = sqliteTable(
  "eval_run_cases",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseId: text("case_id")
      .notNull()
      .references(() => evalDatasetCases.id, { onDelete: "cascade" }),
    caseLabel: text("case_label").notNull(),
    status: text("status").notNull(),
    passed: integer("passed", { mode: "boolean" }).notNull().default(false),
    regressed: integer("regressed", { mode: "boolean" }).notNull().default(false),
    scoreJson: text("score_json"),
    outputJson: text("output_json"),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: real("cost_usd"),
    durationMs: integer("duration_ms").notNull().default(0),
    error: text("error"),
  },
  (table) => [index("idx_eval_run_cases_run").on(table.runId)],
);

export const evalComparisons = sqliteTable(
  "eval_comparisons",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    targetLabel: text("target_label").notNull(),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    datasetCaseId: text("dataset_case_id").references(() => evalDatasetCases.id, {
      onDelete: "set null",
    }),
    blindMode: integer("blind_mode", { mode: "boolean" }).notNull().default(true),
    revealed: integer("revealed", { mode: "boolean" }).notNull().default(false),
    winnerEntryId: text("winner_entry_id"),
    notes: text("notes"),
    appliedAt: text("applied_at"),
    createdAt: text("created_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => [
    uniqueIndex("idx_eval_comparisons_code").on(table.code),
    index("idx_eval_comparisons_stage_created").on(table.stage, table.createdAt),
  ],
);

export const evalComparisonEntries = sqliteTable(
  "eval_comparison_entries",
  {
    id: text("id").primaryKey(),
    comparisonId: text("comparison_id")
      .notNull()
      .references(() => evalComparisons.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    blindLabel: text("blind_label").notNull(),
    status: text("status").notNull(),
    provider: text("provider").$type<CliProvider>().notNull(),
    model: text("model").notNull(),
    thinkingLevel: text("thinking_level").notNull(),
    promptHash: text("prompt_hash").notNull(),
    promptLabel: text("prompt_label").notNull(),
    promptText: text("prompt_text").notNull(),
    scoreJson: text("score_json"),
    outputJson: text("output_json"),
    pdfPath: text("pdf_path"),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: real("cost_usd"),
    durationMs: integer("duration_ms").notNull().default(0),
    error: text("error"),
  },
  (table) => [index("idx_eval_comparison_entries_comp_pos").on(table.comparisonId, table.position)],
);

export const prepPages = sqliteTable(
  "prep_pages",
  {
    id: text("id").primaryKey(),
    parentId: text("parent_id").references((): AnySQLiteColumn => prepPages.id, {
      onDelete: "cascade",
    }),
    track: text("track").$type<PrepTrack>().notNull(),
    isRoot: integer("is_root", { mode: "boolean" }).notNull().default(false),
    title: text("title").notNull(),
    icon: text("icon"),
    docJson: text("doc_json").notNull(),
    searchText: text("search_text").notNull().default(""),
    status: text("status").$type<PrepStatus>(),
    patternsJson: text("patterns_json").notNull().default("[]"),
    companiesJson: text("companies_json").notNull().default("[]"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_prep_pages_parent").on(table.parentId, table.updatedAt),
    index("idx_prep_pages_track_updated").on(table.track, table.isRoot, table.updatedAt),
  ],
);

export const prepDsaMeta = sqliteTable(
  "prep_dsa_meta",
  {
    pageId: text("page_id")
      .primaryKey()
      .references(() => prepPages.id, { onDelete: "cascade" }),
    source: text("source").$type<PrepProblemSource>().notNull(),
    externalSlug: text("external_slug"),
    leetcodeNumber: integer("leetcode_number"),
    difficulty: text("difficulty").$type<PrepDifficulty>(),
    url: text("url"),
    listsJson: text("lists_json").notNull().default("[]"),
    timeComplexity: text("time_complexity"),
    spaceComplexity: text("space_complexity"),
    language: text("language"),
    problemHtml: text("problem_html"),
    solutionCode: text("solution_code"),
    videoUrl: text("video_url"),
  },
  (table) => [
    uniqueIndex("idx_prep_dsa_meta_slug")
      .on(table.externalSlug)
      .where(sql`${table.externalSlug} IS NOT NULL`),
  ],
);

export const prepDiagrams = sqliteTable(
  "prep_diagrams",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id")
      .notNull()
      .references(() => prepPages.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("System Diagram"),
    sceneJson: text("scene_json").notNull(),
    svgPreview: text("svg_preview"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_prep_diagrams_page").on(table.pageId, table.updatedAt)],
);

export const schema = {
  prepPages,
  prepDsaMeta,
  prepDiagrams,
  evalDatasets,
  evalDatasetCases,
  evalRuns,
  evalRunCases,
  evalComparisons,
  evalComparisonEntries,
  notifications,
  assistantMessages,
  linqPairingCodes,
  gmailMessages,
  gmailEvents,
  aiUsage,
  runtimeState,
  candidateProfiles,
  providerPreferences,
  knowledgeDocs,
  boards,
  boardHarvestRuns,
  jobPostings,
  jobPostingDescriptions,
  applications,
  tailoredResumes,
  candidateEvidenceBank,
  tailorTraces,
  onboardingResumeSources,
  onboardingAgentRuns,
  appSettings,
  stageModelRoutes,
  stagePrompts,
  connectionSecrets,
  extensionPairingCodes,
  extensionTokens,
  mobilePairingCodes,
  mobileTokens,
  companyLogos,
  applicationFields,
  prepareJobs,
  traceSteps,
  chatMessages,
};
