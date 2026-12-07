import zlib from "node:zlib";

import type { ExtractedResumeLink } from "../db/queries.js";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

const MAX_ZIP_ENTRIES = 2_000;
const MAX_EXTRACTED_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_BYTES = 20 * 1024 * 1024;

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 22 - 65_535);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== EOCD_SIGNATURE) {
      continue;
    }
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) {
      return offset;
    }
  }
  return -1;
}

function listZipEntries(buffer: Buffer): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  if (buffer.length < 22) {
    return entries;
  }

  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) {
    return entries;
  }

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (entryCount > MAX_ZIP_ENTRIES || centralDirOffset + centralDirSize > eocdOffset) {
    return entries;
  }

  let cursor = centralDirOffset;
  for (let i = 0; i < entryCount && cursor + 46 <= centralDirOffset + centralDirSize; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      break;
    }
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLength;
    if (nameEnd > buffer.length) {
      break;
    }
    const name = buffer.toString("utf8", nameStart, nameEnd);
    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLength + commentLength;
  }

  return entries;
}

function readZipEntryText(
  buffer: Buffer,
  entry: ZipEntry,
  budget: { remainingBytes: number },
): string | null {
  const localOffset = entry.localHeaderOffset;
  if (localOffset < 0 || localOffset + 30 > buffer.length) {
    return null;
  }
  if (buffer.readUInt32LE(localOffset) !== LOCAL_FILE_SIGNATURE) {
    return null;
  }

  const localNameLength = buffer.readUInt16LE(localOffset + 26);
  const localExtraLength = buffer.readUInt16LE(localOffset + 28);
  const dataStart = localOffset + 30 + localNameLength + localExtraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart < 0 || dataEnd > buffer.length) {
    return null;
  }

  const maxOutput = Math.min(MAX_EXTRACTED_ENTRY_BYTES, budget.remainingBytes);
  if (maxOutput <= 0) {
    return null;
  }

  const compressed = buffer.subarray(dataStart, dataEnd);
  let inflated: Buffer;
  if (entry.compressionMethod === 0) {
    if (compressed.length > maxOutput) {
      return null;
    }
    inflated = compressed;
  } else if (entry.compressionMethod === 8) {
    inflated = zlib.inflateRawSync(compressed, { maxOutputLength: maxOutput });
  } else {
    return null;
  }

  budget.remainingBytes -= inflated.length;
  return inflated.toString("utf8");
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        if (entity.startsWith("#x") || entity.startsWith("#X")) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : match;
        }
        if (entity.startsWith("#")) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : match;
        }
        return match;
      }
    }
  });
}

function parseXmlAttributes(tagBody: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of tagBody.matchAll(attrPattern)) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? "";
    if (key) {
      attrs[key] = decodeXmlEntities(value);
    }
  }
  return attrs;
}

function parseHyperlinkRels(relsXml: string | null): Map<string, string> {
  const rels = new Map<string, string>();
  if (!relsXml) {
    return rels;
  }
  const relTagPattern = /<Relationship\b([^>]*)\/?>/gi;
  for (const match of relsXml.matchAll(relTagPattern)) {
    const attrs = parseXmlAttributes(match[1] ?? "");
    const id = attrs.Id?.trim();
    const target = attrs.Target?.trim();
    if (!id || !target) {
      continue;
    }
    if (/^https?:\/\//i.test(target)) {
      rels.set(id, target);
    }
  }
  return rels;
}

function extractInlineUrls(text: string): ExtractedResumeLink[] {
  const seen = new Set<string>();
  const links: ExtractedResumeLink[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"')\]}]+/gi)) {
    const raw = match[0]?.replace(/[.,;]+$/, "");
    if (!raw || seen.has(raw)) {
      continue;
    }
    seen.add(raw);
    links.push({ label: raw, url: raw });
  }
  return links;
}

function extractPartTextAndLinks(
  xml: string,
  rels: Map<string, string>,
): { text: string; links: ExtractedResumeLink[] } {
  // Remove tracked-change deletions so deleted text is not indexed as current content.
  const cleanedXml = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/gi, "");

  const paragraphs: string[] = [];
  const links: ExtractedResumeLink[] = [];
  const seenUrls = new Set<string>();

  const pushLink = (label: string, url: string) => {
    const cleanUrl = url.trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) {
      return;
    }
    seenUrls.add(cleanUrl);
    const cleanLabel = label.replace(/\s+/g, " ").trim();
    links.push({ label: cleanLabel || cleanUrl, url: cleanUrl });
  };

  let inParagraph = false;
  let currentParagraph = "";
  let inTextNode = false;
  let inInstrText = false;
  let activeHyperlinkUrl: string | null = null;
  let activeHyperlinkLabel = "";

  const tokenPattern = /(<[^>]+>)|([^<]+)/g;
  for (const match of cleanedXml.matchAll(tokenPattern)) {
    const tag = match[1];
    const textNode = match[2];

    if (textNode !== undefined) {
      if (inTextNode) {
        const decoded = decodeXmlEntities(textNode);
        currentParagraph += decoded;
        if (activeHyperlinkUrl !== null) {
          activeHyperlinkLabel += decoded;
        }
      } else if (inInstrText) {
        const decoded = decodeXmlEntities(textNode);
        for (const urlMatch of decoded.matchAll(/HYPERLINK\s+"(https?:\/\/[^"]+)"/gi)) {
          if (urlMatch[1]) {
            pushLink(urlMatch[1], urlMatch[1]);
          }
        }
      }
      continue;
    }

    if (!tag) {
      continue;
    }

    const isSelfClosing = tag.endsWith("/>");
    const isClosing = tag.startsWith("</");
    const nameMatch = tag.match(/^<\/?\s*([a-zA-Z0-9_:-]+)/);
    const tagName = nameMatch?.[1]?.toLowerCase() ?? "";

    if (tagName === "w:p") {
      if (isSelfClosing) {
        continue;
      }
      if (!isClosing) {
        inParagraph = true;
        currentParagraph = "";
      } else if (inParagraph) {
        const trimmed = currentParagraph.replace(/[ \t]+\n/g, "\n").trim();
        if (trimmed.length > 0) {
          paragraphs.push(trimmed);
        }
        inParagraph = false;
        currentParagraph = "";
      }
      continue;
    }

    if (tagName === "w:t") {
      if (!isSelfClosing) {
        inTextNode = !isClosing;
      }
      continue;
    }

    if (tagName === "w:instrtext") {
      if (!isSelfClosing) {
        inInstrText = !isClosing;
      }
      continue;
    }

    if (tagName === "w:tab") {
      if (inParagraph) {
        currentParagraph += "\t";
      }
      continue;
    }

    if (tagName === "w:br" || tagName === "w:cr") {
      if (inParagraph) {
        currentParagraph += "\n";
      }
      continue;
    }

    if (tagName === "w:nobreakhyphen") {
      if (inParagraph) {
        currentParagraph += "-";
        if (activeHyperlinkUrl !== null) {
          activeHyperlinkLabel += "-";
        }
      }
      continue;
    }

    if (tagName === "w:hyperlink") {
      if (isSelfClosing) {
        continue;
      }
      if (!isClosing) {
        const attrs = parseXmlAttributes(tag);
        const relId = attrs["r:id"] ?? attrs.id;
        const resolved = relId ? rels.get(relId) : undefined;
        activeHyperlinkUrl = resolved ?? null;
        activeHyperlinkLabel = "";
      } else if (activeHyperlinkUrl !== null) {
        pushLink(activeHyperlinkLabel, activeHyperlinkUrl);
        activeHyperlinkUrl = null;
        activeHyperlinkLabel = "";
      }
    }
  }

  return { text: paragraphs.join("\n").trim(), links };
}

function getOrderedWordParts(entries: Map<string, ZipEntry>): string[] {
  const headers: string[] = [];
  const footers: string[] = [];
  const extras: string[] = [];
  let hasDocument = false;

  for (const name of entries.keys()) {
    if (name === "word/document.xml") {
      hasDocument = true;
    } else if (/^word\/header\d+\.xml$/i.test(name)) {
      headers.push(name);
    } else if (/^word\/footer\d+\.xml$/i.test(name)) {
      footers.push(name);
    } else if (name === "word/footnotes.xml" || name === "word/endnotes.xml") {
      extras.push(name);
    }
  }

  headers.sort();
  extras.sort();
  footers.sort();

  const ordered: string[] = [...headers];
  if (hasDocument) {
    ordered.push("word/document.xml");
  }
  ordered.push(...extras, ...footers);
  return ordered;
}

export function extractDocxTextAndLinks(buffer: Buffer): {
  text: string;
  links: ExtractedResumeLink[];
} {
  const entries = listZipEntries(buffer);
  const parts = getOrderedWordParts(entries);
  if (parts.length === 0) {
    return { text: "", links: [] };
  }

  const budget = { remainingBytes: MAX_TOTAL_EXTRACTED_BYTES };
  const textParts: string[] = [];
  const links: ExtractedResumeLink[] = [];
  const seenUrls = new Set<string>();

  for (const partPath of parts) {
    const partEntry = entries.get(partPath);
    if (!partEntry) {
      continue;
    }
    const xml = readZipEntryText(buffer, partEntry, budget);
    if (!xml) {
      continue;
    }

    const baseName = partPath.slice("word/".length);
    const relsEntry = entries.get(`word/_rels/${baseName}.rels`);
    const relsXml = relsEntry ? readZipEntryText(buffer, relsEntry, budget) : null;
    const rels = parseHyperlinkRels(relsXml);

    const extracted = extractPartTextAndLinks(xml, rels);
    if (extracted.text.length > 0) {
      textParts.push(extracted.text);
    }
    for (const link of extracted.links) {
      if (!seenUrls.has(link.url)) {
        seenUrls.add(link.url);
        links.push(link);
      }
    }
  }

  const text = textParts.join("\n\n").trim();
  for (const inlineLink of extractInlineUrls(text)) {
    if (!seenUrls.has(inlineLink.url)) {
      seenUrls.add(inlineLink.url);
      links.push(inlineLink);
    }
  }

  return { text, links };
}
