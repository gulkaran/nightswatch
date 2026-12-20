// @vitest-environment jsdom
import type { TailorTraceSnapshot, TailorTraceSpan } from "@nightswatch/shared";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThinkingState, VISIBLE_SPANS } from "./ThinkingState";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function span(id: string, overrides: Partial<TailorTraceSpan>): TailorTraceSpan {
  return {
    id,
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

function trace(spans: TailorTraceSpan[]): TailorTraceSnapshot {
  return {
    runId: "run-1",
    applicationId: "app-1",
    provider: "claude",
    model: "claude-sonnet-5-5",
    status: "running",
    startedAt: "2026-12-04T20:00:00.000Z",
    updatedAt: "2026-12-04T20:00:05.000Z",
    finishedAt: null,
    durationMs: 5000,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    llmCalls: 1,
    toolCalls: spans.length - 1,
    errors: 0,
    spans,
    error: null,
  };
}

function render(snapshot: TailorTraceSnapshot | null) {
  act(() => root.render(<ThinkingState startedAt={Date.now() - 12_000} trace={snapshot} />));
}

function steps(): HTMLLIElement[] {
  return Array.from(container.querySelectorAll<HTMLLIElement>('ol[aria-label="Agent steps"] > li'));
}

it("shows elapsed time with no steps before the first trace arrives", () => {
  render(null);
  expect(container.textContent).toMatch(/Working for 12s/);
  expect(steps()).toHaveLength(0);
});

it("renders each step with its icon, readable label, target, status, and duration", () => {
  render(
    trace([
      span("llm-1", { kind: "llm", name: "Analyze & plan", durationMs: 2400 }),
      span("tool-1", { name: "read_file", detail: "resume.tex", durationMs: 340 }),
      span("val-1", {
        kind: "validate",
        name: "apply_resume_edits",
        detail: "Validation failed",
        status: "failed",
        error: "2 pages",
        durationMs: 1200,
      }),
      span("llm-2", { kind: "llm", name: "Model turn 2", status: "running" }),
    ]),
  );

  expect(container.textContent).toContain("4 steps");
  const rows = steps();
  expect(rows.map((row) => row.dataset.status)).toEqual([
    "succeeded",
    "succeeded",
    "failed",
    "running",
  ]);

  const [plan, read, apply, thinking] = rows;
  expect(plan?.querySelector('svg[aria-label="Claude"]')).not.toBeNull();
  expect(plan?.textContent).toContain("Analyze & plan");
  expect(plan?.textContent).toContain("2.4s");

  expect(read?.textContent).toContain("Read file");
  expect(read?.textContent).not.toContain("read_file");
  expect(read?.querySelector(".font-mono")?.textContent).toBe("resume.tex");
  expect(read?.querySelector("svg.lucide-file-text")).not.toBeNull();
  expect(read?.querySelector('[aria-label="Done"]')).not.toBeNull();
  expect(read?.textContent).toContain("340ms");

  expect(apply?.textContent).toContain("Apply resume edits");
  expect(apply?.textContent).toContain("2 pages");
  expect(apply?.textContent).toContain("Failed");
  expect(apply?.querySelector("svg.lucide-file-check2, svg.lucide-file-check-2")).not.toBeNull();

  expect(thinking?.textContent).toContain("Thinking");
  expect(thinking?.textContent).toContain("Running");
  expect(thinking?.querySelector(".thinking-shimmer")?.textContent).toBe("Thinking");
});

it("folds older steps under a count and expands them in place", () => {
  const spans = Array.from({ length: VISIBLE_SPANS + 3 }, (_, index) =>
    span(`tool-${index}`, { name: "Bash", detail: `cmd-${index}`, durationMs: 100 }),
  );
  render(trace(spans));

  expect(steps()).toHaveLength(VISIBLE_SPANS);
  expect(container.textContent).not.toContain("cmd-0");
  const toggle = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("+3 earlier steps"),
  );
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");

  act(() => toggle?.click());
  expect(steps()).toHaveLength(VISIBLE_SPANS + 3);
  expect(container.textContent).toContain("cmd-0");
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
});
