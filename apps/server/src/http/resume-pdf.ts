import fs from "node:fs";
import path from "node:path";
import type { AppDatabase } from "../db/client.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";

/** The tailored resume PDF as a response, or null when the application has none on disk. */
export function tailoredResumePdfResponse(
  db: AppDatabase,
  dataDir: string,
  applicationId: string,
  options?: { cacheable?: boolean },
): Response | null {
  const file = tailoredResumePdfFile(db, dataDir, applicationId);
  if (!file) {
    return null;
  }
  return new Response(fs.readFileSync(file), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${path.basename(file)}"`,
      "Cache-Control": options?.cacheable ? "private, max-age=300" : "no-store",
    },
  });
}
