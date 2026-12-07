import {
  type ResumeDiffHunk,
  ResumeDiffHunkSchema,
  type SkippedHardSkill,
  SkippedHardSkillSchema,
} from "@nightswatch/shared";

export interface ParsedAgentChange {
  bullet: string;
  action: "KEEP" | "TAILOR" | "REPLACE";
  reason: string;
}

export interface ParsedAgentOutput {
  changes: ParsedAgentChange[];
  skippedHardSkills: SkippedHardSkill[];
}

export function stripLatexMarkup(raw: string): string {
  let text = raw;
  // Unwrap common single-arg macros while keeping their text.
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text
      .replace(
        /\\(?:resumeItem|textbf|textit|emph|underline|textsc|texttt|small|large|Large|normalsize)\{([^{}]*)\}/g,
        "$1",
      )
      .replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, "$1")
      .replace(/\\section\*?\{([^{}]*)\}/g, "$1");
    if (next === text) {
      break;
    }
    text = next;
  }

  return text
    .replace(/^\\item\s+/g, "")
    .replace(/\\([%&$#_])/g, "$1")
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeForSimilarity(text: string): Set<string> {
  const cleaned = stripLatexMarkup(text)
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .trim();
  const tokens = cleaned.split(/\s+/).filter((token) => token.length >= 2);
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

interface SectionBlock {
  section: string;
  units: string[];
}

function countBraceDelta(line: string): number {
  let delta = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length) {
      i += 1;
      continue;
    }
    if (ch === "%") {
      break;
    }
    if (ch === "{") {
      delta += 1;
    } else if (ch === "}") {
      delta -= 1;
    }
  }
  return delta;
}

function parseSectionHeading(trimmedLine: string): string | null {
  const match = /^\\section\*?\{(.+)\}\s*$/.exec(trimmedLine);
  if (!match) {
    return null;
  }
  const heading = stripLatexMarkup(match[1] ?? "");
  return heading.length > 0 ? heading : "Section";
}

function extractBodyContent(latex: string): string {
  const beginIdx = latex.indexOf("\\begin{document}");
  const endIdx = latex.lastIndexOf("\\end{document}");
  if (beginIdx !== -1) {
    const start = beginIdx + "\\begin{document}".length;
    return endIdx > start ? latex.slice(start, endIdx) : latex.slice(start);
  }
  return latex;
}

function isStructuralNoiseLine(trimmed: string): boolean {
  if (trimmed.length === 0 || trimmed.startsWith("%")) {
    return true;
  }
  return (
    trimmed === "\\resumeItemListStart" ||
    trimmed === "\\resumeItemListEnd" ||
    trimmed === "\\resumeSubHeadingListStart" ||
    trimmed === "\\resumeSubHeadingListEnd" ||
    trimmed === "\\begin{itemize}" ||
    trimmed === "\\end{itemize}" ||
    /^\\vspace\{[^}]*\}$/.test(trimmed)
  );
}

function parseLatexIntoSectionBlocks(latex: string): SectionBlock[] {
  const body = extractBodyContent(latex);
  const rawLines = body.replace(/\r\n/g, "\n").split("\n");

  const blocks: SectionBlock[] = [];
  let currentBlock: SectionBlock = { section: "Header", units: [] };
  blocks.push(currentBlock);

  let i = 0;
  while (i < rawLines.length) {
    const trimmed = (rawLines[i] ?? "").trim();
    i += 1;

    if (isStructuralNoiseLine(trimmed)) {
      continue;
    }

    const heading = parseSectionHeading(trimmed);
    if (heading !== null) {
      currentBlock = { section: heading, units: [] };
      blocks.push(currentBlock);
      continue;
    }

    // Group multi-line \resumeItem{...} or macro calls with balanced braces into one logical unit.
    let unit = trimmed;
    let braceBalance = countBraceDelta(trimmed);
    while (braceBalance > 0 && i < rawLines.length) {
      const nextTrimmed = (rawLines[i] ?? "").trim();
      i += 1;
      if (nextTrimmed.length === 0 || nextTrimmed.startsWith("%")) {
        continue;
      }
      unit = `${unit} ${nextTrimmed}`;
      braceBalance += countBraceDelta(nextTrimmed);
    }

    currentBlock.units.push(unit);
  }

  return blocks.filter((block) => block.units.length > 0);
}

type DiffOp =
  | { type: "equal"; text: string }
  | { type: "delete"; text: string }
  | { type: "insert"; text: string };

function diffUnitArrays(before: string[], after: string[]): DiffOp[] {
  const m = before.length;
  const n = after.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) {
      continue;
    }
    for (let j = n - 1; j >= 0; j -= 1) {
      if (before[i] === after[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const beforeItem = before[i] ?? "";
    const afterItem = after[j] ?? "";
    if (beforeItem === afterItem) {
      ops.push({ type: "equal", text: beforeItem });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ type: "delete", text: beforeItem });
      i += 1;
    } else {
      ops.push({ type: "insert", text: afterItem });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "delete", text: before[i] ?? "" });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "insert", text: after[j] ?? "" });
    j += 1;
  }
  return ops;
}

interface RawChangePair {
  section: string;
  before: string;
  after: string;
}

function pairDeletedAndInserted(
  section: string,
  deleted: string[],
  inserted: string[],
): RawChangePair[] {
  if (deleted.length === 0) {
    return inserted.map((after) => ({ section, before: "", after }));
  }
  if (inserted.length === 0) {
    return deleted.map((before) => ({ section, before, after: "" }));
  }
  if (deleted.length === inserted.length) {
    return deleted.map((before, idx) => ({ section, before, after: inserted[idx] ?? "" }));
  }

  // Greedy similarity pairing when counts differ.
  const delTokens = deleted.map(tokenizeForSimilarity);
  const insTokens = inserted.map(tokenizeForSimilarity);
  const usedDel = new Set<number>();
  const usedIns = new Set<number>();
  const pairs: Array<{ delIdx: number; insIdx: number; score: number }> = [];

  for (let d = 0; d < deleted.length; d += 1) {
    const dSet = delTokens[d];
    if (!dSet) {
      continue;
    }
    for (let a = 0; a < inserted.length; a += 1) {
      const aSet = insTokens[a];
      if (!aSet) {
        continue;
      }
      const score = jaccardSimilarity(dSet, aSet);
      pairs.push({ delIdx: d, insIdx: a, score });
    }
  }
  pairs.sort((x, y) => y.score - x.score);

  const matched = new Map<number, number>();
  for (const pair of pairs) {
    if (pair.score < 0.12) {
      break;
    }
    if (usedDel.has(pair.delIdx) || usedIns.has(pair.insIdx)) {
      continue;
    }
    usedDel.add(pair.delIdx);
    usedIns.add(pair.insIdx);
    matched.set(pair.delIdx, pair.insIdx);
  }

  // Pair remaining unmatched 1-to-1 in order (handles REPLACE bullets with low lexical overlap).
  const remainingDel: number[] = [];
  const remainingIns: number[] = [];
  for (let d = 0; d < deleted.length; d += 1) {
    if (!usedDel.has(d)) {
      remainingDel.push(d);
    }
  }
  for (let a = 0; a < inserted.length; a += 1) {
    if (!usedIns.has(a)) {
      remainingIns.push(a);
    }
  }
  const positionalCount = Math.min(remainingDel.length, remainingIns.length);
  for (let k = 0; k < positionalCount; k += 1) {
    const d = remainingDel[k];
    const a = remainingIns[k];
    if (d !== undefined && a !== undefined) {
      matched.set(d, a);
      usedDel.add(d);
      usedIns.add(a);
    }
  }

  const results: RawChangePair[] = [];
  for (let d = 0; d < deleted.length; d += 1) {
    const a = matched.get(d);
    const beforeText = deleted[d] ?? "";
    if (a !== undefined) {
      results.push({ section, before: beforeText, after: inserted[a] ?? "" });
    } else {
      results.push({ section, before: beforeText, after: "" });
    }
  }
  for (let a = 0; a < inserted.length; a += 1) {
    if (!usedIns.has(a)) {
      results.push({ section, before: "", after: inserted[a] ?? "" });
    }
  }
  return results;
}

function cleanLinePrefix(line: string): string {
  return line
    .trim()
    .replace(/^[-*•]\s+/, "")
    .replace(/^\d+\.\s+/, "")
    .trim();
}

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());
}

function splitPipeColumns(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((part) => part.trim());
}

export function parseAgentTailorOutput(agentText: string): ParsedAgentOutput {
  const changes: ParsedAgentChange[] = [];
  const skippedHardSkills: SkippedHardSkill[] = [];
  const lines = agentText.replace(/\r\n/g, "\n").split("\n");

  let mode: "none" | "changes" | "skipped" = "none";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const normalizedHeading = trimmed
      .replace(/^#+\s*/, "")
      .replace(/^[-*•]\s*/, "")
      .replace(/\*\*/g, "")
      .trim();

    if (/^changes\s*:/i.test(normalizedHeading) || /^changes$/i.test(normalizedHeading)) {
      mode = "changes";
      const inlineContent = normalizedHeading.replace(/^changes\s*:?\s*/i, "").trim();
      if (inlineContent.includes("|")) {
        const cols = splitPipeColumns(inlineContent);
        const parsed = parseChangeColumns(cols);
        if (parsed) {
          changes.push(parsed);
        }
      }
      continue;
    }

    if (
      /^skipped\s+hard\s+skills\s*:/i.test(normalizedHeading) ||
      /^skipped\s+hard\s+skills$/i.test(normalizedHeading)
    ) {
      mode = "skipped";
      const inlineContent = normalizedHeading
        .replace(/^skipped\s+hard\s+skills\s*:?\s*/i, "")
        .trim();
      if (inlineContent.includes("|")) {
        const cols = splitPipeColumns(inlineContent);
        const parsed = parseSkippedColumns(cols);
        if (parsed) {
          skippedHardSkills.push(parsed);
        }
      }
      continue;
    }

    if (/^#+\s+/.test(trimmed) || /^-\s*final\s+resume/i.test(normalizedHeading)) {
      mode = "none";
      continue;
    }

    if (isTableSeparator(trimmed)) {
      continue;
    }

    if (mode === "changes" && trimmed.includes("|")) {
      const cols = splitPipeColumns(cleanLinePrefix(trimmed));
      const parsed = parseChangeColumns(cols);
      if (parsed) {
        changes.push(parsed);
      }
      continue;
    }

    if (mode === "skipped") {
      if (trimmed.includes("|")) {
        const cols = splitPipeColumns(cleanLinePrefix(trimmed));
        const parsed = parseSkippedColumns(cols);
        if (parsed) {
          skippedHardSkills.push(parsed);
        }
      } else {
        const cleaned = cleanLinePrefix(trimmed);
        if (!/^none\b/i.test(cleaned) && /^([^:—-]+)\s*[:—-]\s*(.+)$/.test(cleaned)) {
          const match = /^([^:—-]+)\s*[:—-]\s*(.+)$/.exec(cleaned);
          const keyword = match?.[1]?.replace(/\*\*/g, "").trim() ?? "";
          const reason = match?.[2]?.trim() ?? "";
          if (keyword.length > 0 && !/^keyword$/i.test(keyword)) {
            skippedHardSkills.push(SkippedHardSkillSchema.parse({ keyword, reason }));
          }
        }
      }
    }
  }

  return { changes, skippedHardSkills };
}

function parseChangeColumns(cols: string[]): ParsedAgentChange | null {
  if (cols.length < 3) {
    return null;
  }
  const bullet = (cols[0] ?? "").replace(/^\*\*|\*\*$/g, "").trim();
  const actionRaw = (cols[1] ?? "").replace(/\*\*/g, "").trim().toUpperCase();
  const reason = cols.slice(2).join(" | ").trim();

  if (bullet.length === 0 || /^bullet$/i.test(bullet)) {
    return null;
  }
  if (actionRaw !== "KEEP" && actionRaw !== "TAILOR" && actionRaw !== "REPLACE") {
    return null;
  }
  return {
    bullet,
    action: actionRaw,
    reason,
  };
}

function parseSkippedColumns(cols: string[]): SkippedHardSkill | null {
  if (cols.length < 2) {
    return null;
  }
  const keyword = (cols[0] ?? "").replace(/\*\*/g, "").trim();
  const reason = cols.slice(1).join(" | ").trim();
  if (
    keyword.length === 0 ||
    /^keyword$/i.test(keyword) ||
    /^none$/i.test(keyword) ||
    /^n\/a$/i.test(keyword)
  ) {
    return null;
  }
  return SkippedHardSkillSchema.parse({ keyword, reason });
}

function findMatchingAgentReason(
  pair: RawChangePair,
  changes: ParsedAgentChange[],
  usedChangeIndices: Set<number>,
): string {
  const actionableChanges = changes
    .map((change, index) => ({ change, index }))
    .filter((entry) => entry.change.action !== "KEEP" && !usedChangeIndices.has(entry.index));

  if (actionableChanges.length === 0) {
    return defaultReasonForPair(pair);
  }

  const beforeTokens = tokenizeForSimilarity(pair.before);
  const afterTokens = tokenizeForSimilarity(pair.after);
  const combinedTokens = new Set([...beforeTokens, ...afterTokens]);

  let bestIdx = -1;
  let bestScore = 0;

  for (const { change, index } of actionableChanges) {
    const changeTokens = tokenizeForSimilarity(`${change.bullet} ${change.reason}`);
    const bulletTokens = tokenizeForSimilarity(change.bullet);
    const score = Math.max(
      jaccardSimilarity(afterTokens, bulletTokens),
      jaccardSimilarity(beforeTokens, bulletTokens),
      jaccardSimilarity(combinedTokens, changeTokens) * 0.9,
    );
    if (score > bestScore) {
      bestScore = score;
      bestIdx = index;
    }
  }

  if (bestIdx !== -1 && bestScore >= 0.14) {
    const matched = changes[bestIdx];
    if (matched) {
      usedChangeIndices.add(bestIdx);
      return matched.reason.length > 0
        ? `${matched.action}: ${matched.reason}`
        : `${matched.action}: Updated for target role`;
    }
  }

  return defaultReasonForPair(pair);
}

function defaultReasonForPair(pair: RawChangePair): string {
  if (pair.before.length === 0) {
    return `Added content in ${pair.section}.`;
  }
  if (pair.after.length === 0) {
    return `Removed content from ${pair.section} to fit 1-page layout.`;
  }
  return `Updated ${pair.section} for target job alignment.`;
}

export function computeLatexDiffHunks(input: {
  baseLatex: string;
  tailoredLatex: string;
  agentChanges?: ParsedAgentChange[];
}): ResumeDiffHunk[] {
  const baseBlocks = parseLatexIntoSectionBlocks(input.baseLatex);
  const tailoredBlocks = parseLatexIntoSectionBlocks(input.tailoredLatex);

  const baseBySection = new Map<string, string[]>();
  const sectionOrder: string[] = [];
  for (const block of baseBlocks) {
    const existing = baseBySection.get(block.section);
    if (existing) {
      existing.push(...block.units);
    } else {
      baseBySection.set(block.section, [...block.units]);
      sectionOrder.push(block.section);
    }
  }

  const tailoredBySection = new Map<string, string[]>();
  for (const block of tailoredBlocks) {
    const existing = tailoredBySection.get(block.section);
    if (existing) {
      existing.push(...block.units);
    } else {
      tailoredBySection.set(block.section, [...block.units]);
      if (!baseBySection.has(block.section)) {
        sectionOrder.push(block.section);
      }
    }
  }

  const rawPairs: RawChangePair[] = [];

  for (const section of sectionOrder) {
    const beforeUnits = baseBySection.get(section) ?? [];
    const afterUnits = tailoredBySection.get(section) ?? [];
    const ops = diffUnitArrays(beforeUnits, afterUnits);

    let deleted: string[] = [];
    let inserted: string[] = [];

    const flush = (): void => {
      if (deleted.length > 0 || inserted.length > 0) {
        rawPairs.push(...pairDeletedAndInserted(section, deleted, inserted));
        deleted = [];
        inserted = [];
      }
    };

    for (const op of ops) {
      if (op.type === "equal") {
        flush();
      } else if (op.type === "delete") {
        deleted.push(op.text);
      } else {
        inserted.push(op.text);
      }
    }
    flush();
  }

  const agentChanges = input.agentChanges ?? [];
  const usedChangeIndices = new Set<number>();

  return rawPairs.map((pair, idx) => {
    const strippedBefore = stripLatexMarkup(pair.before) || pair.before;
    const strippedAfter = stripLatexMarkup(pair.after) || pair.after;
    const beforeDisplay =
      strippedBefore === strippedAfter && pair.before !== pair.after ? pair.before : strippedBefore;
    const afterDisplay =
      strippedBefore === strippedAfter && pair.before !== pair.after ? pair.after : strippedAfter;
    const reason = findMatchingAgentReason(pair, agentChanges, usedChangeIndices);

    return ResumeDiffHunkSchema.parse({
      id: `diff-${idx + 1}`,
      section: pair.section,
      before: beforeDisplay,
      after: afterDisplay,
      reason,
    });
  });
}
