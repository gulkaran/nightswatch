import {
  type BrowserBridgeCommand,
  BrowserBridgeCommandSchema,
  type BrowserBridgeResult,
} from "@nightswatch/shared";
import type { DesktopBrowserManager } from "./browser-manager";

export function parseBridgeSseFrames(
  chunk: string,
  state: { buffer: string },
): BrowserBridgeCommand[] {
  state.buffer += chunk;
  const commands: BrowserBridgeCommand[] = [];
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
    if (eventName !== "command" || dataLines.length === 0) continue;
    try {
      const parsed = BrowserBridgeCommandSchema.safeParse(JSON.parse(dataLines.join("\n")));
      if (parsed.success) {
        commands.push(parsed.data);
      }
    } catch {
      // Ignore malformed SSE payload.
    }
  }
  return commands;
}

export class DesktopBrowserBridgeClient {
  private readonly controller = new AbortController();
  private running = false;

  constructor(
    private readonly origin: string,
    private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
    private readonly manager: DesktopBrowserManager,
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
          const commands = parseBridgeSseFrames(text, parserState);
          for (const command of commands) {
            void this.handleCommand(command);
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
