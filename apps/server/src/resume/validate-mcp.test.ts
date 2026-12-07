import { spawn } from "node:child_process";
import fs from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ResumeValidationMetricsSchema, ValidationAttemptSchema } from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildTestPdf } from "./test-pdf.js";
import {
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  VALIDATE_TRACE_FILENAME,
  resolveValidateMcpLaunchSpec,
} from "./validate-mcp.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("validate-mcp stdio JSON-RPC server", () => {
  it("handles initialize, tools/list, and tools/call resume_validate over stdio and writes passing snapshots", async () => {
    const runDir = await makeTempDir("nw-mcp-run-");
    const samplePdf = buildTestPdf([
      [
        { x: 40, y: 740, text: "Alex Rivera - Staff Engineer", fontSize: 12 },
        { x: 40, y: 400, text: "Built reliable distributed systems.", fontSize: 11 },
        { x: 40, y: 48, text: "B.S. Computer Science", fontSize: 11 },
      ],
    ]);
    const fixturePdfPath = path.join(runDir, "fixture.pdf");
    await writeFile(fixturePdfPath, samplePdf);

    const resumeTex = "\\documentclass{article}\\begin{document}Tailored\\end{document}\n";
    await writeFile(path.join(runDir, "resume.tex"), resumeTex, "utf8");

    const fakeTectonic = path.join(runDir, "fake-tectonic.sh");
    await writeFile(
      fakeTectonic,
      [
        "#!/bin/sh",
        'OUT=""',
        "while [ $# -gt 0 ]; do",
        '  case "$1" in',
        '    --outdir) OUT="$2"; shift 2 ;;',
        "    *) shift ;;",
        "  esac",
        "done",
        `cp "${fixturePdfPath}" "$OUT/resume.pdf"`,
        'printf "Clean build\\n" > "$OUT/resume.log"',
      ].join("\n"),
      "utf8",
    );
    await chmod(fakeTectonic, 0o755);

    const spec = resolveValidateMcpLaunchSpec();
    const child = spawn(spec.command, spec.args, {
      cwd: runDir,
      env: {
        ...process.env,
        NIGHTSWATCH_RUN_DIR: runDir,
        NIGHTSWATCH_DATA_DIR: runDir,
        NIGHTSWATCH_TECTONIC_BIN: fakeTectonic,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses: Array<Record<string, unknown>> = [];
    let stdoutBuf = "";
    const waiters: Array<() => void> = [];

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutBuf += chunk;
      let idx = stdoutBuf.indexOf("\n");
      while (idx !== -1) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (line.length > 0) {
          responses.push(JSON.parse(line) as Record<string, unknown>);
          while (waiters.length > 0) {
            waiters.shift()?.();
          }
        }
        idx = stdoutBuf.indexOf("\n");
      }
    });

    const waitForResponses = async (count: number): Promise<void> => {
      const deadline = Date.now() + 15_000;
      while (responses.length < count) {
        if (Date.now() > deadline) {
          throw new Error(`Timed out waiting for ${count} MCP responses (got ${responses.length})`);
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 100);
          waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    };

    try {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0" },
          },
        })}\n`,
      );
      await waitForResponses(1);
      expect(responses[0]?.id).toBe(1);

      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      );
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
      await waitForResponses(2);

      const listResult = responses[1]?.result as { tools: Array<{ name: string }> };
      expect(listResult.tools).toHaveLength(1);
      expect(listResult.tools[0]?.name).toBe("resume_validate");

      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "resume_validate", arguments: {} },
        })}\n`,
      );
      await waitForResponses(3);

      const callResult = responses[2]?.result as {
        content: Array<{ type: string; text: string }>;
        isError: boolean;
      };
      expect(callResult.isError).toBe(false);
      const metrics = ResumeValidationMetricsSchema.parse(
        JSON.parse(callResult.content[0]?.text ?? "{}"),
      );
      expect(metrics.ok).toBe(true);
      expect(metrics.pageCount).toBe(1);
      expect(metrics.fillPct).toBeGreaterThanOrEqual(95);

      // Verify passing snapshot + trace file were persisted in runDir.
      expect(fs.existsSync(path.join(runDir, LAST_PASSING_PDF_FILENAME))).toBe(true);
      expect(await readFile(path.join(runDir, LAST_PASSING_TEX_FILENAME), "utf8")).toBe(resumeTex);
      expect(fs.existsSync(path.join(runDir, LAST_PASSING_METRICS_FILENAME))).toBe(true);

      const traceLines = (await readFile(path.join(runDir, VALIDATE_TRACE_FILENAME), "utf8"))
        .trim()
        .split("\n");
      expect(traceLines).toHaveLength(1);
      const attempt = ValidationAttemptSchema.parse(JSON.parse(traceLines[0] ?? "{}"));
      expect(attempt.attempt).toBe(1);
      expect(attempt.ok).toBe(true);
      expect(attempt.pageCount).toBe(1);
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  });
});
