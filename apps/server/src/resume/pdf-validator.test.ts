import { describe, expect, it } from "vitest";
import { parseTectonicLogDiagnostics, validateResumePdf } from "./pdf-validator.js";
import { buildTestPdf } from "./test-pdf.js";

describe("validateResumePdf (real pdfjs-dist)", () => {
  it("passes a well-filled 1-page PDF with clean margins (>= 95% fill)", async () => {
    // Letter height = 792pt, usableHeight = 720pt.
    // Top baseline at y=740 (top ~= 792-740-11 = 41pt >= 20pt), bottom baseline at y=48 (yFromTop = 744 <= 762).
    // Span ~= 746.2 - 41 = 705.2pt -> 705.2 / 720 ~= 97.9%.
    const pdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Alex Rivera - Staff Software Engineer", fontSize: 12 },
        {
          x: 40,
          y: 400,
          text: "Architected distributed TypeScript services at scale.",
          fontSize: 11,
        },
        { x: 40, y: 48, text: "Education: B.S. Computer Science, State University", fontSize: 11 },
      ],
    ]);

    const metrics = await validateResumePdf({ pdf });
    expect(metrics.ok).toBe(true);
    expect(metrics.pageCount).toBe(1);
    expect(metrics.fillPct).toBeGreaterThanOrEqual(95);
    expect(metrics.overflowLines).toBe(0);
    expect(metrics.overlappingText).toBe(false);
    expect(metrics.marginIssues).toEqual([]);
    expect(metrics.errors).toEqual([]);
    expect(metrics.hint).toContain("PASS");
  });

  it("requires minimum fill only for tailoring", async () => {
    const pdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Alex Rivera", fontSize: 12 },
        { x: 40, y: 500, text: "Only half the page has content.", fontSize: 11 },
      ],
    ]);

    const metrics = await validateResumePdf({ pdf });
    expect(metrics.ok).toBe(false);
    expect(metrics.pageCount).toBe(1);
    expect(metrics.fillPct).toBeLessThan(50);
    expect(metrics.remainingLines).toBeGreaterThan(20);
    expect(metrics.hint).toContain("underfilled");

    const conversion = await validateResumePdf({ pdf, conversion: true });
    expect(conversion.ok).toBe(true);
    expect(conversion.fillPct).toBe(metrics.fillPct);
    expect(conversion.hint).toContain("PASS");
  });

  it("fails a 2-page PDF and reports overflowLines from page 2", async () => {
    const pdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Page 1 Header" },
        { x: 40, y: 50, text: "Page 1 Footer" },
      ],
      [
        { x: 40, y: 740, text: "Overflow bullet line 1" },
        { x: 40, y: 720, text: "Overflow bullet line 2" },
        { x: 40, y: 700, text: "Overflow bullet line 3" },
      ],
    ]);

    const metrics = await validateResumePdf({ pdf });
    expect(metrics.ok).toBe(false);
    expect(metrics.pageCount).toBe(2);
    expect(metrics.overflowLines).toBe(3);
    expect(metrics.hint).toContain("2 pages");
    expect(metrics.hint).toContain("3 line(s)");
  });

  it("detects margin spillover and overlapping text", async () => {
    const pdf = buildTestPdf([
      [
        { x: 10, y: 740, text: "Too close to left margin" },
        { x: 40, y: 400, text: "Colliding text A" },
        { x: 42, y: 400, text: "Colliding text B" },
        { x: 40, y: 48, text: "Bottom line" },
      ],
    ]);

    const metrics = await validateResumePdf({ pdf });
    expect(metrics.ok).toBe(false);
    expect(metrics.overlappingText).toBe(true);
    expect(metrics.marginIssues.length).toBeGreaterThan(0);
  });

  it("detects tight vertical ascender/descender overlap (> 0.5pt)", async () => {
    // At fontSize 10pt, box spans [y - 9, y + 1.5] (10.5pt tall).
    // Two lines 9.5pt apart overlap by 1.0pt (> 0.5pt), which the tightened detector catches.
    const pdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Header line", fontSize: 10 },
        { x: 40, y: 400, text: "Upper subheading line", fontSize: 10 },
        { x: 40, y: 390.5, text: "Tight colliding bullet line", fontSize: 10 },
        { x: 40, y: 48, text: "Bottom line", fontSize: 10 },
      ],
    ]);

    const metrics = await validateResumePdf({ pdf });
    expect(metrics.ok).toBe(false);
    expect(metrics.overlappingText).toBe(true);
  });

  it("parses Tectonic log overfull boxes, missing characters, and LaTeX errors", async () => {
    const log = [
      "Overfull \\hbox (12.4pt too wide) in paragraph at lines 42--43",
      "Missing character: There is no Ω in font cmr10!",
      "! Undefined control sequence.",
    ].join("\n");

    const parsed = parseTectonicLogDiagnostics(log);
    expect(parsed.overfullBoxes).toEqual([
      "Overfull \\hbox (12.4pt too wide) in paragraph at lines 42--43",
    ]);
    expect(parsed.errors).toEqual([
      "Missing character: There is no Ω in font cmr10!",
      "LaTeX error: Undefined control sequence.",
    ]);

    const pdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Top" },
        { x: 40, y: 48, text: "Bottom" },
      ],
    ]);
    const metrics = await validateResumePdf({ pdf, log });
    expect(metrics.ok).toBe(false);
    expect(metrics.errors.length).toBe(2);
    expect(metrics.overfullBoxes.length).toBe(1);
  });
});
