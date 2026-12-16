import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ResumeDocument, ResumeValidationMetrics } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { BASE_RESUME_JSON_FILENAME, createEditMcpHandler } from "./edit-mcp.js";

const SAMPLE_DOC: ResumeDocument = {
  header: {
    name: "Alex Rivera",
    phone: "415-555-0192",
    email: "alex@example.com",
  },
  experience: [
    {
      id: "exp-1",
      company: "Northstar",
      location: "San Francisco, CA",
      roles: [
        {
          id: "role-1",
          title: "Staff Engineer",
          dates: "2023 -- Present",
          bullets: [{ id: "b1", text: "Built TypeScript services." }],
        },
      ],
    },
  ],
  projects: [],
  education: [],
  skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript"] }],
};

describe("edit-mcp handler", () => {
  it("omits remainingLines and remainingHeightPt on passing responses and includes them + currentIds on failure", async () => {
    const runDir = await mkdtemp(path.join(os.tmpdir(), "nw-edit-mcp-test-"));
    try {
      await writeFile(
        path.join(runDir, BASE_RESUME_JSON_FILENAME),
        JSON.stringify(SAMPLE_DOC),
        "utf8",
      );

      let nextMetrics: ResumeValidationMetrics = {
        ok: true,
        pageCount: 1,
        fillPct: 97.2,
        remainingHeightPt: 20,
        remainingLines: 2,
        overflowLines: 0,
        overfullBoxes: [],
        marginIssues: [],
        overlappingText: false,
        errors: [],
        hint: "PASS",
      };

      const compileCalls: Array<{ doc: ResumeDocument; conversion?: boolean }> = [];
      const handler = createEditMcpHandler({
        runDir,
        compileDocument: async (options) => {
          compileCalls.push({ doc: options.doc, conversion: options.conversion });
          return {
            metrics: nextMetrics,
            attempt: {
              attempt: 1,
              ok: nextMetrics.ok,
              durationMs: 120,
              pageCount: nextMetrics.pageCount,
              fillPct: nextMetrics.fillPct,
              errors: nextMetrics.errors,
              timestamp: new Date().toISOString(),
            },
            tex: "\\documentclass{article}\\begin{document}\\end{document}",
          };
        },
      });

      const listRes = await handler({ id: 1, method: "tools/list" });
      expect(listRes?.result).toMatchObject({
        tools: [expect.objectContaining({ name: "apply_resume_edits" })],
      });

      const passRes = await handler({
        id: 2,
        method: "tools/call",
        params: {
          name: "apply_resume_edits",
          arguments: {
            ops: [{ op: "update_bullet", bulletId: "b1", text: "Built **distributed** services." }],
          },
        },
      });
      const passBody = JSON.parse(
        (passRes?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
      ) as Record<string, unknown>;
      expect(Object.keys(passBody).sort()).toEqual(["fillPct", "hint", "ok", "pageCount"]);
      expect(passBody.ok).toBe(true);
      expect(passBody.pageCount).toBe(1);
      expect(passBody.fillPct).toBe(97.2);
      expect(passBody.hint).toContain("stop editing");
      expect(compileCalls).toHaveLength(1);
      expect(compileCalls[0]?.conversion).toBe(false);
      expect(compileCalls[0]?.doc.experience[0]?.roles[0]?.bullets[0]?.text).toBe(
        "Built **distributed** services.",
      );

      nextMetrics = {
        ok: false,
        pageCount: 2,
        fillPct: 100,
        remainingHeightPt: 0,
        remainingLines: 0,
        overflowLines: 3,
        overfullBoxes: [],
        marginIssues: [],
        overlappingText: false,
        errors: [],
        hint: "FAIL: Resume is 2 pages",
      };
      const failRes = await handler({
        id: 3,
        method: "tools/call",
        params: { name: "apply_resume_edits", arguments: { ops: [] } },
      });
      const failBody = JSON.parse(
        (failRes?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
      ) as Record<string, unknown>;
      expect(failBody.ok).toBe(false);
      expect(failBody.overflowLines).toBe(3);
      expect(failBody.remainingLines).toBe(0);
      expect(failBody.currentIds).toBeDefined();
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  });

  it("supports conversion mode with apply_resume_document", async () => {
    const runDir = await mkdtemp(path.join(os.tmpdir(), "nw-edit-mcp-conv-"));
    try {
      const compileCalls: Array<{ doc: ResumeDocument; conversion?: boolean }> = [];
      const handler = createEditMcpHandler({
        runDir,
        conversion: true,
        compileDocument: async (options) => {
          compileCalls.push({ doc: options.doc, conversion: options.conversion });
          return {
            metrics: {
              ok: true,
              pageCount: 1,
              fillPct: 91.5,
              remainingHeightPt: 60,
              remainingLines: 4,
              overflowLines: 0,
              overfullBoxes: [],
              marginIssues: [],
              overlappingText: false,
              errors: [],
              hint: "PASS",
            },
            attempt: {
              attempt: 1,
              ok: true,
              durationMs: 90,
              pageCount: 1,
              fillPct: 91.5,
              errors: [],
              timestamp: new Date().toISOString(),
            },
            tex: "\\documentclass{article}\\begin{document}\\end{document}",
          };
        },
      });

      const listRes = await handler({ id: 1, method: "tools/list" });
      expect(listRes?.result).toMatchObject({
        tools: [expect.objectContaining({ name: "apply_resume_document" })],
      });

      const callRes = await handler({
        id: 2,
        method: "tools/call",
        params: { name: "apply_resume_document", arguments: SAMPLE_DOC },
      });
      const body = JSON.parse(
        (callRes?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
      ) as Record<string, unknown>;
      expect(body.ok).toBe(true);
      expect(body.fillPct).toBe(91.5);
      expect(compileCalls).toHaveLength(1);
      expect(compileCalls[0]).toEqual({ doc: SAMPLE_DOC, conversion: true });
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  });
});
