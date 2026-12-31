import type {
  AnswerValue,
  ApplicationField,
  ApplicationSummary,
  Finding,
  FormField,
  GmailMessage,
  NeedsInputReason,
  PrepareJob,
  ResumeDocument,
  SourceId,
  SubmitRun,
} from "@nightswatch/shared";
import { NeedsInputReasonSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  answerInputText,
  canSubmitFromMobile,
  describeApplicationStatus,
  describeGmailCategory,
  describeNeedsInputReason,
  describeSubmitOutcome,
  describeWorkingStatus,
  filterAndSortFindings,
  filterGmailMessages,
  formatAnswerSummary,
  formatDescriptionBlocks,
  matchScoreTone,
  needsGmailReview,
  parseAnswerInput,
  parseJobUrlInput,
  rankApplicationsForMessage,
  resolveDetailAction,
  sameAnswer,
  segmentDescriptionWithKeywords,
  senderDisplayName,
  splitKeywordsByResume,
} from "./view-models";

const NOW = "2026-05-10T12:00:00.000Z";

function finding(overrides: Partial<Finding> & { postingId: string }, score = 50): Finding {
  return {
    applicationId: null,
    applicationStatus: null,
    prepareStatus: null,
    company: "Acme",
    companyLogoUrl: null,
    title: "Engineer",
    location: "Toronto, ON",
    remotePolicy: "remote",
    salaryRange: null,
    source: "greenhouse",
    discoveredAt: NOW,
    publishedAt: null,
    match: {
      score,
      breakdown: { skills: 10, relevance: 10, title: 10, freshness: 10 },
      matchedSkills: [],
      missingSkills: [],
    },
    ...overrides,
  };
}

function application(overrides: Partial<ApplicationSummary> = {}): ApplicationSummary {
  return {
    id: "app-1",
    jobPostingId: "job-1",
    company: "Acme",
    companyLogoUrl: null,
    title: "Engineer",
    location: "Toronto, ON",
    remotePolicy: "remote",
    salaryRange: null,
    source: "greenhouse",
    postingUrl: "https://boards.greenhouse.io/acme/jobs/1",
    status: "needs_input",
    needsInputReason: "review_before_submit",
    filterReason: null,
    updatedAt: NOW,
    submittedAt: null,
    dismissedAt: null,
    latestStep: null,
    prepareStatus: "succeeded",
    submitStatus: null,
    matchScore: 80,
    ...overrides,
  };
}

const newestFirst = { query: "", sortBy: "newest", direction: "desc" } as const;
const ids = (findings: Finding[]) => findings.map((entry) => entry.postingId);

describe("filterAndSortFindings", () => {
  const old = finding({ postingId: "old", publishedAt: "2026-05-01T00:00:00.000Z" }, 90);
  const fresh = finding({ postingId: "fresh", publishedAt: "2026-05-09T00:00:00.000Z" }, 40);
  const undated = finding(
    { postingId: "undated", publishedAt: null, discoveredAt: "2026-05-05T00:00:00.000Z" },
    60,
  );

  it("puts the newest first, using the discovery time when no publish time exists", () => {
    expect(ids(filterAndSortFindings([old, undated, fresh], newestFirst))).toEqual([
      "fresh",
      "undated",
      "old",
    ]);
  });

  it("breaks time ties by higher score in both directions", () => {
    const low = finding({ postingId: "low" }, 20);
    const high = finding({ postingId: "high" }, 70);
    for (const direction of ["desc", "asc"] as const) {
      expect(ids(filterAndSortFindings([low, high], { ...newestFirst, direction }))).toEqual([
        "high",
        "low",
      ]);
    }
  });

  it("sorts by score in either direction and breaks ties by newest", () => {
    const tied = finding({ postingId: "tied", publishedAt: "2026-05-08T00:00:00.000Z" }, 90);
    const all = [fresh, old, undated, tied];
    expect(ids(filterAndSortFindings(all, { ...newestFirst, sortBy: "score" }))).toEqual([
      "tied",
      "old",
      "undated",
      "fresh",
    ]);
    expect(
      ids(filterAndSortFindings(all, { query: "", sortBy: "score", direction: "asc" })),
    ).toEqual(["fresh", "undated", "tied", "old"]);
  });

  it("orders timestamps by instant, not by text", () => {
    const later = finding({ postingId: "later", publishedAt: "2026-05-01T23:00:00-05:00" });
    const earlier = finding({ postingId: "earlier", publishedAt: "2026-05-02T01:00:00Z" });
    expect(ids(filterAndSortFindings([earlier, later], newestFirst))).toEqual(["later", "earlier"]);
  });

  it("matches title, company, location, and matched or missing skills", () => {
    const target = finding({
      postingId: "target",
      title: "Compiler Engineer",
      company: "Globex",
      location: "Berlin",
      match: {
        ...old.match,
        matchedSkills: [{ slug: "rust", label: "Rust" }],
        missingSkills: [{ slug: "llvm", label: "LLVM" }],
      },
    });
    for (const query of ["compiler", " GLOBEX ", "berl", "rust", "llvm"]) {
      expect(ids(filterAndSortFindings([old, target], { ...newestFirst, query }))).toEqual([
        "target",
      ]);
    }
    expect(filterAndSortFindings([old, target], { ...newestFirst, query: "cobol" })).toEqual([]);
  });

  it("leaves its input alone", () => {
    const input = [old, fresh];
    filterAndSortFindings(input, newestFirst);
    expect(ids(input)).toEqual(["old", "fresh"]);
  });
});

describe("matchScoreTone", () => {
  it.each([
    [100, "success"],
    [75, "success"],
    [74, "info"],
    [55, "info"],
    [54, "muted"],
    [0, "muted"],
  ] as const)("maps %i to %s", (score, tone) => {
    expect(matchScoreTone(score)).toBe(tone);
  });
});

describe("describeNeedsInputReason", () => {
  it.each<[NeedsInputReason | null, string]>([
    [null, "Ready to submit"],
    ["review_before_submit", "Ready to submit"],
    ["extension_required", "Finish on desktop"],
    ["unresolved_fields", "Answers need your input"],
    ["blocker_captcha", "Blocked by CAPTCHA"],
    ["blocker_auth", "Sign-in required"],
    ["blocker_verification_code", "Security code needed"],
    ["submit_unconfirmed", "Submission not confirmed"],
    ["blocker_submission_error", "Submission failed"],
  ])("maps %s on an automatic board", (reason, label) => {
    expect(describeNeedsInputReason(reason, "greenhouse").label).toBe(label);
  });

  it("sends every assisted board to the desktop", () => {
    const assisted = (Object.keys(SOURCE_REGISTRY) as SourceId[]).filter(
      (source) => SOURCE_REGISTRY[source].submitMode === "assisted",
    );
    expect(assisted.length).toBeGreaterThan(0);
    for (const source of assisted) {
      for (const reason of [null, ...NeedsInputReasonSchema.options]) {
        expect(describeNeedsInputReason(reason, source).label).toBe("Finish on desktop");
      }
    }
  });
});

describe("describeWorkingStatus", () => {
  it.each([
    ["queued", null, "Queued to prepare"],
    ["running", null, "Preparing…"],
    ["failed", null, "Prepare failed"],
    ["succeeded", null, "Prepared"],
    [null, null, "Not prepared"],
    ["succeeded", "queued", "Queued to submit"],
    ["succeeded", "running", "Submitting…"],
    ["succeeded", "submitting", "Submitting…"],
    ["succeeded", "awaiting_verification_code", "Waiting for code"],
    ["running", "finished", "Preparing…"],
  ] as const)("maps prepare %s and submit %s", (prepareStatus, submitStatus, label) => {
    expect(describeWorkingStatus({ prepareStatus, submitStatus }).label).toBe(label);
  });
});

describe("describeApplicationStatus", () => {
  it("uses the waiting reason, then the running job, then the stage", () => {
    expect(describeApplicationStatus(application()).label).toBe("Ready to submit");
    expect(
      describeApplicationStatus(application({ status: "working", prepareStatus: "running" })).label,
    ).toBe("Preparing…");
    expect(describeApplicationStatus(application({ status: "submitted" }))).toEqual({
      label: "Submitted",
      tone: "success",
    });
    expect(describeApplicationStatus(application({ status: "rejected" })).tone).toBe("error");
  });
});

describe("canSubmitFromMobile", () => {
  it("allows only automatic boards the Submit Runner can finish", () => {
    expect(canSubmitFromMobile(application())).toBe(true);
    expect(canSubmitFromMobile(application({ needsInputReason: "blocker_submission_error" }))).toBe(
      true,
    );
    expect(canSubmitFromMobile(application({ needsInputReason: "unresolved_fields" }))).toBe(false);
    expect(canSubmitFromMobile(application({ needsInputReason: "blocker_captcha" }))).toBe(false);
    expect(canSubmitFromMobile(application({ needsInputReason: "submit_unconfirmed" }))).toBe(
      false,
    );
    expect(canSubmitFromMobile(application({ source: "workday" }))).toBe(false);
    expect(canSubmitFromMobile(application({ status: "submitted", needsInputReason: null }))).toBe(
      false,
    );
  });
});

describe("resolveDetailAction", () => {
  const prepareJob = (status: PrepareJob["status"]): PrepareJob => ({
    applicationId: "app-1",
    status,
    error: null,
    attempts: 1,
    queuedAt: NOW,
    startedAt: null,
    finishedAt: null,
  });
  const queuedRun: SubmitRun = {
    id: "run-1",
    applicationId: "app-1",
    trigger: "user",
    queuedAt: NOW,
    status: "queued",
  };
  const resolve = (
    overrides: Partial<ApplicationSummary>,
    rest: Partial<Parameters<typeof resolveDetailAction>[0]> = {},
  ) =>
    resolveDetailAction({
      application: application(overrides),
      readOnly: false,
      prepare: prepareJob("succeeded"),
      submitRun: null,
      ...rest,
    });

  it("offers Prepare before the first run and again after a failure", () => {
    expect(resolve({ status: "working" }, { prepare: null })).toEqual({
      kind: "prepare",
      retry: false,
    });
    expect(resolve({ status: "working" }, { prepare: prepareJob("failed") })).toEqual({
      kind: "prepare",
      retry: true,
    });
  });

  it("shows progress while a job runs", () => {
    expect(resolve({ status: "working" }, { prepare: prepareJob("running") })).toEqual({
      kind: "progress",
      label: "Preparing…",
    });
    expect(resolve({}, { submitRun: queuedRun })).toEqual({
      kind: "progress",
      label: "Queued to submit",
    });
  });

  it("follows the next action once the application waits on the user", () => {
    expect(resolve({}).kind).toBe("submit");
    expect(resolve({ needsInputReason: "unresolved_fields" }).kind).toBe("answer_fields");
    expect(resolve({ needsInputReason: "blocker_captcha" }).kind).toBe("open_posting");
    expect(resolve({ source: "workday" }).kind).toBe("open_posting");
  });

  it("offers nothing on read-only, dismissed, or closed applications", () => {
    expect(resolve({ status: "submitted" }, { readOnly: true }).kind).toBe("none");
    expect(resolve({ dismissedAt: NOW }).kind).toBe("none");
    expect(
      resolve(
        { status: "working" },
        {
          prepare: prepareJob("failed"),
          jobPosting: { closure: { closedAt: NOW, reason: "unseen" } },
        },
      ).kind,
    ).toBe("none");
  });
});

describe("describeSubmitOutcome", () => {
  it.each([
    ["submitted", "Confirmed"],
    ["captcha", "CAPTCHA"],
    ["login_wall", "Sign-in wall"],
    ["unconfirmed", "Unconfirmed"],
    ["error", "Failed"],
  ] as const)("maps %s", (outcome, label) => {
    expect(describeSubmitOutcome(outcome).label).toBe(label);
  });
});

const span = (startOffset: number, endOffset: number) => ({
  startOffset,
  endOffset,
  category: "technology" as const,
});

describe("segmentDescriptionWithKeywords", () => {
  const text = "Use Rust and Go daily";

  it("splits text into plain and highlighted runs", () => {
    expect(segmentDescriptionWithKeywords(text, [span(13, 15), span(4, 8)])).toEqual([
      { text: "Use ", highlighted: false },
      { text: "Rust", highlighted: true, category: "technology" },
      { text: " and ", highlighted: false },
      { text: "Go", highlighted: true, category: "technology" },
      { text: " daily", highlighted: false },
    ]);
  });

  it("returns one plain run without spans, and none for empty text", () => {
    expect(segmentDescriptionWithKeywords(text, [])).toEqual([{ text, highlighted: false }]);
    expect(segmentDescriptionWithKeywords("", [span(0, 3)])).toEqual([]);
  });

  it("keeps the longest of overlapping spans and never repeats text", () => {
    const segments = segmentDescriptionWithKeywords(text, [span(4, 8), span(4, 12), span(6, 15)]);
    expect(segments.filter((segment) => segment.highlighted).map((s) => s.text)).toEqual([
      "Rust and",
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });

  it("clamps out-of-range offsets and skips malformed ones", () => {
    const segments = segmentDescriptionWithKeywords(text, [
      span(-5, 3),
      span(16, 999),
      span(500, 600),
      span(10, 10),
      span(12, 9),
      span(Number.NaN, 8),
    ]);
    expect(segments.filter((segment) => segment.highlighted).map((s) => s.text)).toEqual([
      "Use",
      "daily",
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });
});

describe("formatDescriptionBlocks", () => {
  it("classifies lines and drops their markers", () => {
    const text =
      "## About us\nWe build things.\n\nWhat you'll do\n\n- Ship Rust\n• Review code\n\nBenefits:\nGood ones.";
    const blocks = formatDescriptionBlocks(text, []);
    expect(blocks.map((b) => [b.kind, b.segments.map((s) => s.text).join("")])).toEqual([
      ["heading", "About us"],
      ["paragraph", "We build things."],
      ["heading", "What you'll do"],
      ["bullet", "Ship Rust"],
      ["bullet", "Review code"],
      ["heading", "Benefits:"],
      ["paragraph", "Good ones."],
    ]);
  });

  it("keeps highlights aligned after a marker is removed", () => {
    const text = "Intro line.\n  - Ship Rust daily";
    const start = text.indexOf("Rust");
    const [, bullet] = formatDescriptionBlocks(text, [span(start, start + 4)]);
    expect(bullet?.segments.find((segment) => segment.highlighted)?.text).toBe("Rust");
  });

  it("returns nothing for a blank description", () => {
    expect(formatDescriptionBlocks(" \n\n ", [])).toEqual([]);
  });
});

describe("splitKeywordsByResume", () => {
  it("matches whole words once each, ignoring bold markers and ids", () => {
    const resume = {
      experience: [{ id: "kafka", bullets: [{ id: "b1", text: "Built **Go** services in C++" }] }],
    } as unknown as ResumeDocument;
    const words = ["Go", "go", "C++", "Kafka", "Goal"].map((text) => ({ text }));
    expect(splitKeywordsByResume(words, resume)).toEqual({
      matched: ["Go", "C++"],
      missing: ["Kafka", "Goal"],
    });
  });
});

const base = { key: "k", label: "Label", required: true, source: "api" } as const;
const plain = (kind: Extract<FormField, { options: null }>["kind"]): FormField => ({
  ...base,
  kind,
  options: null,
});
const choice = (kind: "single_choice" | "multi_choice"): FormField => ({
  ...base,
  kind,
  options: {
    mode: "static",
    options: [
      { id: "1", label: "Yes, now" },
      { id: "2", label: "Later" },
    ],
  },
});
const searchField: FormField = { ...base, kind: "single_choice", options: { mode: "search" } };
const answered = (
  field: FormField,
  value: AnswerValue,
): Pick<ApplicationField, "field" | "answer"> => ({
  field,
  answer: { status: "ready", value, origin: "user" },
});

describe("formatAnswerSummary", () => {
  it.each<[string, FormField, AnswerValue, string]>([
    ["text", plain("text"), { kind: "text", text: "Hello" }, "Hello"],
    ["textarea", plain("textarea"), { kind: "text", text: "A\nB" }, "A\nB"],
    [
      "phone",
      plain("phone"),
      { kind: "phone", e164: "+14165550123", region: "CA" },
      "+14165550123 (CA)",
    ],
    ["date", plain("date"), { kind: "date", iso: "2026-06-01" }, "2026-06-01"],
    ["boolean", plain("boolean"), { kind: "boolean", value: false }, "No"],
    ["file", plain("file"), { kind: "file", asset: "tailored_resume" }, "Tailored resume"],
    ["single_choice", choice("single_choice"), { kind: "choice", optionIds: ["1"] }, "Yes, now"],
    [
      "multi_choice",
      choice("multi_choice"),
      { kind: "choice", optionIds: ["2", "1"] },
      "Later, Yes, now",
    ],
    [
      "search choice",
      searchField,
      { kind: "search_choice", query: "Tor", accept: ["Toronto, ON"] },
      "Toronto, ON",
    ],
  ])("formats a %s answer", (_name, field, value, text) => {
    expect(formatAnswerSummary(answered(field, value))).toBe(text);
  });

  it("separates an unanswered field from one left blank on purpose", () => {
    const field = plain("text");
    expect(
      formatAnswerSummary({ field, answer: { status: "unresolved", value: null, origin: null } }),
    ).toBe("No answer yet");
    expect(
      formatAnswerSummary({ field, answer: { status: "ready", value: null, origin: "ai" } }),
    ).toBe("Left blank");
  });
});

describe("parseAnswerInput", () => {
  it("round-trips every typed answer through its input text", () => {
    const cases: [FormField, AnswerValue][] = [
      [plain("text"), { kind: "text", text: "Hello" }],
      [plain("date"), { kind: "date", iso: "2026-06-01" }],
      [plain("phone"), { kind: "phone", e164: "+442079460958", region: "GB" }],
      [searchField, { kind: "search_choice", query: "Toronto", accept: ["Toronto"] }],
    ];
    for (const [field, value] of cases) {
      const parsed = parseAnswerInput(field, answerInputText(value), value);
      expect(parsed.ok && sameAnswer(parsed.value, value)).toBe(true);
    }
  });

  it("clears the answer when the text is blank", () => {
    expect(parseAnswerInput(plain("text"), "  ", { kind: "text", text: "x" })).toEqual({
      ok: true,
      value: null,
    });
  });

  it("reads a local number in the current region and an international one by its code", () => {
    expect(parseAnswerInput(plain("phone"), "(416) 555-0123", null)).toEqual({
      ok: true,
      value: { kind: "phone", e164: "+14165550123", region: "US" },
    });
    expect(parseAnswerInput(plain("phone"), "+44 20 7946 0958", null)).toEqual({
      ok: true,
      value: { kind: "phone", e164: "+442079460958", region: "GB" },
    });
    expect(parseAnswerInput(plain("phone"), "12", null).ok).toBe(false);
  });

  it("rejects dates that aren't on the calendar", () => {
    expect(parseAnswerInput(plain("date"), "2026-02-31", null).ok).toBe(false);
    expect(parseAnswerInput(plain("date"), "June 1", null).ok).toBe(false);
  });

  it("refuses text for a field that isn't typed", () => {
    expect(parseAnswerInput(plain("boolean"), "yes", null).ok).toBe(false);
  });
});

describe("parseJobUrlInput", () => {
  it("accepts web links and adds a missing scheme", () => {
    expect(parseJobUrlInput("  https://jobs.lever.co/acme/1 ")).toBe(
      "https://jobs.lever.co/acme/1",
    );
    expect(parseJobUrlInput("jobs.lever.co/acme/1")).toBe("https://jobs.lever.co/acme/1");
  });

  it.each(["", "acme", "two words.com", "javascript:alert(1)", "file:///etc/hosts"])(
    "rejects %j",
    (raw) => {
      expect(parseJobUrlInput(raw)).toBeNull();
    },
  );
});

describe("Gmail feed", () => {
  const message = (overrides: Partial<GmailMessage>): GmailMessage => ({
    id: "m1",
    sender: '"Acme Recruiting" <jobs@acme.com>',
    subject: "Your application",
    snippet: "Thanks for applying",
    receivedAt: NOW,
    threadId: "1",
    category: "confirmation",
    applicationId: "app-1",
    hidden: false,
    ...overrides,
  });

  it("reviews messages with no application or no category, unless hidden", () => {
    expect(needsGmailReview(message({}))).toBe(false);
    expect(needsGmailReview(message({ applicationId: null }))).toBe(true);
    expect(needsGmailReview(message({ category: "unknown" }))).toBe(true);
    expect(needsGmailReview(message({ applicationId: null, hidden: true }))).toBe(false);
  });

  it("filters each view and always drops hidden messages", () => {
    const messages = [
      message({ id: "linked" }),
      message({ id: "review", applicationId: null }),
      message({ id: "interview", category: "interview" }),
      message({ id: "offer", category: "offer" }),
      message({ id: "hidden", category: "offer", hidden: true }),
    ];
    const visible = (filter: Parameters<typeof filterGmailMessages>[1]) =>
      filterGmailMessages(messages, filter).map((entry) => entry.id);
    expect(visible("all")).toEqual(["linked", "review", "interview", "offer"]);
    expect(visible("review")).toEqual(["review"]);
    expect(visible("highlights")).toEqual(["interview", "offer"]);
  });

  it("labels categories and senders", () => {
    expect(describeGmailCategory("offer")).toEqual({ label: "Offer", tone: "success" });
    expect(senderDisplayName('"Acme Recruiting" <jobs@acme.com>')).toBe("Acme Recruiting");
    expect(senderDisplayName("<jobs@acme.com>")).toBe("<jobs@acme.com>");
  });

  it("ranks the company an email names first, and searches company and title", () => {
    const app = (id: string, company: string, title: string) => ({
      id,
      company,
      title,
      status: "submitted" as const,
    });
    const apps = [app("1", "Globex", "Designer"), app("2", "Acme", "Engineer")];
    expect(rankApplicationsForMessage(message({}), apps, "").map((a) => a.id)).toEqual(["2", "1"]);
    expect(rankApplicationsForMessage(message({}), apps, "design").map((a) => a.id)).toEqual(["1"]);
  });
});
