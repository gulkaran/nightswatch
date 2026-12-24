import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type BrowserAgentMode,
  type BrowserAgentRun,
  BrowserAgentRunSchema,
  type BrowserBlocker,
  BrowserBlockerSchema,
  type BrowserBridgeAction,
  BrowserBridgeActionSchema,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields } from "../db/fields-repo.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { getApplicationDetail } from "../db/queries.js";
import { applications } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { startTraceStep } from "../pipeline/trace.js";
import { type AgenticProviderRunner, createCliAgenticRunner } from "../providers/index.js";
import { getAppSettings, resolveStageTarget } from "../settings/index.js";
import { BROWSER_MCP_TOOL_NAMES, resolveBrowserMcpLaunchSpec } from "./browser-mcp.js";
import type { BrowserCommandExecutor } from "./session-hub.js";

const DEFAULT_MAX_STEPS = 25;
const FINAL_SUBMIT_RE =
  /\bsubmit(?:\s+(?:my\s+)?application)?\b|\bsend\s+application\b|\bcomplete\s+application\b/i;

export interface BrowserApplyDependencies {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  executor: BrowserCommandExecutor;
  agenticRunner?: AgenticProviderRunner;
}

interface SnapshotItem {
  ref: string;
  role: string;
  label: string;
  type?: string;
}

export function isFinalSubmitLabel(label: string): boolean {
  return FINAL_SUBMIT_RE.test(label.trim());
}

function buildSystemPrompt(mode: BrowserAgentMode): string {
  const submitRule =
    mode === "auto_submit"
      ? "Auto Submit is enabled for this run. Once every required field is filled and verified and no CAPTCHA or sign-in wall is present, you may click the final submit button, wait for visible confirmation, and call browser_mark_submitted."
      : "Fill-only mode is active. NEVER click the final application Submit button. Fill every step, stop right before the final Submit button, and report what is ready for the user to review and click.";

  return [
    "You are Nightswatch's hybrid browser application agent.",
    "Always follow the 3-tier strategy:",
    "1. Run browser_autofill_page first on every form step. It fills profile details, prepared answers, and the tailored resume deterministically.",
    "2. Call browser_snapshot to inspect remaining empty required fields, validation messages, multi-step navigation buttons (Apply, Next, Save & Continue), or custom widgets. Use browser_click, browser_type, browser_select, and browser_upload_resume with snapshot refs.",
    "3. Only call browser_screenshot and browser_click_at / browser_type_text when a widget cannot be operated from browser_snapshot.",
    "Safety rules:",
    `- ${submitRule}`,
    "- Never solve or bypass a CAPTCHA, human verification challenge, or login wall. Call browser_pause_for_human immediately.",
    "- Never invent sensitive candidate answers (SSN, government IDs, work authorization, salary, or missing facts). Leave them blank or call browser_pause_for_human.",
    "- Keep your final reply to one short factual sentence summarizing the page state.",
  ].join("\n");
}

function buildUserPrompt(
  detail: NonNullable<ReturnType<typeof getApplicationDetail>>,
  profileSummary: string,
): string {
  const answers = detail.fields
    .filter((entry) => entry.answer.status === "ready")
    .slice(0, 40)
    .map((entry) => `- ${entry.field.label}: ${JSON.stringify(entry.answer.value)}`)
    .join("\n");

  return [
    `Application: ${detail.application.title} at ${detail.application.company}`,
    `Source: ${detail.application.source}`,
    `Posting URL: ${detail.jobPosting.url}`,
    "",
    "Candidate summary:",
    profileSummary || "(Profile loaded in server for browser_autofill_page.)",
    "",
    "Prepared ready answers:",
    answers || "(None pre-captured; browser_autofill_page will resolve and draft page fields.)",
    "",
    "Start by calling browser_autofill_page, then browser_snapshot to see what remains.",
  ].join("\n");
}

function describeToolAction(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case "browser_autofill_page":
      return "Running Form Driver autofill";
    case "browser_snapshot":
      return "Inspecting page controls";
    case "browser_click":
      return `Clicking ${String(args.ref ?? "element")}`;
    case "browser_type":
      return `Typing into ${String(args.ref ?? "field")}`;
    case "browser_select":
      return `Selecting "${String(args.value ?? "")}"`;
    case "browser_upload_resume":
      return "Uploading tailored resume";
    case "browser_navigate":
      return `Navigating to ${String(args.url ?? "page")}`;
    case "browser_scroll":
      return `Scrolling ${String(args.direction ?? "down")}`;
    case "browser_screenshot":
      return "Capturing page screenshot";
    case "browser_click_at":
      return `Clicking (${String(args.x ?? 0)}, ${String(args.y ?? 0)})`;
    case "browser_type_text":
      return "Typing into focused input";
    case "browser_pause_for_human":
      return `Paused: ${String(args.detail ?? args.kind ?? "needs attention")}`;
    case "browser_mark_submitted":
      return "Recording submission";
    default:
      return tool;
  }
}

function mapToolToAction(tool: string, args: Record<string, unknown>): BrowserBridgeAction | null {
  switch (tool) {
    case "browser_autofill_page":
      return { kind: "autofill" };
    case "browser_snapshot":
      return { kind: "snapshot" };
    case "browser_click":
      return BrowserBridgeActionSchema.parse({ kind: "click", ref: args.ref });
    case "browser_type":
      return BrowserBridgeActionSchema.parse({
        kind: "type",
        ref: args.ref,
        text: args.text,
        ...(typeof args.clear === "boolean" ? { clear: args.clear } : {}),
      });
    case "browser_select":
      return BrowserBridgeActionSchema.parse({
        kind: "select",
        ref: args.ref,
        value: args.value,
      });
    case "browser_upload_resume":
      return BrowserBridgeActionSchema.parse({
        kind: "upload_resume",
        ...(typeof args.ref === "string" && args.ref.length > 0 ? { ref: args.ref } : {}),
      });
    case "browser_navigate":
      return BrowserBridgeActionSchema.parse({ kind: "navigate", url: args.url });
    case "browser_scroll":
      return BrowserBridgeActionSchema.parse({
        kind: "scroll",
        direction: args.direction,
        ...(typeof args.pixels === "number" ? { pixels: args.pixels } : {}),
      });
    case "browser_screenshot":
      return { kind: "screenshot" };
    case "browser_click_at":
      return BrowserBridgeActionSchema.parse({ kind: "click_at", x: args.x, y: args.y });
    case "browser_type_text":
      return BrowserBridgeActionSchema.parse({
        kind: "type_text",
        text: args.text,
        ...(typeof args.pressEnter === "boolean" ? { pressEnter: args.pressEnter } : {}),
      });
    case "browser_mark_submitted":
      return { kind: "mark_submitted" };
    default:
      return null;
  }
}

interface ActiveRunEntry {
  run: BrowserAgentRun;
  controller: AbortController;
  promise: Promise<BrowserAgentRun>;
}

export class BrowserApplyManager {
  private readonly latestRuns = new Map<string, BrowserAgentRun>();
  private readonly activeRuns = new Map<string, ActiveRunEntry>();

  constructor(private readonly deps: BrowserApplyDependencies) {}

  getRun(applicationId: string): BrowserAgentRun | null {
    return this.activeRuns.get(applicationId)?.run ?? this.latestRuns.get(applicationId) ?? null;
  }

  private publish(run: BrowserAgentRun): void {
    const validated = BrowserAgentRunSchema.parse(run);
    this.latestRuns.set(validated.applicationId, validated);
    const active = this.activeRuns.get(validated.applicationId);
    if (active) active.run = validated;
    this.deps.eventBus?.publish({
      type: "browser_agent.updated",
      applicationId: validated.applicationId,
      run: validated,
    });
  }

  stop(applicationId: string): BrowserAgentRun | null {
    const active = this.activeRuns.get(applicationId);
    if (!active) return this.getRun(applicationId);
    active.controller.abort();
    const now = new Date().toISOString();
    const stopped: BrowserAgentRun = {
      ...active.run,
      status: "stopped",
      lastAction: "Stopped by user",
      updatedAt: now,
      finishedAt: now,
    };
    this.activeRuns.delete(applicationId);
    this.publish(stopped);
    return stopped;
  }

  start(
    applicationId: string,
    options: { allowSubmit?: boolean; maxSteps?: number } = {},
  ):
    | { ok: true; run: BrowserAgentRun; created: boolean }
    | { ok: false; status: 404 | 409; error: string } {
    const detail = getApplicationDetail(this.deps.db, applicationId);
    if (!detail) {
      return { ok: false, status: 404, error: "Application not found" };
    }
    if (isApplicationReadOnly(detail.application.status)) {
      return {
        ok: false,
        status: 409,
        error: `Application in status "${detail.application.status}" is read-only`,
      };
    }
    const existing = this.activeRuns.get(applicationId);
    if (existing) {
      return { ok: true, run: existing.run, created: false };
    }
    if (!this.deps.executor.isConnected()) {
      return {
        ok: false,
        status: 409,
        error: "Open the application in the Nightswatch macOS desktop app first.",
      };
    }

    const settings = getAppSettings(this.deps.db);
    const mode: BrowserAgentMode =
      options.allowSubmit === true || settings.autoSubmit ? "auto_submit" : "fill_only";
    const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    const now = new Date().toISOString();
    const run: BrowserAgentRun = {
      runId: randomUUID(),
      applicationId,
      status: "running",
      mode,
      stepCount: 0,
      maxSteps,
      lastAction: "Starting browser agent",
      pauseReason: null,
      summary: null,
      error: null,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    const controller = new AbortController();
    const entry: ActiveRunEntry = {
      run,
      controller,
      promise: Promise.resolve(run),
    };
    this.activeRuns.set(applicationId, entry);
    this.publish(run);

    entry.promise = this.executeRun(entry, detail).finally(() => {
      if (this.activeRuns.get(applicationId) === entry) {
        this.activeRuns.delete(applicationId);
      }
    });

    return { ok: true, run, created: true };
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.activeRuns.values()].map((entry) => entry.promise));
  }

  private async executeRun(
    entry: ActiveRunEntry,
    detail: NonNullable<ReturnType<typeof getApplicationDetail>>,
  ): Promise<BrowserAgentRun> {
    const { applicationId } = entry.run;
    const target = resolveStageTarget(this.deps.db, "assistant");
    const trace = startTraceStep(this.deps.db, {
      applicationId,
      stage: "fill",
      provider: target.provider,
      model: target.model,
    });

    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-browser-agent-"));
    const knowledgeDir = path.join(runDir, "knowledge");
    const screenshotDir = path.join(runDir, "screenshots");
    fs.mkdirSync(knowledgeDir, { recursive: true });
    fs.mkdirSync(screenshotDir, { recursive: true });

    const controlToken = randomBytes(24).toString("hex");
    let latestSnapshotRefs = new Map<string, SnapshotItem>();
    const pausedState: { blocker: BrowserBlocker | null } = { blocker: null };
    let screenshotIndex = 0;

    const controlServer = http.createServer((req, res) => {
      if (req.method !== "POST" || req.headers.authorization !== `Bearer ${controlToken}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        void (async () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              tool: string;
              args?: Record<string, unknown>;
            };
            const args = parsed.args ?? {};

            if (entry.controller.signal.aborted) {
              res.writeHead(409, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: "Browser agent run was stopped." }));
              return;
            }

            if (entry.run.stepCount >= entry.run.maxSteps) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: `Step limit (${entry.run.maxSteps}) reached. Stop now and summarize what remains.`,
                }),
              );
              return;
            }

            if (parsed.tool === "browser_pause_for_human") {
              const blocker = BrowserBlockerSchema.parse({
                kind: args.kind,
                detail: args.detail,
              });
              pausedState.blocker = blocker;
              entry.run = {
                ...entry.run,
                status: "paused",
                stepCount: entry.run.stepCount + 1,
                lastAction: describeToolAction(parsed.tool, args),
                pauseReason: blocker,
                updatedAt: new Date().toISOString(),
              };
              this.publish(entry.run);
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  ok: true,
                  data: {
                    paused: true,
                    blocker,
                    instruction: "Stop now; the human has been notified.",
                  },
                }),
              );
              return;
            }

            // Enforce fill-only submit safety gate before clicking a submit control.
            if (parsed.tool === "browser_click" && entry.run.mode === "fill_only") {
              const ref = typeof args.ref === "string" ? args.ref : "";
              const targetItem = latestSnapshotRefs.get(ref);
              if (targetItem && isFinalSubmitLabel(targetItem.label)) {
                res.writeHead(400, { "Content-Type": "application/json" });
                res.end(
                  JSON.stringify({
                    ok: false,
                    error: `Blocked clicking "${targetItem.label}" because fill_only mode is active. Stop and let the user review and click Submit.`,
                  }),
                );
                return;
              }
            }

            const action = mapToolToAction(parsed.tool, args);
            if (!action) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: `Unsupported tool: ${parsed.tool}` }));
              return;
            }

            entry.run = {
              ...entry.run,
              stepCount: entry.run.stepCount + 1,
              lastAction: describeToolAction(parsed.tool, args),
              updatedAt: new Date().toISOString(),
            };
            this.publish(entry.run);

            const data = await this.deps.executor.execute(applicationId, action, {
              signal: entry.controller.signal,
            });

            if (action.kind === "snapshot" && data && typeof data === "object") {
              const elements = (data as { elements?: SnapshotItem[] }).elements;
              if (Array.isArray(elements)) {
                latestSnapshotRefs = new Map(elements.map((item) => [item.ref, item]));
              }
            }

            if (action.kind === "screenshot" && data && typeof data === "object") {
              const payload = data as {
                pngBase64?: string;
                width?: number;
                height?: number;
                url?: string;
              };
              if (typeof payload.pngBase64 === "string" && payload.pngBase64.length > 0) {
                screenshotIndex += 1;
                const filePath = path.join(screenshotDir, `step-${screenshotIndex}.png`);
                fs.writeFileSync(filePath, Buffer.from(payload.pngBase64, "base64"));
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                  JSON.stringify({
                    ok: true,
                    data: {
                      path: filePath,
                      width: payload.width ?? null,
                      height: payload.height ?? null,
                      url: payload.url ?? "",
                    },
                  }),
                );
                return;
              }
            }

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, data }));
          } catch (error) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          }
        })();
      });
    });

    await new Promise<void>((resolve, reject) => {
      controlServer.once("error", reject);
      controlServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = controlServer.address();
    if (!address || typeof address === "string") {
      controlServer.close();
      throw new Error("Failed to bind Browser MCP control server");
    }
    const controlUrl = `http://127.0.0.1:${address.port}/tool`;

    try {
      const profile = getCandidateProfile(this.deps.db);
      const profileSummary = profile
        ? [
            `Name: ${profile.fullName}`,
            `Email: ${profile.email}`,
            profile.phone ? `Phone: ${profile.phone}` : null,
            profile.location ? `Location: ${profile.location}` : null,
            profile.linkedin ? `LinkedIn: ${profile.linkedin}` : null,
            profile.github ? `GitHub: ${profile.github}` : null,
            profile.website ? `Website: ${profile.website}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        : "";

      const mcpSpec = resolveBrowserMcpLaunchSpec();
      const runner = this.deps.agenticRunner ?? createCliAgenticRunner();
      const result = await runner.runAgentic({
        provider: target.provider,
        model: target.model,
        thinkingLevel: target.thinkingLevel,
        systemPrompt: buildSystemPrompt(entry.run.mode),
        userPrompt: buildUserPrompt(detail, profileSummary),
        runDir,
        knowledgeDir,
        strippedHarness: true,
        mcpServer: {
          name: "nightswatch_browser",
          command: mcpSpec.command,
          args: mcpSpec.args,
          env: {
            NIGHTSWATCH_BROWSER_MCP_URL: controlUrl,
            NIGHTSWATCH_BROWSER_MCP_TOKEN: controlToken,
          },
          approvedTools: [...BROWSER_MCP_TOOL_NAMES],
        },
        timeoutMs: 300_000,
      });

      if (entry.controller.signal.aborted) {
        trace.finish({ status: "failed", error: "Stopped by user" });
        return entry.run;
      }

      const now = new Date().toISOString();
      if (pausedState.blocker) {
        const paused: BrowserAgentRun = {
          ...entry.run,
          status: "paused",
          pauseReason: pausedState.blocker,
          summary: result.finalText.trim() || pausedState.blocker.detail,
          updatedAt: now,
          finishedAt: now,
        };
        trace.finish({ status: "failed", error: pausedState.blocker.detail });
        this.publish(paused);
        return paused;
      }

      const appRow = this.deps.db
        .select({ status: applications.status })
        .from(applications)
        .where(eq(applications.id, applicationId))
        .get();
      const readyFields = listApplicationFields(this.deps.db, applicationId).filter(
        (f) => f.answer.status === "ready",
      ).length;
      const summary =
        result.finalText.trim() ||
        (appRow?.status === "submitted"
          ? "Application submitted."
          : `Ready for review (${readyFields} answers saved).`);

      const completed: BrowserAgentRun = {
        ...entry.run,
        status: "completed",
        lastAction: summary,
        summary,
        error: null,
        updatedAt: now,
        finishedAt: now,
      };
      trace.finish({ status: "succeeded" });
      this.publish(completed);
      return completed;
    } catch (error) {
      if (entry.controller.signal.aborted) {
        trace.finish({ status: "failed", error: "Stopped by user" });
        return entry.run;
      }
      const message = error instanceof Error ? error.message : String(error);
      const now = new Date().toISOString();
      const failed: BrowserAgentRun = {
        ...entry.run,
        status: "failed",
        error: message,
        lastAction: message,
        updatedAt: now,
        finishedAt: now,
      };
      trace.finish({ status: "failed", error: message });
      this.publish(failed);
      return failed;
    } finally {
      controlServer.close();
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }
}
