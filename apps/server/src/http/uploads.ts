import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([".tex", ".txt", ".md", ".markdown", ".json", ".csv"]);

export class UploadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadValidationError";
  }
}

export interface ExtractedUpload {
  title: string;
  content: string;
  storedPath: string | null;
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let pageIndex = 1; pageIndex <= doc.numPages; pageIndex += 1) {
      const page = await doc.getPage(pageIndex);
      const textContent = await page.getTextContent();
      const pageText = textContent.items
        .map((item) => {
          if ("str" in item && typeof item.str === "string") {
            return `${item.str}${item.hasEOL ? "\n" : " "}`;
          }
          return "";
        })
        .join("")
        .trim();
      if (pageText.length > 0) {
        pages.push(pageText);
      }
    }
    return pages.join("\n\n").trim();
  } finally {
    await loadingTask.destroy();
  }
}

function sanitizeFilename(filename: string): string {
  const base = path
    .basename(filename)
    .replace(/[^a-zA-Z0-9._ -]/g, "_")
    .trim();
  return base.length > 0 ? base.slice(0, 120) : "document";
}

export async function processUploadedDocument(options: {
  file: File;
  dataDir: string;
  subdir: "resumes" | "supporting-docs";
}): Promise<ExtractedUpload> {
  const { file, dataDir, subdir } = options;

  if (file.size <= 0) {
    throw new UploadValidationError("The uploaded file is empty.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError("Files must be 10 MB or smaller.");
  }

  const safeName = sanitizeFilename(file.name);
  const ext = path.extname(safeName).toLowerCase();
  const rawBuffer = Buffer.from(await file.arrayBuffer());

  const targetDir = path.join(dataDir, "uploads", subdir);
  fs.mkdirSync(targetDir, { recursive: true });
  const storedFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
  const storedPath = path.join(targetDir, storedFilename);
  fs.writeFileSync(storedPath, rawBuffer);

  let content = "";
  if (ext === ".pdf") {
    try {
      content = await extractPdfText(new Uint8Array(rawBuffer));
    } catch {
      content = "";
    }
    if (content.length === 0) {
      content = `[Uploaded PDF: ${safeName}]`;
    }
  } else if (TEXT_EXTENSIONS.has(ext) || file.type.startsWith("text/")) {
    content = rawBuffer.toString("utf8").replaceAll("\0", "").trim();
  } else {
    content = `[Uploaded file: ${safeName}]`;
  }

  if (content.length === 0) {
    content = `[Uploaded file: ${safeName}]`;
  }

  return {
    title: safeName,
    content,
    storedPath: path.relative(dataDir, storedPath),
  };
}
