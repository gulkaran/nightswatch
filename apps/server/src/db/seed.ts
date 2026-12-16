import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SeedScenarioSchema } from "@nightswatch/shared";
import { isNotNull } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { type AppDatabase, openDatabase } from "./client.js";
import { seedScenario } from "./fixtures/scenarios.js";
import { tailoredResumes } from "./schema.js";

/** Writes a one-page PDF wherever a seeded tailored resume points, so its PDF routes serve it. */
function writeSeededResumePdfs(db: AppDatabase, dataDir: string): number {
  const resumes = db
    .select({ applicationId: tailoredResumes.applicationId, pdfPath: tailoredResumes.pdfPath })
    .from(tailoredResumes)
    .where(isNotNull(tailoredResumes.pdfPath))
    .all();
  for (const { applicationId, pdfPath } of resumes) {
    const file = path.resolve(dataDir, pdfPath ?? "");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      buildTestPdf([
        [{ x: 72, y: 720, text: `Alex Rivera, tailored resume for ${applicationId}` }],
      ]),
    );
  }
  return resumes.length;
}

function parseScenarioArg(argv: string[]): string {
  const cleaned = argv.filter((arg) => arg !== "--");
  const candidate = cleaned[0];
  if (!candidate) {
    throw new Error(
      `Missing seed scenario argument. Expected one of: ${SeedScenarioSchema.options.join(", ")}`,
    );
  }
  return candidate;
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) {
    return false;
  }
  return path.resolve(invoked) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  const scenario = SeedScenarioSchema.parse(parseScenarioArg(process.argv.slice(2)));
  const config = loadConfig();
  const handle = openDatabase(config.dbPath, { seedStarterBoards: false });
  try {
    const result = seedScenario(handle.db, handle.sqlite, scenario);
    const resumePdfs = writeSeededResumePdfs(handle.db, config.dataDir);
    process.stdout.write(
      `${JSON.stringify({ status: "ok", dbPath: config.dbPath, ...result, resumePdfs })}\n`,
    );
  } finally {
    handle.close();
  }
}
