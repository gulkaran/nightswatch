import fs from "node:fs";
import { appendFile, copyFile, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  ApplyResumeEditsInputSchema,
  type ResumeDocument,
  ResumeDocumentSchema,
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type ValidationAttempt,
  ValidationAttemptSchema,
  applyResumeOps,
  resumeParents,
} from "@nightswatch/shared";
import { validateResumePdf } from "./pdf-validator.js";
import { renderResumeTex } from "./renderer.js";
import { compileLatexWithTectonic, resolveTectonicBinary } from "./tectonic.js";

const SERVER_NAME = "nightswatch-resume-edit";
const SERVER_VERSION = "1.0.0";
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export const VALIDATE_TRACE_FILENAME = "validate-trace.jsonl";
export const BASE_RESUME_JSON_FILENAME = "base-resume.json";
export const WORKING_RESUME_JSON_FILENAME = "resume.json";
export const LAST_PASSING_JSON_FILENAME = "last-passing.json";
export const LAST_PASSING_PDF_FILENAME = "last-passing.pdf";
export const LAST_PASSING_TEX_FILENAME = "last-passing.tex";
export const LAST_PASSING_METRICS_FILENAME = "last-passing-metrics.json";

export interface EditMcpLaunchSpec {
  command: string;
  args: string[];
}

export function resolveEditMcpLaunchSpec(): EditMcpLaunchSpec {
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

export interface CurrentResumeIds {
  parents: Array<{ id: string; name: string; bulletIds: string[] }>;
  projectIds: string[];
  categoryIds: string[];
}

export function collectCurrentIds(doc: ResumeDocument): CurrentResumeIds {
  return {
    parents: resumeParents(doc).map((parent) => ({
      id: parent.id,
      name: "title" in parent ? parent.title : parent.name,
      bulletIds: parent.bullets.map((b) => b.id),
    })),
    projectIds: doc.projects.map((p) => p.id),
    categoryIds: doc.skills.map((s) => s.id),
  };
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

export interface ExecuteResumeDocumentCompileOptions {
  runDir: string;
  doc: ResumeDocument;
  conversion?: boolean;
  dataDir?: string;
  cacheDir?: string;
  tectonicBin?: string;
  attemptNumber?: number;
}

export async function executeResumeDocumentCompile(
  options: ExecuteResumeDocumentCompileOptions,
): Promise<{
  metrics: ResumeValidationMetrics;
  attempt: ValidationAttempt;
  tex: string;
}> {
  const resolvedRunDir = path.resolve(options.runDir);
  const startedMs = performance.now();
  const tracePath = path.join(resolvedRunDir, VALIDATE_TRACE_FILENAME);
  const attemptNum = options.attemptNumber ?? (await countExistingAttempts(tracePath)) + 1;

  const workingJsonPath = path.join(resolvedRunDir, WORKING_RESUME_JSON_FILENAME);
  const texPath = path.join(resolvedRunDir, "resume.tex");
  const pdfPath = path.join(resolvedRunDir, "resume.pdf");

  const tex = renderResumeTex(options.doc);
  await Promise.all([
    writeFile(workingJsonPath, `${JSON.stringify(options.doc, null, 2)}\n`, "utf8"),
    writeFile(texPath, tex, "utf8"),
    rm(pdfPath, { force: true }),
  ]);

  let metrics: ResumeValidationMetrics;
  try {
    const tectonicBin =
      options.tectonicBin ??
      (await resolveTectonicBinary({
        dataDir: options.dataDir ?? resolvedRunDir,
        autoInstall: false,
      }));
    const compiled = await compileLatexWithTectonic({
      texPath,
      outDir: resolvedRunDir,
      cacheDir: options.cacheDir ?? path.join(options.dataDir ?? resolvedRunDir, "cache"),
      tectonicBin,
    });

    if (!compiled.ok || !compiled.pdfPath || !fs.existsSync(compiled.pdfPath)) {
      const compileErrors =
        compiled.errors.length > 0
          ? compiled.errors
          : [compiled.stderr.trim() || "Tectonic failed to produce a PDF."];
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
        errors: compileErrors,
        hint: `FAIL: Compile error: ${compileErrors[0]}`,
      });
    } else {
      const pdfBytes = await readFile(compiled.pdfPath);
      metrics = await validateResumePdf({
        pdf: pdfBytes,
        log: compiled.log,
        compileErrors: compiled.errors,
        conversion: options.conversion,
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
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
      errors: [msg],
      hint: `FAIL: ${msg}`,
    });
  }

  if (metrics.ok && fs.existsSync(pdfPath)) {
    await Promise.all([
      copyFile(workingJsonPath, path.join(resolvedRunDir, LAST_PASSING_JSON_FILENAME)),
      copyFile(texPath, path.join(resolvedRunDir, LAST_PASSING_TEX_FILENAME)),
      copyFile(pdfPath, path.join(resolvedRunDir, LAST_PASSING_PDF_FILENAME)),
      writeFile(
        path.join(resolvedRunDir, LAST_PASSING_METRICS_FILENAME),
        `${JSON.stringify(metrics, null, 2)}\n`,
        "utf8",
      ),
    ]);
  }

  const attempt = ValidationAttemptSchema.parse({
    attempt: attemptNum,
    ok: metrics.ok,
    durationMs: Math.max(1, Math.round(performance.now() - startedMs)),
    pageCount: metrics.pageCount,
    fillPct: metrics.fillPct,
    errors: metrics.errors,
    timestamp: new Date().toISOString(),
  });

  await appendFile(tracePath, `${JSON.stringify(attempt)}\n`, "utf8");

  return { metrics, attempt, tex };
}

export function formatTailorToolResponse(
  metrics: ResumeValidationMetrics,
  currentIds: CurrentResumeIds,
): Record<string, unknown> {
  if (metrics.ok) {
    // Critical response design: omit remainingLines / remainingHeightPt on passing
    // responses so the agent stops immediately instead of squeezing in weak filler.
    return {
      ok: true,
      pageCount: metrics.pageCount,
      fillPct: metrics.fillPct,
      hint: `PASS: 1 page, ${metrics.fillPct}% filled. Validation passed—stop editing and return the # Output Format summary.`,
    };
  }
  return {
    ok: false,
    pageCount: metrics.pageCount,
    fillPct: metrics.fillPct,
    remainingLines: metrics.remainingLines,
    overflowLines: metrics.overflowLines,
    overlappingText: metrics.overlappingText,
    marginIssues: metrics.marginIssues,
    errors: metrics.errors,
    hint: metrics.hint,
    currentIds,
  };
}

export function formatConversionToolResponse(
  metrics: ResumeValidationMetrics,
): Record<string, unknown> {
  if (metrics.ok) {
    return {
      ok: true,
      pageCount: metrics.pageCount,
      fillPct: metrics.fillPct,
      hint: `PASS: 1 page, ${metrics.fillPct}% filled. Conversion passed—stop editing and return your concise summary.`,
    };
  }
  return {
    ok: false,
    pageCount: metrics.pageCount,
    fillPct: metrics.fillPct,
    overflowLines: metrics.overflowLines,
    overlappingText: metrics.overlappingText,
    marginIssues: metrics.marginIssues,
    errors: metrics.errors,
    hint: metrics.hint,
  };
}

const APPLY_RESUME_EDITS_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ops"],
  properties: {
    ops: {
      type: "array",
      description:
        "Ordered list of structured edit operations to apply to resume.json. Pass [] to validate unchanged.",
      items: {
        type: "object",
        required: ["op"],
        properties: {
          op: {
            type: "string",
            enum: [
              "update_bullet",
              "add_bullet",
              "remove_bullet",
              "reorder_bullets",
              "replace_project",
              "add_project",
              "remove_project",
              "add_experience",
              "update_skills",
            ],
          },
          bulletId: { type: "string" },
          parentId: { type: "string" },
          projectId: { type: "string" },
          categoryId: { type: "string" },
          id: { type: "string" },
          text: { type: "string" },
          index: { type: "integer", minimum: 0 },
          bulletIds: { type: "array", items: { type: "string" } },
          name: { type: "string" },
          stack: { type: "string" },
          link: { type: ["string", "null"] },
          bullets: { type: "array", items: { type: "string" } },
          company: { type: "string" },
          location: { type: "string" },
          title: { type: "string" },
          dates: { type: "string" },
          items: { type: "array", items: { type: "string" } },
        },
      },
    },
    fromBase: {
      type: "boolean",
      description: "When true, restart from base-resume.json before applying ops.",
    },
    summary: {
      type: "string",
      description: "Optional brief note on the edit batch.",
    },
  },
} as const;

const APPLY_RESUME_DOCUMENT_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["header", "experience", "projects", "education", "skills"],
  properties: {
    header: {
      type: "object",
      additionalProperties: false,
      required: ["name", "phone", "email"],
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        linkedin: { type: "string" },
        github: { type: "string" },
        website: { type: "string" },
      },
    },
    experience: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "company", "location", "roles"],
        properties: {
          id: { type: "string" },
          company: { type: "string" },
          location: { type: "string" },
          roles: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "title", "dates", "bullets"],
              properties: {
                id: { type: "string" },
                title: { type: "string" },
                dates: { type: "string" },
                bullets: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "text"],
                    properties: {
                      id: { type: "string" },
                      text: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    projects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "stack", "bullets"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          stack: { type: "string" },
          link: { type: ["string", "null"] },
          bullets: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "text"],
              properties: {
                id: { type: "string" },
                text: { type: "string" },
              },
            },
          },
        },
      },
    },
    education: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "school", "location", "degree", "dates"],
        properties: {
          id: { type: "string" },
          school: { type: "string" },
          location: { type: "string" },
          degree: { type: "string" },
          dates: { type: "string" },
          gpa: { type: "string" },
          details: { type: "string" },
        },
      },
    },
    skills: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "category", "items"],
        properties: {
          id: { type: "string" },
          category: { type: "string" },
          items: { type: "array", minItems: 1, items: { type: "string" } },
        },
      },
    },
  },
} as const;

export interface EditMcpHandlerOptions {
  runDir: string;
  conversion?: boolean;
  dataDir?: string;
  cacheDir?: string;
  tectonicBin?: string;
  compileDocument?: typeof executeResumeDocumentCompile;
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
  error?: { code: number; message: string };
}

export function createEditMcpHandler(
  options: EditMcpHandlerOptions,
): (request: JsonRpcRequest) => Promise<JsonRpcResponse | null> {
  const resolvedRunDir = path.resolve(options.runDir);
  const basePath = path.join(resolvedRunDir, BASE_RESUME_JSON_FILENAME);
  const workingPath = path.join(resolvedRunDir, WORKING_RESUME_JSON_FILENAME);
  const compileFn = options.compileDocument ?? executeResumeDocumentCompile;

  let initializedAttempts = false;
  let attemptCounter = 0;

  const tools = options.conversion
    ? [
        {
          name: "apply_resume_document",
          description:
            "Validate a complete structured ResumeDocument JSON, render it to the canonical Jake LaTeX template, compile with Tectonic, and check 1-page fit, margins, and zero text overlap. Use **bold** for emphasis.",
          inputSchema: APPLY_RESUME_DOCUMENT_INPUT_SCHEMA,
        },
      ]
    : [
        {
          name: "apply_resume_edits",
          description:
            "Apply ordered typed JSON operations to the working resume.json, render resume.tex via the locked template (header is immutable), compile with Tectonic, and validate 1-page fit (>= 95% fill), margins, and zero overlaps. Pass ops: [] to validate unchanged. Set fromBase: true to restart from base-resume.json. Use **bold** for emphasis.",
          inputSchema: APPLY_RESUME_EDITS_INPUT_SCHEMA,
        },
      ];

  return async (request: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
    const { id, method, params } = request;
    if (typeof method !== "string") {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    // Notifications carry no id.
    if (id === undefined) {
      return null;
    }

    if (method === "initialize") {
      const protocolVersion =
        typeof params?.protocolVersion === "string"
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools } };
    }

    if (method === "tools/call") {
      const toolName = typeof params?.name === "string" ? params.name : "";
      const toolArgs = params?.arguments;

      if (!initializedAttempts) {
        attemptCounter = await countExistingAttempts(
          path.join(resolvedRunDir, VALIDATE_TRACE_FILENAME),
        );
        initializedAttempts = true;
      }

      if (options.conversion) {
        if (toolName !== "apply_resume_document") {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown tool: ${toolName}` },
          };
        }
        attemptCounter += 1;
        let payload: Record<string, unknown>;
        try {
          const doc = ResumeDocumentSchema.parse(toolArgs);
          const { metrics } = await compileFn({
            runDir: resolvedRunDir,
            doc,
            conversion: true,
            dataDir: options.dataDir,
            cacheDir: options.cacheDir,
            tectonicBin: options.tectonicBin,
            attemptNumber: attemptCounter,
          });
          payload = formatConversionToolResponse(metrics);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          payload = {
            ok: false,
            pageCount: 0,
            fillPct: 0,
            overflowLines: 0,
            overlappingText: false,
            marginIssues: [],
            errors: [message],
            hint: `FAIL: Invalid ResumeDocument JSON: ${message}`,
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(payload) }],
            isError: false,
          },
        };
      }

      if (toolName !== "apply_resume_edits") {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }

      attemptCounter += 1;
      let currentDoc: ResumeDocument | null = null;
      let payload: Record<string, unknown>;
      try {
        const baseDoc = ResumeDocumentSchema.parse(JSON.parse(await readFile(basePath, "utf8")));
        currentDoc = baseDoc;
        const parsedInput = ApplyResumeEditsInputSchema.parse(toolArgs);
        if (!parsedInput.fromBase && fs.existsSync(workingPath)) {
          currentDoc = ResumeDocumentSchema.parse(JSON.parse(await readFile(workingPath, "utf8")));
        }
        const nextDoc = applyResumeOps(
          parsedInput.fromBase ? baseDoc : currentDoc,
          parsedInput.ops,
        );
        currentDoc = nextDoc;
        const { metrics } = await compileFn({
          runDir: resolvedRunDir,
          doc: nextDoc,
          conversion: false,
          dataDir: options.dataDir,
          cacheDir: options.cacheDir,
          tectonicBin: options.tectonicBin,
          attemptNumber: attemptCounter,
        });
        payload = formatTailorToolResponse(metrics, collectCurrentIds(nextDoc));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        payload = {
          ok: false,
          pageCount: 0,
          fillPct: 0,
          remainingLines: 0,
          overflowLines: 0,
          overlappingText: false,
          marginIssues: [],
          errors: [message],
          hint: "Correct the reported error or restart with fromBase=true.",
          ...(currentDoc ? { currentIds: collectCurrentIds(currentDoc) } : {}),
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          isError: false,
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  };
}

export function startEditMcpStdioServer(options: EditMcpHandlerOptions): void {
  const handleMessage = createEditMcpHandler(options);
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
          `[edit-mcp] unhandled error: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      });
  };

  const processBuffer = (): void => {
    while (buffer.length > 0) {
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

  startEditMcpStdioServer({
    conversion: process.argv.includes("--conversion"),
    runDir,
    dataDir,
    cacheDir,
    tectonicBin,
  });
}
