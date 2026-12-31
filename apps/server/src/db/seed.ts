import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SeedScenarioSchema } from "@nightswatch/shared";
import { isNotNull } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { type PdfTextDraw, buildTestPdf } from "../resume/test-pdf.js";
import { type AppDatabase, openDatabase } from "./client.js";
import { seedScenario } from "./fixtures/scenarios.js";
import { getBaseResumeDocument } from "./knowledge-repo.js";
import { tailoredResumes } from "./schema.js";

function writeSeededBaseResumePdf(db: AppDatabase, dataDir: string): boolean {
  const baseDoc = getBaseResumeDocument(db);
  if (!baseDoc) {
    return false;
  }

  const lines: PdfTextDraw[] = [];
  let y = 742;
  const pushLine = (text: string, fontSize = 10, x = 50, step = 14) => {
    if (y < 54) return;
    lines.push({ x, y, text: text.replace(/[^\x20-\x7E]/g, "-"), fontSize });
    y -= step;
  };

  pushLine(baseDoc.header.name, 16, 50, 18);
  pushLine([baseDoc.header.email, baseDoc.header.phone].filter(Boolean).join(" | "), 9.5, 50, 13);
  const headerLinks = [
    baseDoc.header.linkedin,
    baseDoc.header.github,
    baseDoc.header.website,
  ].filter(Boolean);
  if (headerLinks.length > 0) {
    pushLine(headerLinks.join(" | "), 9, 50, 20);
  }

  const truncateWord = (text: string, maxChars: number): string => {
    if (text.length <= maxChars) return text;
    const cut = text.lastIndexOf(" ", maxChars);
    return `${text.slice(0, cut > 40 ? cut : maxChars)}...`;
  };

  pushLine("EXPERIENCE", 11, 50, 16);
  for (const exp of baseDoc.experience) {
    for (const role of exp.roles) {
      pushLine(`${role.title} - ${exp.company} (${exp.location}) | ${role.dates}`, 10, 50, 14);
      for (const bullet of role.bullets) {
        const clean = bullet.text.replace(/\*\*/g, "");
        pushLine(`- ${truncateWord(clean, 86)}`, 9, 60, 13);
      }
      y -= 4;
    }
  }

  if (baseDoc.projects.length > 0) {
    y -= 4;
    pushLine("PROJECTS", 11, 50, 16);
    for (const proj of baseDoc.projects) {
      pushLine(`${proj.name} (${proj.stack})`, 10, 50, 14);
      for (const bullet of proj.bullets) {
        const clean = bullet.text.replace(/\*\*/g, "");
        pushLine(`- ${truncateWord(clean, 86)}`, 9, 60, 13);
      }
      y -= 4;
    }
  }

  if (baseDoc.education.length > 0) {
    y -= 4;
    pushLine("EDUCATION", 11, 50, 16);
    for (const edu of baseDoc.education) {
      pushLine(`${edu.school} - ${edu.degree} (${edu.dates})`, 9.5, 50, 14);
    }
  }

  if (baseDoc.skills.length > 0) {
    y -= 6;
    pushLine("TECHNICAL SKILLS", 11, 50, 16);
    for (const skill of baseDoc.skills) {
      pushLine(truncateWord(`${skill.category}: ${skill.items.join(", ")}`, 94), 9, 50, 13);
    }
  }

  const file = path.resolve(dataDir, "resumes", "base-resume.pdf");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buildTestPdf([lines]));
  return true;
}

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
    const baseResumePdf = writeSeededBaseResumePdf(handle.db, config.dataDir);
    process.stdout.write(
      `${JSON.stringify({ status: "ok", dbPath: config.dbPath, ...result, resumePdfs, baseResumePdf })}\n`,
    );
  } finally {
    handle.close();
  }
}
