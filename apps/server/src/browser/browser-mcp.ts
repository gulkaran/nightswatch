import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_NAME = "nightswatch-browser";
const SERVER_VERSION = "1.0.0";
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export interface BrowserMcpLaunchSpec {
  command: string;
  args: string[];
}

export function resolveBrowserMcpLaunchSpec(): BrowserMcpLaunchSpec {
  const currentFile = fileURLToPath(import.meta.url);
  if (!currentFile.endsWith(".ts")) {
    return { command: process.execPath, args: [currentFile] };
  }
  const candidates = [
    path.resolve(path.dirname(currentFile), "../../node_modules/.bin/tsx"),
    path.resolve(path.dirname(currentFile), "../../../../node_modules/.bin/tsx"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { command: candidate, args: [currentFile] };
    }
  }
  return { command: "tsx", args: [currentFile] };
}

export const BROWSER_MCP_TOOL_NAMES = [
  "browser_autofill_page",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_select",
  "browser_upload_resume",
  "browser_navigate",
  "browser_scroll",
  "browser_screenshot",
  "browser_click_at",
  "browser_type_text",
  "browser_pause_for_human",
  "browser_wait_verification_code",
  "browser_mark_submitted",
] as const;

const TOOLS = [
  {
    name: "browser_autofill_page",
    description:
      "Tier 1: Run Nightswatch's deterministic Form Driver on the current page to fill profile fields, prepared answers, and resume upload in one pass. Always run this first on every form step.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_snapshot",
    description:
      "Tier 2: Capture a compact indexed snapshot of interactive controls (refs like e1, e2), alerts, errors, blockers, and confirmation state on the active page.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_click",
    description:
      "Tier 2: Click an element from the latest browser_snapshot by its ref (for example 'e4'). Never click final Submit unless auto_submit mode is enabled.",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "string" } },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_type",
    description: "Tier 2: Focus an input or textarea by snapshot ref and enter text.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string" },
        text: { type: "string" },
        clear: { type: "boolean" },
      },
      required: ["ref", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_select",
    description: "Tier 2: Choose an option by value or visible label on a select or combobox ref.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string" },
        value: { type: "string" },
      },
      required: ["ref", "value"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_upload_resume",
    description: "Tier 2: Attach the tailored resume PDF to a file input (optional ref).",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "browser_navigate",
    description: "Navigate the embedded browser to an HTTP or HTTPS URL.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_scroll",
    description: "Scroll the active page up or down.",
    inputSchema: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["up", "down"] },
        pixels: { type: "integer", minimum: 50, maximum: 4000 },
      },
      required: ["direction"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_screenshot",
    description:
      "Tier 3 vision fallback: Capture a PNG screenshot of the visible page and return its file path and viewport dimensions.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_click_at",
    description:
      "Tier 3 coordinate fallback: Dispatch a trusted click at viewport coordinates (x, y) when browser_snapshot cannot target a custom widget.",
    inputSchema: {
      type: "object",
      properties: { x: { type: "number" }, y: { type: "number" } },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_type_text",
    description: "Tier 3 fallback: Type text into the currently focused element via trusted input.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        pressEnter: { type: "boolean" },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_pause_for_human",
    description:
      "Pause the run in place when encountering a CAPTCHA, sign-in wall, emailed/SMS verification code, or missing sensitive candidate information. Never fabricate answers or attempt to solve CAPTCHAs.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["captcha", "login_wall", "verification_code"] },
        detail: { type: "string" },
      },
      required: ["kind", "detail"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_wait_verification_code",
    description:
      "Wait for a verification/security code by racing Gmail IMAP lookup against user entry in Nightswatch or Linq iMessage. Returns { code, source } when received or { timedOut: true } if none arrived.",
    inputSchema: {
      type: "object",
      properties: {
        detail: { type: "string" },
        timeoutSeconds: { type: "integer", minimum: 5, maximum: 300 },
      },
      required: ["detail"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_mark_submitted",
    description:
      "Record the application as submitted in Nightswatch only after the employer page visibly confirms submission.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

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

export interface BrowserMcpServerOptions {
  controlUrl: string;
  controlToken: string;
}

async function callControl(
  options: BrowserMcpServerOptions,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; result: unknown }> {
  const response = await fetch(options.controlUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${options.controlToken}`,
    },
    body: JSON.stringify({ tool: toolName, args }),
  });
  const payload = (await response
    .json()
    .catch(() => ({ ok: false, error: response.statusText }))) as {
    ok?: boolean;
    data?: unknown;
    error?: string;
  };
  if (!response.ok || payload.ok === false) {
    return { ok: false, result: { error: payload.error ?? `HTTP ${response.status}` } };
  }
  return { ok: true, result: payload.data ?? { ok: true } };
}

export function createBrowserMcpHandler(options: BrowserMcpServerOptions) {
  return async function handleMessage(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;
    switch (req.method) {
      case "initialize": {
        const version =
          typeof req.params?.protocolVersion === "string"
            ? req.params.protocolVersion
            : DEFAULT_PROTOCOL_VERSION;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: version,
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        };
      }
      case "notifications/initialized":
        return null;
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const name = typeof req.params?.name === "string" ? req.params.name : "";
        const args =
          req.params?.arguments && typeof req.params.arguments === "object"
            ? (req.params.arguments as Record<string, unknown>)
            : {};
        if (!TOOLS.some((tool) => tool.name === name)) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Unknown tool: ${name}` },
          };
        }
        const call = await callControl(options, name, args);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(call.result, null, 2) }],
            isError: !call.ok,
          },
        };
      }
      default:
        if (req.id === undefined) return null;
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${String(req.method)}` },
        };
    }
  };
}

export function startBrowserMcpStdioServer(options: BrowserMcpServerOptions): void {
  const handleMessage = createBrowserMcpHandler(options);
  let buffer = Buffer.alloc(0);
  let useContentLengthFraming = false;
  let queue: Promise<void> = Promise.resolve();

  const writeResponse = (response: JsonRpcResponse): void => {
    const json = JSON.stringify(response);
    if (useContentLengthFraming) {
      const byteLength = Buffer.byteLength(json, "utf8");
      process.stdout.write(`Content-Length: ${byteLength}\r\n\r\n${json}`);
      return;
    }
    process.stdout.write(`${json}\n`);
  };

  const dispatchPayload = (payload: string): void => {
    queue = queue
      .then(async () => {
        let parsed: JsonRpcRequest;
        try {
          parsed = JSON.parse(payload) as JsonRpcRequest;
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
          if (response) writeResponse(response);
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
      .catch(() => {});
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
        if (headerEnd === -1) return;
        const headerText = buffer.subarray(0, headerEnd).toString("ascii");
        const match = /Content-Length:\s*(\d+)/i.exec(headerText);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLength = Number.parseInt(match[1] ?? "0", 10);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + contentLength) return;
        const body = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        dispatchPayload(body);
        continue;
      }
      const newlineIdx = buffer.indexOf(0x0a);
      if (newlineIdx === -1) return;
      const line = buffer.subarray(0, newlineIdx).toString("utf8").trim();
      buffer = buffer.subarray(newlineIdx + 1);
      if (line.length > 0) dispatchPayload(line);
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
  const controlUrl = process.env.NIGHTSWATCH_BROWSER_MCP_URL ?? "";
  const controlToken = process.env.NIGHTSWATCH_BROWSER_MCP_TOKEN ?? "";
  if (!controlUrl || !controlToken) {
    process.stderr.write("Missing NIGHTSWATCH_BROWSER_MCP_URL or NIGHTSWATCH_BROWSER_MCP_TOKEN\n");
    process.exit(1);
  }
  startBrowserMcpStdioServer({ controlUrl, controlToken });
}
