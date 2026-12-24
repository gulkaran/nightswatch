import {
  type BrowserBridgeCommand,
  BrowserBridgeCommandSchema,
  type BrowserBridgeResult,
} from "@nightswatch/shared";
import { z } from "zod";
import type { DesktopBrowserManager } from "./browser-manager";

export const BridgeBlockerNotificationSchema = z.object({
  applicationId: z.string().min(1),
  company: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(["captcha", "login_wall", "verification_code"]),
  detail: z.string().min(1),
});
export type BridgeBlockerNotification = z.infer<typeof BridgeBlockerNotificationSchema>;

export type BridgeSseEvent =
  | { kind: "command"; command: BrowserBridgeCommand }
  | { kind: "blocker"; blocker: BridgeBlockerNotification };

export function parseBridgeSseEvents(chunk: string, state: { buffer: string }): BridgeSseEvent[] {
  state.buffer += chunk;
  const events: BridgeSseEvent[] = [];
  for (;;) {
    const boundary = state.buffer.indexOf("\n\n");
    if (boundary === -1) break;
    const rawFrame = state.buffer.slice(0, boundary);
    state.buffer = state.buffer.slice(boundary + 2);

    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of rawFrame.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    try {
      const json: unknown = JSON.parse(dataLines.join("\n"));
      if (eventName === "command") {
        const parsed = BrowserBridgeCommandSchema.safeParse(json);
        if (parsed.success) events.push({ kind: "command", command: parsed.data });
      } else if (eventName === "blocker") {
        const parsed = BridgeBlockerNotificationSchema.safeParse(json);
        if (parsed.success) events.push({ kind: "blocker", blocker: parsed.data });
      }
    } catch {
      // Ignore malformed SSE payload.
    }
  }
  return events;
}

export function parseBridgeSseFrames(
  chunk: string,
  state: { buffer: string },
): BrowserBridgeCommand[] {
  return parseBridgeSseEvents(chunk, state).flatMap((e) =>
    e.kind === "command" ? [e.command] : [],
  );
}

export class DesktopBrowserBridgeClient {
  private readonly controller = new AbortController();
  private running = false;

  constructor(
    private readonly origin: string,
    private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
    private readonly manager: DesktopBrowserManager,
    private readonly onBlocker?: (blocker: BridgeBlockerNotification) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.controller.abort();
  }

  private async loop(): Promise<void> {
    let backoffMs = 500;
    while (this.running && !this.controller.signal.aborted) {
      try {
        const res = await this.fetchImpl(`${this.origin}/api/browser/bridge/commands`, {
          headers: { Accept: "text/event-stream" },
          signal: this.controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Bridge SSE HTTP ${res.status}`);
        }
        backoffMs = 500;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parserState = { buffer: "" };
        for (;;) {
          const { done, value } = await reader.read();
          if (done || this.controller.signal.aborted) break;
          const text = decoder.decode(value, { stream: true });
          for (const event of parseBridgeSseEvents(text, parserState)) {
            if (event.kind === "command") {
              void this.handleCommand(event.command);
            } else {
              this.onBlocker?.(event.blocker);
            }
          }
        }
      } catch {
        if (this.controller.signal.aborted) break;
      }
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 10_000);
    }
  }

  private async handleCommand(command: BrowserBridgeCommand): Promise<void> {
    let result: BrowserBridgeResult;
    try {
      const data = await this.manager.executeBridgeAction(command.applicationId, command.action);
      result = { ok: true, data };
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    try {
      await this.fetchImpl(
        `${this.origin}/api/browser/bridge/results/${encodeURIComponent(command.commandId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(result),
          signal: this.controller.signal,
        },
      );
    } catch {
      // Server may have disconnected or timed out the command.
    }
  }
}
