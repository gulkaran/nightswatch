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
  /(?:^|\.)(?:greenhouse-mail\.io|greenhouse\.io|ashbyhq\.com|lever\.co|workablemail\.com|workable\.com|myworkday\.com|myworkdayjobs\.com|icims\.com|smartrecruiters\.com|jobvite\.com|rippling\.com|gem\.com|oraclecloud\.com|dover\.com|breezy\.hr|pinpointhq\.com|avature\.net|bamboohr\.com|eightfold\.ai|applytojob\.com|taleo\.net|successfactors\.com|recruitee\.com|personio\.de|personio\.com|teamtailor\.com|ycombinator\.com)$/i;
const recruitingTools =
  /(?:^|\.)(?:hackerrank\.com|codesignal\.com|codility\.com|karat\.com|goodtime\.io|calendly\.com|modernloop\.io|prelude\.co)$/i;
const receipt =
  /^(?:thank(?:s| you) for (?:applying|submitting your application|your application|your interest)|your application (?:has been )?(?:received|submitted)|application (?:received|confirmation))\b/i;
const recruiting =
  /\b(?:application|applying|interview|phone screen|assessment|coding challenge|recruit(?:er|ing)|candidate|job offer|employment offer|position|hiring|job opportunity)\b/i;

function senderDomain(from: string) {
  return /(?:^|<)[^<>\s@]+@([\w.-]+)>?$/i.exec(from)?.[1]?.toLowerCase() ?? "";
}

function employer(domain: string, candidate: Candidate) {
  if (domain === "recruiting.facebook.com") {
    return candidate.domain === "metacareers.com" || candidate.domain === "meta.com";
  }
  return (
    !!candidate.domain && (domain === candidate.domain || domain.endsWith(`.${candidate.domain}`))
  );
}

export function shouldFetch(rawHeaders: string, candidates: Candidate[], linked: boolean) {
  if (linked) return true;
  const { from, subject } = parseRawEmail(rawHeaders);
  const domain = senderDomain(from);
  if (
    ats.test(domain) ||
    recruitingTools.test(domain) ||
    receipt.test(subject) ||
    candidates.some((c) => employer(domain, c))
  ) {
    return true;
  }
  if (/^List-(?:Unsubscribe|Id):/im.test(rawHeaders)) return false;
  return recruiting.test(subject);
}

const patterns: [GmailCategory, RegExp][] = [
  [
    "rejection",
    /\b(?:not (?:be )?(?:moving|proceeding|advancing|continuing) forward|decided not to (?:move|proceed|advance|continue)|decided to (?:pursue|move forward with|proceed with|select) other (?:candidates|applicants)|selected another candidate|position has been (?:filled|closed)|role has been (?:filled|closed)|not been selected|not selected to move forward|unable to (?:move|proceed|advance) forward|will not be able to (?:offer|move forward|proceed)|won['’]t be (?:moving|proceeding|advancing)|regret to inform|no longer (?:under consideration|considering)|unfortunately[^.!?]{0,90}(?:not (?:be )?(?:moving|proceeding|advancing|continuing|selected)|unable to (?:move|proceed|offer)|other candidates|another candidate|filled|closed|at this time))\b/i,
  ],
  [
    "assessment",
    /\b(?:please (?:take|complete)|invite you to (?:take|complete)) (?:the following |an? |the |your |our )?(?:online |technical |coding )?(?:assessment|challenge|test|take-home assignment)\b/i,
  ],
  [
    "interview",
    /\b(?:(?:please (?:schedule|book)|(?:would like|['’]d like|want|excited|love|pleased) to (?:invite you (?:to|for)|schedule|set up|move forward with)|invite you (?:to|for)) (?:an?|your|the) (?:[\w'-]+\s+){0,5}?(?:interview|phone screen|technical screen|intro(?:ductory)? (?:call|chat)|recruiter (?:call|screen|chat)|hiring manager (?:call|chat|screen))|(?:direct )?(?:booking|scheduling) link\b[^.!?]{0,80}\b(?:schedule|book|interview|chat|call|meet)|confirmed\s*[:\-–—]?\s*(?:[\w'-]+\s+){0,2}?interview(?:\(s\)|s)?|interview(?:\(s\)|s)?\s+(?:is\s+|has been\s+)?(?:invitation|confirmed|scheduled)|confirm(?:ing|ed)?\s+(?:your|our|the)\s+(?:[\w'-]+\s+){0,3}?interview(?:\(s\)|s)?(?:\s+schedule)?|your\s+(?:[\w'-]+\s+){0,3}?interview(?:\(s\)|s)?(?:\s+schedule)?\s+(?:is|has been)\s+(?:confirmed|scheduled))\b/i,
  ],
  [
    "offer",
    /\b(?:pleased|excited|delighted) to (?:extend (?:you )?an offer|offer you (?:the|a) (?:role|position))\b/i,
  ],
];

export function classifyEmailText(text: string): GmailCategory {
  const matches = patterns.filter(([, pattern]) => pattern.test(text));
  if (matches.length > 1) return "unknown";
  if (matches[0]) {
    const [category] = matches[0];
    if (
      category !== "rejection" &&
      (/\b(?:cancel(?:led|ed|lation)|withdrawn|rescinded|if (?:you (?:are|were) )?(?:selected|shortlisted)|if (?:the team|our team|we) (?:believes?|decides?|thinks?|determines?|finds?|moves?|would like)|if (?:there is a fit|your (?:skills|experience|background|qualifications) (?:align|match)))\b/i.test(
        text,
      ) ||
        /\b(?:not|cannot|unable to|won['’]t)\b[^.!?]{0,60}(?:interview|assessment|challenge|test|offer|phone screen|technical screen)\b/i.test(
          text,
        ))
    ) {
      return "unknown";
    }
    return category;
  }
  return /\b(?:thank(?:s| you) for (?:applying|submitting your application|your application|your interest in)|(?:we(?:['’]ve| have)?|just) received your (?:application|resume)|application (?:has been )?(?:received|submitted))\b/i.test(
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

function domainMatchesDmarc(fromDomain: string, headerFrom: string): boolean {
  return fromDomain === headerFrom || fromDomain.endsWith(`.${headerFrom}`);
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
  const category = classifyEmailText(
    /^(?:re|fw|fwd):/i.test(subject) ? body.replace(/\s+/g, " ") : content,
  );
  const domain = senderDomain(from);
  const candidates = applications.filter((app) =>
    canMatchSubmission(app.submittedAt, receivedAt, category),
  );
  const dmarcFrom = /(?:^|;)\s*dmarc=pass\b[^;]*\bheader\.from=([\w.-]+)/i
    .exec(authenticationResults)?.[1]
    ?.toLowerCase();
  const authenticated =
    /^mx\.google\.com;/i.test(authenticationResults) &&
    Boolean(dmarcFrom && domainMatchesDmarc(domain, dmarcFrom));

  let applicationId: string | null = null;
  if (authenticated) {
    const normalized = words(`${from} ${content}`);
    const urls = new Set((text ? body : htmlBody).match(/https?:\/\/[^\s<>"']+/g));
    const exactMatches = candidates.filter((c) => {
      const company = employer(domain, c);
      if (!company && !ats.test(domain)) return false;
      return (
        c.id === linkedId ||
        urls.has(c.url) ||
        ((company || normalized.includes(words(c.company))) && normalized.includes(words(c.title)))
      );
    });
    const [exactMatch] = exactMatches;
    if (exactMatches.length === 1 && exactMatch && (!linkedId || exactMatch.id === linkedId)) {
      applicationId = exactMatch.id;
    } else if (exactMatches.length === 0 && !linkedId) {
      // A large employer also sends receipts and promotions from its own domain, so mail from
      // it links by company alone only when it reads as recruiting.
      const aboutRecruiting = category !== "unknown" || recruiting.test(content);
      const companyMatches = candidates.filter((c) => {
        if (employer(domain, c)) return aboutRecruiting;
        return ats.test(domain) && normalized.includes(words(c.company));
      });
      if (companyMatches.length === 1 && companyMatches[0]) {
        applicationId = companyMatches[0].id;
      }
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
