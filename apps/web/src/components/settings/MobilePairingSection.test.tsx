// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobilePairingSection } from "./MobilePairingSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function mountSection(fetchMock: typeof fetch) {
  globalThis.fetch = fetchMock;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MobilePairingSection />
      </QueryClientProvider>,
    );
  });
  return {
    container,
    queryClient,
    unmount: () => {
      act(() => root.unmount());
      queryClient.clear();
    },
  };
}

describe("MobilePairingSection", () => {
  it("generates a QR code, displays pairing details, and hides the code after a device pairs", async () => {
    let devices: Array<{
      id: string;
      deviceName: string;
      platform: "ios" | "android";
      pairedAt: string;
      lastUsedAt: string | null;
    }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      if (url === "/api/connections/mobile" && method === "GET") {
        return Response.json({ devices });
      }
      if (url === "/api/connections/mobile/pairing-code" && method === "POST") {
        return Response.json(
          {
            engineUrl: "https://mac.tailnet.ts.net",
            code: "ABCD-EFGH",
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
          { status: 201 },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as unknown as typeof fetch;

    const view = await mountSection(fetchMock);
    try {
      expect(view.container.textContent).toContain("iOS app");
      expect(view.container.textContent).toContain("No paired devices");

      const pairButton = Array.from(view.container.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Pair iOS app",
      );
      expect(pairButton).toBeDefined();

      await act(async () => {
        pairButton?.click();
      });

      await vi.waitFor(() => {
        const svg = view.container.querySelector(
          'svg[role="img"][aria-label="iOS pairing QR code"]',
        );
        expect(svg).not.toBeNull();
        const path = svg?.querySelector("path");
        expect(path?.getAttribute("d")?.length).toBeGreaterThan(20);
      });

      const addressOutput = view.container.querySelector(
        'output[aria-label="Nightswatch address"]',
      );
      expect(addressOutput?.textContent).toBe("https://mac.tailnet.ts.net");
      const codeOutput = view.container.querySelector('output[aria-label="Pairing code"]');
      expect(codeOutput?.textContent).toBe("ABCD-EFGH");

      devices = [
        {
          id: "mob-abcdef123456",
          deviceName: "Alex's iPhone",
          platform: "ios",
          pairedAt: "2026-12-22T02:00:00.000Z",
          lastUsedAt: null,
        },
      ];
      await act(async () => {
        await view.queryClient.invalidateQueries();
      });

      await vi.waitFor(() => {
        expect(view.container.querySelector('svg[aria-label="iOS pairing QR code"]')).toBeNull();
        expect(view.container.textContent).toContain("Alex's iPhone");
        expect(view.container.textContent).toContain("Never used");
      });
    } finally {
      view.unmount();
    }
  });

  it("revokes a paired device from the list", async () => {
    const initialDevice = {
      id: "mob-123456789abc",
      deviceName: "Work iPhone",
      platform: "ios" as const,
      pairedAt: "2026-12-22T02:00:00.000Z",
      lastUsedAt: "2026-12-22T02:05:00.000Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      if (url === "/api/connections/mobile" && method === "GET") {
        return Response.json({ devices: [initialDevice] });
      }
      if (url === "/api/connections/mobile/mob-123456789abc" && method === "DELETE") {
        return Response.json({ devices: [] });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as unknown as typeof fetch;

    const view = await mountSection(fetchMock);
    try {
      await vi.waitFor(() => {
        expect(view.container.textContent).toContain("Work iPhone");
      });

      const revokeButton = view.container.querySelector('button[aria-label="Revoke Work iPhone"]');
      expect(revokeButton).not.toBeNull();

      await act(async () => {
        (revokeButton as HTMLButtonElement).click();
      });

      await vi.waitFor(() => {
        expect(view.container.textContent).toContain("No paired devices");
        expect(view.container.textContent).not.toContain("Work iPhone");
      });
    } finally {
      view.unmount();
    }
  });
});
