import { describe, expect, it } from "vitest";
import { parseBridgeSseEvents, parseBridgeSseFrames } from "./browser-bridge";

describe("parseBridgeSseFrames", () => {
  it("parses chunked command and blocker SSE frames and ignores heartbeats", () => {
    const state = { buffer: "" };
    const first = parseBridgeSseFrames(
      'event: connected\ndata: {"ok":true}\n\nevent: command\ndata: {"commandId":"c1","applicationId":"app-1",',
      state,
    );
    expect(first).toEqual([]);

    const second = parseBridgeSseEvents(
      '"action":{"kind":"click","ref":"e3"}}\n\nevent: blocker\ndata: {"applicationId":"app-1","company":"Discord","title":"Data Engineer","kind":"captcha","detail":"Cloudflare Turnstile"}\n\nevent: heartbeat\ndata: {"timestamp":"2026-01-01T00:00:00Z"}\n\n',
      state,
    );
    expect(second).toEqual([
      {
        kind: "command",
        command: {
          commandId: "c1",
          applicationId: "app-1",
          action: { kind: "click", ref: "e3" },
        },
      },
      {
        kind: "blocker",
        blocker: {
          applicationId: "app-1",
          company: "Discord",
          title: "Data Engineer",
          kind: "captcha",
          detail: "Cloudflare Turnstile",
        },
      },
    ]);
  });
});
