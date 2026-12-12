import type { z } from "zod";
import { ProviderOutputParseError } from "./types.js";

const FENCED_BLOCK_PATTERN = /```([a-zA-Z0-9_-]*)\s*\r?\n([\s\S]*?)```/g;

function extractFencedCandidates(rawText: string): string[] {
  const jsonTagged: string[] = [];
  const untagged: string[] = [];

  for (const match of rawText.matchAll(FENCED_BLOCK_PATTERN)) {
    const language = (match[1] ?? "").trim().toLowerCase();
    const content = (match[2] ?? "").trim();
    if (content.length === 0) {
      continue;
    }

    if (language === "json") {
      jsonTagged.push(content);
    } else if (language.length === 0) {
      untagged.push(content);
    }
  }

  return [...jsonTagged, ...untagged];
}

function findBalancedJsonEnd(text: string, startIndex: number): number | null {
  const opener = text[startIndex];
  if (opener !== "{" && opener !== "[") {
    return null;
  }

  const stack: string[] = [opener === "{" ? "}" : "]"];
  let inString = false;
  let escaped = false;

  for (let i = startIndex + 1; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      stack.push("}");
    } else if (ch === "[") {
      stack.push("]");
    } else if (ch === "}" || ch === "]") {
      const expected = stack.pop();
      if (expected !== ch) {
        return null;
      }
      if (stack.length === 0) {
        return i;
      }
    }
  }

  return null;
}

function extractBalancedProseCandidates(rawText: string): string[] {
  const candidates: string[] = [];

  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (ch !== "{" && ch !== "[") {
      continue;
    }

    const endIndex = findBalancedJsonEnd(rawText, i);
    if (endIndex === null) {
      continue;
    }

    const slice = rawText.slice(i, endIndex + 1).trim();
    try {
      JSON.parse(slice);
      candidates.push(slice);
      i = endIndex;
    } catch {
      // Advance by 1 so non-JSON braces in prose do not skip a valid JSON payload later.
    }
  }

  return candidates;
}

function collectCandidateStrings(rawText: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushUnique = (candidate: string): void => {
    const trimmed = candidate.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    ordered.push(trimmed);
  };

  pushUnique(rawText);
  for (const fenced of extractFencedCandidates(rawText)) {
    pushUnique(fenced);
  }
  for (const prose of extractBalancedProseCandidates(rawText)) {
    pushUnique(prose);
  }

  return ordered;
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const issuePath = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      return `${issuePath}: ${issue.message}`;
    })
    .join("; ");
}

export function extractAndParseJson<T>(
  rawText: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): T {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    throw new ProviderOutputParseError("Provider returned empty output when JSON was expected.", {
      rawOutput: rawText,
    });
  }

  const candidates = collectCandidateStrings(rawText);
  let lastSyntaxError: unknown;
  let lastSchemaError: z.ZodError | undefined;
  let parsedAnyJson = false;

  for (const candidate of candidates) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(candidate);
      parsedAnyJson = true;
    } catch (error) {
      lastSyntaxError = error;
      continue;
    }

    const validated = schema.safeParse(parsedJson);
    if (validated.success) {
      return validated.data;
    }
    lastSchemaError = validated.error;
  }

  if (parsedAnyJson && lastSchemaError) {
    throw new ProviderOutputParseError(
      `Provider JSON output failed schema validation: ${formatZodIssues(lastSchemaError)}`,
      {
        rawOutput: rawText,
        cause: lastSchemaError,
      },
    );
  }

  const syntaxMessage = lastSyntaxError instanceof Error ? ` (${lastSyntaxError.message})` : "";
  throw new ProviderOutputParseError(
    `Could not extract valid JSON from provider output${syntaxMessage}.`,
    {
      rawOutput: rawText,
      cause: lastSyntaxError,
    },
  );
}
