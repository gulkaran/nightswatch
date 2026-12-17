// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["needs_input", "submitted"])(
  "preserves %s through a missed probe and backoff, then honors revocation",
  async (status) => {
    vi.resetModules();
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="app"></div>';
    const listener = { addListener: vi.fn() };
    const connection = {
      engineUrl: "http://localhost:3000",
      pairing: { token: "token", deviceName: "test" },
    };
    const tabUrl = "https://jobs.lever.co/board/123/thanks";
    const sendMessage = vi.fn(async ({ kind }) => ({
      ok: true,
      value:
        kind === "frame.tab"
          ? 17
          : kind === "tab.urls"
            ? { tabUrl, frameUrls: [] }
            : kind === "tab.read"
              ? { reached: true, supported: true, forms: [], confirmed: true }
              : null,
    }));
    vi.stubGlobal("chrome", {
      runtime: { id: "ext", getURL: (path: string) => path, onMessage: listener, sendMessage },
      tabs: { sendMessage: async () => true, onUpdated: listener },
      storage: { local: { get: async () => ({ connection }) }, onChanged: listener },
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
      },
    );
    const probe = vi.fn().mockImplementation(() =>
      Response.json({
        extension: {
          id: "ext",
          deviceName: "test",
          pairedAt: "2026-01-01T00:00:00Z",
          lastUsedAt: null,
        },
      }),
    );
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/status")
        ? probe()
        : Response.json({
            match: "prepared",
            application: {
              id: "app",
              status,
              fields: [],
              resumePath: null,
              submittedAt: null,
              needsInputReason: null,
            },
            posting: {
              id: "posting",
              source: "lever",
              company: "Acme",
              title: "Engineer",
              location: "",
              remotePolicy: "",
              salaryRange: null,
              postedAt: null,
              companyLogoUrl: null,
            },
            profile: null,
          }),
    );
    await import("../src/sidepanel.js");
    await vi.advanceTimersByTimeAsync(1);
    const heading = document.querySelector("h1");
    expect(heading?.textContent).toBe("Engineer");
    if (status === "needs_input") {
      const manual = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Mark as Submitted",
      );
      expect(manual?.disabled).toBe(false);
      manual?.click();
      expect(document.body.textContent).toContain("Did you press");
    } else {
      expect(document.querySelector(".submitted svg")).toBeTruthy();
    }
    const banner = document.querySelector<HTMLElement>(".notice");
    const before = document.querySelector("h1");
    probe.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(banner?.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toBe("Reconnecting to Nightswatch…");
    await vi.advanceTimersByTimeAsync(9998);
    expect(probe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2);
    expect(banner?.hidden).toBe(true);
    expect(document.querySelector("h1")).toBe(before);
    probe.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(document.body.textContent).toContain("This browser was revoked");
  },
);
