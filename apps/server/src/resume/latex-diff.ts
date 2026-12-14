import { type SkippedHardSkill, SkippedHardSkillSchema } from "@nightswatch/shared";

export interface ParsedAgentChange {
  bullet: string;
  action: "KEEP" | "TAILOR" | "REPLACE";
  reason: string;
}

export interface ParsedAgentOutput {
  changes: ParsedAgentChange[];
  skippedHardSkills: SkippedHardSkill[];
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
