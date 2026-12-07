import fs from "node:fs";
import { CliProviderSchema, type TailorResumeResult } from "@nightswatch/shared";
import { BUILT_IN_BOARD_CATALOG, DEV_SEED_BOARD_CATALOG } from "../ats/index.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { getApplicationDetail } from "../db/queries.js";
import {
  ingestJobByUrl,
  runBoardPoll,
  runKeywordExtractionForApplication,
  runResumeTailoringForApplication,
} from "../pipeline/orchestrator.js";
import { detectInstalledProviders } from "../providers/index.js";

function parseFlagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1 || index + 1 >= args.length) {
    return undefined;
  }
  return args[index + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function findPositionalArg(args: string[]): string | undefined {
  const valueFlags = new Set(["--provider", "--model", "--prompt-file", "--resume"]);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) {
      continue;
    }
    if (valueFlags.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith("--")) {
      continue;
    }
    return arg;
  }
  return undefined;
}

function parseProvider(raw: string | undefined) {
  return CliProviderSchema.parse(raw ?? "claude");
}

function printUsage(): void {
  process.stderr.write(
    `${[
      "Usage:",
      "  tsx src/cli/pipeline.ts providers",
      "  tsx src/cli/pipeline.ts poll [--dev] [--extract-keywords] [--provider claude|codex|agy] [--model <id>]",
      "  tsx src/cli/pipeline.ts ingest-url <url> [--extract-keywords] [--provider claude|codex|agy] [--model <id>]",
      "  tsx src/cli/pipeline.ts keywords <applicationId> [--provider claude|codex|agy] [--model <id>] [--prompt-file <path>]",
      "  tsx src/cli/pipeline.ts tailor <job-url-or-application-id> [--resume <path>] [--provider claude|codex|agy] [--model <id>] [--prompt-file <path>] [--keep-tmp]",
    ].join("\n")}\n`,
  );
}

function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTailorSummary(
  result: TailorResumeResult,
  meta: { company: string; title: string },
): string {
  const lines: string[] = [
    "=== Nightswatch Resume Tailoring Summary ===",
    `Job:         ${meta.company} — ${meta.title}`,
    `Application: ${result.applicationId}`,
    `Provider:    ${result.provider} (${result.model})`,
    `Duration:    ${formatDuration(result.durationMs)}`,
    `PDF Path:    ${result.pdfPath}`,
    `Validation:  ${result.metrics.ok ? "PASS" : "FAIL"} | pages=${result.metrics.pageCount} | fill=${result.metrics.fillPct}% | remainingLines=${result.metrics.remainingLines}`,
    `Hint:        ${result.metrics.hint}`,
  ];

  if (result.validationAttempts.length > 0) {
    lines.push("", `Validation Attempts (${result.validationAttempts.length}):`);
    for (const attempt of result.validationAttempts) {
      const stats =
        attempt.pageCount !== null && attempt.fillPct !== null
          ? `pages=${attempt.pageCount}, fill=${attempt.fillPct}%`
          : `errors=${attempt.errors.join("; ") || "compile error"}`;
      lines.push(
        `  #${attempt.attempt} ${attempt.ok ? "PASS" : "FAIL"} (${formatDuration(attempt.durationMs)}) — ${stats}`,
      );
    }
  }

  if (result.toolTrace.length > 0) {
    lines.push("", `Tool Trace (${result.toolTrace.length} events):`);
    for (const event of result.toolTrace) {
      const label = event.name ? `${event.kind}:${event.name}` : event.kind;
      lines.push(`  [${label}] ${event.summary}`);
    }
  }

  lines.push("", `Diff Hunks (${result.diffHunks.length}):`);
  if (result.diffHunks.length === 0) {
    lines.push("  (No changes relative to base resume)");
  } else {
    for (const hunk of result.diffHunks) {
      lines.push(`  [${hunk.section}] ${hunk.reason}`);
      if (hunk.before) {
        lines.push(`    - ${hunk.before}`);
      }
      if (hunk.after) {
        lines.push(`    + ${hunk.after}`);
      }
    }
  }

  lines.push("", `Skipped Hard Skills (${result.skippedHardSkills.length}):`);
  if (result.skippedHardSkills.length === 0) {
    lines.push("  (None)");
  } else {
    for (const skill of result.skippedHardSkills) {
      lines.push(`  - ${skill.keyword} | ${skill.reason}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (command === "providers") {
    const providers = await detectInstalledProviders();
    process.stdout.write(`${JSON.stringify({ providers }, null, 2)}\n`);
    return;
  }

  const config = loadConfig();
  const handle = openDatabase(config.dbPath);

  try {
    if (command === "poll") {
      const useDev = hasFlag(rest, "--dev");
      const extractEnabled = hasFlag(rest, "--extract-keywords");
      const provider = parseProvider(parseFlagValue(rest, "--provider"));
      const model = parseFlagValue(rest, "--model");

      const result = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        catalog: useDev ? DEV_SEED_BOARD_CATALOG : BUILT_IN_BOARD_CATALOG,
        extractKeywords: extractEnabled ? { enabled: true, provider, model } : undefined,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }

    if (command === "ingest-url") {
      const url = findPositionalArg(rest);
      if (!url) {
        printUsage();
        process.exitCode = 1;
        return;
      }

      const extractEnabled = hasFlag(rest, "--extract-keywords");
      const provider = parseProvider(parseFlagValue(rest, "--provider"));
      const model = parseFlagValue(rest, "--model");

      const result = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url,
        extractKeywords: extractEnabled ? { enabled: true, provider, model } : undefined,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }

    if (command === "keywords") {
      const applicationId = findPositionalArg(rest);
      if (!applicationId) {
        printUsage();
        process.exitCode = 1;
        return;
      }

      const provider = parseProvider(parseFlagValue(rest, "--provider"));
      const model = parseFlagValue(rest, "--model");
      const promptFile = parseFlagValue(rest, "--prompt-file");
      const promptOverride = promptFile ? fs.readFileSync(promptFile, "utf8") : undefined;

      const result = await runKeywordExtractionForApplication({
        db: handle.db,
        sqlite: handle.sqlite,
        applicationId,
        provider,
        model,
        promptOverride,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }

    if (command === "tailor") {
      const target = findPositionalArg(rest);
      if (!target) {
        printUsage();
        process.exitCode = 1;
        return;
      }

      const provider = parseProvider(parseFlagValue(rest, "--provider"));
      const model = parseFlagValue(rest, "--model");
      const resumeFile = parseFlagValue(rest, "--resume");
      const baseResumeOverride = resumeFile ? fs.readFileSync(resumeFile, "utf8") : undefined;
      const promptFile = parseFlagValue(rest, "--prompt-file");
      const promptOverride = promptFile ? fs.readFileSync(promptFile, "utf8") : undefined;
      const keepTmp = hasFlag(rest, "--keep-tmp");

      let applicationId = target;
      let company = "";
      let title = "";

      if (/^https?:\/\//i.test(target)) {
        const ingested = await ingestJobByUrl({
          db: handle.db,
          sqlite: handle.sqlite,
          url: target,
        });
        applicationId = ingested.detail.application.id;
        company = ingested.detail.jobPosting.company;
        title = ingested.detail.jobPosting.title;

        if (ingested.detail.jobPosting.keywordSpans.length === 0) {
          await runKeywordExtractionForApplication({
            db: handle.db,
            sqlite: handle.sqlite,
            applicationId,
            provider,
            model,
          });
        }
      } else {
        const detail = getApplicationDetail(handle.db, applicationId);
        if (!detail) {
          throw new Error(`Application not found: ${applicationId}`);
        }
        company = detail.jobPosting.company;
        title = detail.jobPosting.title;

        if (detail.jobPosting.keywordSpans.length === 0) {
          await runKeywordExtractionForApplication({
            db: handle.db,
            sqlite: handle.sqlite,
            applicationId,
            provider,
            model,
          });
        }
      }

      const result = await runResumeTailoringForApplication({
        db: handle.db,
        dataDir: config.dataDir,
        applicationId,
        provider,
        model,
        baseResumeOverride,
        promptOverride,
        keepTmp,
      });

      process.stdout.write(formatTailorSummary(result, { company, title }));
      return;
    }

    printUsage();
    process.exitCode = 1;
  } finally {
    handle.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ error: message })}\n`);
  process.exitCode = 1;
});
