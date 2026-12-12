import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { tailoredResumes } from "../db/schema.js";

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
  const resolved = path.isAbsolute(stored) ? stored : path.resolve(dataDir, stored);
  return fs.existsSync(resolved) ? resolved : null;
}
