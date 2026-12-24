import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  type CliProvider,
  type EducationEntry,
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentSource,
  type OnboardingAgentSourceKind,
  type OnboardingAgentStep,
  type OnboardingContactSuggestions,
  type OnboardingResearchFact,
  type ThinkingLevel,
} from "@nightswatch/shared";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import {
  type ExtractedResumeLink,
  type OnboardingResumeSourceRecord,
  getOnboardingResumeSource,
  replaceOnboardingResearchDocs,
  upsertOnboardingAgentRun,
} from "../db/queries.js";
import type { EventBus } from "../events/bus.js";
import {
  type CliExecutor,
  type StructuredProviderRunner,
  type WhichResolver,
  createCliProviderRunner,
} from "../providers/index.js";
import { ensureCandidateEvidenceBank } from "../resume/evidence-matcher.js";
import { getCustomStagePrompt } from "../settings/index.js";
import { usageRecorder } from "../usage/record.js";
import { onboardingCliModel, selectOnboardingProvider } from "./provider-select.js";
import { ONBOARDING_RESEARCH_SYSTEM_PROMPT } from "./research-prompt.js";
import { type ResearchPage, publicResearchUrl, readResearchPage } from "./research-web.js";

const TOTAL_RESEARCH_STEPS = 4;

interface ResearchSource {
  id: string;
  url: string;
  kind: OnboardingAgentSourceKind;
  label: string;
  text: string;
  contacts?: boolean;
}

const RawResearchOutputSchema = z.object({
  contacts: z
    .array(
      z.object({
        field: z.enum(["name", "email", "phone", "location", "linkedin", "github", "website"]),
        value: z.string(),
        sourceId: z.string(),
        quote: z.string(),
      }),
    )
    .max(7)
    .optional(),
  facts: z
    .array(
      z.object({
        sourceId: z.string(),
        quote: z.string(),
        strength: z.enum(["contribution", "scope", "background"]).optional(),
      }),
    )
    .max(24)
    .optional(),
  education: z
    .array(
      z.object({
        school: z.string(),
        degree: z.string().optional(),
        field: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        gpa: z.string().optional(),
      }),
    )
    .max(10)
    .optional(),
  skills: z.array(z.string()).max(60).optional(),
});

export interface RunOnboardingResearchInput {
  db: AppDatabase;
  eventBus?: EventBus;
  provider?: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  readPage?: typeof readResearchPage;
  structuredRunner?: StructuredProviderRunner;
  providerWhichImpl?: WhichResolver;
  providerExecutor?: CliExecutor;
  resumeSourceOverride?: OnboardingResumeSourceRecord;
  signal?: AbortSignal;
}

function makeRunId(): string {
  return `res-${crypto.randomUUID().slice(0, 12)}`;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function sourceContainsQuote(sourceText: string, quote: string): boolean {
  if (sourceText.includes(quote)) {
    return true;
  }
  const normalizedQuote = normalizeWhitespace(quote);
  if (normalizedQuote.length < 6) {
    return false;
  }
  return normalizeWhitespace(sourceText).includes(normalizedQuote);
}

function kindOfUrl(url: URL): "github" | "linkedin" | "website" {
  if (url.hostname === "github.com" || url.hostname === "www.github.com") {
    return "github";
  }
  if (/(^|\.)linkedin\.com$/i.test(url.hostname)) {
    return "linkedin";
  }
  return "website";
}

const BARE_DOMAIN_BLOCKLIST = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "live.com",
  "me.com",
  "msn.com",
  "socket.io",
  "asp.net",
  "vb.net",
  "ado.net",
  "dot.net",
  "fly.io",
  "crates.io",
  "github.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "web.app",
  "firebaseapp.com",
  "herokuapp.com",
  "amazonaws.com",
  "cloudfront.net",
  "googleusercontent.com",
  "w3.org",
  "schema.org",
]);

function normalizePublicCandidateUrl(raw: string): URL | null {
  const cleaned = raw.trim().replace(/[.,;]+$/, "");
  if (!cleaned) {
    return null;
  }
  const withProtocol = /^https?:\/\//i.test(cleaned)
    ? cleaned.replace(/^http:\/\//i, "https://")
    : cleaned.includes(".")
      ? `https://${cleaned}`
      : cleaned;
  const parsed = publicResearchUrl(withProtocol);
  if (!parsed) {
    return null;
  }
  if (parsed.hostname === "www.github.com") {
    parsed.hostname = "github.com";
  }
  return parsed;
}

function normalizeCandidateUrls(
  rawText: string,
  extractedLinks: ExtractedResumeLink[],
  existingProfile: { github?: string; linkedin?: string; website?: string } | null,
): URL[] {
  const candidates: string[] = [];

  for (const link of extractedLinks) {
    candidates.push(link.url);
  }

  for (const match of rawText.matchAll(/https?:\/\/[^\s<>"')\]}]+/gi)) {
    candidates.push(match[0]);
  }

  // Also detect bare github.com/user and linkedin.com/in/slug references in plain text resumes.
  for (const match of rawText.matchAll(
    /(?:^|[\s(|;,])((?:www\.)?(?:github\.com\/[a-z\d](?:[a-z\d-]{0,38})(?:\/[a-z\d_.-]{1,100})?|linkedin\.com\/in\/[a-z\d_%-]+))/gi,
  )) {
    if (match[1]) {
      candidates.push(`https://${match[1]}`);
    }
  }

  // Detect bare personal portfolio domains (e.g. "gulkaran.ca" or "blog.example.dev") in plain text resumes.
  for (const match of rawText.matchAll(
    /(?:^|[\s(|;,•·])((?:www\.)?[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*\.(?:com|dev|io|ca|me|co|org|net|app|ai|xyz|site|tech|uk|de|fr|au|nz|nl|se|ch|sg|design|blog|page|info|gg|cc|eu|us)(?:\/[a-z\d._~:/?#[\]@!$&'*+,;=-]*)?)(?=$|[\s)|;,•·])/gi,
  )) {
    const rawDomain = match[1]?.replace(/[.,;]+$/, "");
    if (!rawDomain) {
      continue;
    }
    const parsed = normalizePublicCandidateUrl(rawDomain);
    if (!parsed) {
      continue;
    }
    const bareHost = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (BARE_DOMAIN_BLOCKLIST.has(bareHost)) {
      continue;
    }
    if (kindOfUrl(parsed) !== "website") {
      continue;
    }
    candidates.push(parsed.href);
  }

  const normalized: URL[] = [];
  const seenHref = new Set<string>();
  const addUrl = (raw: string, front = false) => {
    const parsed = normalizePublicCandidateUrl(raw);
    if (!parsed) {
      return;
    }
    if (seenHref.has(parsed.href)) {
      return;
    }
    seenHref.add(parsed.href);
    if (front) {
      normalized.unshift(parsed);
    } else {
      normalized.push(parsed);
    }
  };

  for (const raw of candidates) {
    addUrl(raw);
  }

  if (existingProfile) {
    if (existingProfile.website) addUrl(existingProfile.website, true);
    if (existingProfile.linkedin) addUrl(existingProfile.linkedin, true);
    if (existingProfile.github) addUrl(existingProfile.github, true);
  }

  return normalized;
}

function portfolioLinkPriority(
  link: URL,
  hint: { label: string; heading: string } | undefined,
  linkedBlog: boolean,
  resumeWords: string,
): number {
  if (/\.(?:pdf|png|jpe?g|gif|webp|svg|ico|zip|tar|gz|mp4|mp3|mov|woff2?)$/i.test(link.pathname)) {
    return 0;
  }
  const words = (value: string) => value.toLowerCase().replace(/[-_/+.]/g, " ");
  const title = words(`${link.pathname} ${hint?.label ?? ""}`);
  const section = words(hint?.heading ?? "");
  const practice =
    /\b(leet\s?code|coding (?:practice|challenges?)|exercises?|problem sets?|problems|solutions)\b/;
  const authored =
    /\b(how i|how we|i built|we built|building (?:my|our|a|an)|case stud(?:y|ies)|postmortem)\b/;

  if (authored.test(title) && !/\b(solved?|solving|solution to)\b/.test(title)) {
    return 5;
  }
  if (practice.test(title) || practice.test(section) || /\btutorials?\b/.test(title)) {
    return -1;
  }
  if (/\b(archives?|tags?|categories|pagination|page \d+|privacy|terms|login|feed)\b/.test(title)) {
    return 0;
  }
  if (/sitemap.*\.xml$/i.test(link.pathname)) {
    return 4;
  }
  if (linkedBlog || /\b(projects?|work|portfolio|experience|about)\b/.test(`${title} ${section}`)) {
    return 3;
  }
  const slug = words(link.pathname.split("/").filter(Boolean).at(-1) ?? "").trim();
  if (slug.length > 2 && resumeWords.includes(slug)) {
    return 3;
  }
  return /\b(blogs?|writing|articles?|posts?|engineering|architecture)\b/.test(
    `${title} ${section}`,
  )
    ? 2
    : 0;
}

function readableGitHubPage(page: ResearchPage): ResearchPage {
  const url = new URL(page.url);
  if (url.hostname !== "api.github.com") {
    return page;
  }
  const data = JSON.parse(page.text) as Record<string, unknown> | unknown[];
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "users") {
    if (parts[2] === "repos") {
      if (!Array.isArray(data)) {
        throw new Error("Public GitHub page unavailable");
      }
      return page;
    }
    if (
      Array.isArray(data) ||
      data.type !== "User" ||
      String(data.login ?? "").toLowerCase() !== (parts[1] ?? "").toLowerCase()
    ) {
      throw new Error("Public GitHub page unavailable");
    }
    return page;
  }
  if (
    Array.isArray(data) ||
    !["utf8", "base64"].includes(String(data.encoding ?? "")) ||
    typeof data.content !== "string"
  ) {
    throw new Error("Public GitHub document unavailable");
  }
  return {
    ...page,
    text:
      data.encoding === "base64"
        ? Buffer.from(data.content, "base64").toString("utf8")
        : data.content,
  };
}

function formatSiteChipLabel(url: URL, title?: string): string {
  const host = url.hostname.replace(/^www\./i, "");
  const cleanTitle = title?.replace(/\s+/g, " ").trim();
  if (cleanTitle && cleanTitle.length > 0) {
    const shortTitle = cleanTitle.length > 28 ? `${cleanTitle.slice(0, 27)}…` : cleanTitle;
    if (shortTitle.toLowerCase().includes(host.toLowerCase())) {
      return shortTitle;
    }
    return `${host} · ${shortTitle}`;
  }
  const lastSegment = url.pathname.split("/").filter(Boolean).at(-1);
  if (lastSegment) {
    const readable = decodeURIComponent(lastSegment).replace(/[-_]+/g, " ");
    const capped = readable.length > 26 ? `${readable.slice(0, 25)}…` : readable;
    return `${host} · ${capped}`;
  }
  return host;
}

function validateAndMergeResearchOutput(
  parsed: z.infer<typeof RawResearchOutputSchema>,
  batch: ResearchSource[],
): { suggestions: OnboardingContactSuggestions; facts: OnboardingResearchFact[] } {
  const facts: OnboardingResearchFact[] = [];
  const seenQuotes = new Set<string>();

  for (const item of parsed.facts ?? []) {
    const quote = item.quote.trim();
    if (quote.length < 8 || quote.length > 2500 || seenQuotes.has(quote)) {
      continue;
    }
    const source = batch.find(
      (candidate) => candidate.id === item.sourceId && sourceContainsQuote(candidate.text, quote),
    );
    if (!source) {
      continue;
    }
    seenQuotes.add(quote);
    facts.push({
      sourceId: source.id,
      sourceUrl: source.url || null,
      quote,
      strength: item.strength ?? "background",
    });
  }

  const suggestions: OnboardingContactSuggestions = {};
  const sortedContacts = [...(parsed.contacts ?? [])].sort(
    (a, b) => Number(b.sourceId === "resume") - Number(a.sourceId === "resume"),
  );

  for (const item of sortedContacts) {
    const value = item.value.trim();
    const quote = item.quote.trim();
    if (!value || value.length > 500 || quote.length < 4) {
      continue;
    }
    const source = batch.find(
      (candidate) => candidate.id === item.sourceId && sourceContainsQuote(candidate.text, quote),
    );
    if (!source || (source.kind !== "resume" && !source.contacts)) {
      continue;
    }

    if (item.field === "phone") {
      const valueDigits = value.replace(/\D/g, "");
      const quoteDigits = quote.replace(/\D/g, "");
      if (valueDigits.length >= 7 && quoteDigits.includes(valueDigits) && !suggestions.phone) {
        suggestions.phone = value;
      }
      continue;
    }

    const isUrlField =
      item.field === "linkedin" || item.field === "github" || item.field === "website";
    const normalizedQuote = normalizeWhitespace(quote);
    const normalizedValue = normalizeWhitespace(value);
    const strippedUrlValue = isUrlField
      ? normalizedValue
          .replace(/^https?:\/\//, "")
          .replace(/^www\./, "")
          .replace(/\/+$/, "")
      : normalizedValue;
    if (
      !normalizedQuote.includes(normalizedValue) &&
      !(isUrlField && strippedUrlValue.length >= 4 && normalizedQuote.includes(strippedUrlValue))
    ) {
      continue;
    }

    if (item.field === "email") {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !suggestions.email) {
        suggestions.email = value;
      }
      continue;
    }

    if (item.field === "linkedin" || item.field === "github" || item.field === "website") {
      const withProto = /^https?:\/\//i.test(value) ? value : `https://${value}`;
      const url = publicResearchUrl(withProto);
      if (!url) {
        continue;
      }
      if (
        item.field === "github" &&
        (url.hostname !== "github.com" || !/^\/[a-z\d-]+\/?$/i.test(url.pathname))
      ) {
        continue;
      }
      if (
        item.field === "linkedin" &&
        (!/(^|\.)linkedin\.com$/i.test(url.hostname) || !/^\/in\/[^/]+\/?$/i.test(url.pathname))
      ) {
        continue;
      }
      if (!suggestions[item.field]) {
        suggestions[item.field] = url.href;
      }
      continue;
    }

    if (item.field === "name" && !suggestions.fullName) {
      suggestions.fullName = value;
    } else if (item.field === "location" && !suggestions.location) {
      suggestions.location = value;
    }
  }

  return { suggestions, facts };
}

export async function runOnboardingProfileResearch(
  input: RunOnboardingResearchInput,
): Promise<OnboardingAgentRun> {
  const resumeSource = input.resumeSourceOverride ?? getOnboardingResumeSource(input.db);
  if (!resumeSource) {
    throw new Error("Upload a resume before starting profile research.");
  }

  const runId = makeRunId();
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();

  const selected = await selectOnboardingProvider({
    db: input.db,
    preferredProvider: input.provider,
    preferredModel: input.model,
    whichImpl: input.providerWhichImpl,
    executor: input.providerExecutor,
    allowUnauthenticatedFallback: Boolean(input.structuredRunner),
  });

  const uiSources: OnboardingAgentSource[] = [];
  const uiSteps: OnboardingAgentStep[] = [
    {
      id: "res-read-upload",
      label: "Reading your resume & extracting public links",
      status: "running",
      detail: null,
      timestamp: startedAt,
    },
  ];

  let currentRun: OnboardingAgentRun = OnboardingAgentRunSchema.parse({
    id: runId,
    kind: "resume_research",
    title: "Research online profiles",
    status: "running",
    provider: selected?.provider ?? null,
    model: selected?.model ?? null,
    modelLabel: selected?.modelLabel ?? null,
    stepNumber: 1,
    totalSteps: TOTAL_RESEARCH_STEPS,
    currentStepLabel: uiSteps[0]?.label ?? "Reading your resume",
    sources: [],
    steps: [...uiSteps],
    doneLabel: null,
    warning: null,
    error: null,
    pdfAvailable: false,
    contactSuggestions: null,
    factsCount: 0,
    resumeHash: resumeSource.resumeHash,
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    durationMs: 0,
  });

  const publish = (patch: Partial<OnboardingAgentRun> = {}): OnboardingAgentRun => {
    const nowIso = new Date().toISOString();
    const durationMs = Math.max(0, Math.round(performance.now() - startedMs));
    currentRun = OnboardingAgentRunSchema.parse({
      ...currentRun,
      ...patch,
      sources: [...uiSources],
      steps: [...uiSteps],
      updatedAt: nowIso,
      durationMs,
    });
    upsertOnboardingAgentRun(input.db, currentRun);
    input.eventBus?.publish({
      type: "onboarding.agent_updated",
      kind: "resume_research",
      run: currentRun,
    });
    return currentRun;
  };

  const setActiveStep = (id: string, label: string, stepNumber: number) => {
    for (const step of uiSteps) {
      if (step.status === "running") {
        step.status = "done";
      }
    }
    const existing = uiSteps.find((s) => s.id === id);
    if (existing) {
      existing.label = label;
      existing.status = "running";
      existing.timestamp = new Date().toISOString();
    } else {
      uiSteps.push({
        id,
        label,
        status: "running",
        detail: null,
        timestamp: new Date().toISOString(),
      });
    }
    publish({ stepNumber, currentStepLabel: label });
  };

  const upsertSourceChip = (chip: OnboardingAgentSource) => {
    const idx = uiSources.findIndex((s) => s.id === chip.id);
    if (idx >= 0) {
      uiSources[idx] = chip;
    } else {
      uiSources.push(chip);
    }
    publish();
  };

  publish();

  if (!selected) {
    const errMsg =
      "Connect and sign in to Claude, Codex, or Antigravity in Step 1 to run profile research.";
    uiSteps[0] = {
      id: "res-no-provider",
      label: "No connected CLI provider available",
      status: "failed",
      detail: errMsg,
      timestamp: new Date().toISOString(),
    };
    return publish({
      status: "failed",
      error: errMsg,
      finishedAt: new Date().toISOString(),
    });
  }

  const readPage = input.readPage ?? readResearchPage;
  const boundedSignal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(180_000)])
    : AbortSignal.timeout(180_000);

  const researchSources: ResearchSource[] = [
    {
      id: "resume",
      url: "",
      kind: "resume",
      label: resumeSource.title,
      text: resumeSource.rawText,
      contacts: true,
    },
  ];
  const unavailable = new Set<string>();
  const seenPages = new Map<string, ResearchPage>();
  let readsRemaining = 32;

  const fetchAndRecordSource = async (options: {
    fetchUrl: string;
    displayUrl: string;
    chipId: string;
    chipLabel: string;
    kind: OnboardingAgentSourceKind;
    contacts?: boolean;
    allowedOrigins?: Set<string>;
    showChip?: boolean;
  }): Promise<ResearchPage | null> => {
    if (readsRemaining <= 0) {
      return null;
    }
    const cached = seenPages.get(options.fetchUrl);
    if (cached) {
      return cached;
    }
    readsRemaining -= 1;

    const showChip = options.showChip ?? true;
    if (showChip) {
      upsertSourceChip({
        id: options.chipId,
        kind: options.kind,
        label: options.chipLabel,
        url: options.displayUrl,
        status: "searching",
      });
    }

    try {
      const allowed = options.allowedOrigins
        ? (target: URL) => options.allowedOrigins?.has(target.origin) ?? false
        : undefined;
      const rawPage = await readPage(options.fetchUrl, boundedSignal, allowed);
      if (allowed && !allowed(new URL(rawPage.url))) {
        throw new Error("Public page outside candidate site");
      }
      if (
        (!rawPage.text.trim() && rawPage.links.length === 0) ||
        (options.kind === "linkedin" &&
          /authwall|sign in to view|join linkedin to (?:see|view)|sign in or join now/i.test(
            rawPage.text,
          ))
      ) {
        throw new Error("Public page unavailable");
      }
      const page = options.kind === "github" ? readableGitHubPage(rawPage) : rawPage;
      seenPages.set(options.fetchUrl, page);
      seenPages.set(page.url, page);

      const finalLabel =
        options.kind === "website" || options.kind === "blog"
          ? formatSiteChipLabel(new URL(page.url), page.title)
          : options.chipLabel;

      if (showChip) {
        upsertSourceChip({
          id: options.chipId,
          kind: options.kind,
          label: finalLabel,
          url: options.displayUrl,
          status: "done",
        });
      }

      if (page.text.trim().length > 0) {
        researchSources.push({
          id: `source-${researchSources.length}`,
          url: options.displayUrl,
          kind: options.kind,
          label: finalLabel,
          text: page.text,
          contacts: options.contacts,
        });
      }
      return page;
    } catch {
      if (showChip) {
        upsertSourceChip({
          id: options.chipId,
          kind: options.kind,
          label: options.chipLabel,
          url: options.displayUrl,
          status: "unavailable",
        });
      }
      unavailable.add(
        options.kind === "github"
          ? "GitHub"
          : options.kind === "linkedin"
            ? "LinkedIn"
            : "a portfolio page",
      );
      return null;
    }
  };

  try {
    const existingProfile = getCandidateProfile(input.db);
    const rootUrls = normalizeCandidateUrls(
      resumeSource.rawText,
      resumeSource.links,
      existingProfile,
    );

    const directUrlContacts: OnboardingContactSuggestions = {};
    for (const url of rootUrls) {
      const kind = kindOfUrl(url);
      if (
        kind === "github" &&
        !directUrlContacts.github &&
        /^\/[a-z\d-]+\/?$/i.test(url.pathname)
      ) {
        directUrlContacts.github = url.href;
      } else if (
        kind === "linkedin" &&
        !directUrlContacts.linkedin &&
        /^\/in\/[^/]+\/?$/i.test(url.pathname)
      ) {
        directUrlContacts.linkedin = url.href;
      } else if (kind === "website" && !directUrlContacts.website) {
        directUrlContacts.website = url.href;
      }
    }

    const portfolios: Array<{ url: URL; page: ResearchPage }> = [];
    const seenRootHrefs = new Set(rootUrls.map((u) => u.href));
    const discoveredPortfolios: URL[] = [];

    if (rootUrls.length > 0) {
      setActiveStep(
        "res-explore-links",
        `Exploring ${rootUrls.length} public ${rootUrls.length === 1 ? "source" : "sources"} from your resume`,
        2,
      );
    }

    for (const url of rootUrls) {
      const kind = kindOfUrl(url);

      if (kind === "github") {
        const parts = url.pathname.split("/").filter(Boolean);
        const user = parts[0];
        if (!user || !/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(user)) {
          continue;
        }
        const repos: string[] = parts[1] && /^[a-z\d_.-]{1,100}$/i.test(parts[1]) ? [parts[1]] : [];

        if (parts.length === 1) {
          setActiveStep("res-github", `Reading GitHub profile for @${user}`, 2);
          const profilePage = await fetchAndRecordSource({
            fetchUrl: `https://api.github.com/users/${user}`,
            displayUrl: `https://github.com/${user}`,
            chipId: `gh-user-${user.toLowerCase()}`,
            chipLabel: `GitHub · @${user}`,
            kind: "github",
            contacts: true,
          });
          if (!profilePage) {
            continue;
          }

          try {
            const profileJson = JSON.parse(profilePage.text) as Record<string, unknown>;
            if (typeof profileJson.blog === "string" && profileJson.blog.trim().length > 0) {
              const blogUrl = normalizePublicCandidateUrl(profileJson.blog);
              if (blogUrl && kindOfUrl(blogUrl) === "website") {
                if (!directUrlContacts.website) {
                  directUrlContacts.website = blogUrl.href;
                }
                if (!seenRootHrefs.has(blogUrl.href)) {
                  seenRootHrefs.add(blogUrl.href);
                  discoveredPortfolios.push(blogUrl);
                }
              }
            }
          } catch {
            // Ignore malformed GitHub profile JSON.
          }

          const highlights = await fetchAndRecordSource({
            fetchUrl: url.href,
            displayUrl: url.href,
            chipId: `gh-profile-html-${user.toLowerCase()}`,
            chipLabel: `GitHub · @${user}`,
            kind: "github",
            showChip: false,
          });
          const prefix = `/${user.toLowerCase()}/`;
          for (const link of highlights?.links ?? []) {
            const target = publicResearchUrl(link);
            if (
              target?.hostname === "github.com" &&
              target.pathname.toLowerCase().startsWith(prefix)
            ) {
              const name = target.pathname.slice(prefix.length).replace(/\/$/, "");
              if (/^[a-z\d_.-]{1,100}$/i.test(name)) {
                repos.push(name);
              }
            }
          }

          const namedWork = resumeSource.rawText.toLowerCase().replace(/[-_]/g, " ");
          const repoListPage = await fetchAndRecordSource({
            fetchUrl: `https://api.github.com/users/${user}/repos?sort=updated&per_page=100&page=1`,
            displayUrl: `https://github.com/${user}?tab=repositories`,
            chipId: `gh-repos-${user.toLowerCase()}`,
            chipLabel: "GitHub · Repositories",
            kind: "github",
            showChip: false,
          });

          if (repoListPage) {
            try {
              const data = JSON.parse(repoListPage.text) as Array<Record<string, unknown>>;
              if (Array.isArray(data)) {
                const candidateRepos = data.filter(
                  (repo) =>
                    typeof repo.name === "string" &&
                    /^[a-z\d_.-]{1,100}$/i.test(repo.name) &&
                    !repo.fork &&
                    !repo.archived,
                );
                for (const repo of candidateRepos) {
                  const name = String(repo.name);
                  const normalizedTitle = name
                    .toLowerCase()
                    .replace(/[-_]/g, " ")
                    .replace(/s$/, "");
                  if (normalizedTitle.length > 2 && namedWork.includes(normalizedTitle)) {
                    repos.push(name);
                  }
                }
                // Also include up to 3 most recently updated owned repos if none matched by name.
                if (repos.length < 3) {
                  for (const repo of candidateRepos.slice(0, 3)) {
                    repos.push(String(repo.name));
                  }
                }
              }
            } catch {
              // Ignore malformed JSON.
            }
          }
        }

        const uniqueRepos = [...new Set(repos)].slice(0, 6);
        if (uniqueRepos.length > 0) {
          setActiveStep(
            "res-github-repos",
            `Reading ${uniqueRepos.length} GitHub ${uniqueRepos.length === 1 ? "repository" : "repositories"}`,
            2,
          );
        }
        for (const repoName of uniqueRepos) {
          const readmePage = await fetchAndRecordSource({
            fetchUrl: `https://api.github.com/repos/${user}/${repoName}/readme`,
            displayUrl: `https://github.com/${user}/${repoName}`,
            chipId: `gh-repo-${user.toLowerCase()}-${repoName.toLowerCase()}`,
            chipLabel: `GitHub · ${repoName}`,
            kind: "github",
          });
          if (!readmePage) {
            continue;
          }
          const linkedDocs = [
            ...new Set(
              [...readmePage.text.matchAll(/\[[^\]]+\]\((?:\.\/|\/)?([a-z0-9_/-]+\.md)\)/gi)]
                .map((m) => (m[1] ?? "").replace(/^\/+/, ""))
                .filter((p) => p.length > 0),
            ),
          ].slice(0, 2);
          for (const docPath of linkedDocs) {
            await fetchAndRecordSource({
              fetchUrl: `https://api.github.com/repos/${user}/${repoName}/contents/${docPath}`,
              displayUrl: `https://github.com/${user}/${repoName}/blob/HEAD/${docPath}`,
              chipId: `gh-doc-${repoName.toLowerCase()}-${docPath.toLowerCase()}`,
              chipLabel: `GitHub · ${repoName}/${docPath}`,
              kind: "github",
            });
          }
        }
      } else if (kind === "linkedin") {
        const slug = url.pathname.split("/").filter(Boolean)[1] ?? "profile";
        setActiveStep("res-linkedin", "Reading LinkedIn profile", 2);
        await fetchAndRecordSource({
          fetchUrl: url.href,
          displayUrl: url.href,
          chipId: `li-${slug.toLowerCase()}`,
          chipLabel: `LinkedIn · ${slug}`,
          kind: "linkedin",
          contacts: true,
        });
      } else {
        setActiveStep(
          "res-portfolio",
          `Reading portfolio at ${url.hostname.replace(/^www\./, "")}`,
          2,
        );
        const page = await fetchAndRecordSource({
          fetchUrl: url.href,
          displayUrl: url.href,
          chipId: `site-${url.href}`,
          chipLabel: formatSiteChipLabel(url),
          kind: "website",
          contacts: url.pathname === "/" || url.pathname === "",
        });
        if (page) {
          portfolios.push({ url, page });
        }
      }
    }

    for (const url of discoveredPortfolios) {
      setActiveStep(
        "res-portfolio",
        `Reading portfolio at ${url.hostname.replace(/^www\./, "")}`,
        2,
      );
      const page = await fetchAndRecordSource({
        fetchUrl: url.href,
        displayUrl: url.href,
        chipId: `site-${url.href}`,
        chipLabel: formatSiteChipLabel(url),
        kind: "website",
        contacts: url.pathname === "/" || url.pathname === "",
      });
      if (page) {
        portfolios.push({ url, page });
      }
    }

    // Crawl high-priority pages on candidate portfolios & linked blogs (budget of 8 pages per site).
    const resumeWords = resumeSource.rawText.toLowerCase().replace(/[-_/+.]/g, " ");
    for (const { url, page } of portfolios) {
      const siteOrigins = new Set([url.origin, new URL(page.url).origin]);
      const origins = new Set(siteOrigins);
      const visited = new Set([page.url, url.href]);
      const queue = new Map<string, { kind: "website" | "blog"; priority: number }>();

      const discover = (parent: ResearchPage, kind: "website" | "blog", isRoot = false) => {
        const blogs = new Set(parent.blogLinks ?? []);
        const links = new Set(parent.links);
        if (isRoot) {
          links.add(new URL("/sitemap.xml", parent.url).href);
        }
        if (siteOrigins.has(new URL(parent.url).origin)) {
          for (const href of blogs) {
            const blog = publicResearchUrl(href);
            if (blog && !origins.has(blog.origin)) {
              origins.add(blog.origin);
              links.add(new URL("/sitemap.xml", blog).href);
            }
          }
        }
        for (const href of links) {
          const link = publicResearchUrl(href);
          if (!link || !origins.has(link.origin) || visited.has(link.href)) {
            continue;
          }
          const priority = portfolioLinkPriority(
            link,
            parent.linkHints?.[href],
            blogs.has(href),
            resumeWords,
          );
          if (priority <= 0 || priority <= (queue.get(link.href)?.priority ?? 0)) {
            continue;
          }
          const isBlog =
            kind === "blog" ||
            !siteOrigins.has(link.origin) ||
            /blog|articles|posts/i.test(link.pathname);
          queue.set(link.href, { kind: isBlog ? "blog" : "website", priority });
        }
      };

      discover(page, "website", true);
      let crawled = 0;
      while (queue.size > 0 && crawled < 8 && readsRemaining > 0) {
        let bestHref = "";
        let bestEntry: { kind: "website" | "blog"; priority: number } | null = null;
        for (const [href, entry] of queue) {
          if (!bestEntry || entry.priority > bestEntry.priority) {
            bestHref = href;
            bestEntry = entry;
          }
        }
        if (!bestEntry) break;
        queue.delete(bestHref);
        if (visited.has(bestHref)) continue;
        visited.add(bestHref);

        const targetUrl = new URL(bestHref);
        const isSitemap = /sitemap.*\.xml$/i.test(targetUrl.pathname);
        if (!isSitemap) {
          crawled += 1;
          setActiveStep(
            bestEntry.kind === "blog" ? "res-blog" : "res-portfolio-pages",
            bestEntry.kind === "blog"
              ? `Reading technical writing on ${targetUrl.hostname.replace(/^www\./, "")}`
              : `Exploring project pages on ${targetUrl.hostname.replace(/^www\./, "")}`,
            2,
          );
        }

        const child = await fetchAndRecordSource({
          fetchUrl: bestHref,
          displayUrl: bestHref,
          chipId: `site-${bestHref}`,
          chipLabel: formatSiteChipLabel(targetUrl),
          kind: bestEntry.kind,
          allowedOrigins: origins,
          showChip: !isSitemap,
        });
        if (child && origins.has(new URL(child.url).origin)) {
          visited.add(child.url);
          discover(child, bestEntry.kind);
        }
      }
    }

    const readableSourceCount = uiSources.filter((s) => s.status === "done").length;
    setActiveStep(
      "res-synthesize",
      readableSourceCount > 0
        ? `Synthesizing findings across ${readableSourceCount} ${readableSourceCount === 1 ? "source" : "sources"} and your resume`
        : "Extracting verified experience & contact details from your resume",
      3,
    );

    const runner =
      input.structuredRunner ??
      createCliProviderRunner({ onUsage: usageRecorder(input.db, "onboarding_research") });
    const mergedSuggestions: OnboardingContactSuggestions = {};
    const allFacts: OnboardingResearchFact[] = [];
    const extractedEducation: EducationEntry[] = [];
    const seenEducation = new Set<string>();
    const extractedSkills: string[] = [];
    const seenSkills = new Set<string>();

    let batch: ResearchSource[] = [];
    let batchSize = 0;
    let batchesRun = 0;

    const flushBatch = async () => {
      if (batch.length === 0 || batchesRun >= 6) {
        batch = [];
        batchSize = 0;
        return;
      }
      batchesRun += 1;
      const customResearchPrompt = getCustomStagePrompt(input.db, "onboarding_research");
      const payload = batch.map((src) => ({
        id: src.id,
        kind: src.kind,
        url: src.url,
        text: src.text,
      }));
      const result = await runner.runStructured({
        provider: selected.provider,
        model: onboardingCliModel(selected, input.thinkingLevel),
        thinkingLevel: input.thinkingLevel,
        systemPrompt: customResearchPrompt ?? ONBOARDING_RESEARCH_SYSTEM_PROMPT,
        userPrompt: JSON.stringify({ sources: payload }),
        schema: RawResearchOutputSchema,
        timeoutMs: 120_000,
        maxRetries: 1,
      });

      const validated = validateAndMergeResearchOutput(result.data, batch);
      for (const key of [
        "fullName",
        "email",
        "phone",
        "location",
        "linkedin",
        "github",
        "website",
      ] as const) {
        if (!mergedSuggestions[key] && validated.suggestions[key]) {
          mergedSuggestions[key] = validated.suggestions[key];
        }
      }
      for (const edu of result.data.education ?? []) {
        const school = edu.school.trim();
        if (!school) {
          continue;
        }
        const dedupeKey = `${school.toLowerCase()}|${(edu.degree ?? "").trim().toLowerCase()}|${(edu.field ?? "").trim().toLowerCase()}`;
        if (seenEducation.has(dedupeKey)) {
          continue;
        }
        seenEducation.add(dedupeKey);
        extractedEducation.push({
          id: `edu-${extractedEducation.length + 1}`,
          school,
          degree: (edu.degree ?? "").trim(),
          field: (edu.field ?? "").trim(),
          startDate: (edu.startDate ?? "").trim(),
          endDate: (edu.endDate ?? "").trim(),
          gpa: (edu.gpa ?? "").trim(),
        });
      }
      for (const rawSkill of result.data.skills ?? []) {
        const skill = rawSkill.trim();
        if (!skill) {
          continue;
        }
        const key = skill.toLowerCase();
        if (seenSkills.has(key)) {
          continue;
        }
        seenSkills.add(key);
        extractedSkills.push(skill);
      }
      allFacts.push(...validated.facts);
      batch = [];
      batchSize = 0;
    };

    for (const source of researchSources) {
      for (let offset = 0; offset < source.text.length; offset += 16_000) {
        const chunk = source.text.slice(offset, offset + 16_000);
        if (batchSize + chunk.length > 44_000 && batch.length > 0) {
          await flushBatch();
        }
        batch.push({ ...source, text: chunk });
        batchSize += chunk.length;
      }
    }
    await flushBatch();

    // Fill candidate-supplied profile URLs even when public fetching was authwalled (e.g. LinkedIn).
    if (!mergedSuggestions.github && directUrlContacts.github) {
      mergedSuggestions.github = directUrlContacts.github;
    }
    if (!mergedSuggestions.linkedin && directUrlContacts.linkedin) {
      mergedSuggestions.linkedin = directUrlContacts.linkedin;
    }
    if (!mergedSuggestions.website && directUrlContacts.website) {
      mergedSuggestions.website = directUrlContacts.website;
    }

    if (extractedEducation.length > 0) {
      mergedSuggestions.education = extractedEducation;
    }
    if (extractedSkills.length > 0) {
      mergedSuggestions.skills = extractedSkills;
    }

    // Deduplicate & prioritize facts (contribution > scope > background), capped at 24.
    const strengthRank = { contribution: 2, scope: 1, background: 0 } as const;
    const seenQuotes = new Set<string>();
    const finalFacts = allFacts
      .sort((a, b) => strengthRank[b.strength] - strengthRank[a.strength])
      .filter((fact) => {
        if (seenQuotes.has(fact.quote)) return false;
        seenQuotes.add(fact.quote);
        return true;
      })
      .slice(0, 24);

    setActiveStep("res-save", "Saving discovered sources & facts to knowledge base", 4);

    const docsToSave: Array<{
      id: string;
      title: string;
      content: string;
      sourceUrl: string | null;
    }> = [];

    for (const source of researchSources) {
      if (source.kind === "resume" || source.text.trim().length === 0) {
        continue;
      }
      docsToSave.push({
        id: `doc-onboarding-research-${source.id}`,
        title: source.label,
        content: source.text.slice(0, 24_000),
        sourceUrl: source.url || null,
      });
    }

    if (finalFacts.length > 0) {
      docsToSave.push({
        id: "doc-onboarding-research-summary",
        title: "Onboarding Profile Research Findings",
        content: finalFacts
          .map(
            (fact) =>
              `- [${fact.strength}] ${fact.quote}${fact.sourceUrl ? ` (${fact.sourceUrl})` : ""}`,
          )
          .join("\n"),
        sourceUrl: null,
      });
    }

    replaceOnboardingResearchDocs(input.db, docsToSave);

    const warning =
      unavailable.size > 0
        ? `${[...unavailable].join(", ")} could not be read publicly. Your available sources are saved.`
        : null;

    const finishedAt = new Date().toISOString();
    for (const step of uiSteps) {
      if (step.status === "running") {
        step.status = "done";
      }
    }

    const contactCount = Object.values(mergedSuggestions).filter(Boolean).length;
    const doneParts: string[] = [];
    if (finalFacts.length > 0) {
      doneParts.push(`${finalFacts.length} verified ${finalFacts.length === 1 ? "fact" : "facts"}`);
    }
    if (contactCount > 0) {
      doneParts.push(`${contactCount} contact ${contactCount === 1 ? "detail" : "details"}`);
    }
    const doneLabel =
      doneParts.length > 0
        ? `Finished researching · ${doneParts.join(" · ")}`
        : "Finished researching profile";

    ensureCandidateEvidenceBank(input.db);

    return publish({
      status: "succeeded",
      stepNumber: TOTAL_RESEARCH_STEPS,
      currentStepLabel: "Finished researching profile",
      doneLabel,
      warning,
      error: null,
      contactSuggestions: Object.keys(mergedSuggestions).length > 0 ? mergedSuggestions : null,
      factsCount: finalFacts.length,
      finishedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finishedAt = new Date().toISOString();
    for (const step of uiSteps) {
      if (step.status === "running") {
        step.status = "failed";
        step.detail = message;
      }
    }
    if (!uiSteps.some((s) => s.status === "failed")) {
      uiSteps.push({
        id: "res-error",
        label: "Profile research failed",
        status: "failed",
        detail: message,
        timestamp: finishedAt,
      });
    }
    return publish({
      status: "failed",
      error: message,
      finishedAt,
    });
  }
}
