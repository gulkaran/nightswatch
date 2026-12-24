import { randomUUID } from "node:crypto";
import type {
  BrowserBridgeAction,
  BrowserBridgeCommand,
  BrowserBridgeResult,
} from "@nightswatch/shared";

export interface BrowserCommandExecutor {
  isConnected(): boolean;
  execute(
    applicationId: string,
    action: BrowserBridgeAction,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<unknown>;
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup?: () => void;
}

type BridgeListener = (command: BrowserBridgeCommand) => void;

const DEFAULT_COMMAND_TIMEOUT_MS = 90_000;

export class BrowserSessionHub implements BrowserCommandExecutor {
  private readonly listeners = new Map<string, BridgeListener>();
  private readonly pending = new Map<string, PendingCommand>();

  subscribe(listener: BridgeListener): () => void {
    const id = randomUUID();
    this.listeners.set(id, listener);
    return () => {
      this.listeners.delete(id);
    };
  }

  clientCount(): number {
    return this.listeners.size;
  }

  isConnected(): boolean {
    return this.listeners.size > 0;
  }

  execute(
    applicationId: string,
    action: BrowserBridgeAction,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const target = [...this.listeners.values()].at(-1);
    if (!target) {
      return Promise.reject(
        new Error("No Nightswatch macOS desktop browser is connected to run this action."),
      );
    }
    if (options.signal?.aborted) {
      return Promise.reject(new Error("Browser command aborted"));
    }

    const commandId = randomUUID();
    const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    const command: BrowserBridgeCommand = { commandId, applicationId, action };

    return new Promise((resolve, reject) => {
      const finish = (cb: () => void) => {
        const entry = this.pending.get(commandId);
        if (!entry) return;
        this.pending.delete(commandId);
        clearTimeout(entry.timer);
        entry.cleanup?.();
        cb();
      };

      const onAbort = () => {
        finish(() => reject(new Error("Browser command aborted")));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      const timer = setTimeout(() => {
        finish(() => reject(new Error(`Browser action "${action.kind}" timed out`)));
      }, timeoutMs);
      timer.unref();

      this.pending.set(commandId, {
        resolve,
        reject,
        timer,
        cleanup: () => options.signal?.removeEventListener("abort", onAbort),
      });

      try {
        target(command);
      } catch (error) {
        finish(() =>
          reject(error instanceof Error ? error : new Error("Failed to send browser command")),
        );
      }
    });
  }

  resolveCommand(commandId: string, result: BrowserBridgeResult): boolean {
    const entry = this.pending.get(commandId);
    if (!entry) return false;
    this.pending.delete(commandId);
    clearTimeout(entry.timer);
    entry.cleanup?.();
    if (result.ok) {
      entry.resolve(result.data);
    } else {
      entry.reject(new Error(result.error));
    }
    return true;
  }

  rejectAll(reason: string): void {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.cleanup?.();
      entry.reject(new Error(reason));
    }
  }
}
