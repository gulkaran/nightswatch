import { MOBILE_API_VERSION } from "@nightswatch/shared";
import { describe, expect, it, vi } from "vitest";
import {
  type FetchLike,
  MobileApiClient,
  MobileApiError,
  checkServerHealth,
  pairMobileServer,
} from "./api";

const NOW = "2026-12-22T02:50:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("MobileApiClient & pairing helpers", () => {
  it("validates health response and throws version_mismatch when mobileApiVersion differs", async () => {
    const okFetch = vi.fn<FetchLike>(async () =>
      jsonResponse({
        status: "ok",
        service: "nightswatch-server",
        version: "0.1.0",
        authMode: "token",
        schemaVersion: 43,
        uptimeSeconds: 120,
        revealFiles: false,
        mobileApiVersion: MOBILE_API_VERSION,
      }),
    );

    const health = await checkServerHealth("https://mac.tailnet.ts.net/", okFetch);
    expect(health.mobileApiVersion).toBe(MOBILE_API_VERSION);
    expect(okFetch).toHaveBeenCalledWith(
      "https://mac.tailnet.ts.net/api/health",
      expect.objectContaining({ method: "GET" }),
    );

    const mismatchFetch = vi.fn<FetchLike>(async () =>
      jsonResponse({
        status: "ok",
        service: "nightswatch-server",
        version: "0.9.0",
        authMode: "token",
        schemaVersion: 99,
        uptimeSeconds: 120,
        revealFiles: false,
        mobileApiVersion: MOBILE_API_VERSION + 1,
      }),
    );

    await expect(checkServerHealth("https://mac.tailnet.ts.net", mismatchFetch)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof MobileApiError &&
        error.kind === "version_mismatch" &&
        error.serverVersion === MOBILE_API_VERSION + 1 &&
        error.expectedVersion === MOBILE_API_VERSION,
    );
  });

  it("pairs a mobile device without sending an Authorization header and parses the response", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(
        {
          engineUrl: "https://mac.tailnet.ts.net",
          token: "nwm_paired_secret",
          device: {
            id: "mob-123456789abc",
            deviceName: "Alex's iPhone",
            platform: "ios",
            pairedAt: NOW,
            lastUsedAt: null,
          },
        },
        201,
      ),
    );

    const result = await pairMobileServer(
      "https://mac.tailnet.ts.net/settings",
      { code: "ABCD-EFGH", deviceName: "Alex's iPhone", platform: "ios" },
      fetchMock,
    );

    expect(result.token).toBe("nwm_paired_secret");
    expect(result.device.id).toBe("mob-123456789abc");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://mac.tailnet.ts.net/api/mobile/pair");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)?.Authorization).toBeUndefined();
  });

  it("attaches Bearer authorization header on authenticated requests and classifies 401 as unauthorized", async () => {
    const fetchMock = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        jsonResponse({
          engineUrl: "https://mac.tailnet.ts.net",
          device: {
            id: "mob-123456789abc",
            deviceName: "iPhone",
            platform: "ios",
            pairedAt: NOW,
            lastUsedAt: NOW,
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "This mobile token isn't paired" }, 401));

    const client = new MobileApiClient({
      serverUrl: "https://mac.tailnet.ts.net",
      token: "nwm_live_token",
      fetchImpl: fetchMock,
    });

    const status = await client.getMobileStatus();
    expect(status.device.deviceName).toBe("iPhone");
    expect((fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>)?.Authorization).toBe(
      "Bearer nwm_live_token",
    );

    await expect(client.getMissionControl()).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof MobileApiError &&
        error.kind === "unauthorized" &&
        error.status === 401 &&
        error.message.includes("paired"),
    );
  });

  it("classifies network errors, HTTP errors, and schema mismatches accurately", async () => {
    const networkClient = new MobileApiClient({
      serverUrl: "http://127.0.0.1:3000",
      token: "nwm_tok",
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    await expect(networkClient.getGmail()).rejects.toSatisfy(
      (error: unknown) => error instanceof MobileApiError && error.kind === "network",
    );

    const httpClient = new MobileApiClient({
      serverUrl: "http://127.0.0.1:3000",
      token: "nwm_tok",
      fetchImpl: async () => jsonResponse({ error: "Scan already in progress" }, 409),
    });

    await expect(httpClient.scanNow()).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof MobileApiError &&
        error.kind === "http" &&
        error.status === 409 &&
        error.message === "Scan already in progress",
    );

    const invalidClient = new MobileApiClient({
      serverUrl: "http://127.0.0.1:3000",
      token: "nwm_tok",
      fetchImpl: async () => jsonResponse({ unexpected: true }, 200),
    });

    await expect(invalidClient.getGmail()).rejects.toSatisfy(
      (error: unknown) => error instanceof MobileApiError && error.kind === "invalid_response",
    );
  });

  it("builds authorized headers, resume PDF URLs, and logo URLs cleanly", () => {
    const client = new MobileApiClient({
      serverUrl: "https://mac.tailnet.ts.net:443/extra",
      token: "nwm_abc",
    });

    expect(client.buildAuthorizedHeaders({ Accept: "application/pdf" })).toEqual({
      Authorization: "Bearer nwm_abc",
      Accept: "application/pdf",
    });
    expect(client.resumePdfUrl("app/1")).toBe(
      "https://mac.tailnet.ts.net/api/applications/app%2F1/resume.pdf",
    );
    expect(client.resumePdfUrl("app-1", "2026-12-22T00:00:00Z")).toBe(
      "https://mac.tailnet.ts.net/api/applications/app-1/resume.pdf?v=2026-12-22T00%3A00%3A00Z",
    );
    expect(client.logoUrl("stripe.com", "v2")).toBe(
      "https://mac.tailnet.ts.net/api/logos/stripe.com?theme=light&v=v2",
    );
    expect(client.logoUrl("stripe.com", "v2", "dark")).toBe(
      "https://mac.tailnet.ts.net/api/logos/stripe.com?theme=dark&v=v2",
    );
  });

  it("calls updateSettings, updateDaemonState, dismissCompany, and restorePostings with expected HTTP routes and payloads", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const fetchMock: FetchLike = async (url, init) => {
      calls.push({
        url,
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.endsWith("/api/settings")) {
        return jsonResponse({
          timezone: "America/New_York",
          language: "en-US",
          theme: "dark",
          font: "sf-pro",
          glassOpacity: 75,
          pollingIntervalMinutes: 15,
          dailySubmissionCap: null,
          deleteClosedPostingsAfterDays: 7,
          notifications: {},
          autoPrepare: true,
          autoSubmit: false,
          schedulesEnabled: false,
          schedules: [],
          connections: {},
          updatedAt: NOW,
        });
      }
      if (url.endsWith("/api/companies/dismiss")) {
        return jsonResponse({ postingIds: ["p-1", "p-2"], dismissedAt: NOW });
      }
      if (url.endsWith("/api/postings/restore")) {
        return jsonResponse({ postingIds: ["p-1"] });
      }
      return jsonResponse({
        onboarded: true,
        daemonState: "paused",
        logoVersion: "v1",
        lastVisitedAt: NOW,
        sinceLastVisited: { submitted: 0, needsInput: 0, matched: 0 },
        activity: {
          timezone: "UTC",
          today: "2026-12-22",
          nextDayAt: "2026-12-23T00:00:00.000Z",
          days: [],
          totalSubmitted: 0,
          totalInterviews: 0,
        },
        usage: { totalTokens: 0, totalRuns: 0, totalCostUsd: 0, providers: [], dailySeries: [] },
        thisMonth: { submitted: 0, submittedDelta: 0 },
        funnel: {
          submitted: 0,
          awaiting: 0,
          screening: 0,
          interviewing: 0,
          offer: 0,
          rejected: 0,
          gmailConnected: false,
        },
        needsInput: [],
        working: [],
        submitted: [],
        findings: [],
      });
    };

    const client = new MobileApiClient({
      serverUrl: "http://127.0.0.1:3000",
      token: "nwm_tok",
      fetchImpl: fetchMock,
    });

    const settings = await client.updateSettings({ autoPrepare: true });
    expect(settings.autoPrepare).toBe(true);

    const mc = await client.updateDaemonState("paused");
    expect(mc.daemonState).toBe("paused");

    const dismissed = await client.dismissCompany("Acme");
    expect(dismissed.postingIds).toEqual(["p-1", "p-2"]);

    const restored = await client.restorePostings(["p-1"]);
    expect(restored.postingIds).toEqual(["p-1"]);

    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:3000/api/settings",
        method: "PATCH",
        body: JSON.stringify({ autoPrepare: true }),
      },
      {
        url: "http://127.0.0.1:3000/api/runtime",
        method: "PATCH",
        body: JSON.stringify({ daemonState: "paused" }),
      },
      {
        url: "http://127.0.0.1:3000/api/companies/dismiss",
        method: "POST",
        body: JSON.stringify({ company: "Acme" }),
      },
      {
        url: "http://127.0.0.1:3000/api/postings/restore",
        method: "POST",
        body: JSON.stringify({ postingIds: ["p-1"] }),
      },
    ]);
  });
});
