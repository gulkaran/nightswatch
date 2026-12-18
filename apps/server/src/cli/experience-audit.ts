import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DiscoveryFilterRulesSchema, defaultMaxRequiredExperienceYears } from "@nightswatch/shared";
import Database from "better-sqlite3";
import { z } from "zod";
import { loadConfig } from "../config.js";
import type { SqliteDatabase } from "../db/client.js";
import { decompressDescription } from "../db/posting-storage.js";
import { EXPERIENCE_PARSER_VERSION, parseExperienceRequirement } from "../pipeline/experience.js";

const USAGE = `Usage:
  pnpm run experience:audit -- [--db <path>] [--ceiling <years>] [--samples <n>] [--seed <n>]

Parses every open posting that clears every discovery rule but experience, read-only, and
prints how many state a requirement, the distribution of required years, how many the
ceiling would skip, and random evidence samples per bucket. The ceiling defaults to the
profile's experience limit. The database defaults to NIGHTSWATCH_DATA_DIR or ./data.
`;

const PostingRowSchema = z.object({
  id: z.string(),
  company: z.string(),
  title: z.string(),
  description: z.instanceof(Buffer).nullable(),
});

const ProfileRowSchema = z.object({
  discoveryRulesJson: z.string(),
  detailsJson: z.string(),
});

const ProfileDetailsSchema = z.object({ yearsExperience: z.number().min(0).default(0) });

export interface ExperienceSample {
  company: string;
  title: string;
  evidence: string;
}

export interface ExperienceBucket {
  /** `under 1` for months, otherwise whole years rounded down. */
  label: string;
  count: number;
  samples: ExperienceSample[];
}

export interface ExperienceAuditReport {
  parserVersion: string;
  postingCount: number;
  gatedCount: number;
  buckets: ExperienceBucket[];
  /** Null when no limit applies. */
  ceiling: number | null;
  skippedAtCeiling: number;
}

/** A small seeded generator so two runs with one seed print the same samples. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sample<T>(items: readonly T[], count: number, random: () => number): T[] {
  const pool = [...items];
  const picked: T[] = [];
  while (picked.length < count && pool.length > 0) {
    const index = Math.floor(random() * pool.length);
    const [item] = pool.splice(index, 1);
    if (item !== undefined) picked.push(item);
  }
  return picked;
}

/** The profile's experience limit, or its default from years of experience when unset. */
export function profileCeiling(sqlite: SqliteDatabase): number | null {
  const raw = sqlite
    .prepare(
      `SELECT discovery_rules_json AS discoveryRulesJson, details_json AS detailsJson
       FROM candidate_profiles ORDER BY updated_at DESC, id ASC LIMIT 1`,
    )
    .get();
  if (raw === undefined) return null;
  const row = ProfileRowSchema.parse(raw);
  const stored: unknown = JSON.parse(row.discoveryRulesJson);
  if (typeof stored === "object" && stored !== null && "maxRequiredExperienceYears" in stored) {
    return DiscoveryFilterRulesSchema.parse(stored).maxRequiredExperienceYears;
  }
  return defaultMaxRequiredExperienceYears(
    ProfileDetailsSchema.parse(JSON.parse(row.detailsJson)).yearsExperience,
  );
}

function bucketLabel(years: number): string {
  return years < 1 ? "under 1" : String(Math.floor(years));
}

/** Reads every open posting that cleared every other rule and parses its description again. */
export function auditExperience(
  sqlite: SqliteDatabase,
  options: { ceiling: number | null; samples: number; seed: number },
): ExperienceAuditReport {
  const rows = sqlite
    .prepare(
      `SELECT p.id, p.company, p.title, d.description_zstd AS description
       FROM job_postings p
       LEFT JOIN job_posting_descriptions d ON d.posting_id = p.id
       WHERE p.closed_at IS NULL
         AND (p.filter_verdict = 'passed' OR p.filter_reason GLOB 'Requires *')
       ORDER BY p.id`,
    )
    .all()
    .map((raw) => PostingRowSchema.parse(raw));

  const byBucket = new Map<string, { years: number; samples: ExperienceSample[] }>();
  let gatedCount = 0;
  let skippedAtCeiling = 0;
  for (const row of rows) {
    const requirement = parseExperienceRequirement(
      row.description ? decompressDescription(row.description) : "",
    );
    if (requirement === null) continue;
    gatedCount += 1;
    if (options.ceiling !== null && requirement.minYears > options.ceiling) skippedAtCeiling += 1;
    const label = bucketLabel(requirement.minYears);
    const bucket = byBucket.get(label) ?? { years: requirement.minYears, samples: [] };
    bucket.samples.push({ company: row.company, title: row.title, evidence: requirement.evidence });
    byBucket.set(label, bucket);
  }

  const random = mulberry32(options.seed);
  const buckets = [...byBucket.entries()]
    .sort(([, left], [, right]) => left.years - right.years)
    .map(([label, bucket]) => ({
      label,
      count: bucket.samples.length,
      samples: sample(bucket.samples, options.samples, random),
    }));

  return {
    parserVersion: EXPERIENCE_PARSER_VERSION,
    postingCount: rows.length,
    gatedCount,
    buckets,
    ceiling: options.ceiling,
    skippedAtCeiling,
  };
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "0%" : `${((part / whole) * 100).toFixed(1)}%`;
}

export function formatExperienceAudit(report: ExperienceAuditReport, dbPath: string): string {
  const lines = [
    `Experience audit of ${dbPath} (parser ${report.parserVersion})`,
    `Open postings that clear every other rule: ${report.postingCount}`,
    `State a requirement: ${report.gatedCount} (${percent(report.gatedCount, report.postingCount)})`,
    `State none: ${report.postingCount - report.gatedCount}`,
    report.ceiling === null
      ? "No experience limit: nothing would be skipped"
      : `Would be skipped at ${report.ceiling} years: ${report.skippedAtCeiling} (${percent(report.skippedAtCeiling, report.postingCount)})`,
    "",
    "Required years  Postings",
    ...report.buckets.map((bucket) => `${bucket.label.padEnd(16)}${bucket.count}`),
  ];
  for (const bucket of report.buckets) {
    lines.push("", `== ${bucket.label} years (${bucket.count}) ==`);
    for (const item of bucket.samples) {
      lines.push(`- ${item.company} | ${item.title}`, `    ${item.evidence}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function nonNegativeInt(raw: string | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flag} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

function main(args: string[]): void {
  const { values } = parseArgs({
    // `pnpm run experience:audit -- ...` forwards the separator itself.
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      db: { type: "string" },
      ceiling: { type: "string" },
      samples: { type: "string" },
      seed: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  const dbPath = path.resolve(values.db ?? loadConfig().dbPath);
  const sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const ceiling =
      values.ceiling === undefined
        ? profileCeiling(sqlite)
        : nonNegativeInt(values.ceiling, "--ceiling", 0);
    const report = auditExperience(sqlite, {
      ceiling,
      samples: nonNegativeInt(values.samples, "--samples", 5),
      seed: nonNegativeInt(values.seed, "--seed", 1),
    });
    process.stdout.write(formatExperienceAudit(report, dbPath));
  } finally {
    sqlite.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exitCode = 1;
  }
}
