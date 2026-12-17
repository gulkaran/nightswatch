import type { GmailCategory } from "@nightswatch/shared";
import { VERIFICATION_KEYWORDS, parseRawEmail, stripHtmlToText } from "./verification-code.js";

export interface Candidate {
  id: string;
  company: string;
  domain: string | null;
  title: string;
  url: string;
  submittedAt: string;
}

const ats =
  /(?:^|\.)(?:greenhouse-mail\.io|greenhouse\.io|ashbyhq\.com|lever\.co|workablemail\.com|workable\.com|myworkday\.com|icims\.com|smartrecruiters\.com|jobvite\.com)$/i;
const recruitingTools =
  /(?:^|\.)(?:hackerrank\.com|codesignal\.com|codility\.com|karat\.com|goodtime\.io|calendly\.com)$/i;
const receipt = /^thank(?:s| you) for (?:applying|your application)\b/i;
const recruiting =
  /\b(?:application|applying|interview|phone screen|assessment|coding challenge|recruit(?:er|ing)|candidate|job offer|employment offer|position|hiring|job opportunity)\b/i;

function senderDomain(from: string) {
  return /(?:^|<)[^<>\s@]+@([\w.-]+)>?$/i.exec(from)?.[1]?.toLowerCase() ?? "";
}

function employer(domain: string, candidate: Candidate) {
  if (domain === "recruiting.facebook.com") return candidate.domain === "metacareers.com";
  return (
    !!candidate.domain && (domain === candidate.domain || domain.endsWith(`.${candidate.domain}`))
  );
}

export function shouldFetch(rawHeaders: string, candidates: Candidate[], linked: boolean) {
  if (linked) return true;
  const { from, subject } = parseRawEmail(rawHeaders);
  const domain = senderDomain(from);
  if (ats.test(domain) || recruitingTools.test(domain) || receipt.test(subject)) return true;
  if (/^List-(?:Unsubscribe|Id):/im.test(rawHeaders)) return false;
  return recruiting.test(subject) || candidates.some((c) => employer(domain, c));
}

const patterns: [GmailCategory, RegExp][] = [
  [
    "rejection",
    /\b(?:not (?:be )?(?:moving|proceeding) forward|decided to (?:pursue|move forward with) other candidates|position has been filled|not been selected)\b/i,
  ],
  [
    "assessment",
    /\b(?:please (?:take|complete)|invite you to (?:take|complete)) (?:the following |an? |the |your |our )?(?:online |technical |coding )?(?:assessment|challenge|test|take-home assignment)\b/i,
  ],
  [
    "interview",
    /\b(?:please schedule|(?:would like|['’]d like|want) to schedule|invite you (?:to|for)) (?:an?|your|the) (?:first |technical |phone |video |onsite )?(?:interview|phone screen)\b|\binterview (?:invitation|confirmed)\b/i,
  ],
  [
    "offer",
    /\b(?:pleased|excited|delighted) to (?:extend (?:you )?an offer|offer you (?:the|a) (?:role|position))\b/i,
  ],
];

function classify(text: string): GmailCategory {
  const matches = patterns.filter(([, pattern]) => pattern.test(text));
  if (matches.length > 1) return "unknown";
  if (matches[0]) {
    const [category] = matches[0];
    if (
      category !== "rejection" &&
      (/\b(?:cancel(?:led|ed|lation)|withdrawn|rescinded|if (?:you (?:are|were) )?(?:selected|shortlisted))\b/i.test(
        text,
      ) ||
        /\b(?:not|cannot|unable to|won['’]t)\b[^.!?]{0,60}(?:interview|assessment|challenge|test|offer)\b/i.test(
          text,
        ))
    ) {
      return "unknown";
    }
    return category;
  }
  return /\b(?:thank(?:s| you) for (?:applying|your application)|(?:we(?:['’]ve| have)?) received your application|application (?:received|submitted))\b/i.test(
    text,
  )
    ? "confirmation"
    : "unknown";
}

function words(value: string) {
  return ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim()} `;
}

export function canMatchSubmission(submittedAt: string, receivedAt: Date, category: GmailCategory) {
  const graceMs = category === "confirmation" ? 60_000 : 0;
  return Date.parse(submittedAt) <= receivedAt.getTime() + graceMs;
}

export function analyze(
  receivedAt: Date,
  raw: string,
  applications: Candidate[],
  linkedId: string | null,
) {
  const { from, subject, text, html, authenticationResults } = parseRawEmail(raw);
  const htmlBody = html.split(/<blockquote\b|<div\b[^>]*class=["']gmail_quote/i, 1)[0] ?? "";
  const body =
    (text || stripHtmlToText(htmlBody)).split(
      /^[ \t]*(?:>|On .+ wrote:|--+\s*(?:Original Message|Forwarded message|$))/im,
      1,
    )[0] ?? "";
  const content = `${subject} ${body}`.replace(/\s+/g, " ");
  if (
    VERIFICATION_KEYWORDS.test(content) ||
    /\b(?:OTP|login code|sign-in code|your code is|code[: ]+\d{4,8})\b/i.test(content)
  ) {
    return null;
  }
  const category = classify(/^(?:re|fw|fwd):/i.test(subject) ? body.replace(/\s+/g, " ") : content);
  const domain = senderDomain(from);
  const candidates = applications.filter((app) =>
    canMatchSubmission(app.submittedAt, receivedAt, category),
  );
  const authenticated =
    /^mx\.google\.com;/i.test(authenticationResults) &&
    /(?:^|;)\s*dmarc=pass\b[^;]*\bheader\.from=([\w.-]+)/i
      .exec(authenticationResults)?.[1]
      ?.toLowerCase() === domain;
  let applicationId: string | null = null;
  if (authenticated) {
    const normalized = words(content);
    const urls = new Set((text ? body : htmlBody).match(/https?:\/\/[^\s<>"']+/g));
    const matches = candidates.filter((c) => {
      const company = employer(domain, c);
      if (!company && !ats.test(domain)) return false;
      return (
        c.id === linkedId ||
        urls.has(c.url) ||
        ((company || normalized.includes(words(c.company))) && normalized.includes(words(c.title)))
      );
    });
    const [match] = matches;
    if (matches.length === 1 && match && (!linkedId || match.id === linkedId)) {
      applicationId = match.id;
    }
  }
  const followUp =
    authenticated &&
    candidates.some((c) => employer(domain, c)) &&
    (/\b(?:recruiting|recruiter|talent|careers|hiring)\b/i.test(from) ||
      /\b(?:your availability|time to chat|schedule a call)\b/i.test(content));
  if (
    !linkedId &&
    !applicationId &&
    category === "unknown" &&
    !recruiting.test(content) &&
    !followUp
  ) {
    return null;
  }
  return {
    sender: from,
    subject,
    snippet: body
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240),
    category,
    applicationId,
  };
}
