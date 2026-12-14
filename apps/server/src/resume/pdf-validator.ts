import { type ResumeValidationMetrics, ResumeValidationMetricsSchema } from "@nightswatch/shared";

const DEFAULT_VERTICAL_MARGIN_PT = 72; // 0.5in top + 0.5in bottom
const APPROX_LINE_HEIGHT_PT = 13;
const TARGET_FILL_PCT = 95;
const MIN_HORIZONTAL_MARGIN_PT = 33;
const MIN_TOP_MARGIN_PT = 20;
const MIN_BOTTOM_MARGIN_PT = 30;

interface TextBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ValidateResumePdfInput {
  conversion?: boolean;
  pdf: Buffer | Uint8Array;
  log?: string;
  compileErrors?: string[];
}

export function parseTectonicLogDiagnostics(log: string): {
  overfullBoxes: string[];
  errors: string[];
} {
  const overfullBoxes: string[] = [];
  const errors: string[] = [];

  for (const match of log.matchAll(/Overfull \\[hv]box \([^\n]+/g)) {
    const text = match[0]?.trim();
    if (text) {
      overfullBoxes.push(text);
    }
  }

  for (const match of log.matchAll(/Missing character:[^\n]*/g)) {
    const text = match[0]?.trim();
    if (text) {
      errors.push(text);
    }
  }

  for (const match of log.matchAll(/^!\s+([^\n]+)/gm)) {
    const text = match[1]?.trim();
    if (text) {
      errors.push(`LaTeX error: ${text}`);
    }
  }

  return {
    overfullBoxes: [...new Set(overfullBoxes)],
    errors: [...new Set(errors)],
  };
}

function boxesOverlap(a: TextBox, b: TextBox): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  );
}

function buildHint(input: {
  conversion?: boolean;
  pageCount: number;
  fillPct: number;
  usableHeightPt: number;
  contentHeightPt: number;
  overflowLines: number;
  overlappingText: boolean;
  marginIssues: string[];
  errors: string[];
}): string {
  if (input.errors.length > 0) {
    const summary = input.errors.slice(0, 2).join("; ");
    return `FAIL: Compile/PDF error: ${summary}`;
  }
  if (input.pageCount === 0) {
    return "FAIL: Generated PDF has 0 pages.";
  }
  if (input.pageCount > 1) {
    const overflowNote =
      input.overflowLines > 0
        ? `~${input.overflowLines} line(s) overflowed onto page 2+`
        : "content overflowed onto page 2+";
    return `FAIL: Resume is ${input.pageCount} pages (${overflowNote}). Trim wordy bullets or prune lower-priority content to fit cleanly on 1 page without shrinking fonts below 10pt or margins below 0.5in.`;
  }
  if (!input.conversion && input.fillPct < TARGET_FILL_PCT) {
    const neededPt = Math.max(
      0,
      input.usableHeightPt * (TARGET_FILL_PCT / 100) - input.contentHeightPt,
    );
    const neededLines = Math.max(1, Math.ceil(neededPt / APPROX_LINE_HEIGHT_PT));
    return `FAIL: Page 1 is underfilled (${input.fillPct}%, target >= ${TARGET_FILL_PCT}%). Add ~${neededLines} line(s) (~${Math.round(neededPt)}pt) of high-signal technical detail, expand concise bullets, or restore a cut skill/bullet.`;
  }
  if (input.overlappingText) {
    return input.conversion
      ? "FAIL: Overlapping text detected on page 1. Restore the template layout."
      : "FAIL: Overlapping text detected on page 1. Fix spacing or negative vertical skips so lines do not collide.";
  }
  if (input.marginIssues.length > 0) {
    return `FAIL: Margin spillover detected (${input.marginIssues[0]}). Keep text within 0.5in margins.`;
  }
  return `PASS: 1 page, ${input.fillPct}% filled, clean margins and layout.`;
}

export async function validateResumePdf(
  input: ValidateResumePdfInput,
): Promise<ResumeValidationMetrics> {
  const logDiag = parseTectonicLogDiagnostics(input.log ?? "");
  const errors: string[] = [...(input.compileErrors ?? []), ...logDiag.errors];
  const marginIssues = new Set<string>();
  let overlappingText = false;
  let pageCount = 0;
  let usableHeightPt = 792 - DEFAULT_VERTICAL_MARGIN_PT;
  let contentHeightPt = 0;
  let overflowLines = 0;

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = pdfjs.getDocument({
    data: new Uint8Array(input.pdf),
    useSystemFonts: false,
    verbosity: 0,
  });

  try {
    const parsed = await loading.promise;
    pageCount = parsed.numPages;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await parsed.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();

      let top = Number.POSITIVE_INFINITY;
      let bottom = Number.NEGATIVE_INFINITY;
      const boxes: TextBox[] = [];
      const baselines = new Set<number>();

      for (const rawItem of content.items) {
        if (!("str" in rawItem) || rawItem.str.trim().length === 0) {
          continue;
        }
        const x = rawItem.transform[4];
        const y = viewport.height - rawItem.transform[5];
        const height =
          Math.abs(rawItem.height) > 0
            ? Math.abs(rawItem.height)
            : Math.hypot(rawItem.transform[2], rawItem.transform[3]) || 10;
        const width = Math.abs(rawItem.width);

        top = Math.min(top, y - height);
        bottom = Math.max(bottom, y + height * 0.2);
        baselines.add(Math.round(y / 4) * 4);

        const box: TextBox = {
          left: x,
          right: x + width,
          top: y - height * 0.9,
          bottom: y + height * 0.15,
        };
        if (width > 0 && boxes.some((other) => boxesOverlap(box, other))) {
          overlappingText = true;
        }
        boxes.push(box);

        if (x < MIN_HORIZONTAL_MARGIN_PT) {
          marginIssues.add(
            `Text exceeds left margin on page ${pageNumber} (x=${Math.round(x)}pt).`,
          );
        }
        if (x + width > viewport.width - MIN_HORIZONTAL_MARGIN_PT) {
          marginIssues.add(
            `Text exceeds right margin on page ${pageNumber} (right=${Math.round(x + width)}pt > ${Math.round(viewport.width - MIN_HORIZONTAL_MARGIN_PT)}pt).`,
          );
        }
        if (y - height < MIN_TOP_MARGIN_PT) {
          marginIssues.add(
            `Text exceeds top margin on page ${pageNumber} (top=${Math.round(y - height)}pt).`,
          );
        }
        if (y > viewport.height - MIN_BOTTOM_MARGIN_PT) {
          marginIssues.add(
            `Text exceeds bottom margin on page ${pageNumber} (y=${Math.round(y)}pt).`,
          );
        }
      }

      if (pageNumber === 1) {
        usableHeightPt = Math.max(100, viewport.height - DEFAULT_VERTICAL_MARGIN_PT);
        if (Number.isFinite(top) && Number.isFinite(bottom)) {
          contentHeightPt = Math.max(0, bottom - top);
        }
      } else {
        overflowLines += baselines.size;
      }
    }
  } catch (error) {
    errors.push(`Failed to parse PDF: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await loading.destroy();
  }

  const dedupedErrors = [...new Set(errors)];
  const marginIssueList = [...marginIssues];
  const fillPct =
    usableHeightPt > 0 ? Math.round((contentHeightPt / usableHeightPt) * 1000) / 10 : 0;
  const remainingHeightPt = Math.round(Math.max(0, usableHeightPt - contentHeightPt) * 10) / 10;
  const remainingLines = Math.floor(remainingHeightPt / APPROX_LINE_HEIGHT_PT);

  const ok =
    pageCount === 1 &&
    (input.conversion || fillPct >= TARGET_FILL_PCT) &&
    dedupedErrors.length === 0 &&
    !overlappingText &&
    marginIssueList.length === 0;

  const hint = buildHint({
    conversion: input.conversion,
    pageCount,
    fillPct,
    usableHeightPt,
    contentHeightPt,
    overflowLines,
    overlappingText,
    marginIssues: marginIssueList,
    errors: dedupedErrors,
  });

  return ResumeValidationMetricsSchema.parse({
    ok,
    pageCount,
    fillPct,
    remainingHeightPt,
    remainingLines,
    overflowLines,
    overfullBoxes: logDiag.overfullBoxes,
    marginIssues: marginIssueList,
    overlappingText,
    errors: dedupedErrors,
    hint,
  });
}
