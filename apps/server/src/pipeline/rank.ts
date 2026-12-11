import { KeywordSpanSchema, type RankRun } from "@nightswatch/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { runPool } from "../ats/pool.js";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { buildCandidateContext } from "../db/knowledge-repo.js";
import { jobPostings, postingRanks } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { type StructuredProviderRunner, createCliProviderRunner } from "../providers/index.js";
import { getCustomStagePrompt, resolveStageTarget } from "../settings/index.js";
import { extractPostingKeywords } from "./orchestrator.js";
import { DEFAULT_RANK_FINDINGS_PROMPT, buildRankFindingsUserPrompt } from "./prompts.js";

/** Keyword extractions in flight at once during one company's Rank run. */
const EXTRACTION_CONCURRENCY = 4;

const RankOutputSchema = z.object({
  ranking: z.array(z.object({ postingId: z.string().min(1), rationale: z.string() })),
});

/** Rank runs by company. A finished run leaves no entry, because its ranks are persisted. */
export type RankRuns = Map<string, RankRun>;

export type StartRankRunResult =
  | { kind: "started"; run: RankRun }
  | { kind: "already_running"; run: RankRun }
  | { kind: "no_findings" };

/**
 * Starts ranking a company's findings in the background: one fast keyword extraction per posting
 * without cached keywords, then one ranker call over every posting's keywords. A rerun after a
 * failure extracts only the postings that still have no keywords.
 */
export function startRankRun(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  runs: RankRuns;
  company: string;
  runner?: StructuredProviderRunner;
}): StartRankRunResult {
  const current = input.runs.get(input.company);
  if (current?.status === "running") {
    return { kind: "already_running", run: current };
  }
  const postings = input.db
    .select()
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.company, input.company),
        eq(jobPostings.filterVerdict, "passed"),
        isNull(jobPostings.closedAt),
      ),
    )
    .all();
  if (postings.length === 0) {
    return { kind: "no_findings" };
  }

  const keywordsByPosting = new Map(
    postings.map((posting) => [
      posting.id,
      z.array(KeywordSpanSchema).parse(JSON.parse(posting.keywordSpansJson)),
    ]),
  );
  const needsExtraction = postings.filter(
    (posting) => (keywordsByPosting.get(posting.id)?.length ?? 0) === 0,
  );
  const run: RankRun = {
    status: "running",
    company: input.company,
    total: postings.length,
    extracted: postings.length - needsExtraction.length,
  };
  const publish = (next: RankRun | null) => {
    if (next) {
      input.runs.set(input.company, next);
    } else {
      input.runs.delete(input.company);
    }
    input.eventBus?.publish({ type: "findings.rank_updated", company: input.company });
  };
  publish(run);

  const runner = input.runner ?? createCliProviderRunner();
  const work = async () => {
    const extractTarget = resolveStageTarget(input.db, "extract_keywords");
    const failures: string[] = [];
    let extracted = run.extracted;
    await runPool(needsExtraction, EXTRACTION_CONCURRENCY, async (posting) => {
      try {
        const result = await extractPostingKeywords({
          db: input.db,
          posting,
          target: extractTarget,
          runner,
        });
        keywordsByPosting.set(posting.id, result.spans);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
      extracted += 1;
      publish({ ...run, extracted });
    });
    if (failures.length > 0) {
      throw new Error(
        `Keyword extraction failed for ${failures.length} of ${needsExtraction.length} postings: ${failures[0]}`,
      );
    }

    const rankTarget = resolveStageTarget(input.db, "rank_findings");
    const result = await runner.runStructured({
      provider: rankTarget.provider,
      model: rankTarget.model,
      systemPrompt: getCustomStagePrompt(input.db, "rank_findings") ?? DEFAULT_RANK_FINDINGS_PROMPT,
      userPrompt: buildRankFindingsUserPrompt({
        company: input.company,
        candidateSummary: buildCandidateContext(input.db, input.sqlite).renderedSummary,
        postings: postings.map((posting) => ({
          postingId: posting.id,
          title: posting.title,
          location: posting.location,
          keywords: keywordsByPosting.get(posting.id) ?? [],
        })),
      }),
      schema: RankOutputSchema,
    });

    // The ranker's order is kept for ids it was given. Unknown and repeated ids are dropped,
    // and a posting it left out stays unranked.
    const postingIds = new Set(postings.map((posting) => posting.id));
    const seen = new Set<string>();
    const ranked = result.data.ranking.filter((entry) => {
      if (!postingIds.has(entry.postingId) || seen.has(entry.postingId)) {
        return false;
      }
      seen.add(entry.postingId);
      return true;
    });
    if (ranked.length === 0) {
      throw new Error("The ranker returned none of the company's postings");
    }

    const rankedAt = new Date().toISOString();
    input.db.transaction((tx) => {
      tx.delete(postingRanks)
        .where(
          inArray(
            postingRanks.jobPostingId,
            tx
              .select({ id: jobPostings.id })
              .from(jobPostings)
              .where(eq(jobPostings.company, input.company)),
          ),
        )
        .run();
      tx.insert(postingRanks)
        .values(
          ranked.map((entry, index) => ({
            jobPostingId: entry.postingId,
            position: index + 1,
            rationale: entry.rationale.trim(),
            rankedAt,
          })),
        )
        .run();
    });
    publish(null);
  };

  void work().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stdout.write(
      `${JSON.stringify({ event: "findings.rank_failed", company: input.company, error: message })}\n`,
    );
    publish({
      status: "failed",
      company: input.company,
      error: message,
      finishedAt: new Date().toISOString(),
    });
  });

  return { kind: "started", run };
}
