import fs from "node:fs";
import { CliProviderSchema } from "@nightswatch/shared";
import { BUILT_IN_BOARD_CATALOG, DEV_SEED_BOARD_CATALOG } from "../ats/index.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import {
  ingestJobByUrl,
  runBoardPoll,
  runKeywordExtractionForApplication,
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
    ].join("\n")}\n`,
  );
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
      const url = rest.find((arg) => !arg.startsWith("--"));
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
      const applicationId = rest.find((arg) => !arg.startsWith("--"));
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
