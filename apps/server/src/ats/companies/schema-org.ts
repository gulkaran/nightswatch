import { z } from "zod";
import { decodeHtmlEntities } from "../html.js";

export interface SitemapEntry {
  readonly loc: string;
  readonly lastmod: string | null;
}

const URLSET_PATTERN = /<urlset[\s>]/i;
const URL_BLOCK_PATTERN = /<url(?:\s[^>]*)?>([\s\S]*?)<\/url\s*>/gi;
const LOC_PATTERN = /<loc(?:\s[^>]*)?>([\s\S]*?)<\/loc\s*>/i;
const LASTMOD_PATTERN = /<lastmod(?:\s[^>]*)?>([\s\S]*?)<\/lastmod\s*>/i;
const CDATA_PATTERN = /^<!\[CDATA\[([\s\S]*)\]\]>$/;

function elementText(block: string, pattern: RegExp): string | null {
  const raw = pattern.exec(block)?.[1]?.trim() ?? "";
  const cdata = CDATA_PATTERN.exec(raw);
  const text = (cdata ? (cdata[1] ?? "") : decodeHtmlEntities(raw)).trim();
  return text.length > 0 ? text : null;
}

/**
 * The `<url>` entries of a flat sitemap. Throws when the document is not a `<urlset>`, such
 * as a sitemap index or a bot challenge page, so a wrong page never reads as an empty board.
 */
export function parseSitemap(xml: string): SitemapEntry[] {
  if (!URLSET_PATTERN.test(xml)) {
    throw new Error("Sitemap is not a <urlset> document");
  }
  const entries: SitemapEntry[] = [];
  for (const match of xml.matchAll(URL_BLOCK_PATTERN)) {
    const block = match[1] ?? "";
    const loc = elementText(block, LOC_PATTERN);
    if (loc !== null) {
      entries.push({ loc, lastmod: elementText(block, LASTMOD_PATTERN) });
    }
  }
  return entries;
}

const SCRIPT_PATTERN = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const LD_JSON_TYPE_PATTERN = /\btype\s*=\s*["']?application\/ld\+json/i;
const JSON_CONTROL_ESCAPES: Readonly<Record<string, string>> = {
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** Escapes raw control characters inside JSON strings, which some sites leave unescaped. */
function escapeControlCharsInStrings(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const char of raw) {
    if (inString && !escaped && char < " ") {
      out += JSON_CONTROL_ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
      continue;
    }
    if (inString && escaped) {
      escaped = false;
    } else if (inString && char === "\\") {
      escaped = true;
    } else if (char === '"') {
      inString = !inString;
    }
    out += char;
  }
  return out;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJobPostingNode(node: unknown): boolean {
  if (!isRecord(node)) {
    return false;
  }
  const type = node["@type"];
  const types = Array.isArray(type) ? type : [type];
  return types.some((entry) => typeof entry === "string" && entry.toLowerCase() === "jobposting");
}

/** The JobPosting node in one ld+json block: the block itself, an array entry, or `@graph`. */
function jobPostingIn(block: unknown): unknown | null {
  if (Array.isArray(block)) {
    return block.find(isJobPostingNode) ?? null;
  }
  if (!isRecord(block)) {
    return null;
  }
  if (isJobPostingNode(block)) {
    return block;
  }
  const graph = block["@graph"];
  const inGraph = Array.isArray(graph) ? graph.find(isJobPostingNode) : undefined;
  if (inGraph !== undefined) {
    return inGraph;
  }
  return isJobPostingNode(block.mainEntity) ? block.mainEntity : null;
}

/**
 * The first schema.org JobPosting among a page's `application/ld+json` blocks, still
 * unvalidated, or null when the page has none. Blocks that fail to parse are skipped.
 */
export function extractJobPostingLd(html: string): unknown | null {
  for (const match of html.matchAll(SCRIPT_PATTERN)) {
    if (!LD_JSON_TYPE_PATTERN.test(match[1] ?? "")) {
      continue;
    }
    const text = match[2] ?? "";
    const posting = jobPostingIn(parseJson(text) ?? parseJson(escapeControlCharsInStrings(text)));
    if (posting !== null) {
      return posting;
    }
  }
  return null;
}

/** An optional field whose wrong shape degrades to null instead of failing the posting. */
function optional<T extends z.ZodTypeAny>(schema: T) {
  return schema
    .nullish()
    .catch(null)
    .transform((value): z.output<T> | null => value ?? null);
}

/** A field sites write as one value or an array of them. Absent or malformed reads as []. */
function oneOrMany<T extends z.ZodTypeAny>(item: T) {
  return z
    .union([z.array(item), item])
    .nullish()
    .catch(null)
    .transform((value): z.output<T>[] => {
      if (value === null || value === undefined) {
        return [];
      }
      return Array.isArray(value) ? value : [value];
    });
}

const OptionalTextSchema = optional(z.string()).transform((value) => {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
});

export const SchemaOrgPlaceSchema = z.object({
  name: OptionalTextSchema,
  address: optional(
    z.object({
      addressLocality: OptionalTextSchema,
      addressRegion: OptionalTextSchema,
      addressCountry: OptionalTextSchema,
    }),
  ),
});
export type SchemaOrgPlace = z.infer<typeof SchemaOrgPlaceSchema>;

/** The schema.org JobPosting fields Nightswatch reads. Only title and description are required. */
export const SchemaOrgJobPostingSchema = z.object({
  title: z.string(),
  description: z.string(),
  datePosted: OptionalTextSchema,
  identifier: optional(
    z.object({
      value: z.union([z.string(), z.number()]).transform(String),
    }),
  ),
  employmentType: oneOrMany(z.string()),
  jobLocation: oneOrMany(SchemaOrgPlaceSchema),
  jobLocationType: OptionalTextSchema,
});
export type SchemaOrgJobPosting = z.infer<typeof SchemaOrgJobPostingSchema>;

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * A place's postal address as "City, Region, Country", skipping blank parts. An ISO country
 * code reads as its name, so "CA" means Canada and never California.
 */
export function formatSchemaOrgPlace(place: SchemaOrgPlace): string {
  const address = place.address;
  if (address === null) {
    return "";
  }
  const country = address.addressCountry;
  const countryName =
    country !== null && /^[A-Z]{2}$/.test(country)
      ? (REGION_NAMES.of(country) ?? country)
      : country;
  return [address.addressLocality, address.addressRegion, countryName]
    .filter((part): part is string => part !== null)
    .join(", ");
}
