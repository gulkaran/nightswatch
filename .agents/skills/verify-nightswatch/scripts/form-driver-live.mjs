#!/usr/bin/env node

// Loads a real application page in headless Chrome, injects the built Form Driver bundle, and runs
// extract and fill with a plan. It never clicks submit: every request other than GET, HEAD, or
// OPTIONS is aborted, and a capture listener cancels any submit the page attempts. Playwright is
// not a workspace dependency; pass its module with --playwright or NIGHTSWATCH_PLAYWRIGHT.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const BUNDLE = path.join(REPO_ROOT, "packages/form-driver/dist/form-driver.iife.js");
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function usage() {
  process.stderr.write(
    [
      "Usage:",
      "  form-driver-live.mjs --url <application page> --board <greenhouse|lever|ashby|workable>",
      "    (--plan <plan.json> | --run-dir <dir> --application <id>)",
      "    --evidence-dir <dir> [--answers <answers.json>] [--resume <file.pdf>]",
      "    [--playwright <playwright module>] [--channel <chrome|chromium>]",
      "",
      "  --plan        JSON {fields: [{field, answer}]}, the shape fill() takes.",
      "  --run-dir     A launched instance: the plan is GET /api/applications/<id> fields.",
      "  --answers     JSON {<fieldKey>: AnswerValue | null}. Overrides the plan's answers, and",
      "                answers page-only fields when fill() asks to draft them.",
      "  --resume      A file attached as the tailored resume.",
      "",
    ].join("\n"),
  );
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`Expected --flag value pairs, got ${argv.slice(i).join(" ")}`);
    }
    flags[key.slice(2)] = value;
  }
  return flags;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function loadPlaywright(spec) {
  if (!spec) {
    return import("playwright");
  }
  const resolved = path.resolve(spec);
  const entry =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? path.join(resolved, "index.mjs")
      : resolved;
  return import(pathToFileURL(entry).href);
}

/** The plan's stored fields and answers, from a file or from a launched instance's API. */
async function loadPlan(flags) {
  if (flags.plan) {
    return readJson(flags.plan).fields;
  }
  if (!flags["run-dir"] || !flags.application) {
    throw new Error("Pass --plan, or --run-dir with --application");
  }
  const { baseUrl } = readJson(path.join(flags["run-dir"], "state.json"));
  const response = await fetch(`${baseUrl}/api/applications/${flags.application}`);
  if (!response.ok) {
    throw new Error(`GET /api/applications/${flags.application} returned ${response.status}`);
  }
  const detail = await response.json();
  return detail.fields.map(({ field, answer }) => ({ field, answer }));
}

function answered(value) {
  return { status: "ready", value, origin: "user" };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (!flags.url || !flags.board || !flags["evidence-dir"]) {
    usage();
    process.exit(2);
  }
  if (!fs.existsSync(BUNDLE)) {
    throw new Error(`${BUNDLE} is missing. Run pnpm run build first.`);
  }
  const evidence = path.resolve(flags["evidence-dir"]);
  fs.mkdirSync(evidence, { recursive: true });

  const answers = flags.answers ? readJson(flags.answers) : {};
  const plan = (await loadPlan(flags)).map((entry) =>
    entry.field.key in answers
      ? { field: entry.field, answer: answered(answers[entry.field.key]) }
      : entry,
  );
  const resume = flags.resume
    ? {
        name: path.basename(flags.resume),
        type: "application/pdf",
        base64: fs.readFileSync(flags.resume).toString("base64"),
      }
    : null;

  const { chromium } = await loadPlaywright(flags.playwright ?? process.env.NIGHTSWATCH_PLAYWRIGHT);
  const channel = flags.channel ?? "chrome";
  const browser = await chromium.launch({
    headless: true,
    ...(channel === "chromium" ? {} : { channel }),
  });
  const blocked = [];
  try {
    // The bundle is injected inline, so the page's script policy must not block it.
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1280, height: 1000 },
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      if (SAFE_METHODS.has(request.method())) {
        return route.continue();
      }
      blocked.push({ method: request.method(), url: request.url() });
      return route.abort("blockedbyclient");
    });
    await context.addInitScript(() => {
      window.__nightswatchSubmits = 0;
      document.addEventListener(
        "submit",
        (event) => {
          window.__nightswatchSubmits += 1;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true,
      );
    });

    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    await page.goto(flags.url, { waitUntil: "load", timeout: 60_000 });
    await page.addScriptTag({ path: BUNDLE });
    await page.waitForFunction(
      (board) => {
        const driver = globalThis.NightswatchFormDriver;
        return driver && document.querySelector(driver.BOARD_LAYOUTS[board].formRoot) !== null;
      },
      flags.board,
      { timeout: 30_000 },
    );

    const started = Date.now();
    const result = await page.evaluate(
      async ({ board, plan, answers, resume }) => {
        const driver = globalThis.NightswatchFormDriver;
        const layout = driver.BOARD_LAYOUTS[board];
        const extracted = driver.extract(document, layout);
        const files = {};
        if (resume) {
          files.tailored_resume = {
            name: resume.name,
            type: resume.type,
            bytes: Uint8Array.from(atob(resume.base64), (char) => char.charCodeAt(0)),
          };
        }
        const steps = [];
        const drafted = [];
        const report = await driver.fill({
          doc: document,
          layout,
          fields: plan,
          actuator: driver.domActuator(),
          files,
          draft: async (gaps) => {
            drafted.push(gaps.map((gap) => gap.key));
            return gaps
              .filter((gap) => gap.key in answers)
              .map((gap) => ({
                key: gap.key,
                answer: { status: "ready", value: answers[gap.key], origin: "user" },
              }));
          },
          onStep: (step) =>
            steps.push(
              step.phase === "done"
                ? { phase: step.phase, key: step.field.key, status: step.report.status }
                : { phase: step.phase, key: step.field.key },
            ),
        });
        return {
          extracted: extracted?.fields.map((entry) => ({
            field: entry.field,
            widget: entry.widget.kind,
          })),
          report,
          steps,
          drafted,
          confirmed: driver.isConfirmed(document, layout),
          submits: globalThis.__nightswatchSubmits,
          url: location.href,
        };
      },
      { board: flags.board, plan, answers, resume },
    );
    const elapsedMs = Date.now() - started;

    await page.screenshot({ path: path.join(evidence, "fill.png"), fullPage: true });
    fs.writeFileSync(
      path.join(evidence, "fill-report.json"),
      `${JSON.stringify(result.report, null, 2)}\n`,
    );
    fs.writeFileSync(
      path.join(evidence, "extracted.json"),
      `${JSON.stringify(result.extracted, null, 2)}\n`,
    );
    fs.writeFileSync(
      path.join(evidence, "plan.json"),
      `${JSON.stringify({ fields: plan }, null, 2)}\n`,
    );
    const counts = {};
    for (const field of result.report?.fields ?? []) {
      counts[field.status] = (counts[field.status] ?? 0) + 1;
    }
    const summary = {
      url: flags.url,
      finalUrl: result.url,
      board: flags.board,
      elapsedMs,
      passes: result.report?.passes ?? null,
      stable: result.report?.stable ?? null,
      counts,
      drafted: result.drafted,
      steps: result.steps,
      submitEventsCancelled: result.submits,
      confirmed: result.confirmed,
      blockedRequests: blocked,
      consoleErrors,
    };
    fs.writeFileSync(path.join(evidence, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify({ ...summary, steps: undefined }, null, 2)}\n`);
    if (!result.report) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
