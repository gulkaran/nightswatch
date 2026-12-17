export interface RawEmailMessage {
  raw: string;
  receivedAt?: Date | null;
}

export interface ParsedEmail {
  from: string;
  authenticationResults: string;
  subject: string;
  date: Date | null;
  text: string;
  html: string;
}

export interface VerificationCodeQuery {
  requestedAt: Date;
  company?: string;
  board?: string;
  source?: string;
}

export interface ExtractedVerificationCode {
  code: string;
  subject: string;
  from: string;
  receivedAt: Date | null;
}

const CLOCK_SKEW_BUFFER_MS = 30_000;

export const VERIFICATION_KEYWORDS =
  /\b(?:security\s+code|verification\s+code|confirmation\s+code|one[- ]time\s+(?:code|passcode|password)|passcode|verify\s+your\s+(?:email|application))\b/i;

const KNOWN_ATS_SENDERS =
  /(?:greenhouse-mail\.io|greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|workablemail\.com|myworkday\.com)/i;

const DISALLOWED_WORDS = new Set([
  "application",
  "apply",
  "below",
  "careers",
  "click",
  "code",
  "confirm",
  "confirmation",
  "copy",
  "email",
  "enter",
  "expires",
  "field",
  "following",
  "from",
  "greenhouse",
  "have",
  "hello",
  "here",
  "hours",
  "into",
  "minutes",
  "number",
  "password",
  "paste",
  "please",
  "portal",
  "security",
  "submit",
  "team",
  "thank",
  "thanks",
  "that",
  "this",
  "valid",
  "verification",
  "verify",
  "with",
  "your",
]);

function decodeQuotedPrintable(input: string): string {
  const softLineBreaksRemoved = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < softLineBreaksRemoved.length; i += 1) {
    if (
      softLineBreaksRemoved[i] === "=" &&
      i + 2 < softLineBreaksRemoved.length &&
      /^[0-9A-Fa-f]{2}$/.test(softLineBreaksRemoved.slice(i + 1, i + 3))
    ) {
      bytes.push(Number.parseInt(softLineBreaksRemoved.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const encoded = Buffer.from(softLineBreaksRemoved[i] ?? "", "utf8");
      for (const byte of encoded) {
        bytes.push(byte);
      }
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeEncodedWords(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi,
    (_full, _charset: string, encoding: string, payload: string) => {
      if (encoding.toUpperCase() === "B") {
        try {
          return Buffer.from(payload, "base64").toString("utf8");
        } catch {
          return payload;
        }
      }
      return decodeQuotedPrintable(payload.replace(/_/g, " "));
    },
  );
}

function parseHeaders(headerBlock: string): Map<string, string> {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const headers = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = decodeEncodedWords(line.slice(colon + 1).trim());
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }
  return headers;
}

function splitHeaderAndBody(raw: string): { headerBlock: string; body: string } {
  const crlfIndex = raw.indexOf("\r\n\r\n");
  if (crlfIndex !== -1) {
    return {
      headerBlock: raw.slice(0, crlfIndex),
      body: raw.slice(crlfIndex + 4),
    };
  }
  const lfIndex = raw.indexOf("\n\n");
  if (lfIndex !== -1) {
    return {
      headerBlock: raw.slice(0, lfIndex),
      body: raw.slice(lfIndex + 2),
    };
  }
  return { headerBlock: raw, body: "" };
}

function decodeBody(body: string, transferEncoding: string | undefined): string {
  const normalized = (transferEncoding ?? "").trim().toLowerCase();
  if (normalized === "quoted-printable") {
    return decodeQuotedPrintable(body);
  }
  if (normalized === "base64") {
    try {
      return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
    } catch {
      return body;
    }
  }
  return body;
}

function extractMultipartBodies(
  contentType: string,
  body: string,
  out: { textParts: string[]; htmlParts: string[] },
): void {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) {
    return;
  }
  const marker = `--${boundary}`;
  const sections = body.split(marker).slice(1);
  for (const section of sections) {
    if (section.startsWith("--")) {
      break;
    }
    const trimmed = section.replace(/^\r?\n/, "");
    const { headerBlock, body: partBody } = splitHeaderAndBody(trimmed);
    const partHeaders = parseHeaders(headerBlock);
    if (/^attachment/i.test(partHeaders.get("content-disposition") ?? "")) continue;
    const partType = (partHeaders.get("content-type") ?? "text/plain").toLowerCase();
    const partEncoding = partHeaders.get("content-transfer-encoding");
    if (partType.startsWith("multipart/")) {
      extractMultipartBodies(partHeaders.get("content-type") ?? "", partBody, out);
    } else if (partType.startsWith("text/plain")) {
      out.textParts.push(decodeBody(partBody, partEncoding));
    } else if (partType.startsWith("text/html")) {
      out.htmlParts.push(decodeBody(partBody, partEncoding));
    }
  }
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      Number(dec) <= 0x10ffff ? String.fromCodePoint(Number(dec)) : "�",
    )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function parseRawEmail(raw: string, fallbackDate?: Date | null): ParsedEmail {
  const { headerBlock, body } = splitHeaderAndBody(raw);
  const headers = parseHeaders(headerBlock);
  const from = headers.get("from") ?? "";
  const subject = headers.get("subject") ?? "";
  const dateHeader = headers.get("date");
  const parsedDate = dateHeader ? new Date(dateHeader) : null;
  const date =
    parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : (fallbackDate ?? null);

  const envelope = {
    from,
    subject,
    date,
    authenticationResults: headers.get("authentication-results") ?? "",
  };
  const contentType = headers.get("content-type") ?? "text/plain";
  const transferEncoding = headers.get("content-transfer-encoding");

  if (contentType.toLowerCase().startsWith("multipart/")) {
    const out = { textParts: [] as string[], htmlParts: [] as string[] };
    extractMultipartBodies(contentType, body, out);
    return {
      ...envelope,
      text: out.textParts.join("\n").trim(),
      html: out.htmlParts.join("\n").trim(),
    };
  }

  const decoded = decodeBody(body, transferEncoding);
  if (contentType.toLowerCase().includes("text/html")) {
    return { ...envelope, text: "", html: decoded.trim() };
  }
  return { ...envelope, text: decoded.trim(), html: "" };
}

function isPlausibleCode(candidate: string, requireDigit: boolean): boolean {
  if (!/^[A-Za-z0-9]{4,10}$/.test(candidate)) {
    return false;
  }
  const lower = candidate.toLowerCase();
  if (DISALLOWED_WORDS.has(lower)) {
    return false;
  }
  // Reject 4-digit calendar years (e.g. 2025, 2026) when standing alone.
  if (/^(?:19|20)\d{2}$/.test(candidate)) {
    return false;
  }
  if (requireDigit) {
    return /\d/.test(candidate);
  }
  // Reject all-lowercase alphabetic words even after a label.
  if (/^[a-z]+$/.test(candidate)) {
    return false;
  }
  return true;
}

function removeUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, " ");
}

function extractCodeFromBody(bodyText: string): string | null {
  const cleaned = removeUrls(bodyText);

  const labeledPatterns: RegExp[] = [
    /(?:security|verification|confirmation|one[- ]time|pass|access)\s+code(?:\s+is)?(?:\s*[:#-])?\s*(?:\r?\n\s*){0,2}([A-Za-z0-9]{4,10})\b/gi,
    /(?:copy\s+and\s+paste|enter|use)\s+(?:this|the(?:\s+following)?)\s+(?:security\s+|verification\s+|confirmation\s+)?code[^A-Za-z0-9\n]{0,30}(?:\r?\n\s*){0,2}([A-Za-z0-9]{4,10})\b/gi,
    /code\s*:\s*([A-Za-z0-9]{4,10})\b/gi,
  ];

  for (const pattern of labeledPatterns) {
    for (const match of cleaned.matchAll(pattern)) {
      const candidate = match[1]?.trim();
      if (candidate && isPlausibleCode(candidate, false)) {
        return candidate;
      }
    }
  }

  // Fallback: standalone line containing a 6-8 digit numeric code or 6-10 char alphanumeric code with at least one digit.
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    if (/^[A-Za-z0-9]{6,10}$/.test(line) && isPlausibleCode(line, true)) {
      return line;
    }
  }

  return null;
}

export function extractVerificationCodeFromEmail(email: ParsedEmail): string | null {
  const combinedBody = [email.text, email.html ? stripHtmlToText(email.html) : ""]
    .filter((part) => part.length > 0)
    .join("\n");

  const looksLikeVerification =
    VERIFICATION_KEYWORDS.test(email.subject) ||
    VERIFICATION_KEYWORDS.test(combinedBody) ||
    (KNOWN_ATS_SENDERS.test(email.from) && /\bcode\b/i.test(`${email.subject}\n${combinedBody}`));

  if (!looksLikeVerification) {
    return null;
  }

  return extractCodeFromBody(`${email.subject}\n${combinedBody}`);
}

function matchesHints(email: ParsedEmail, query: VerificationCodeQuery): boolean {
  const haystack = `${email.from}\n${email.subject}\n${email.text}\n${email.html}`.toLowerCase();
  const hints = [query.company, query.board, query.source]
    .map((hint) => hint?.trim().toLowerCase())
    .filter((hint): hint is string => Boolean(hint && hint.length >= 2));
  if (hints.length === 0) {
    return false;
  }
  return hints.some((hint) => haystack.includes(hint));
}

function hasQueryHints(query: VerificationCodeQuery): boolean {
  return [query.company, query.board, query.source].some(
    (hint) => typeof hint === "string" && hint.trim().length >= 2,
  );
}

export function findVerificationCode(
  messages: readonly RawEmailMessage[],
  query: VerificationCodeQuery,
): ExtractedVerificationCode | null {
  const cutoffMs = query.requestedAt.getTime() - CLOCK_SKEW_BUFFER_MS;
  const requireHintMatch = hasQueryHints(query);
  const candidates: Array<{
    extracted: ExtractedVerificationCode;
    hintMatch: boolean;
    timestampMs: number;
  }> = [];

  for (const message of messages) {
    const parsed = parseRawEmail(message.raw, message.receivedAt);
    const receivedAt = parsed.date ?? message.receivedAt ?? null;
    if (receivedAt && receivedAt.getTime() < cutoffMs) {
      continue;
    }
    const code = extractVerificationCodeFromEmail(parsed);
    if (!code) {
      continue;
    }
    const hintMatch = matchesHints(parsed, query);
    if (requireHintMatch && !hintMatch) {
      continue;
    }
    candidates.push({
      extracted: {
        code,
        subject: parsed.subject,
        from: parsed.from,
        receivedAt,
      },
      hintMatch,
      timestampMs: receivedAt?.getTime() ?? 0,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    if (a.hintMatch !== b.hintMatch) {
      return a.hintMatch ? -1 : 1;
    }
    return b.timestampMs - a.timestampMs;
  });

  return candidates[0]?.extracted ?? null;
}
