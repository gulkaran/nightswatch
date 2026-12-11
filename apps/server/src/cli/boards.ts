import { parseArgs } from "node:util";
import { type AtsSourceId, AtsSourceIdSchema } from "@nightswatch/shared";
import { createHarvestRun, executeHarvestRun } from "../boards/harvest.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";

const USAGE = `Usage:
  pnpm run boards:harvest -- [${AtsSourceIdSchema.options.join("|")} ...] [--apply] [--limit <n>] [--interval-ms <ms>] [--concurrency <n>]

Discovers boards on Common Crawl, probes each unknown one live, and keeps boards with at
least one North America posting. Without --apply it is a dry run that writes no boards.
`;

function positiveInt(raw: string | undefined, flag: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flag} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

async function harvest(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    // `pnpm run boards:harvest -- ...` forwards the separator itself.
    args: args[0] === "--" ? args.slice(1) : args,
    allowPositionals: true,
    options: {
      apply: { type: "boolean", default: false },
      limit: { type: "string" },
      "interval-ms": { type: "string" },
      concurrency: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  const sources: AtsSourceId[] =
    positionals.length > 0
      ? positionals.map((raw) => AtsSourceIdSchema.parse(raw))
      : [...AtsSourceIdSchema.options];

  const handle = openDatabase(loadConfig().dbPath);
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error("Interrupted"));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  try {
    const run = createHarvestRun(handle.db, { trigger: "cli", sources, dryRun: !values.apply });
    process.stderr.write(
      `${values.apply ? "Harvesting" : "Dry run (pass --apply to write boards)"}: ${sources.join(", ")}\n`,
    );
    const finished = await executeHarvestRun(handle.db, run, {
      signal: controller.signal,
      probeLimit: positiveInt(values.limit, "--limit"),
      probeIntervalMs: positiveInt(values["interval-ms"], "--interval-ms"),
      probeConcurrency: positiveInt(values.concurrency, "--concurrency"),
      log: (line) => process.stderr.write(`${line}\n`),
    });
    process.stdout.write(`${JSON.stringify(finished, null, 2)}\n`);
    if (finished.status === "failed") {
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    handle.close();
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "harvest") {
    await harvest(rest);
    return;
  }
  process.stderr.write(USAGE);
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ error: message })}\n`);
  process.exitCode = 1;
});
