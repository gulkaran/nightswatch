import { type SseEvent, SseEventSchema, normalizeMobileServerOrigin } from "@nightswatch/shared";
import { mobileQueryKeys } from "./query-keys";

export type SseConnectionState = "connecting" | "connected" | "reconnecting" | "offline";

export const SSE_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

export interface SseResponseLike {
  readonly status: number;
  readonly ok: boolean;
  readonly body: ReadableStream<Uint8Array> | null;
}

export type SseFetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<SseResponseLike>;

export interface SseParser {
  feed(chunk: string): void;
  reset(): void;
}

export function createSseParser(onEvent: (event: SseEvent) => void): SseParser {
  let buffer = "";
  let dataLines: string[] = [];

  const dispatchFrame = () => {
    if (dataLines.length === 0) {
      return;
    }
    const rawData = dataLines.join("\n").trim();
    dataLines = [];
    if (!rawData) {
      return;
    }
    try {
      const parsed = SseEventSchema.safeParse(JSON.parse(rawData));
      if (parsed.success) {
        onEvent(parsed.data);
      }
    } catch {
      // Ignore malformed frames so a bad frame never tears down the live stream.
    }
  };

  const processLine = (line: string) => {
    if (line === "") {
      dispatchFrame();
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const colonIndex = line.indexOf(":");
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    if (field === "data") {
      dataLines.push(value);
    }
  };

  return {
    feed(chunk: string) {
      buffer += chunk;
      let start = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (ch === "\n") {
          processLine(buffer.slice(start, i));
          start = i + 1;
        } else if (ch === "\r") {
          if (i + 1 < buffer.length && buffer[i + 1] === "\n") {
            processLine(buffer.slice(start, i));
            i += 1;
            start = i + 1;
          } else if (i + 1 < buffer.length) {
            processLine(buffer.slice(start, i));
            start = i + 1;
          } else {
            // Wait for the next chunk in case `\r` is followed by `\n`.
            break;
          }
        }
      }
      buffer = buffer.slice(start);
    },
    reset() {
      buffer = "";
      dataLines = [];
    },
  };
}

export function queryKeysForSseEvent(event: SseEvent): readonly (readonly unknown[])[] {
  switch (event.type) {
    case "connected":
    case "heartbeat":
    case "resume_chat.progress":
    case "answers_chat.progress":
    case "onboarding.agent_updated":
    case "eval.updated":
    case "prep.updated":
      return [];
    case "daemon.state_changed":
      return [mobileQueryKeys.missionControl, mobileQueryKeys.settings];
    case "linq.updated":
      return [mobileQueryKeys.settings];
    case "gmail.updated":
      return [mobileQueryKeys.gmail, mobileQueryKeys.settings];
    case "application.updated":
      return [mobileQueryKeys.missionControl, mobileQueryKeys.application(event.applicationId)];
    case "postings.dismissal_changed":
      return [mobileQueryKeys.missionControl, mobileQueryKeys.applicationsRoot];
    case "postings.updated":
      return event.closedCount > 0 || event.reopenedCount > 0
        ? [mobileQueryKeys.missionControl, mobileQueryKeys.applicationsRoot]
        : [mobileQueryKeys.missionControl];
    case "tailor.trace_updated":
      return event.trace.status === "succeeded"
        ? [mobileQueryKeys.application(event.applicationId), mobileQueryKeys.missionControl]
        : [];
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

export interface InvalidationCoalescer {
  enqueue(keys: readonly (readonly unknown[])[]): void;
  flush(): void;
  cancel(): void;
}

export function createInvalidationCoalescer(
  invalidate: (queryKey: readonly unknown[]) => void,
  delayMs = 350,
): InvalidationCoalescer {
  const pending = new Map<string, readonly unknown[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending.size === 0) {
      return;
    }
    const keys = [...pending.values()];
    pending.clear();
    for (const key of keys) {
      invalidate(key);
    }
  };

  return {
    enqueue(keys) {
      if (keys.length === 0) {
        return;
      }
      for (const key of keys) {
        pending.set(JSON.stringify(key), key);
      }
      if (timer === null) {
        timer = setTimeout(flush, delayMs);
      }
    },
    flush,
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending.clear();
    },
  };
}

export interface ConnectNightswatchEventsOptions {
  serverUrl: string;
  token: string;
  onEvent: (event: SseEvent) => void;
  onStateChange?: (state: SseConnectionState) => void;
  onUnauthorized?: () => void;
  fetchImpl?: SseFetchLike;
  backoffDelaysMs?: readonly number[];
}

export interface NightswatchEventStream {
  disconnect(): void;
}

async function resolveDefaultSseFetch(): Promise<SseFetchLike> {
  try {
    const expoFetchModule = await import("expo/fetch");
    return (input, init) => expoFetchModule.fetch(input, init);
  } catch {
    return (input, init) => globalThis.fetch(input, init);
  }
}

export function connectNightswatchEvents(
  options: ConnectNightswatchEventsOptions,
): NightswatchEventStream {
  const origin = normalizeMobileServerOrigin(options.serverUrl);
  if (!origin) {
    options.onStateChange?.("offline");
    return { disconnect() {} };
  }

  const delays =
    options.backoffDelaysMs && options.backoffDelaysMs.length > 0
      ? options.backoffDelaysMs
      : SSE_RECONNECT_DELAYS_MS;

  let disposed = false;
  let attempt = 0;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastState: SseConnectionState | null = null;

  const setState = (next: SseConnectionState) => {
    if (disposed && next !== "offline") {
      return;
    }
    if (lastState === next) {
      return;
    }
    lastState = next;
    options.onStateChange?.(next);
  };

  const scheduleReconnect = () => {
    if (disposed) {
      return;
    }
    const delayMs = delays[Math.min(attempt, delays.length - 1)] ?? 1_000;
    attempt += 1;
    setState("reconnecting");
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void openStream();
    }, delayMs);
  };

  const openStream = async () => {
    if (disposed) {
      return;
    }

    setState(attempt === 0 ? "connecting" : "reconnecting");
    const controller = new AbortController();
    activeController = controller;

    try {
      const fetchFn = options.fetchImpl ?? (await resolveDefaultSseFetch());
      if (disposed) {
        return;
      }

      const response = await fetchFn(`${origin}/api/events`, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${options.token}`,
          "Cache-Control": "no-cache",
        },
        signal: controller.signal,
      });

      if (disposed) {
        return;
      }

      if (response.status === 401) {
        disposed = true;
        setState("offline");
        options.onUnauthorized?.();
        return;
      }

      if (!response.ok || !response.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      setState("connected");

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      const parser = createSseParser((event) => {
        if (disposed) {
          return;
        }
        attempt = 0;
        setState("connected");
        options.onEvent(event);
      });

      try {
        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value) {
            parser.feed(decoder.decode(value, { stream: true }));
          }
        }
        if (!disposed) {
          const trailing = decoder.decode();
          if (trailing) {
            parser.feed(trailing);
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancellation errors during teardown.
        }
      }

      if (!disposed) {
        scheduleReconnect();
      }
    } catch {
      if (!disposed) {
        scheduleReconnect();
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  };

  void openStream();

  return {
    disconnect() {
      if (disposed) {
        return;
      }
      disposed = true;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
      setState("offline");
    },
  };
}
