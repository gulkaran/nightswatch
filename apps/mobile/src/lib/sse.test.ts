import type { SseEvent } from "@nightswatch/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mobileQueryKeys } from "./query-keys";
import {
  type SseConnectionState,
  type SseFetchLike,
  connectNightswatchEvents,
  createInvalidationCoalescer,
  createSseParser,
  queryKeysForSseEvent,
} from "./sse";

const NOW = "2026-12-22T03:00:00.000Z";

function streamFromChunks(chunks: string[], closeAtEnd = true): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (closeAtEnd) {
        controller.close();
      }
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createSseParser", () => {
  it("parses events split across arbitrary chunks and CRLF line endings while ignoring comments and invalid frames", () => {
    const received: SseEvent[] = [];
    const parser = createSseParser((event) => received.push(event));

    parser.feed(": keep-alive comment\r\n\r\n");
    parser.feed('event: connected\r\ndata: {"type":"connected","timestamp":"');
    parser.feed(`${NOW}","daemonState":"running"}\r\n\r\n`);
    parser.feed("event: broken\ndata: {not valid json}\n\n");
    parser.feed('event: unknown\ndata: {"type":"future.event"}\n\n');
    parser.feed(
      `event: application.updated\ndata: {"type":"application.updated","applicationId":"app-42","status":"needs_input","updatedAt":"${NOW}"}\n\n`,
    );

    expect(received).toEqual([
      { type: "connected", timestamp: NOW, daemonState: "running" },
      {
        type: "application.updated",
        applicationId: "app-42",
        status: "needs_input",
        updatedAt: NOW,
      },
    ]);
  });
});

describe("queryKeysForSseEvent & invalidation coalescer", () => {
  it("maps SSE event variants to the exact query keys to invalidate", () => {
    expect(
      queryKeysForSseEvent({ type: "connected", timestamp: NOW, daemonState: "running" }),
    ).toEqual([]);
    expect(queryKeysForSseEvent({ type: "heartbeat", timestamp: NOW })).toEqual([]);
    expect(
      queryKeysForSseEvent({
        type: "daemon.state_changed",
        daemonState: "paused",
        updatedAt: NOW,
      }),
    ).toEqual([mobileQueryKeys.missionControl, mobileQueryKeys.settings]);
    expect(queryKeysForSseEvent({ type: "gmail.updated" })).toEqual([
      mobileQueryKeys.gmail,
      mobileQueryKeys.settings,
    ]);
    expect(
      queryKeysForSseEvent({
        type: "application.updated",
        applicationId: "app-7",
        status: "submitted",
        updatedAt: NOW,
      }),
    ).toEqual([mobileQueryKeys.missionControl, mobileQueryKeys.application("app-7")]);
    expect(
      queryKeysForSseEvent({
        type: "postings.updated",
        discoveredCount: 3,
        reopenedCount: 0,
        closedCount: 0,
        deletedCount: 0,
        updatedAt: NOW,
      }),
    ).toEqual([mobileQueryKeys.missionControl]);
    expect(
      queryKeysForSseEvent({
        type: "postings.updated",
        discoveredCount: 0,
        reopenedCount: 0,
        closedCount: 2,
        deletedCount: 0,
        updatedAt: NOW,
      }),
    ).toEqual([mobileQueryKeys.missionControl, mobileQueryKeys.applicationsRoot]);
  });

  it("coalesces burst invalidations into one flush per unique query key", () => {
    vi.useFakeTimers();
    const invalidated: (readonly unknown[])[] = [];
    const coalescer = createInvalidationCoalescer((key) => invalidated.push(key), 200);

    coalescer.enqueue([mobileQueryKeys.missionControl]);
    coalescer.enqueue([mobileQueryKeys.missionControl, mobileQueryKeys.application("app-1")]);
    coalescer.enqueue([mobileQueryKeys.missionControl]);

    expect(invalidated).toEqual([]);
    vi.advanceTimersByTime(200);

    expect(invalidated).toEqual([
      mobileQueryKeys.missionControl,
      mobileQueryKeys.application("app-1"),
    ]);
  });
});

describe("connectNightswatchEvents", () => {
  it("streams Bearer-authenticated SSE events, reconnects after disconnects, and stops cleanly on disconnect()", async () => {
    vi.useFakeTimers();
    const states: SseConnectionState[] = [];
    const events: SseEvent[] = [];
    const requests: Array<{ url: string; auth?: string }> = [];

    let callCount = 0;
    const fetchMock: SseFetchLike = async (url, init) => {
      callCount += 1;
      requests.push({ url, auth: init?.headers?.Authorization });
      if (callCount === 1) {
        return {
          status: 200,
          ok: true,
          body: streamFromChunks(
            [
              `event: connected\ndata: {"type":"connected","timestamp":"${NOW}","daemonState":"running"}\n\n`,
            ],
            true,
          ),
        };
      }
      return {
        status: 200,
        ok: true,
        body: streamFromChunks([`event: gmail.updated\ndata: {"type":"gmail.updated"}\n\n`], false),
      };
    };

    const stream = connectNightswatchEvents({
      serverUrl: "https://mac.tailnet.ts.net/",
      token: "nwm_stream_secret",
      onEvent: (event) => events.push(event),
      onStateChange: (state) => states.push(state),
      fetchImpl: fetchMock,
      backoffDelaysMs: [50, 100],
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("connected");
    expect(states).toContain("connected");
    expect(states).toContain("reconnecting");

    await vi.advanceTimersByTimeAsync(60);
    expect(requests).toEqual([
      { url: "https://mac.tailnet.ts.net/api/events", auth: "Bearer nwm_stream_secret" },
      { url: "https://mac.tailnet.ts.net/api/events", auth: "Bearer nwm_stream_secret" },
    ]);
    expect(events.map((e) => e.type)).toEqual(["connected", "gmail.updated"]);

    stream.disconnect();
    expect(states[states.length - 1]).toBe("offline");
  });

  it("stops reconnecting and fires onUnauthorized when the server returns 401", async () => {
    vi.useFakeTimers();
    const onUnauthorized = vi.fn();
    const states: SseConnectionState[] = [];
    const fetchMock = vi.fn<SseFetchLike>(async () => ({
      status: 401,
      ok: false,
      body: null,
    }));

    const stream = connectNightswatchEvents({
      serverUrl: "https://mac.tailnet.ts.net",
      token: "nwm_revoked",
      onEvent: () => {},
      onStateChange: (state) => states.push(state),
      onUnauthorized,
      fetchImpl: fetchMock,
      backoffDelaysMs: [20, 40],
    });

    await vi.advanceTimersByTimeAsync(200);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]).toBe("offline");
    stream.disconnect();
  });
});
