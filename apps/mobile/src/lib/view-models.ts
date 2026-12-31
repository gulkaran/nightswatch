import {
  type AnswerValue,
  AnswerValueSchema,
  type ApplicationDetail,
  type ApplicationField,
  type ApplicationSummary,
  E164PhoneSchema,
  type Finding,
  type FormField,
  type GmailCategory,
  type GmailFeed,
  type GmailMessage,
  type KeywordCategory,
  type KeywordSpan,
  type NeedsInputReason,
  PHONE_CALLING_CODES,
  type ResumeDocument,
  SOURCE_REGISTRY,
  type SourceId,
  type SubmitOutcome,
  answerKindForField,
  describeAnswerMismatch,
  formatAnswerValue,
  nextApplicationAction,
  parsePhoneForRegion,
} from "@nightswatch/shared";

export type StatusTone = "success" | "info" | "warning" | "error" | "muted";

export interface StatusLabel {
  label: string;
  tone: StatusTone;
}

export type FindingsSortBy = "newest" | "score";
export type SortDirection = "desc" | "asc";

export interface FindingsView {
  query: string;
  sortBy: FindingsSortBy;
  direction: SortDirection;
}

export function filterAndSortFindings(
  findings: readonly Finding[],
  { query, sortBy, direction }: FindingsView,
): Finding[] {
  const needle = query.trim().toLowerCase();
  const sign = direction === "asc" ? 1 : -1;
  return findings
    .filter((finding) => {
      if (needle.length === 0) {
        return true;
      }
      const skills = [...finding.match.matchedSkills, ...finding.match.missingSkills];
      return [finding.title, finding.company, finding.location, ...skills.map((s) => s.label)].some(
        (text) => text.toLowerCase().includes(needle),
      );
    })
    .map((finding) => ({
      finding,
      postedMs: Date.parse(finding.publishedAt ?? finding.discoveredAt),
    }))
    .sort((a, b) => {
      const posted = a.postedMs - b.postedMs;
      const score = a.finding.match.score - b.finding.match.score;
      return sortBy === "newest" ? sign * posted || -score : sign * score || -posted;
    })
    .map((entry) => entry.finding);
}

export function matchScoreTone(score: number): Extract<StatusTone, "success" | "info" | "muted"> {
  if (score >= 75) {
    return "success";
  }
  return score >= 55 ? "info" : "muted";
}

export function isAutomaticBoard(source: SourceId): boolean {
  return SOURCE_REGISTRY[source].submitMode === "automatic";
}

export function describeNeedsInputReason(
  reason: NeedsInputReason | null,
  source: SourceId,
): StatusLabel {
  if (!isAutomaticBoard(source)) {
    return { label: "Finish on desktop", tone: "warning" };
  }
  switch (reason) {
    case null:
    case "review_before_submit":
      return { label: "Ready to submit", tone: "success" };
    case "extension_required":
      return { label: "Finish on desktop", tone: "warning" };
    case "unresolved_fields":
      return { label: "Answers need your input", tone: "warning" };
    case "blocker_captcha":
      return { label: "Blocked by CAPTCHA", tone: "warning" };
    case "blocker_auth":
      return { label: "Sign-in required", tone: "warning" };
    case "blocker_verification_code":
      return { label: "Security code needed", tone: "warning" };
    case "submit_unconfirmed":
      return { label: "Submission not confirmed", tone: "warning" };
    case "blocker_submission_error":
      return { label: "Submission failed", tone: "error" };
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

export function describeWorkingStatus(
  app: Pick<ApplicationSummary, "prepareStatus" | "submitStatus">,
): StatusLabel {
  switch (app.submitStatus) {
    case "queued":
      return { label: "Queued to submit", tone: "info" };
    case "running":
    case "submitting":
      return { label: "Submitting…", tone: "info" };
    case "awaiting_verification_code":
      return { label: "Waiting for code", tone: "warning" };
    case "finished":
    case null:
      break;
    default: {
      const _exhaustive: never = app.submitStatus;
      return _exhaustive;
    }
  }
  switch (app.prepareStatus) {
    case "queued":
      return { label: "Queued to prepare", tone: "info" };
    case "running":
      return { label: "Preparing…", tone: "info" };
    case "failed":
      return { label: "Prepare failed", tone: "error" };
    case "succeeded":
      return { label: "Prepared", tone: "success" };
    case null:
      return { label: "Not prepared", tone: "muted" };
    default: {
      const _exhaustive: never = app.prepareStatus;
      return _exhaustive;
    }
  }
}

export function describeApplicationStatus(
  app: Pick<
    ApplicationSummary,
    "status" | "needsInputReason" | "source" | "prepareStatus" | "submitStatus"
  >,
): StatusLabel {
  switch (app.status) {
    case "needs_input":
      return describeNeedsInputReason(app.needsInputReason, app.source);
    case "working":
      return describeWorkingStatus(app);
    case "submitted":
      return { label: "Submitted", tone: "success" };
    case "screening":
      return { label: "Screening", tone: "info" };
    case "interviewing":
      return { label: "Interviewing", tone: "info" };
    case "post_interview":
      return { label: "Post-interview", tone: "info" };
    case "offer":
      return { label: "Offer", tone: "success" };
    case "filtered":
      return { label: "Filtered", tone: "muted" };
    case "rejected":
      return { label: "Rejected", tone: "error" };
    case "withdrawn":
      return { label: "Withdrawn", tone: "muted" };
    default: {
      const _exhaustive: never = app.status;
      return _exhaustive;
    }
  }
}

export function describeSubmitOutcome(outcome: SubmitOutcome): StatusLabel {
  switch (outcome) {
    case "submitted":
      return { label: "Confirmed", tone: "success" };
    case "captcha":
      return { label: "CAPTCHA", tone: "warning" };
    case "login_wall":
      return { label: "Sign-in wall", tone: "warning" };
    case "verification_code_timeout":
      return { label: "Code timed out", tone: "warning" };
    case "unconfirmed":
      return { label: "Unconfirmed", tone: "warning" };
    case "gate_failed":
      return { label: "Held back", tone: "warning" };
    case "error":
      return { label: "Failed", tone: "error" };
    default: {
      const _exhaustive: never = outcome;
      return _exhaustive;
    }
  }
}

export function canSubmitFromMobile(
  app: Pick<ApplicationSummary, "source" | "status" | "needsInputReason">,
): boolean {
  return nextApplicationAction(app) === "submit";
}

/** What the floating bar on Application Detail offers. */
export type DetailAction =
  | { kind: "none" }
  | { kind: "prepare"; retry: boolean }
  | { kind: "progress"; label: string }
  | { kind: "submit" }
  | { kind: "answer_fields" }
  | { kind: "open_posting" };

export function resolveDetailAction(
  detail: Pick<ApplicationDetail, "application" | "readOnly" | "prepare" | "submitRun"> & {
    jobPosting?: Pick<ApplicationDetail["jobPosting"], "closure">;
  },
): DetailAction {
  const { application, readOnly, prepare, submitRun, jobPosting } = detail;
  if (readOnly || application.dismissedAt !== null) {
    return { kind: "none" };
  }
  const submitting = submitRun !== null && submitRun.status !== "finished";
  if (submitting || prepare?.status === "queued" || prepare?.status === "running") {
    return {
      kind: "progress",
      label: describeWorkingStatus({
        prepareStatus: prepare?.status ?? null,
        submitStatus: submitRun?.status ?? null,
      }).label,
    };
  }
  if (application.status === "needs_input") {
    const next = nextApplicationAction(application);
    return { kind: next ?? "answer_fields" };
  }
  if ((prepare === null || prepare.status === "failed") && (jobPosting?.closure ?? null) === null) {
    return { kind: "prepare", retry: prepare !== null };
  }
  return { kind: "none" };
}

export interface DescriptionSegment {
  text: string;
  highlighted: boolean;
  category?: KeywordCategory;
}

type SpanRange = Pick<KeywordSpan, "startOffset" | "endOffset" | "category">;

export function segmentDescriptionWithKeywords(
  description: string,
  spans: readonly SpanRange[],
): DescriptionSegment[] {
  const ranges = spans
    .map((span) => ({
      start: Math.max(0, span.startOffset),
      end: Math.min(description.length, span.endOffset),
      category: span.category,
    }))
    .filter((range) => range.end > range.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const segments: DescriptionSegment[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) {
      continue;
    }
    if (range.start > cursor) {
      segments.push({ text: description.slice(cursor, range.start), highlighted: false });
    }
    segments.push({
      text: description.slice(range.start, range.end),
      highlighted: true,
      category: range.category,
    });
    cursor = range.end;
  }
  if (cursor < description.length) {
    segments.push({ text: description.slice(cursor), highlighted: false });
  }
  return segments;
}

export interface DescriptionBlock {
  kind: "heading" | "bullet" | "paragraph";
  startOffset: number;
  segments: DescriptionSegment[];
}

const MARKDOWN_HEADING = /^\s*#{1,6}\s+/;
const BULLET = /^\s*[-*•–]\s+/;

function looksLikeHeading(line: string): boolean {
  return (
    line.length <= 80 &&
    /^[A-Z0-9]/.test(line) &&
    !/[.!;,]$/.test(line) &&
    !/https?:\/\/|@/.test(line) &&
    line.split(/\s+/).length <= 10
  );
}

/** Splits a posting into one block per line, keeping keyword offsets aligned to the source text. */
export function formatDescriptionBlocks(
  description: string,
  spans: readonly SpanRange[],
): DescriptionBlock[] {
  const lines = description.split("\n");
  const blocks: DescriptionBlock[] = [];
  let offset = 0;
  for (const [index, line] of lines.entries()) {
    const lineStart = offset;
    offset += line.length + 1;
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const marker = MARKDOWN_HEADING.exec(line) ?? BULLET.exec(line);
    const standalone = !lines[index - 1]?.trim() && !lines[index + 1]?.trim();
    const hasMore = lines.slice(index + 1).some((next) => next.trim().length > 0);
    let kind: DescriptionBlock["kind"] = "paragraph";
    if (MARKDOWN_HEADING.test(line)) {
      kind = "heading";
    } else if (marker) {
      kind = "bullet";
    } else if (looksLikeHeading(trimmed) && (trimmed.endsWith(":") || (standalone && hasMore))) {
      kind = "heading";
    }
    const textStart = marker ? marker[0].length : line.length - line.trimStart().length;
    const text = line.slice(textStart).trimEnd();
    if (text.length === 0) {
      continue;
    }
    const startOffset = lineStart + textStart;
    blocks.push({
      kind,
      startOffset,
      segments: segmentDescriptionWithKeywords(
        text,
        spans.map((span) => ({
          category: span.category,
          startOffset: span.startOffset - startOffset,
          endOffset: span.endOffset - startOffset,
        })),
      ),
    });
  }
  return blocks;
}

function collectText(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectText);
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) =>
      key === "id" ? [] : collectText(child),
    );
  }
  return [];
}

function normalizeWords(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim()} `;
}

/** Sorts a posting's distinct keywords by whether the resume contains them as whole words. */
export function splitKeywordsByResume(
  spans: readonly Pick<KeywordSpan, "text">[],
  resume: ResumeDocument,
): { matched: string[]; missing: string[] } {
  const haystack = normalizeWords(collectText(resume).join(" ").replaceAll("**", ""));
  const distinct = new Map<string, string>();
  for (const { text } of spans) {
    const key = normalizeWords(text);
    if (key.trim().length > 0 && !distinct.has(key)) {
      distinct.set(key, text);
    }
  }
  const matched: string[] = [];
  const missing: string[] = [];
  for (const [key, text] of distinct) {
    (haystack.includes(key) ? matched : missing).push(text);
  }
  return { matched, missing };
}

export function formatAnswerSummary({
  field,
  answer,
}: Pick<ApplicationField, "field" | "answer">): string {
  if (answer.value !== null) {
    return formatAnswerValue(field, answer.value);
  }
  return answer.status === "ready" ? "Left blank" : "No answer yet";
}

/** The text a `TextInput` starts from. Unlike the summary, it parses back to the same answer. */
export function answerInputText(value: AnswerValue | null): string {
  switch (value?.kind) {
    case "text":
      return value.text;
    case "date":
      return value.iso;
    case "phone":
      return value.e164;
    case "search_choice":
      return value.query;
    default:
      return "";
  }
}

export type AnswerParseResult =
  | { ok: true; value: AnswerValue | null }
  | { ok: false; message: string };

function parsePhone(text: string, current: AnswerValue | null): AnswerValue | null {
  const region = current?.kind === "phone" ? current.region : "US";
  const regions = text.startsWith("+") ? [region, ...Object.keys(PHONE_CALLING_CODES)] : [region];
  for (const candidate of regions) {
    const parsed = parsePhoneForRegion(text, candidate);
    if (parsed && E164PhoneSchema.safeParse(parsed.e164).success) {
      return parsed;
    }
  }
  return null;
}

function isCalendarDate(iso: string): boolean {
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso);
}

/** Turns typed text into a field's answer. Empty text clears the answer. */
export function parseAnswerInput(
  field: FormField,
  raw: string,
  current: AnswerValue | null,
): AnswerParseResult {
  const text = raw.trim();
  if (text.length === 0) {
    return { ok: true, value: null };
  }
  let value: AnswerValue | null;
  switch (answerKindForField(field)) {
    case "text":
      value = { kind: "text", text };
      break;
    case "search_choice":
      value = { kind: "search_choice", query: text, accept: [text] };
      break;
    case "phone":
      value = parsePhone(text, current);
      if (!value) {
        return { ok: false, message: "Enter a valid phone number, with + and country code." };
      }
      break;
    case "date": {
      const parsed = AnswerValueSchema.safeParse({ kind: "date", iso: text });
      if (!parsed.success || !isCalendarDate(text)) {
        return { ok: false, message: "Enter a date as YYYY-MM-DD." };
      }
      value = parsed.data;
      break;
    }
    default:
      return { ok: false, message: "This field isn't a text answer." };
  }
  const problem = describeAnswerMismatch(field, value);
  return problem ? { ok: false, message: problem } : { ok: true, value };
}

export function sameAnswer(a: AnswerValue | null, b: AnswerValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Accepts a pasted job link, adding `https://` when the scheme is missing. Null when invalid. */
export function parseJobUrlInput(raw: string): string | null {
  const text = raw.trim();
  if (text.length === 0 || /\s/.test(text)) {
    return null;
  }
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    const isWeb = url.protocol === "https:" || url.protocol === "http:";
    return isWeb && url.hostname.includes(".") ? url.toString() : null;
  } catch {
    return null;
  }
}

export type GmailFilter = "all" | "review" | "highlights";

/**
 * The feed doesn't carry the server's review decision, so this mirrors its rule: a message is
 * filed automatically only when it has both an application and a known category.
 */
export function needsGmailReview(
  message: Pick<GmailMessage, "hidden" | "applicationId" | "category">,
): boolean {
  return !message.hidden && (message.applicationId === null || message.category === "unknown");
}

export function filterGmailMessages(
  messages: readonly GmailMessage[],
  filter: GmailFilter,
): GmailMessage[] {
  return messages.filter((message) => {
    if (message.hidden) {
      return false;
    }
    switch (filter) {
      case "all":
        return true;
      case "review":
        return needsGmailReview(message);
      case "highlights":
        return message.category === "interview" || message.category === "offer";
      default: {
        const _exhaustive: never = filter;
        return _exhaustive;
      }
    }
  });
}

export function describeGmailCategory(category: GmailCategory): StatusLabel {
  switch (category) {
    case "confirmation":
      return { label: "Confirmation", tone: "muted" };
    case "assessment":
      return { label: "Assessment", tone: "warning" };
    case "interview":
      return { label: "Interview", tone: "info" };
    case "rejection":
      return { label: "Rejection", tone: "error" };
    case "offer":
      return { label: "Offer", tone: "success" };
    case "unknown":
      return { label: "Other", tone: "muted" };
    default: {
      const _exhaustive: never = category;
      return _exhaustive;
    }
  }
}

export function senderDisplayName(sender: string): string {
  const name = sender.split("<")[0]?.trim().replace(/^"|"$/g, "");
  return name ? name : sender;
}

/** Applications matching the search, with companies the email names first. */
export function rankApplicationsForMessage(
  message: Pick<GmailMessage, "sender" | "subject" | "snippet">,
  applications: GmailFeed["applications"],
  query: string,
): GmailFeed["applications"] {
  const haystack = normalizeWords(`${message.sender} ${message.subject} ${message.snippet}`);
  const needle = query.trim().toLowerCase();
  const found = applications.filter((app) =>
    `${app.company} ${app.title}`.toLowerCase().includes(needle),
  );
  const mentioned = (company: string) => {
    const words = normalizeWords(company);
    return words.trim().length > 0 && haystack.includes(words);
  };
  return [
    ...found.filter((app) => mentioned(app.company)),
    ...found.filter((app) => !mentioned(app.company)),
  ];
}
