import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Connection,
  EngineError,
  matchTab,
  normalizeEngineUrl,
  status,
} from "../src/lib/engine.js";

const CONNECTION: Connection = { engineUrl: "http://127.0.0.1:3000", token: "nwx_secret" };

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Answers every engine call with `reply`, and records what the extension sent. */
function engineAnswers(reply: () => Response): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push({
      url,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
    return reply();
  });
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("normalizeEngineUrl", () => {
  it("turns what a person types into the engine's address", () => {
    expect(normalizeEngineUrl("127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(normalizeEngineUrl("  https://nightswatch.example/  ")).toBe(
      "https://nightswatch.example",
    );
    expect(normalizeEngineUrl("http://box.local:3000/nightswatch/")).toBe(
      "http://box.local:3000/nightswatch",
    );
  });

  it("refuses an address the extension can't call", () => {
    expect(normalizeEngineUrl("")).toBeNull();
    expect(normalizeEngineUrl("ftp://box.local")).toBeNull();
    expect(normalizeEngineUrl("javascript://alert(1)")).toBeNull();
  });
});

describe("engine calls", () => {
  it("asks the engine about the tab with this browser's token", async () => {
    const sent = engineAnswers(() => Response.json({ match: "unknown" }));

    const reply = await matchTab(CONNECTION, {
      tabUrl: "https://boards.example/jobs/1",
      frameUrls: ["https://embed.example/form"],
    });

    expect(reply).toEqual({ match: "unknown" });
    expect(sent).toEqual([
      {
        url: "http://127.0.0.1:3000/api/extension/match",
        method: "POST",
        headers: { authorization: "Bearer nwx_secret", "content-type": "application/json" },
        body: {
          tabUrl: "https://boards.example/jobs/1",
          frameUrls: ["https://embed.example/form"],
        },
      },
    ]);
  });

  it("carries the engine's own words when it turns the token away", async () => {
    engineAnswers(() =>
      Response.json({ error: "This extension token isn't paired" }, { status: 401 }),
    );

    const failure = await status(CONNECTION).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(EngineError);
    expect(failure).toMatchObject({ status: 401, message: "This extension token isn't paired" });
  });

  it("says the engine is unreachable when nothing answers", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });

    const failure = await status(CONNECTION).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EngineError);
    expect(failure).toMatchObject({
      status: null,
      message: "Can't reach Nightswatch at http://127.0.0.1:3000",
    });
  });

  it("refuses a reply it doesn't understand instead of acting on it", async () => {
    engineAnswers(() => Response.json({ match: "prepared" }));

    const failure = await matchTab(CONNECTION, {
      tabUrl: "https://x.example",
      frameUrls: [],
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EngineError);
    expect(failure).toMatchObject({
      status: null,
      message: "Nightswatch sent a reply this extension doesn't understand",
    });
  });
});

describe("direct engine discovery", () => {
  const proxy = {
    engineUrl: "http://localhost:5173",
    pairing: { token: "nwx_secret", deviceName: "test" },
  };
  const extension = {
    id: "browser",
    deviceName: "test",
    pairedAt: "2026-01-01T00:00:00Z",
    lastUsedAt: null,
  };
  it("moves an existing pairing only after authenticated status succeeds directly", async () => {
    const { probeConnection } = await import("../src/lib/connection.js");
    const set = vi.fn();
    vi.stubGlobal("chrome", {
      storage: { local: { get: async () => ({ connection: proxy }), set } },
    });
    const calls = engineAnswers(() =>
      Response.json({ extension, engineUrl: CONNECTION.engineUrl }),
    );
    expect(await probeConnection(proxy)).toMatchObject({
      kind: "connected",
      engineUrl: CONNECTION.engineUrl,
    });
    expect(calls.map((call) => call.url)).toEqual(
      [proxy.engineUrl, CONNECTION.engineUrl].map((url) => `${url}/api/extension/status`),
    );
    expect(set).toHaveBeenCalledWith({ connection: { ...proxy, engineUrl: CONNECTION.engineUrl } });
  });
  it("keeps a working proxy if the hint fails or either endpoint is remote", async () => {
    const { directConnection } = await import("../src/lib/connection.js");
    const sent = engineAnswers(() => new Response(null, { status: 401 }));
    expect(await directConnection(proxy, CONNECTION.engineUrl)).toEqual(proxy);
    expect(await directConnection(proxy, "https://remote.example")).toEqual(proxy);
    const remote = { ...proxy, engineUrl: "https://machine.ts.net" };
    expect(await directConnection(remote, CONNECTION.engineUrl)).toEqual(remote);
    expect(sent).toHaveLength(1);
  });
});
