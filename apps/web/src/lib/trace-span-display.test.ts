import type { TailorTraceSpan } from "@nightswatch/shared";
import { FileCheck2, FileText, FolderOpen, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { describe, expect, it } from "vitest";
import { describeTraceSpan, formatTraceDuration, humanizeToolName } from "./trace-span-display";

function span(overrides: Partial<TailorTraceSpan>): TailorTraceSpan {
  return {
    id: "s1",
    kind: "tool",
    name: "read_file",
    detail: null,
    summary: "",
    status: "succeeded",
    startedAtMs: 0,
    durationMs: 0,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    error: null,
    ...overrides,
  };
}

function iconOf(input: Partial<TailorTraceSpan>) {
  const { glyph } = describeTraceSpan(span(input));
  return glyph.kind === "icon" ? glyph.Icon : "provider";
}

describe("describeTraceSpan", () => {
  it.each([
    ["read_file", "Read file", FileText],
    ["Read", "Read file", FileText],
    ["Edit", "Edit file", Pencil],
    ["replace_file_content", "Edit file", Pencil],
    ["Write", "Write file", Pencil],
    ["write_to_file", "Write file", Pencil],
    ["Bash", "Run command", Terminal],
    ["run_command", "Run command", Terminal],
    ["Grep", "Search", Search],
    ["grep_search", "Search", Search],
    ["Glob", "Find files", Search],
    ["find_by_name", "Find files", Search],
    ["list_dir", "List folder", FolderOpen],
    ["apply_resume_edits", "Apply resume edits", FileCheck2],
    ["mcp__nightswatch__apply_resume_document", "Apply resume document", FileCheck2],
    ["resume_validate", "Validate resume", FileCheck2],
    ["web_fetch", "Web fetch", Wrench],
  ])("labels %s as %s", (name, label, Icon) => {
    expect(describeTraceSpan(span({ name })).label).toBe(label);
    expect(iconOf({ name })).toBe(Icon);
  });

  it("draws the provider mark for model turns and names follow-up turns Thinking", () => {
    expect(iconOf({ kind: "llm", name: "Analyze & plan" })).toBe("provider");
    expect(describeTraceSpan(span({ kind: "llm", name: "Analyze & plan" })).label).toBe(
      "Analyze & plan",
    );
    expect(describeTraceSpan(span({ kind: "llm", name: "Model turn 2" })).label).toBe("Thinking");
  });

  it("keeps the target as detail, monospace for files and plain for summaries", () => {
    expect(describeTraceSpan(span({ name: "read_file", detail: "resume.tex" }))).toMatchObject({
      detail: "resume.tex",
      monoDetail: true,
    });
    expect(
      describeTraceSpan(
        span({ kind: "validate", name: "resume_validate", detail: "1 page · 92% fill" }),
      ),
    ).toMatchObject({ detail: "1 page · 92% fill", monoDetail: false });
    expect(describeTraceSpan(span({ name: "Bash", detail: "   " })).detail).toBeNull();
  });

  it("shows the error message for failed tools and error spans", () => {
    expect(
      describeTraceSpan(
        span({ name: "Edit", status: "failed", detail: "a.tex", error: "No match" }),
      ),
    ).toMatchObject({ label: "Edit file", detail: "No match", monoDetail: false });
    expect(
      describeTraceSpan(span({ kind: "error", name: "Error", detail: "Provider exited" })),
    ).toMatchObject({ label: "Error", detail: "Provider exited" });
  });
});

describe("humanizeToolName", () => {
  it("splits snake case and camel case into a sentence", () => {
    expect(humanizeToolName("mcp__srv__fetchPage")).toBe("Fetch page");
    expect(humanizeToolName("todo_write")).toBe("Todo write");
  });
});

describe("formatTraceDuration", () => {
  it("formats compact durations", () => {
    expect(formatTraceDuration(340)).toBe("340ms");
    expect(formatTraceDuration(1240)).toBe("1.2s");
    expect(formatTraceDuration(14_000)).toBe("14s");
    expect(formatTraceDuration(125_000)).toBe("2m 05s");
  });
});
