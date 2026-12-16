import { describe, expect, it } from "vitest";
import { formatFileSize, inferAttachmentFileKind } from "./attachment";
import {
  formatSizeLimit,
  formatUploadSuccessMessage,
  validateUploadFiles,
} from "./magnetic-dropzone";

function makeFile(name: string, sizeBytes: number, type = "text/plain"): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: sizeBytes });
  return file;
}

describe("attachment helpers", () => {
  it("infers file kinds from common extensions", () => {
    expect(inferAttachmentFileKind("resume.pdf")).toBe("pdf");
    expect(inferAttachmentFileKind("contract-v3.docx")).toBe("word");
    expect(inferAttachmentFileKind("Brief.rtf")).toBe("word");
    expect(inferAttachmentFileKind("q3-forecast.xlsx")).toBe("sheet");
    expect(inferAttachmentFileKind("Budget.csv")).toBe("sheet");
    expect(inferAttachmentFileKind("series-a-deck.pptx")).toBe("slides");
    expect(inferAttachmentFileKind("resume.tex")).toBe("tex");
    expect(inferAttachmentFileKind("notes.md")).toBe("markdown");
    expect(inferAttachmentFileKind("data.json")).toBe("json");
    expect(inferAttachmentFileKind("notes.txt")).toBe("text");
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(70)).toBe("70 B");
    expect(formatFileSize(248 * 1024)).toBe("248 KB");
    expect(formatFileSize(1.8 * 1024 * 1024)).toBe("1.8 MB");
  });
});

describe("magnetic dropzone validation helpers", () => {
  it("formats size limits", () => {
    expect(formatSizeLimit(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatSizeLimit(512 * 1024)).toBe("512 KB");
  });

  it("formats single and multi-file success messages", () => {
    expect(formatUploadSuccessMessage([])).toBeNull();
    expect(formatUploadSuccessMessage(["resume.pdf"])).toBe("resume.pdf successfully uploaded");
    expect(formatUploadSuccessMessage(["a.pdf", "b.md"])).toBe(
      "a.pdf and b.md successfully uploaded",
    );
    expect(formatUploadSuccessMessage(["a.pdf", "b.md", "c.txt"])).toBe(
      "3 files successfully uploaded",
    );
  });

  it("validates file size, emptiness, extension, and single-file limit", () => {
    const validPdf = makeFile("resume.pdf", 250 * 1024, "application/pdf");
    const secondPdf = makeFile("cover-letter.pdf", 120 * 1024, "application/pdf");
    const tooLarge = makeFile("huge.pdf", 12 * 1024 * 1024, "application/pdf");
    const emptyFile = makeFile("empty.txt", 0);
    const badExt = makeFile("archive.zip", 1024, "application/zip");

    const single = validateUploadFiles([validPdf, secondPdf], {
      acceptedExtensions: [".pdf", ".docx"],
      multiple: false,
    });
    expect(single.valid.map((f) => f.name)).toEqual(["resume.pdf"]);
    expect(single.rejected).toEqual([]);
    expect(single.errorMessage).toBeNull();

    const oversized = validateUploadFiles([tooLarge], {
      acceptedExtensions: [".pdf"],
      multiple: false,
    });
    expect(oversized.valid).toHaveLength(0);
    expect(oversized.errorMessage).toBe("huge.pdf is larger than 10 MB.");

    const mixed = validateUploadFiles([validPdf, tooLarge, emptyFile, badExt], {
      acceptedExtensions: [".pdf", ".txt"],
      multiple: true,
    });
    expect(mixed.valid.map((f) => f.name)).toEqual(["resume.pdf"]);
    expect(
      mixed.rejected.map((entry) => ({ name: entry.file.name, reason: entry.reason })),
    ).toEqual([
      { name: "huge.pdf", reason: "huge.pdf is larger than 10 MB." },
      { name: "empty.txt", reason: "empty.txt is empty." },
      { name: "archive.zip", reason: "archive.zip is not a supported file type." },
    ]);
    expect(mixed.errorMessage).toBe("huge.pdf is larger than 10 MB. (+2 more skipped)");
  });
});
