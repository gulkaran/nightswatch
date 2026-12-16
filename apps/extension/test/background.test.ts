import type { FillReport } from "@nightswatch/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FrameEvent, Reply } from "../src/lib/messages.js";

const frameUrl = "https://job-boards.greenhouse.io/discord/jobs/123";
const report: FillReport = {
  frameUrl,
  stable: true,
  passes: 1,
  fields: [
    {
      field: {
        key: "name",
        label: "Name",
        required: true,
        source: "api",
        kind: "text",
        options: null,
      },
      status: "mismatch",
      expected: { kind: "text", text: "Alex" },
      observed: { kind: "text", text: "Alexander" },
      detail: null,
    },
  ],
};
const application = {
  id: "app-1",
  status: "needs_input",
  submittedAt: null,
  needsInputReason: null,
  fields: [],
  resumePath: null,
};
const success = { ok: true, value: { url: `${frameUrl}/confirmation`, marker: true } };

type Listener = (
  event: FrameEvent,
  sender: { id: string; tab: { id: number }; frameId: number },
  respond: (reply: Reply<unknown>) => void,
) => void;
let receive: Listener;
const probe = vi.fn();
const submitted = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  probe.mockReset().mockResolvedValue({ ok: true, value: { url: frameUrl, marker: false } });
  submitted.mockClear();
  const unused = { addListener: vi.fn() };
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext",
      onInstalled: unused,
      onMessage: {
        addListener(listener: Listener) {
          receive = listener;
        },
      },
      sendMessage: async () => {},
    },
    tabs: { onRemoved: unused, sendMessage: probe },
    action: { onClicked: unused },
    storage: {
      local: {
        get: async () => ({
          connection: {
            engineUrl: "http://localhost:3000",
            pairing: { token: "token", deviceName: "test" },
          },
        }),
      },
      session: { get: async () => ({}), set: async () => {} },
    },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/match")) {
      return Response.json({
        match: "prepared",
        application,
        posting: {
          id: "posting",
          source: "greenhouse",
          company: "Discord",
          title: "Engineer",
          location: "",
          remotePolicy: "",
          salaryRange: null,
          postedAt: null,
          companyLogoUrl: null,
        },
        profile: null,
      });
    }
    submitted(url, JSON.parse(String(init.body)));
    return Response.json({ application: { ...application, status: "submitted" } });
  });
  await import("../src/background.js");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function click(applicationId = application.id) {
  return new Promise<Reply<unknown>>((resolve) =>
    receive(
      {
        kind: "frame.submitting",
        applicationId,
        source: "greenhouse",
        report,
      },
      { id: "ext", tab: { id: 17 }, frameId: 4 },
      resolve,
    ),
  );
}

it("sends the observed edit once after the submitting frame navigates", async () => {
  probe.mockRejectedValueOnce(new Error("Frame unloading")).mockResolvedValue(success);
  const response = click();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await response).toEqual({ ok: true, value: null });
  expect(probe).toHaveBeenLastCalledWith(
    17,
    { kind: "frame.confirmation", source: "greenhouse" },
    { frameId: 4 },
  );
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:3000/api/extension/applications/app-1/submitted",
    { reports: [report] },
  );
});

it("ignores confirmation for a form that matched another application", async () => {
  probe.mockResolvedValue(success);
  expect(await click("app-2")).toEqual({ ok: true, value: null });
  expect(submitted).not.toHaveBeenCalled();
});

it("confirms just before the 120-second deadline", async () => {
  const response = click();
  await vi.advanceTimersByTimeAsync(119_000);
  probe.mockResolvedValue(success);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await response).toEqual({ ok: true, value: null });
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:3000/api/extension/applications/app-1/submitted",
    { reports: [report] },
  );
});

it("expires an unconfirmed click after the 120-second deadline", async () => {
  const response = click();
  await vi.advanceTimersByTimeAsync(121_000);
  probe.mockResolvedValue(success);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await response).toEqual({ ok: true, value: null });
  expect(submitted).not.toHaveBeenCalled();
});
