import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { openChromeSubmitPage } from "../submit/page.js";
import { attemptSubmit } from "../submit/run.js";

const USAGE = `Usage:
  pnpm run submit:dry-run -- <applicationId>

Runs the Submit Runner on one application up to the submit click and stops there: it opens the
posting in headless Chrome, fills the form, and checks every submit gate as if you had pressed
Submit. Chrome may only read: every request but GET, HEAD, and OPTIONS is refused, so nothing
reaches the employer, uploads included. Nothing is written to the database. Prints the gate
result, any CAPTCHA or sign-in the page showed, and a screenshot path under the data directory.
`;

async function dryRun(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    // `pnpm run submit:dry-run -- ...` forwards the separator itself.
    args: args[0] === "--" ? args.slice(1) : args,
    allowPositionals: true,
    options: { help: { type: "boolean", default: false } },
  });
  const applicationId = positionals[0];
  if (values.help || !applicationId) {
    process.stdout.write(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }

  const config = loadConfig();
  const handle = openDatabase(config.dbPath);
  try {
    const screenshotPath = path.join(
      "submissions",
      `dry-run-${applicationId}-${new Date().toISOString().replace(/[:.]/g, "-")}.png`,
    );
    const attempt = await attemptSubmit(
      {
        prepare: { db: handle.db, dataDir: config.dataDir },
        openPage: openChromeSubmitPage,
        rewrites: config.submitUrlRewrites,
      },
      { applicationId, trigger: "user", dryRun: true, screenshotPath },
    );
    const statuses: Record<string, number> = {};
    for (const entry of attempt.report?.fields ?? []) {
      statuses[entry.status] = (statuses[entry.status] ?? 0) + 1;
    }
    process.stdout.write(
      `${JSON.stringify(
        {
          applicationId,
          gatesPassed: attempt.outcome === "ready",
          outcome: attempt.outcome,
          reason: attempt.reason,
          detail: attempt.detail,
          sawCaptcha: attempt.outcome === "captcha",
          sawSignIn: attempt.outcome === "login_wall",
          finalUrl: attempt.finalUrl,
          screenshot: attempt.screenshotPath
            ? path.resolve(config.dataDir, attempt.screenshotPath)
            : null,
          fill: attempt.report
            ? { stable: attempt.report.stable, passes: attempt.report.passes, statuses }
            : null,
          fields: attempt.report?.fields.map((entry) => ({
            key: entry.field.key,
            label: entry.field.label,
            status: entry.status,
            detail: entry.detail,
          })),
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    handle.close();
  }
}

dryRun(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ error: message })}\n`);
  process.exitCode = 1;
});
