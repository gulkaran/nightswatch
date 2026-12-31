import type { FillReport } from "@nightswatch/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FrameEvent, PanelRequest, Reply } from "../src/lib/messages.js";
import { deferred } from "./deferred.js";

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
type Listener = (
  event: FrameEvent | PanelRequest,
  sender: { id: string; tab: { id: number }; frameId: number; url: string },
  respond: (reply: Reply<unknown>) => void,
) => void;
let receive: Listener;
const probe = vi.fn();
const submitted = vi.fn();
const broadcast = vi.fn();
const committed = vi.fn();
const historyUpdated = vi.fn();
const completed = vi.fn();
const alarm = vi.fn();
let session: Record<string, unknown>;
let local: Record<string, unknown>;
const receipt = "https://careers.example.com/thank-you";

function send(event: FrameEvent | PanelRequest, url = frameUrl, frameId = 4) {
  return new Promise<Reply<unknown>>((resolve) =>
    receive(event, { id: "ext", tab: { id: 17 }, frameId, url }, resolve),
  );
}

async function restart() {
  vi.resetModules();
  await import("../src/background.js");
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  probe.mockReset().mockResolvedValue({ ok: true, value: { url: frameUrl, marker: false } });
  broadcast.mockResolvedValue(undefined);
  const unused = { addListener: vi.fn() };
  session = {};
  local = {
    connection: {
      engineUrl: "http://localhost:3000",
      pairing: { token: "token", deviceName: "test" },
    },
  };
  const area = (data: Record<string, unknown>) => ({
    get: async () => data,
    set: async (update: Record<string, unknown>) => Object.assign(data, update),
  });
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext",
      onMessage: {
        addListener(listener: Listener) {
          receive = listener;
        },
      },
      sendMessage: broadcast,
    },
    tabs: { onRemoved: unused, sendMessage: probe },
    webNavigation: {
      onCommitted: { addListener: committed },
      onHistoryStateUpdated: { addListener: historyUpdated },
      onCompleted: { addListener: completed },
    },
    alarms: { create: vi.fn(), clear: vi.fn(), onAlarm: { addListener: alarm } },
    action: { onClicked: unused },
    storage: { local: area(local), session: area(session) },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    submitted(url, JSON.parse(String(init.body)));
    return Response.json({ application: { ...application, status: "submitted" } });
  });
  await restart();
  await send({
    kind: "tab.bind",
    tabId: 17,
    applicationId: application.id,
    source: "greenhouse",
    submitted: false,
    tabUrl: frameUrl,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps an edit across a worker restart, deduplicates navigation and remembers both URLs after the session ends", async () => {
  probe.mockRejectedValueOnce(new Error("Frame unloading"));
  await send({ kind: "frame.submitting", applicationId: application.id, report });
  expect(session["tab:17"]).toMatchObject({ phase: "submitting" });
  await restart();
  const nav = { tabId: 17, frameId: 4, url: receipt };
  committed.mock.lastCall?.[0](nav);
  historyUpdated.mock.lastCall?.[0](nav);
  await vi.advanceTimersByTimeAsync(1);
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:3000/api/extension/applications/app-1/submitted",
    { reports: [report], confirmationUrl: receipt },
  );
  expect(broadcast).toHaveBeenCalledWith({ kind: "tab.submitted", tabId: 17 });
  expect(session["tab:17"]).toMatchObject({ phase: "submitted", confirmationUrl: receipt });
  session["tab:17"] = undefined;
  await restart();
  for (const url of [frameUrl, `${receipt}/?src=reload`]) {
    expect(await send({ kind: "frame.lookup", url })).toEqual({ ok: true, value: "app-1" });
  }
  expect(await send({ kind: "frame.lookup", url: "https://elsewhere.example" })).toEqual({
    ok: true,
    value: null,
  });
});

it("uses a persisted Workday binding before frame hydration and retries confirmed evidence on an alarm", async () => {
  const url = "https://acme.wd5.myworkdayjobs.com/Careers/job/Seattle/Engineer_JR123/apply";
  await send({
    kind: "tab.bind",
    tabId: 17,
    applicationId: "app-2",
    source: "workday",
    submitted: false,
    tabUrl: url,
  });
  probe.mockResolvedValue({ ok: true, value: { url, marker: false } });
  await send({ kind: "frame.submitting", report: null }, url);
  expect(submitted).not.toHaveBeenCalled();
  probe.mockResolvedValue({ ok: true, value: { url, marker: true } });
  submitted.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  await send({ kind: "frame.confirmed" }, url);
  await restart();
  alarm.mock.lastCall?.[0]({ name: "submit:17" });
  await vi.advanceTimersByTimeAsync(1);
  expect(submitted).toHaveBeenLastCalledWith(
    "http://localhost:3000/api/extension/applications/app-2/submitted",
    { reports: [], confirmationUrl: url },
  );
  expect(session["tab:17"]).toMatchObject({ phase: "submitted", source: "workday" });
});

it("ignores stale jobs, unrelated subframes and confirmations arriving after the intent expires", async () => {
  await send({ kind: "frame.submitting", applicationId: "different", report });
  expect(session["tab:17"]).toMatchObject({ phase: "matched" });
  await send({ kind: "frame.submitting", report });
  committed.mock.lastCall?.[0]({ tabId: 17, frameId: 5, url: receipt });
  await vi.advanceTimersByTimeAsync(61_000);
  historyUpdated.mock.lastCall?.[0]({ tabId: 17, frameId: 4, url: receipt });
  await vi.advanceTimersByTimeAsync(1);
  expect(session["tab:17"]).toMatchObject({ phase: "matched" });
  expect(submitted).not.toHaveBeenCalled();
});

it("records manual confirmation without any reports and retains the URL", async () => {
  await send({ kind: "tab.submit", tabId: 17, applicationId: "app-1", confirmationUrl: receipt });
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:3000/api/extension/applications/app-1/submitted",
    { reports: [], confirmationUrl: receipt },
  );
  expect(local.submitted).toMatchObject({ [receipt]: { applicationId: "app-1" } });
});

it("does not treat an address typed into a reused tab as an employer redirect", async () => {
  await send({ kind: "frame.submitting", report });
  committed.mock.lastCall?.[0]({ tabId: 17, frameId: 0, url: receipt, transitionType: "typed" });
  await vi.advanceTimersByTimeAsync(1);
  expect(submitted).not.toHaveBeenCalled();
  expect(session["tab:17"]).toMatchObject({ phase: "matched" });
});

it("keeps the newest 200 normalized URLs when tabs finish together", async () => {
  const { rememberSubmission } = await import("../src/lib/tab-state.js");
  const origin = "https://employer.example";
  const state = {
    applicationId: "app",
    source: "lever" as const,
    phase: "submitted" as const,
    origin,
  };
  await Promise.all(
    Array.from({ length: 101 }, (_, i) =>
      rememberSubmission({
        ...state,
        postingUrl: `${origin}/${i}`,
        confirmationUrl: `${origin}/${i}/success?tracking=private`,
        updatedAt: i,
      }),
    ),
  );
  const keys = Object.keys(local.submitted as object);
  expect(keys).toHaveLength(200);
  expect(keys).not.toContain(`${origin}/0`);
  expect(keys).toContain(`${origin}/100/success`);
});

it("relays only the bound application's field requests with encoded keys and live text", async () => {
  const applicationId = application.id;
  const fieldKey = "why/now?";
  const fields = [
    {
      kind: "textarea" as const,
      label: "Why now?",
      required: true,
      options: null,
      source: "page" as const,
      key: fieldKey,
    },
  ];
  const edit = { instruction: "Shorter", currentText: "My edit", fieldLabel: "Why now?" };
  const revised = {
    text: "Done",
    answer: { status: "ready", origin: "ai", value: { kind: "text", text: "Done" } },
    messages: [],
  };
  const resolved = { fields: [], pendingAiKeys: [fieldKey] };
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(resolved))
    .mockResolvedValueOnce(Response.json({ fields: [] }))
    .mockResolvedValueOnce(Response.json(revised))
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal("fetch", request);
  expect(await send({ kind: "frame.resolve_profile", applicationId, fields })).toEqual({
    ok: true,
    value: resolved,
  });
  expect(await send({ kind: "frame.draft", applicationId, fields })).toEqual({
    ok: true,
    value: [],
  });
  expect(await send({ kind: "frame.revise_field", applicationId, fieldKey, edit })).toEqual({
    ok: true,
    value: revised,
  });
  expect(await send({ kind: "frame.field_chat", applicationId, fieldKey })).toEqual({
    ok: true,
    value: { messages: [] },
  });
  expect(await send({ kind: "frame.field_chat", applicationId: "other", fieldKey })).toMatchObject({
    ok: false,
  });
  expect(
    request.mock.calls.map(([url, init]) => [
      url.split("/api/extension/applications/app-1/")[1],
      init.method,
      init.headers.Authorization,
      init.body,
    ]),
  ).toEqual([
    ["resolve-profile", "POST", "Bearer token", JSON.stringify({ fields })],
    ["draft", "POST", "Bearer token", JSON.stringify({ fields })],
    ["fields/why%2Fnow%3F/revise", "POST", "Bearer token", JSON.stringify(edit)],
    ["fields/why%2Fnow%3F/chat", "GET", "Bearer token", undefined],
  ]);
});

it("finishes every frame before drafting and reports progress with the first pass", async () => {
  chrome.webNavigation.getAllFrames = vi.fn().mockResolvedValue([
    { frameId: 0, url: frameUrl },
    { frameId: 4, url: frameUrl },
  ]);
  const job = {
    applicationId: application.id,
    source: "greenhouse" as const,
    fields: [],
    fileNames: {},
  };
  const calls: string[] = [];
  const draft = deferred<void>();
  const started = deferred<void>();
  probe.mockImplementation(async (_, { kind }, { frameId }) => {
    calls.push(`${kind}:${frameId}`);
    if (kind === "frame.fill_drafts") {
      started.resolve();
      await draft.promise;
    }
    return {
      ok: true,
      value: {
        report,
        supported: true,
        confirmed: false,
        pending: kind === "frame.fill" && frameId === 0 ? 2 : 0,
        uploadFailed: false,
      },
    };
  });
  const result = send({ kind: "tab.fill", tabId: 17, job, files: {} });
  await started.promise;
  expect(calls).toEqual(["frame.fill:0", "frame.fill:4", "frame.fill_drafts:0"]);
  expect(broadcast).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "tab.drafting",
      count: 2,
      tab: expect.objectContaining({
        forms: [
          { frameId: 0, report },
          { frameId: 4, report },
        ],
      }),
    }),
  );
  draft.resolve();
  expect(await result).toMatchObject({ ok: true, value: { uploadFailed: false } });
});

it("stops after five draft rounds and releases the tab queue when new questions keep appearing", async () => {
  chrome.webNavigation.getAllFrames = vi.fn().mockResolvedValue([{ frameId: 0, url: frameUrl }]);
  const job = {
    applicationId: application.id,
    source: "greenhouse" as const,
    fields: [],
    fileNames: {},
  };
  let rounds = 0;
  probe.mockImplementation(async (_, { kind }) => {
    if (kind === "frame.fill_drafts") rounds++;
    return {
      ok: true,
      value: {
        report: { ...report, passes: rounds + 1 },
        supported: true,
        confirmed: false,
        pending: rounds < 6 ? 1 : 0,
        uploadFailed: false,
      },
    };
  });
  const fill = send({ kind: "tab.fill", tabId: 17, job, files: {} });
  const read = send({ kind: "tab.read", tabId: 17, job });
  expect(await fill).toMatchObject({ ok: true, value: { forms: [{ report: { passes: 6 } }] } });
  expect(await read).toMatchObject({ ok: true, value: { reached: true } });
  expect(rounds).toBe(5);
});

it("unsubmits a submitted application, forgets remembered URLs, and lets bind clear stale submitted state", async () => {
  await send({ kind: "tab.submit", tabId: 17, applicationId: "app-1", confirmationUrl: receipt });
  expect(session["tab:17"]).toMatchObject({ phase: "submitted" });
  expect(local.submitted).toMatchObject({ [receipt]: { applicationId: "app-1" } });

  const unsubmitFetch = vi
    .fn()
    .mockResolvedValue(Response.json({ application: { ...application, status: "needs_input" } }));
  vi.stubGlobal("fetch", unsubmitFetch);

  expect(await send({ kind: "tab.unsubmit", tabId: 17, applicationId: "app-1" })).toEqual({
    ok: true,
    value: null,
  });
  expect(unsubmitFetch).toHaveBeenCalledWith(
    "http://localhost:3000/api/extension/applications/app-1/unsubmit",
    expect.objectContaining({ method: "POST" }),
  );
  expect(session["tab:17"]).toMatchObject({ phase: "matched" });
  expect(local.submitted).toEqual({});

  await send({
    kind: "tab.bind",
    tabId: 17,
    applicationId: "app-1",
    source: "greenhouse",
    submitted: true,
    tabUrl: frameUrl,
  });
  expect(session["tab:17"]).toMatchObject({ phase: "submitted" });
  await send({
    kind: "tab.bind",
    tabId: 17,
    applicationId: "app-1",
    source: "greenhouse",
    submitted: false,
    tabUrl: frameUrl,
  });
  expect(session["tab:17"]).toMatchObject({ phase: "matched" });
  expect(local.submitted).toEqual({});
});

it("announces tab.changed when an embedded subframe finishes loading", async () => {
  const onCompleted = completed.mock.calls.at(-1)?.[0] as
    | ((details: { tabId: number; frameId: number; url: string }) => void)
    | undefined;
  expect(onCompleted).toBeTypeOf("function");

  broadcast.mockClear();
  onCompleted?.({
    tabId: 17,
    frameId: 7,
    url: "https://job-boards.greenhouse.io/embed/job_app?for=lyft&token=9003112002",
  });
  await vi.advanceTimersByTimeAsync(350);
  expect(broadcast).toHaveBeenCalledWith({ kind: "tab.changed", tabId: 17 });
});
