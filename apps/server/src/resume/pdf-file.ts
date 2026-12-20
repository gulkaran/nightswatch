import fs from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { resumeFileName } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { tailoredResumes } from "../db/schema.js";

/** Where an application's tailored resume PDF is written, named as the extension uploads it. */
export function tailoredResumePdfPath(
  dataDir: string,
  applicationId: string,
  fullName: string | null | undefined,
): string {
  return path.join(dataDir, "resumes", applicationId, resumeFileName(fullName));
}

/** Deletes the PDF a row pointed at before it was moved to `current`, so a rename leaves no stale file. */
export async function removeReplacedResumePdf(
  dataDir: string,
  previous: string | null,
  current: string,
): Promise<void> {
  if (!previous) {
    return;
  }
  const resolved = path.resolve(dataDir, previous);
  if (resolved !== current) {
    await rm(resolved, { force: true });
  }
}

/** Where an application's tailored resume PDF sits on disk, or null when it has none there. */
export function tailoredResumePdfFile(
  db: AppDatabase,
  dataDir: string,
  applicationId: string,
): string | null {
  const stored = db
    .select({ pdfPath: tailoredResumes.pdfPath })
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get()?.pdfPath;
  if (!stored) {
    return null;
  }
  const resolved = path.resolve(dataDir, stored);
  return fs.existsSync(resolved) ? resolved : null;
}
