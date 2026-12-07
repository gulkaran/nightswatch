import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { ExtractedResumeLink } from "../db/queries.js";
import { extractDocxTextAndLinks } from "./docx.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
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
  links: ExtractedResumeLink[];
  storedPath: string | null;
}

function extractTextLinks(text: string): ExtractedResumeLink[] {
  const seen = new Set<string>();
  const links: ExtractedResumeLink[] = [];
  const matches = text.matchAll(/https?:\/\/[^\s<>"')\]}]+/gi);
  for (const match of matches) {
    const raw = match[0]?.replace(/[.,;]+$/, "");
    if (!raw || seen.has(raw)) {
      continue;
    }
    seen.add(raw);
    links.push({ label: raw, url: raw });
  }
  return links;
}

function findAnchorLabelForRect(
  items: readonly unknown[],
  rect: readonly number[] | undefined,
): string {
  if (!rect || rect.length < 4) {
    return "";
  }
  const [x1, y1, x2, y2] = rect;
  const minX = Math.min(x1 ?? 0, x2 ?? 0) - 2;
  const maxX = Math.max(x1 ?? 0, x2 ?? 0) + 2;
  const minY = Math.min(y1 ?? 0, y2 ?? 0) - 2;
  const maxY = Math.max(y1 ?? 0, y2 ?? 0) + 2;

  const parts: string[] = [];
  for (const rawItem of items) {
    if (
      typeof rawItem !== "object" ||
      rawItem === null ||
      !("str" in rawItem) ||
      !("transform" in rawItem)
    ) {
      continue;
    }
    const item = rawItem as { str: unknown; transform: unknown; width?: unknown; height?: unknown };
    if (typeof item.str !== "string" || !Array.isArray(item.transform)) {
      continue;
    }
    const x = Number(item.transform[4] ?? 0);
    const y = Number(item.transform[5] ?? 0);
    const width = typeof item.width === "number" ? Math.abs(item.width) : 0;
    const height = typeof item.height === "number" && item.height > 0 ? Math.abs(item.height) : 10;
    const overlapsX = x + width >= minX && x <= maxX;
    const overlapsY = y + height >= minY && y <= maxY;
    if (overlapsX && overlapsY && item.str.trim().length > 0) {
      parts.push(item.str.trim());
    }
  }
  return parts.join(" ").trim();
}

async function extractPdfTextAndLinks(
  bytes: Uint8Array,
): Promise<{ text: string; links: ExtractedResumeLink[] }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    const links: ExtractedResumeLink[] = [];
    const seenUrls = new Set<string>();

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

      try {
        const annotations = await page.getAnnotations();
        for (const annotation of annotations) {
          if (
            annotation &&
            typeof annotation === "object" &&
            annotation.subtype === "Link" &&
            typeof annotation.url === "string" &&
            annotation.url.trim().length > 0
          ) {
            const url = annotation.url.trim();
            if (seenUrls.has(url)) {
              continue;
            }
            seenUrls.add(url);
            const label = findAnchorLabelForRect(
              textContent.items,
              Array.isArray(annotation.rect) ? (annotation.rect as number[]) : undefined,
            );
            links.push({ label: label || url, url });
          }
        }
      } catch {
        // Ignore annotation extraction errors on malformed PDFs.
      }
    }

    const text = pages.join("\n\n").trim();
    for (const inlineLink of extractTextLinks(text)) {
      if (!seenUrls.has(inlineLink.url)) {
        seenUrls.add(inlineLink.url);
        links.push(inlineLink);
      }
    }
    return { text, links };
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
  let links: ExtractedResumeLink[] = [];
  if (ext === ".pdf") {
    try {
      const extracted = await extractPdfTextAndLinks(new Uint8Array(rawBuffer));
      content = extracted.text;
      links = extracted.links;
    } catch {
      content = "";
      links = [];
    }
    if (content.length === 0) {
      content = `[Uploaded PDF: ${safeName}]`;
    }
  } else if (ext === ".docx" || file.type === DOCX_MIME_TYPE) {
    try {
      const extracted = extractDocxTextAndLinks(rawBuffer);
      content = extracted.text.replaceAll("\0", "").trim();
      links = extracted.links;
    } catch {
      content = "";
      links = [];
    }
    if (content.length === 0) {
      content = `[Uploaded DOCX: ${safeName}]`;
    }
  } else if (TEXT_EXTENSIONS.has(ext) || file.type.startsWith("text/")) {
    content = rawBuffer.toString("utf8").replaceAll("\0", "").trim();
    links = extractTextLinks(content);
  } else {
    content = `[Uploaded file: ${safeName}]`;
  }

  if (content.length === 0) {
    content = `[Uploaded file: ${safeName}]`;
  }

  return {
    title: safeName,
    content,
    links,
    storedPath: path.relative(dataDir, storedPath),
  };
}
