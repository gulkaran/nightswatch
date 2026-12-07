export interface PdfTextDraw {
  x: number;
  y: number;
  text: string;
  fontSize?: number;
}

/**
 * Generates a valid, self-contained PDF 1.4 buffer (US Letter 612x792pt) with
 * Helvetica text positioned at exact PDF coordinates (origin bottom-left).
 */
export function buildTestPdf(pages: PdfTextDraw[][]): Buffer {
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // Reserve IDs: 1 = Catalog, 2 = Pages, 3 = Font
  addObj("");
  addObj("");
  addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  const pageIds: number[] = [];
  for (const draws of pages) {
    const streamLines = draws.map((draw) => {
      const size = draw.fontSize ?? 11;
      const escaped = draw.text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
      return `BT /F1 ${size} Tf 1 0 0 1 ${draw.x} ${draw.y} Tm (${escaped}) Tj ET`;
    });
    const streamContent = `${streamLines.join("\n")}\n`;
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(streamContent, "utf8")} >>\nstream\n${streamContent}endstream`,
    );
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let output = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(output, "utf8"));
    output += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(output, "utf8");
  output += `xref\n0 ${objects.length + 1}\n`;
  output += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    output += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(output, "utf8");
}
