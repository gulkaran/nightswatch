import fs from "node:fs";
import { appendFile, copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type ValidationAttempt,
  ValidationAttemptSchema,
} from "@nightswatch/shared";
import { validateResumePdf } from "./pdf-validator.js";
import { compileLatexWithTectonic, resolveTectonicBinary } from "./tectonic.js";

const SERVER_NAME = "nightswatch-resume-validate";
const SERVER_VERSION = "0.1.0";
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export const VALIDATE_TRACE_FILENAME = "validate-trace.jsonl";
export const LAST_PASSING_PDF_FILENAME = "last-passing.pdf";
export const LAST_PASSING_TEX_FILENAME = "last-passing.tex";
export const LAST_PASSING_METRICS_FILENAME = "last-passing-metrics.json";

export interface ValidateMcpLaunchSpec {
  command: string;
  args: string[];
}

export function resolveValidateMcpLaunchSpec(): ValidateMcpLaunchSpec {
  const currentFile = fileURLToPath(import.meta.url);
  if (!currentFile.endsWith(".ts")) {
    return {
      command: process.execPath,
      args: [currentFile],
    };
  }

  const candidates = [
    path.resolve(path.dirname(currentFile), "../../node_modules/.bin/tsx"),
    path.resolve(path.dirname(currentFile), "../../../../node_modules/.bin/tsx"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return {
        command: candidate,
        args: [currentFile],
      };
    }
  }

  return {
    command: "tsx",
    args: [currentFile],
  };
}

export interface RunResumeValidateOptions {
  runDir: string;
  conversion?: boolean;
  texFile?: string;
  dataDir?: string;
  cacheDir?: string;
  tectonicBin?: string;
  attemptNumber?: number;
}

function resolveTexPathInsideRunDir(runDir: string, texFile: string): string {
  const resolvedRunDir = path.resolve(runDir);
  const candidate = path.resolve(resolvedRunDir, texFile);
  if (candidate !== resolvedRunDir && !candidate.startsWith(`${resolvedRunDir}${path.sep}`)) {
    throw new Error(`Refusing to validate file outside workspace: "${texFile}"`);
  }
  return candidate;
}

async function countExistingAttempts(tracePath: string): Promise<number> {
  try {
    const raw = await readFile(tracePath, "utf8");
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0).length;
  } catch {
    return 0;
  }
}

export async function executeResumeValidate(
  options: RunResumeValidateOptions,
): Promise<{ metrics: ResumeValidationMetrics; attempt: ValidationAttempt }> {
  const startMs = performance.now();
  const runDir = path.resolve(options.runDir);
  const texFile =
    options.texFile && options.texFile.trim().length > 0 ? options.texFile.trim() : "resume.tex";
  const tracePath = path.join(runDir, VALIDATE_TRACE_FILENAME);
  const attemptNum = options.attemptNumber ?? (await countExistingAttempts(tracePath)) + 1;

  let metrics: ResumeValidationMetrics;
  let compiledPdfPath: string | null = null;
  let resolvedTexPath: string | null = null;

  try {
    resolvedTexPath = resolveTexPathInsideRunDir(runDir, texFile);
    if (!fs.existsSync(resolvedTexPath)) {
      throw new Error(`LaTeX source file not found: ${texFile}`);
    }

    const tectonicBin =
      options.tectonicBin ??
      (await resolveTectonicBinary({
        dataDir: options.dataDir ?? path.dirname(runDir),
        autoInstall: true,
      }));

    const compileResult = await compileLatexWithTectonic({
      texPath: resolvedTexPath,
      outDir: runDir,
      cacheDir: options.cacheDir,
      tectonicBin,
    });

    if (!compileResult.ok || !compileResult.pdfPath) {
      const errors =
        compileResult.errors.length > 0
          ? compileResult.errors
          : ["Tectonic compilation failed without producing a PDF."];
      metrics = ResumeValidationMetricsSchema.parse({
        ok: false,
        pageCount: 0,
        fillPct: 0,
        remainingHeightPt: 0,
        remainingLines: 0,
        overflowLines: 0,
        overfullBoxes: [],
        marginIssues: [],
        overlappingText: false,
        errors,
        hint: `FAIL: LaTeX compile failed. Fix the error(s) in ${texFile} and call resume_validate again: ${errors.slice(0, 2).join("; ")}`,
      });
    } else {
      compiledPdfPath = compileResult.pdfPath;
      const pdfBuffer = await readFile(compileResult.pdfPath);
      metrics = await validateResumePdf({
        pdf: pdfBuffer,
        conversion: options.conversion,
        log: compileResult.log,
        compileErrors: compileResult.errors,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    metrics = ResumeValidationMetricsSchema.parse({
      ok: false,
      pageCount: 0,
      fillPct: 0,
      remainingHeightPt: 0,
      remainingLines: 0,
      overflowLines: 0,
      overfullBoxes: [],
      marginIssues: [],
      overlappingText: false,
      errors: [message],
      hint: `FAIL: Validation error: ${message}`,
    });
  }

  const durationMs = Math.max(0, Math.round(performance.now() - startMs));
  const timestamp = new Date().toISOString();

  if (metrics.ok && compiledPdfPath && resolvedTexPath) {
    await copyFile(compiledPdfPath, path.join(runDir, LAST_PASSING_PDF_FILENAME));
    await copyFile(resolvedTexPath, path.join(runDir, LAST_PASSING_TEX_FILENAME));
    await writeFile(
      path.join(runDir, LAST_PASSING_METRICS_FILENAME),
      `${JSON.stringify(metrics, null, 2)}\n`,
      "utf8",
    );
  }

  const attempt = ValidationAttemptSchema.parse({
    attempt: attemptNum,
    ok: metrics.ok,
    durationMs,
    pageCount: metrics.pageCount > 0 ? metrics.pageCount : null,
    fillPct: metrics.pageCount > 0 ? metrics.fillPct : null,
    errors: metrics.errors,
    timestamp,
  });

  await appendFile(tracePath, `${JSON.stringify(attempt)}\n`, "utf8");

  return { metrics, attempt };
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface ValidateMcpHandlerOptions {
  runDir: string;
  conversion?: boolean;
  dataDir?: string;
  cacheDir?: string;
  tectonicBin?: string;
}

export function createValidateMcpHandler(options: ValidateMcpHandlerOptions) {
  let attemptCounter = 0;
  let initializedAttempts = false;

  return async function handleMessage(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;
    const method = request.method;

    // Notifications have no id and expect no response.
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    if (typeof method !== "string") {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid Request: missing method" },
      };
    }

    if (method === "initialize") {
      const requestedProtocol =
        typeof request.params?.protocolVersion === "string"
          ? request.params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedProtocol,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
        },
      };
    }

    if (method === "ping") {
      return {
        jsonrpc: "2.0",
        id,
        result: {},
      };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: "resume_validate",
              description: `Compile resume.tex with Tectonic and validate page count (must be 1), ${options.conversion ? "" : "page fill (must be >= 95%), "}margins, text overlap, and LaTeX errors.`,
              inputSchema: {
                type: "object",
                properties: {
                  texFile: {
                    type: "string",
                    description:
                      "Optional relative path to the LaTeX file to compile (defaults to resume.tex).",
                  },
                },
                additionalProperties: false,
              },
            },
          ],
        },
      };
    }

    if (method === "tools/call") {
      const params = request.params ?? {};
      const toolName = typeof params.name === "string" ? params.name : "";
      if (toolName !== "resume_validate") {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: `Unknown tool: "${toolName}". Only "resume_validate" is available.`,
          },
        };
      }

      const toolArgs =
        typeof params.arguments === "object" && params.arguments !== null
          ? (params.arguments as Record<string, unknown>)
          : {};
      const texFile = typeof toolArgs.texFile === "string" ? toolArgs.texFile : "resume.tex";

      if (!initializedAttempts) {
        attemptCounter = await countExistingAttempts(
          path.join(path.resolve(options.runDir), VALIDATE_TRACE_FILENAME),
        );
        initializedAttempts = true;
      }
      attemptCounter += 1;

      const { metrics } = await executeResumeValidate({
        runDir: options.runDir,
        texFile,
        dataDir: options.dataDir,
        cacheDir: options.cacheDir,
        tectonicBin: options.tectonicBin,
        conversion: options.conversion,
        attemptNumber: attemptCounter,
      });

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(metrics, null, 2),
            },
          ],
          isError: false,
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  };
}

export function startValidateMcpStdioServer(options: ValidateMcpHandlerOptions): void {
  const handleMessage = createValidateMcpHandler(options);
  let buffer = Buffer.alloc(0);
  let useContentLengthFraming = false;
  let queue = Promise.resolve();

  const writeResponse = (response: JsonRpcResponse): void => {
    const serialized = JSON.stringify(response);
    if (useContentLengthFraming) {
      const byteLength = Buffer.byteLength(serialized, "utf8");
      process.stdout.write(`Content-Length: ${byteLength}\r\n\r\n${serialized}`);
    } else {
      process.stdout.write(`${serialized}\n`);
    }
  };

  const dispatchPayload = (rawJson: string): void => {
    queue = queue
      .then(async () => {
        let parsed: JsonRpcRequest;
        try {
          parsed = JSON.parse(rawJson) as JsonRpcRequest;
        } catch {
          writeResponse({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          });
          return;
        }

        try {
          const response = await handleMessage(parsed);
          if (response) {
            writeResponse(response);
          }
        } catch (error) {
          writeResponse({
            jsonrpc: "2.0",
            id: parsed.id ?? null,
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      })
      .catch((error) => {
        process.stderr.write(
          `[validate-mcp] unhandled error: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      });
  };

  const processBuffer = (): void => {
    while (buffer.length > 0) {
      // Skip leading blank lines for NDJSON mode.
      if (buffer[0] === 0x0a || buffer[0] === 0x0d) {
        buffer = buffer.subarray(1);
        continue;
      }

      const preview = buffer.subarray(0, Math.min(buffer.length, 32)).toString("ascii");
      if (/^Content-Length:/i.test(preview)) {
        useContentLengthFraming = true;
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) {
          return;
        }
        const headerText = buffer.subarray(0, headerEnd).toString("ascii");
        const match = /Content-Length:\s*(\d+)/i.exec(headerText);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLength = Number.parseInt(match[1] ?? "0", 10);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + contentLength) {
          return;
        }
        const body = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        dispatchPayload(body);
        continue;
      }

      const newlineIdx = buffer.indexOf(0x0a);
      if (newlineIdx === -1) {
        return;
      }
      const line = buffer.subarray(0, newlineIdx).toString("utf8").trim();
      buffer = buffer.subarray(newlineIdx + 1);
      if (line.length > 0) {
        dispatchPayload(line);
      }
    }
  };

  process.stdin.on("data", (chunk: Buffer | string) => {
    const incoming = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    buffer = Buffer.concat([buffer, incoming]);
    processBuffer();
  });

  process.stdin.resume();
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const runDir = process.env.NIGHTSWATCH_RUN_DIR ?? process.cwd();
  const dataDir = process.env.NIGHTSWATCH_DATA_DIR;
  const cacheDir = process.env.NIGHTSWATCH_TECTONIC_CACHE_DIR;
  const tectonicBin = process.env.NIGHTSWATCH_TECTONIC_BIN;

  startValidateMcpStdioServer({
    conversion: process.argv.includes("--conversion"),
    runDir,
    dataDir,
    cacheDir,
    tectonicBin,
  });
}
