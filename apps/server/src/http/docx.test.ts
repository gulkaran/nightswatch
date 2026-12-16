import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { describe, expect, it } from "vitest";

import { extractDocxTextAndLinks } from "./docx.js";
import { processUploadedDocument } from "./uploads.js";

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildTestZip(
  files: ReadonlyArray<{
    name: string;
    content: string;
    compress?: boolean;
    useDataDescriptor?: boolean;
  }>,
): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, "utf8");
    const rawBytes = Buffer.from(file.content, "utf8");
    const compress = file.compress ?? true;
    const dataBytes = compress ? zlib.deflateRawSync(rawBytes) : rawBytes;
    const method = compress ? 8 : 0;
    const checksum = crc32(rawBytes);
    const useDescriptor = file.useDataDescriptor ?? false;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(useDescriptor ? 0x0008 : 0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(useDescriptor ? 0 : checksum, 14);
    localHeader.writeUInt32LE(useDescriptor ? 0 : dataBytes.length, 18);
    localHeader.writeUInt32LE(useDescriptor ? 0 : rawBytes.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBytes, dataBytes);
    let localLength = localHeader.length + nameBytes.length + dataBytes.length;

    if (useDescriptor) {
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(checksum, 4);
      descriptor.writeUInt32LE(dataBytes.length, 8);
      descriptor.writeUInt32LE(rawBytes.length, 12);
      localChunks.push(descriptor);
      localLength += descriptor.length;
    }

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(useDescriptor ? 0x0008 : 0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBytes.length, 20);
    centralHeader.writeUInt32LE(rawBytes.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBytes);
    offset += localLength;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

describe("extractDocxTextAndLinks", () => {
  it("extracts text, entities, headers, footers, and hyperlinks while skipping tracked deletions", () => {
    const docxBuffer = buildTestZip([
      {
        name: "word/header1.xml",
        useDataDescriptor: true,
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <w:p>
              <w:r><w:t>Jordan Lee</w:t></w:r>
              <w:r><w:tab/></w:r>
              <w:hyperlink r:id="rId1"><w:r><w:t>GitHub Profile</w:t></w:r></w:hyperlink>
            </w:p>
          </w:hdr>`,
      },
      {
        name: "word/_rels/header1.xml.rels",
        compress: false,
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Target="https://github.com/jordanlee" Id="rId1" TargetMode="External"/>
          </Relationships>`,
      },
      {
        name: "word/document.xml",
        useDataDescriptor: true,
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <w:body>
              <w:p>
                <w:r><w:t>Monorepo Migration &amp; Build Cache</w:t></w:r>
              </w:p>
              <w:p>
                <w:r><w:t xml:space="preserve">Consolidated 14 repos into pnpm + Turborepo</w:t><w:br/><w:t>Cut CI p95 from 28m to 6m &#x2014; zero downtime.</w:t></w:r>
                <w:del><w:r><w:delText>Deleted draft sentence</w:delText></w:r></w:del>
              </w:p>
              <w:p>
                <w:r><w:t>See </w:t></w:r>
                <w:hyperlink r:id="rId2"><w:r><w:t>Architecture RFC</w:t></w:r></w:hyperlink>
                <w:r><w:t> and https://jordanlee.dev/monorepo.</w:t></w:r>
              </w:p>
            </w:body>
          </w:document>`,
      },
      {
        name: "word/_rels/document.xml.rels",
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId2" Target="https://example.com/rfc?a=1&amp;b=2" TargetMode="External"/>
          </Relationships>`,
      },
      {
        name: "word/footer1.xml",
        useDataDescriptor: true,
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <w:p>
              <w:r><w:t>Confidential Portfolio — </w:t></w:r>
              <w:hyperlink r:id="rId3"><w:r><w:t>Personal Site</w:t></w:r></w:hyperlink>
            </w:p>
          </w:ftr>`,
      },
      {
        name: "word/_rels/footer1.xml.rels",
        compress: false,
        content: `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId3" Target="https://jordanlee.dev/resume" TargetMode="External"/>
          </Relationships>`,
      },
    ]);

    const extracted = extractDocxTextAndLinks(docxBuffer);
    expect(extracted.text).toContain("Jordan Lee\tGitHub Profile");
    expect(extracted.text).toContain("Monorepo Migration & Build Cache");
    expect(extracted.text).toContain(
      "Consolidated 14 repos into pnpm + Turborepo\nCut CI p95 from 28m to 6m — zero downtime.",
    );
    expect(extracted.text).toContain("Confidential Portfolio — Personal Site");
    expect(extracted.text).not.toContain("Deleted draft sentence");
    expect(extracted.links).toEqual([
      { label: "GitHub Profile", url: "https://github.com/jordanlee" },
      { label: "Architecture RFC", url: "https://example.com/rfc?a=1&b=2" },
      { label: "Personal Site", url: "https://jordanlee.dev/resume" },
      { label: "https://jordanlee.dev/monorepo", url: "https://jordanlee.dev/monorepo" },
    ]);
  });

  it("returns empty output for non-zip or malformed buffers", () => {
    expect(extractDocxTextAndLinks(Buffer.from("not a zip archive", "utf8"))).toEqual({
      text: "",
      links: [],
    });
  });

  it("extracts full text when processUploadedDocument receives a .docx upload", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-docx-"));
    try {
      const docxBuffer = buildTestZip([
        {
          name: "word/document.xml",
          content: `<?xml version="1.0" encoding="UTF-8"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body>
                <w:p><w:r><w:t>Led monorepo migration across 12 services and reduced deploy lead time by 65%.</w:t></w:r></w:p>
              </w:body>
            </w:document>`,
        },
      ]);

      const file = new File([new Uint8Array(docxBuffer)], "Recent work _ monorepo migration.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });

      const result = await processUploadedDocument({
        file,
        dataDir: tempDir,
        subdir: "supporting-docs",
      });

      expect(result.title).toBe("Recent work _ monorepo migration.docx");
      expect(result.content).toBe(
        "Led monorepo migration across 12 services and reduced deploy lead time by 65%.",
      );
      expect(result.storedPath).toMatch(/^uploads\/supporting-docs\/.*monorepo migration\.docx$/);

      const corruptFile = new File([Buffer.from("corrupt")], "broken.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
      const fallback = await processUploadedDocument({
        file: corruptFile,
        dataDir: tempDir,
        subdir: "supporting-docs",
      });
      expect(fallback.content).toBe("[Uploaded DOCX: broken.docx]");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
