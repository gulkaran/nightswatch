import fs from "node:fs";
import type { AppDatabase } from "../db/client.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";

/** The tailored resume PDF as a response, or null when the application has none on disk. */
export function tailoredResumePdfResponse(
  db: AppDatabase,
  dataDir: string,
  applicationId: string,
): Response | null {
  const file = tailoredResumePdfFile(db, dataDir, applicationId);
  if (!file) {
    return null;
  }
  const safeFilename = applicationId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return new Response(fs.readFileSync(file), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="resume-${safeFilename}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
