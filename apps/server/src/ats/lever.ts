import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  type BoardPollOutcome,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsConditionalJson,
  fetchAtsJson,
  formatCurrencyRange,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "./client.js";
import { htmlToPlainText } from "./html.js";

const LEVER_API_BASE = "https://api.lever.co/v0/postings";

const LeverListSectionSchema = z.object({
  text: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
});

const LeverSalaryRangeSchema = z.object({
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  interval: z.string().nullable().optional(),
});

const LeverPostingSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  hostedUrl: z.string().url().nullable().optional(),
  applyUrl: z.string().url().nullable().optional(),
  createdAt: z.union([z.number(), z.string()]).nullable().optional(),
  workplaceType: z.string().nullable().optional(),
  categories: z
    .object({
      location: z.string().nullable().optional(),
      allLocations: z.array(z.string()).nullable().optional(),
    })
    .nullable()
    .optional(),
  description: z.string().nullable().optional(),
  descriptionPlain: z.string().nullable().optional(),
  lists: z.array(LeverListSectionSchema).nullable().optional(),
  additional: z.string().nullable().optional(),
  additionalPlain: z.string().nullable().optional(),
  salaryRange: LeverSalaryRangeSchema.nullable().optional(),
  salaryDescription: z.string().nullable().optional(),
  salaryDescriptionPlain: z.string().nullable().optional(),
});

const LeverBoardResponseSchema = z.array(LeverPostingSchema);

type LeverPosting = z.infer<typeof LeverPostingSchema>;

function extractLeverLocation(posting: LeverPosting): string {
  const primary = posting.categories?.location?.trim();
  if (primary) {
    return primary;
  }

  const allLocations = (posting.categories?.allLocations ?? [])
    .map((loc) => loc.trim())
    .filter((loc) => loc.length > 0);
  return allLocations.join(", ");
}

function extractLeverSalaryRange(posting: LeverPosting): string | null {
  if (posting.salaryRange) {
    const formatted = formatCurrencyRange({
      min: posting.salaryRange.min,
      max: posting.salaryRange.max,
      currency: posting.salaryRange.currency,
    });
    if (formatted) {
      return formatted;
    }
  }

  const plain = posting.salaryDescriptionPlain?.trim();
  if (plain) {
    return plain;
  }

  if (posting.salaryDescription) {
    const cleaned = htmlToPlainText(posting.salaryDescription);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  return null;
}

function normalizeLeverDescription(posting: LeverPosting): string {
  const sections: string[] = [];

  const intro = posting.description
    ? htmlToPlainText(posting.description)
    : (posting.descriptionPlain?.replace(/\r\n?/g, "\n").trim() ?? "");
  if (intro.length > 0) {
    sections.push(intro);
  }

  for (const list of posting.lists ?? []) {
    const heading = list.text?.trim() ?? "";
    const body = list.content ? htmlToPlainText(list.content) : "";
    if (heading.length > 0 && body.length > 0) {
      sections.push(`${heading}\n${body}`);
    } else if (body.length > 0) {
      sections.push(body);
    } else if (heading.length > 0) {
      sections.push(heading);
    }
  }

  const additional = posting.additional
    ? htmlToPlainText(posting.additional)
    : (posting.additionalPlain?.replace(/\r\n?/g, "\n").trim() ?? "");
  if (additional.length > 0) {
    sections.push(additional);
  }

  return sections
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeLeverPosting(
  posting: LeverPosting,
  context: { boardToken: string; company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const company = context.company?.trim() || humanizeBoardToken(context.boardToken);
  const location = extractLeverLocation(posting);
  const url =
    posting.hostedUrl ??
    posting.applyUrl ??
    `https://jobs.lever.co/${encodeURIComponent(context.boardToken)}/${encodeURIComponent(posting.id)}`;

  return NormalizedAtsPostingSchema.parse({
    source: "lever",
    externalId: posting.id,
    company,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: posting.text.trim(),
    location,
    remotePolicy: normalizeRemotePolicy(
      posting.workplaceType,
      posting.categories?.location,
      ...(posting.categories?.allLocations ?? []),
    ),
    salaryRange: extractLeverSalaryRange(posting),
    url,
    description: normalizeLeverDescription(posting),
    publishedAt: normalizeIsoTimestamp(posting.createdAt),
  });
}

export async function pollLeverBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const url = `${LEVER_API_BASE}/${encodeURIComponent(board.boardToken)}?mode=json`;
  const result = await fetchAtsConditionalJson({
    source: "lever",
    url,
    schema: LeverBoardResponseSchema,
    options: context,
    conditional: context.conditional,
  });
  if (result.notModified) {
    return {
      postings: [],
      seenExternalIds: [],
      seenPublishedAt: new Map(),
      unreadableExternalIds: [],
      completedCleanly: true,
      notModified: true,
      etag: result.etag,
      lastModified: result.lastModified,
    };
  }

  const postings: NormalizedAtsPosting[] = [];
  const seenExternalIds: string[] = [];
  const seenPublishedAt = new Map<string, string>();
  for (const posting of result.data) {
    if (context.seenExternalIds.has(posting.id)) {
      seenExternalIds.push(posting.id);
      const publishedAt = normalizeIsoTimestamp(posting.createdAt);
      if (publishedAt !== null) {
        seenPublishedAt.set(posting.id, publishedAt);
      }
      continue;
    }
    postings.push(
      normalizeLeverPosting(posting, {
        boardToken: board.boardToken,
        company: board.company,
        companyLogoUrl: board.companyLogoUrl,
      }),
    );
  }
  return {
    postings,
    seenExternalIds,
    seenPublishedAt,
    unreadableExternalIds: [],
    completedCleanly: true,
    etag: result.etag,
    lastModified: result.lastModified,
  };
}

export async function fetchLeverPosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const url = `${LEVER_API_BASE}/${encodeURIComponent(params.boardToken)}/${encodeURIComponent(params.externalId)}`;
  const posting = await fetchAtsJson({
    source: "lever",
    url,
    schema: LeverPostingSchema,
    options,
    notFoundContext: {
      boardToken: params.boardToken,
      externalId: params.externalId,
    },
  });

  return normalizeLeverPosting(posting, {
    boardToken: params.boardToken,
    company: params.company,
    companyLogoUrl: params.companyLogoUrl,
  });
}

export const leverAdapter: SourceAdapter = {
  source: "lever",
  maxConcurrentBoards: 6,
  boardTimeoutMs: 30_000,
  pollIntervalMs: 0,
  pollBoard: pollLeverBoard,
  fetchPosting: fetchLeverPosting,
};
