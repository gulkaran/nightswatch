import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  type CliProvider,
  CliProviderSchema,
  type EvalArtifactOutput,
  type EvalCaseScore,
  type EvalLetterGrade,
  type EvalStage,
  EvalStageSchema,
  type ThinkingLevel,
  ThinkingLevelSchema,
  scoreToLetterGrade,
} from "@nightswatch/shared";
import { asc, eq } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { type AppDatabase, openDatabase } from "../db/client.js";
import { evalDatasetCases, evalDatasets, evalRunCases, evalRuns } from "../db/schema.js";
import {
  type EvalCaseFixture,
  createEvalDataset,
  defaultPromptForStage,
  getStarterFixturesForStage,
  hashPrompt,
  makeEvalId,
  nextRunCode,
  runSingleEvalCase,
  scoreDraftedAnswers,
  scoreExtractedKeywords,
  scoreTailoredResume,
} from "../evals/index.js";
import { DEFAULT_STAGE_MODEL_ROUTES, getStageModelRoute } from "../settings/index.js";

const USAGE = `Usage:
  pnpm run eval -- --stage tailor_resume|draft_answers|extract_keywords [--matrix "provider:model:thinking,..."] [--prompt-file <path>] [--dry-run] [--json] [--save-to-db]

Benchmarks Nightswatch stages against starter fixtures in isolated temp directories with
zero live-application mutation.

Options:
  --stage <stage>         Required. One of: tailor_resume, draft_answers, extract_keywords
  --matrix <spec>         Comma-separated provider:model[:thinking] entries (e.g. "codex:gpt-6.2-sol:medium,agy:gemini-4-neon:high")
  --prompt-file <path>    Override the system prompt with contents of a local file
  --dry-run               Score built-in baseline fixture outputs with ZERO model calls
  --json                  Emit structured JSON scorecard to stdout
  --save-to-db            Persist benchmark run and per-case results into SQLite
  -h, --help              Show this help text
`;

export interface MatrixTarget {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export interface CliCaseDiagnostic {
  caseId: string;
  label: string;
  passed: boolean;
  overallScore: number;
  taskSuccess: number;
  compliance: number;
  efficiency: number;
  violations: number;
  failedChecks: Array<{ id: string; category: string; score: number; detail: string }>;
  summaryMetrics: EvalCaseScore["summaryMetrics"];
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  durationMs: number;
  error: string | null;
}

export interface CliMatrixEntryReport {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
  promptHash: string;
  promptLabel: string;
  overallScore: number;
  grade: EvalLetterGrade;
  taskSuccess: number;
  compliance: number;
  efficiency: number;
  passedCount: number;
  totalCases: number;
  violationsCount: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  durationMs: number;
  cases: CliCaseDiagnostic[];
}

export interface CliEvalReport {
  stage: EvalStage;
  dryRun: boolean;
  promptHash: string;
  promptLabel: string;
  results: CliMatrixEntryReport[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function parseMatrixTargets(raw: string): MatrixTarget[] {
  const specs = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (specs.length === 0) {
    throw new Error("--matrix must include at least one provider:model[:thinking] entry.");
  }
  return specs.map((spec) => {
    const parts = spec.split(":").map((part) => part.trim());
    if (parts.length < 2 || parts.length > 3 || !parts[0] || !parts[1]) {
      throw new Error(
        `Invalid --matrix entry "${spec}". Expected format: provider:model[:thinking]`,
      );
    }
    const provider = CliProviderSchema.parse(parts[0]);
    const model = parts[1];
    const thinkingLevel = parts[2] ? ThinkingLevelSchema.parse(parts[2]) : "medium";
    return { provider, model, thinkingLevel };
  });
}

function scoreFixtureBaseline(fixture: EvalCaseFixture): {
  score: EvalCaseScore;
  output: EvalArtifactOutput;
} {
  if (fixture.stage === "tailor_resume") {
    const baseline = fixture.baselineOutput;
    if (!baseline) {
      throw new Error(`Starter fixture ${fixture.id} is missing baselineOutput for --dry-run.`);
    }
    const score = scoreTailoredResume({
      baseResume: fixture.baseResume,
      tailoredResume: baseline.tailoredResume,
      metrics: baseline.metrics,
      validationAttempts: baseline.validationAttempts,
      targetKeywords: fixture.keywords,
      verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
      evidenceFacts: fixture.evidenceBank.cards.flatMap((card) => card.facts),
    });
    return { score, output: baseline };
  }

  if (fixture.stage === "draft_answers") {
    const baseline = fixture.baselineOutput;
    if (!baseline) {
      throw new Error(`Starter fixture ${fixture.id} is missing baselineOutput for --dry-run.`);
    }
    const score = scoreDraftedAnswers({
      fields: baseline.fields,
      draftedKeys: baseline.draftedKeys,
      retries: 0,
      expectedTraps: fixture.expectedTraps,
    });
    return { score, output: baseline };
  }

  const baseline = fixture.baselineOutput;
  if (!baseline) {
    throw new Error(`Starter fixture ${fixture.id} is missing baselineOutput for --dry-run.`);
  }
  const score = scoreExtractedKeywords({
    description: fixture.description,
    spans: baseline.spans,
    rawKeywords: baseline.rawKeywords,
    retries: 0,
  });
  return {
    score,
    output: {
      stage: "extract_keywords",
      spans: baseline.spans,
      rawCount: baseline.rawKeywords.length,
    },
  };
}

function saveCliRunToDb(
  db: AppDatabase,
  input: {
    stage: EvalStage;
    target: MatrixTarget;
    promptText: string;
    promptHash: string;
    promptLabel: string;
    entry: CliMatrixEntryReport;
    outputsByCaseId: Map<string, { score: EvalCaseScore; output: EvalArtifactOutput }>;
  },
): void {
  let dataset = db
    .select()
    .from(evalDatasets)
    .where(eq(evalDatasets.stage, input.stage))
    .orderBy(asc(evalDatasets.code))
    .limit(1)
    .get();
  if (!dataset) {
    const created = createEvalDataset(db, { stage: input.stage, source: "starter" });
    dataset = db.select().from(evalDatasets).where(eq(evalDatasets.id, created.id)).get();
  }
  if (!dataset) return;

  const dsCases = db
    .select()
    .from(evalDatasetCases)
    .where(eq(evalDatasetCases.datasetId, dataset.id))
    .orderBy(asc(evalDatasetCases.position))
    .all();

  const runId = makeEvalId("evr");
  const runCode = nextRunCode(db);
  const now = new Date().toISOString();

  db.transaction((tx) => {
    tx.insert(evalRuns)
      .values({
        id: runId,
        runCode,
        datasetId: dataset.id,
        datasetVersion: dataset.version,
        stage: input.stage,
        status: "succeeded",
        provider: input.target.provider,
        model: input.target.model,
        thinkingLevel: input.target.thinkingLevel,
        promptHash: input.promptHash,
        promptLabel: input.promptLabel,
        promptText: input.promptText,
        overallScore: input.entry.overallScore,
        grade: input.entry.grade,
        taskSuccess: input.entry.taskSuccess,
        compliance: input.entry.compliance,
        efficiency: input.entry.efficiency,
        passedCount: input.entry.passedCount,
        totalCases: input.entry.totalCases,
        violationsCount: input.entry.violationsCount,
        regressionsCount: 0,
        durationMs: input.entry.durationMs,
        inputTokens: input.entry.inputTokens,
        cachedInputTokens: input.entry.cachedInputTokens,
        outputTokens: input.entry.outputTokens,
        costUsd: input.entry.costUsd,
        startedAt: now,
        finishedAt: now,
        error: null,
      })
      .run();

    input.entry.cases.forEach((caseDiag, idx) => {
      const dsCase = dsCases.find((row) => row.label === caseDiag.label) ?? dsCases[idx];
      if (!dsCase) return;
      const saved = input.outputsByCaseId.get(caseDiag.caseId);
      tx.insert(evalRunCases)
        .values({
          id: makeEvalId("evrc"),
          runId,
          caseId: dsCase.id,
          caseLabel: dsCase.label,
          status: caseDiag.error ? "failed" : "succeeded",
          passed: caseDiag.passed,
          regressed: false,
          scoreJson: saved ? JSON.stringify(saved.score) : null,
          outputJson: saved ? JSON.stringify(saved.output) : null,
          inputTokens: caseDiag.inputTokens,
          cachedInputTokens: caseDiag.cachedInputTokens,
          outputTokens: caseDiag.outputTokens,
          costUsd: caseDiag.costUsd,
          durationMs: caseDiag.durationMs,
          error: caseDiag.error,
        })
        .run();
    });
  });
}

function formatParetoTable(report: CliEvalReport): string {
  const header = [
    "Model",
    "Score",
    "Grade",
    "Pass",
    "Compliance",
    "Efficiency",
    "Tokens",
    "Cost",
    "Latency",
  ];
  const rows = report.results.map((entry) => [
    `${entry.provider}:${entry.model} (${entry.thinkingLevel})`,
    entry.overallScore.toFixed(1),
    entry.grade,
    `${entry.passedCount}/${entry.totalCases}`,
    entry.compliance.toFixed(1),
    entry.efficiency.toFixed(1),
    String(entry.inputTokens + entry.outputTokens),
    entry.costUsd !== null ? `$${entry.costUsd.toFixed(4)}` : "-",
    `${entry.durationMs}ms`,
  ]);

  const widths = header.map((col, idx) =>
    Math.max(col.length, ...rows.map((row) => (row[idx] ?? "").length)),
  );
  const pad = (cells: string[]) =>
    cells.map((cell, idx) => cell.padEnd(widths[idx] ?? cell.length)).join(" | ");
  const divider = widths.map((w) => "-".repeat(w)).join("-+-");

  const lines: string[] = [
    `Nightswatch Eval [${report.stage}]${report.dryRun ? " (DRY RUN)" : ""} · prompt=${report.promptLabel} (${report.promptHash})`,
    "",
    pad(header),
    divider,
    ...rows.map(pad),
  ];

  const failures: string[] = [];
  for (const entry of report.results) {
    for (const c of entry.cases) {
      if (!c.passed || c.failedChecks.length > 0 || c.error) {
        failures.push(
          `  [${entry.provider}:${entry.model}] ${c.label} (score=${c.overallScore.toFixed(1)}, passed=${c.passed})`,
        );
        if (c.error) {
          failures.push(`    error: ${c.error}`);
        }
        for (const check of c.failedChecks) {
          failures.push(`    - ${check.category}/${check.id} (${check.score}): ${check.detail}`);
        }
      }
    }
  }

  if (failures.length > 0) {
    lines.push("", "Failure Diagnostics:", ...failures);
  } else {
    lines.push("", "All benchmark cases passed with 0 compliance violations.");
  }

  return `${lines.join("\n")}\n`;
}

export async function runEvalCli(argv: readonly string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
  report?: CliEvalReport;
}> {
  const normalizedArgs = argv[0] === "--" ? argv.slice(1) : [...argv];
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: normalizedArgs,
      options: {
        stage: { type: "string" },
        matrix: { type: "string" },
        "prompt-file": { type: "string" },
        "dry-run": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        "save-to-db": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, stdout: "", stderr: `${message}\n\n${USAGE}` };
  }

  if (parsed.values.help) {
    return { exitCode: 0, stdout: USAGE, stderr: "" };
  }

  const stageResult = EvalStageSchema.safeParse(parsed.values.stage);
  if (!stageResult.success) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Missing or invalid --stage. Expected one of: tailor_resume, draft_answers, extract_keywords.\n\n${USAGE}`,
    };
  }
  const stage = stageResult.data;
  const dryRun = Boolean(parsed.values["dry-run"]);
  const asJson = Boolean(parsed.values.json);
  const saveToDb = Boolean(parsed.values["save-to-db"]);

  let promptText = defaultPromptForStage(stage);
  let promptLabel = "Default";
  const promptFile = parsed.values["prompt-file"];
  if (typeof promptFile === "string" && promptFile.trim().length > 0) {
    const resolved = path.resolve(promptFile);
    if (!fs.existsSync(resolved)) {
      return { exitCode: 1, stdout: "", stderr: `Prompt file not found: ${resolved}\n` };
    }
    promptText = fs.readFileSync(resolved, "utf8");
    promptLabel = path.basename(resolved);
  }
  const promptHash = hashPrompt(promptText);

  const needsDb = saveToDb || !dryRun;
  const config = loadConfig();
  const dbHandle = needsDb
    ? openDatabase(config.dbPath, { seedStarterBoards: false, compact: false })
    : null;

  try {
    let targets: MatrixTarget[];
    if (typeof parsed.values.matrix === "string" && parsed.values.matrix.trim().length > 0) {
      targets = parseMatrixTargets(parsed.values.matrix);
    } else if (dbHandle) {
      const route = getStageModelRoute(dbHandle.db, stage);
      targets = [
        { provider: route.provider, model: route.model, thinkingLevel: route.thinkingLevel },
      ];
    } else {
      const route = DEFAULT_STAGE_MODEL_ROUTES[stage];
      targets = [
        { provider: route.provider, model: route.model, thinkingLevel: route.thinkingLevel },
      ];
    }

    const fixtures = getStarterFixturesForStage(stage);
    const results: CliMatrixEntryReport[] = [];

    for (const target of targets) {
      const caseDiags: CliCaseDiagnostic[] = [];
      const outputsByCaseId = new Map<
        string,
        { score: EvalCaseScore; output: EvalArtifactOutput }
      >();
      let overallSum = 0;
      let taskSuccessSum = 0;
      let complianceSum = 0;
      let efficiencySum = 0;
      let passedCount = 0;
      let violationsCount = 0;
      let inputTokens = 0;
      let cachedInputTokens = 0;
      let outputTokens = 0;
      let costSum = 0;
      let hasCost = false;
      let durationMs = 0;

      for (const fixture of fixtures) {
        if (dryRun) {
          const { score, output } = scoreFixtureBaseline(fixture);
          outputsByCaseId.set(fixture.id, { score, output });
          overallSum += score.overallScore;
          taskSuccessSum += score.taskSuccess;
          complianceSum += score.compliance;
          efficiencySum += score.efficiency;
          if (score.passed) passedCount += 1;
          violationsCount += score.violations;
          caseDiags.push({
            caseId: fixture.id,
            label: fixture.label,
            passed: score.passed,
            overallScore: score.overallScore,
            taskSuccess: score.taskSuccess,
            compliance: score.compliance,
            efficiency: score.efficiency,
            violations: score.violations,
            failedChecks: score.checks
              .filter((check) => !check.passed)
              .map((check) => ({
                id: check.id,
                category: check.category,
                score: check.score,
                detail: check.detail,
              })),
            summaryMetrics: score.summaryMetrics,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            durationMs: 0,
            error: null,
          });
          hasCost = true;
          continue;
        }

        if (!dbHandle) {
          throw new Error("Database handle required for live eval execution.");
        }
        try {
          const execResult = await runSingleEvalCase(
            {
              db: dbHandle.db,
              dataDir: config.dataDir,
              recordUsageToDb: saveToDb,
            },
            {
              fixture,
              provider: target.provider,
              model: target.model,
              thinkingLevel: target.thinkingLevel,
              promptText,
            },
          );
          const { score, output } = execResult;
          outputsByCaseId.set(fixture.id, { score, output });
          overallSum += score.overallScore;
          taskSuccessSum += score.taskSuccess;
          complianceSum += score.compliance;
          efficiencySum += score.efficiency;
          if (score.passed) passedCount += 1;
          violationsCount += score.violations;
          inputTokens += execResult.inputTokens;
          cachedInputTokens += execResult.cachedInputTokens;
          outputTokens += execResult.outputTokens;
          durationMs += execResult.durationMs;
          if (execResult.costUsd !== null) {
            costSum += execResult.costUsd;
            hasCost = true;
          }
          caseDiags.push({
            caseId: fixture.id,
            label: fixture.label,
            passed: score.passed,
            overallScore: score.overallScore,
            taskSuccess: score.taskSuccess,
            compliance: score.compliance,
            efficiency: score.efficiency,
            violations: score.violations,
            failedChecks: score.checks
              .filter((check) => !check.passed)
              .map((check) => ({
                id: check.id,
                category: check.category,
                score: check.score,
                detail: check.detail,
              })),
            summaryMetrics: score.summaryMetrics,
            inputTokens: execResult.inputTokens,
            cachedInputTokens: execResult.cachedInputTokens,
            outputTokens: execResult.outputTokens,
            costUsd: execResult.costUsd,
            durationMs: execResult.durationMs,
            error: null,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          caseDiags.push({
            caseId: fixture.id,
            label: fixture.label,
            passed: false,
            overallScore: 0,
            taskSuccess: 0,
            compliance: 0,
            efficiency: 0,
            violations: 1,
            failedChecks: [],
            summaryMetrics: {},
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            costUsd: null,
            durationMs: 0,
            error: message,
          });
          violationsCount += 1;
        }
      }

      const denom = Math.max(1, fixtures.length);
      const overallScore = round1(overallSum / denom);
      const entryReport: CliMatrixEntryReport = {
        provider: target.provider,
        model: target.model,
        thinkingLevel: target.thinkingLevel,
        promptHash,
        promptLabel,
        overallScore,
        grade: scoreToLetterGrade(overallScore),
        taskSuccess: round1(taskSuccessSum / denom),
        compliance: round1(complianceSum / denom),
        efficiency: round1(efficiencySum / denom),
        passedCount,
        totalCases: fixtures.length,
        violationsCount,
        inputTokens,
        cachedInputTokens,
        outputTokens,
        costUsd: hasCost ? Number(costSum.toFixed(6)) : null,
        durationMs,
        cases: caseDiags,
      };
      results.push(entryReport);

      if (saveToDb && dbHandle) {
        saveCliRunToDb(dbHandle.db, {
          stage,
          target,
          promptText,
          promptHash,
          promptLabel,
          entry: entryReport,
          outputsByCaseId,
        });
      }
    }

    const report: CliEvalReport = {
      stage,
      dryRun,
      promptHash,
      promptLabel,
      results,
    };

    return {
      exitCode: 0,
      stdout: asJson ? `${JSON.stringify(report, null, 2)}\n` : formatParetoTable(report),
      stderr: "",
      report,
    };
  } finally {
    dbHandle?.close();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runEvalCli(process.argv.slice(2))
    .then(({ exitCode, stdout, stderr }) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      process.exitCode = exitCode;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
