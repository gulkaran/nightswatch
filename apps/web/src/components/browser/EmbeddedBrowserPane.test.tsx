// @vitest-environment jsdom
import { useNightswatchEvents } from "@/lib/api";
import { AnswersSection } from "@/routes/AnswersSection";
import type { BrowserAgentRun, BrowserViewState, DesktopBrowserBridge } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmbeddedBrowserPane } from "./EmbeddedBrowserPane";

vi.mock("@/routes/ApplicationLayout", () => ({
  useApplicationDetail: () => ({ application: { id: "app-1" }, fields: [], readOnly: false }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const POSTING_URL = "https://jobs.example.com/apply";
const SNAPSHOT = "data:image/png;base64,c25hcA==";

function viewState(patch: Partial<BrowserViewState> = {}): BrowserViewState {
  return {
    applicationId: "app-1",
    url: POSTING_URL,
    title: "Apply",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    visible: true,
    phase: "idle",
    filledCount: 0,
    totalCount: 0,
    missingRequiredCount: 0,
    pendingDraftCount: 0,
    blocker: null,
    error: null,
    confirmed: false,
    lastReport: null,
    ...patch,
  };
}

function agentRun(patch: Partial<BrowserAgentRun> = {}): BrowserAgentRun {
  return {
    runId: "run-1",
    applicationId: "app-1",
    status: "running",
    mode: "fill_only",
    stepCount: 0,
    maxSteps: 40,
    lastAction: null,
    pauseReason: null,
    awaitingCode: false,
    summary: null,
    error: null,
    startedAt: "2026-12-24T05:00:00.000Z",
    updatedAt: "2026-12-24T05:00:00.000Z",
    finishedAt: null,
    ...patch,
  };
}

class FakeEventSource extends EventTarget {
  static current: FakeEventSource | null = null;
  constructor() {
    super();
    FakeEventSource.current = this;
  }
  close() {}
}

const emitRun = (run: BrowserAgentRun) =>
  act(async () => {
    const event = { type: "browser_agent.updated", applicationId: run.applicationId, run };
    FakeEventSource.current?.dispatchEvent(
      new MessageEvent(event.type, { data: JSON.stringify(event) }),
    );
    // React Query notifies its observers on a timer.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function LiveEvents({ children }: { children: ReactNode }) {
  useNightswatchEvents();
  return children;
}

const runResponse = (run: BrowserAgentRun | null) => Response.json({ run });

function fakeBrowser() {
  const listeners = new Set<(state: BrowserViewState) => void>();
  const bridge = {
    open: vi.fn<DesktopBrowserBridge["open"]>(async () => viewState()),
    setBounds: vi.fn<DesktopBrowserBridge["setBounds"]>(),
    setVisible: vi.fn<DesktopBrowserBridge["setVisible"]>(),
    navigate: vi.fn<DesktopBrowserBridge["navigate"]>(async () => undefined),
    goBack: vi.fn<DesktopBrowserBridge["goBack"]>(),
    goForward: vi.fn<DesktopBrowserBridge["goForward"]>(),
    reload: vi.fn<DesktopBrowserBridge["reload"]>(),
    autofill: vi.fn<DesktopBrowserBridge["autofill"]>(async () => viewState()),
    markSubmitted: vi.fn<DesktopBrowserBridge["markSubmitted"]>(async () => viewState()),
    captureSnapshot: vi.fn<DesktopBrowserBridge["captureSnapshot"]>(async () => SNAPSHOT),
    close: vi.fn<DesktopBrowserBridge["close"]>(async () => undefined),
    getState: vi.fn<DesktopBrowserBridge["getState"]>(async () => null),
    onState: vi.fn<DesktopBrowserBridge["onState"]>((callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    }),
  } satisfies DesktopBrowserBridge;
  const emit = (patch: Partial<BrowserViewState>) =>
    act(async () => {
      for (const listener of listeners) listener(viewState(patch));
    });
  return { bridge, emit, listeners };
}

function installDesktop(browser?: DesktopBrowserBridge) {
  window.nightswatchDesktop = {
    titleBar: "inset",
    getUpdateState: async () => ({ kind: "disabled" }),
    onUpdateState: () => () => undefined,
    installUpdate: async () => undefined,
    setAttention: () => undefined,
    onOpenApplication: () => () => undefined,
    browser,
  };
}

let slotRect: DOMRect;
let unmounts: Array<() => void> = [];
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  slotRect = new DOMRect(400, 88, 600, 500);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => slotRect);
  fetchMock.mockReset().mockImplementation(async () => runResponse(null));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  for (const unmount of unmounts) unmount();
  unmounts = [];
  window.nightswatchDesktop = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const render = (next: ReactNode) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <LiveEvents>{next}</LiveEvents>
        </QueryClientProvider>,
      ),
    );
  await render(node);
  let mounted = true;
  const unmount = () => {
    if (mounted) act(() => root.unmount());
    client.clear();
    mounted = false;
  };
  unmounts.push(unmount);
  return { container, unmount, rerender: render };
}

function pane(props: Partial<Parameters<typeof EmbeddedBrowserPane>[0]> = {}) {
  return (
    <EmbeddedBrowserPane
      applicationId="app-1"
      postingUrl={POSTING_URL}
      active
      readOnly={false}
      onClose={() => undefined}
      {...props}
    />
  );
}

const waitUntil = (assertion: () => void) => act(() => vi.waitFor(assertion));

async function mountShown(
  fake: ReturnType<typeof fakeBrowser>,
  props: Parameters<typeof pane>[0] = {},
) {
  installDesktop(fake.bridge);
  const view = await mount(pane(props));
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", true));
  return view;
}

function button(container: HTMLElement, name: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (el) => el.getAttribute("aria-label") === name || el.textContent?.startsWith(name),
  );
  if (!match) throw new Error(`No button named ${name}`);
  return match;
}

const typeInto = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const click = (el: HTMLElement) => act(async () => el.click());

it("renders nothing in a plain browser or a desktop build without the embedded browser", async () => {
  expect((await mount(pane())).container.innerHTML).toBe("");
  installDesktop();
  expect((await mount(pane())).container.innerHTML).toBe("");
});

it("offers the Answers toggle only when a browser is available", async () => {
  const onToggle = vi.fn();
  const { container, rerender } = await mount(<AnswersSection />);
  expect(container.querySelector("button")).toBeNull();

  await rerender(<AnswersSection browser={{ open: false, onToggle }} />);
  await click(button(container, "Open browser"));
  expect(onToggle).toHaveBeenCalledOnce();

  await rerender(<AnswersSection browser={{ open: true, onToggle }} />);
  expect(button(container, "Hide browser").getAttribute("aria-expanded")).toBe("true");
});

it("opens the posting in the slot and follows it when it moves", async () => {
  const fake = fakeBrowser();
  await mountShown(fake);
  const bounds = { x: 400, y: 88, width: 600, height: 500 };
  expect(fake.bridge.open).toHaveBeenCalledExactlyOnceWith({
    applicationId: "app-1",
    url: POSTING_URL,
    bounds,
  });
  expect(fake.bridge.setBounds).toHaveBeenLastCalledWith("app-1", bounds);

  slotRect = new DOMRect(300, 88, 700, 2000);
  act(() => void window.dispatchEvent(new Event("resize")));
  expect(fake.bridge.setBounds).toHaveBeenLastCalledWith("app-1", {
    x: 300,
    y: 88,
    width: 700,
    height: window.innerHeight - 88,
  });
});

it("reattaches to a page that is already open instead of reloading it", async () => {
  const fake = fakeBrowser();
  fake.bridge.getState.mockResolvedValue(viewState({ filledCount: 5, totalCount: 6 }));
  const { container } = await mountShown(fake);
  expect(fake.bridge.open).not.toHaveBeenCalled();
  expect(button(container, "Autofill").textContent).toContain("5/6");
});

it("shows a failed open", async () => {
  const fake = fakeBrowser();
  fake.bridge.open.mockRejectedValue(new Error("Could not load the page"));
  installDesktop(fake.bridge);
  const { container } = await mount(pane());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not load the page");
  expect(button(container, "Autofill").disabled).toBe(true);
});

it("autofills with live progress and a final count", async () => {
  const fake = fakeBrowser();
  let finish: (state: BrowserViewState) => void = () => undefined;
  fake.bridge.autofill.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { container } = await mountShown(fake);
  const autofill = button(container, "Autofill");
  await click(autofill);
  expect(fake.bridge.autofill).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(autofill.getAttribute("aria-busy")).toBe("true");

  await fake.emit({ phase: "drafting", filledCount: 3, totalCount: 6, pendingDraftCount: 2 });
  expect(autofill.textContent).toContain("3/6");
  expect(container.querySelector("output")?.textContent).toBe("Drafting 2 answers…");

  await fake.emit({ applicationId: "app-2", filledCount: 1, totalCount: 9 });
  expect(autofill.textContent).toContain("3/6");

  await act(async () => finish(viewState({ phase: "ready", filledCount: 5, totalCount: 6 })));
  expect(autofill.textContent).toContain("5/6");
  expect(autofill.getAttribute("aria-busy")).toBe("false");
  expect(container.querySelector("output")).toBeNull();
});

it("shows a blocker, and an error ahead of it", async () => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);
  const blocker = { kind: "captcha", detail: "Solve the CAPTCHA" } as const;
  await fake.emit({ blocker });
  expect(container.querySelector("output")?.textContent).toBe("Solve the CAPTCHA");
  await fake.emit({ blocker, error: "Page crashed" });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Page crashed");
  expect(container.querySelector("output")).toBeNull();
});

it("marks the application submitted", async () => {
  const fake = fakeBrowser();
  fake.bridge.markSubmitted.mockResolvedValue(viewState({ phase: "submitted", confirmed: true }));
  const { container } = await mountShown(fake);
  await click(button(container, "Mark submitted"));
  expect(fake.bridge.markSubmitted).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(container.textContent).toContain("Submitted");
  expect(container.textContent).not.toContain("Mark submitted");
  expect(button(container, "Autofill").disabled).toBe(true);
});

it("navigates from the address field and drives history", async () => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);
  const input = container.querySelector("input");
  if (!input) throw new Error("No address field");
  const enter = async (value: string) => {
    await typeInto(input, value);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  };
  await enter("example.com/jobs");
  expect(fake.bridge.navigate).toHaveBeenLastCalledWith("app-1", "https://example.com/jobs");
  await enter("not a url");
  expect(fake.bridge.navigate).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();

  expect(button(container, "Back").disabled).toBe(true);
  await fake.emit({ canGoBack: true });
  await click(button(container, "Back"));
  await click(button(container, "Reload"));
  expect(fake.bridge.goBack).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(fake.bridge.reload).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(button(container, "Forward").disabled).toBe(true);
});

it.each([
  ["a role=dialog element", "div", "role", "dialog"],
  ["the native Settings dialog", "dialog", "open", ""],
])("swaps the native view for a snapshot under %s", async (_name, tag, attribute, value) => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);
  const overlay = document.createElement(tag);
  overlay.setAttribute(attribute, value);
  await act(async () => void document.body.appendChild(overlay));
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", false));
  expect(fake.bridge.captureSnapshot).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(container.querySelector("img")?.getAttribute("src")).toBe(SNAPSHOT);

  await act(async () => overlay.remove());
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", true));
});

it("hides even when the snapshot never arrives", async () => {
  const fake = fakeBrowser();
  fake.bridge.captureSnapshot.mockReturnValue(new Promise(() => undefined));
  const { rerender } = await mountShown(fake);
  await rerender(pane({ active: false }));
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", false));
});

it("returns at the new position after another section was active", async () => {
  const fake = fakeBrowser();
  const { rerender } = await mountShown(fake);
  await rerender(pane({ active: false }));
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", false));
  slotRect = new DOMRect(320, 88, 680, 500);
  await rerender(pane());
  await waitUntil(() => expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", true));
  expect(fake.bridge.setBounds).toHaveBeenLastCalledWith("app-1", {
    x: 320,
    y: 88,
    width: 680,
    height: 500,
  });
});

it("hides on unmount and ends the page only on Close", async () => {
  const fake = fakeBrowser();
  const onClose = vi.fn();
  const view = await mountShown(fake, { onClose });
  view.unmount();
  expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", false);
  expect(fake.bridge.close).not.toHaveBeenCalled();
  expect(fake.listeners.size).toBe(0);

  const again = await mountShown(fake, { onClose });
  await click(button(again.container, "Close browser"));
  expect(fake.bridge.setVisible).toHaveBeenLastCalledWith("app-1", false);
  expect(fake.bridge.close).toHaveBeenCalledExactlyOnceWith("app-1");
  expect(onClose).toHaveBeenCalledOnce();
});

it("runs the agent with live steps and stops it", async () => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);

  let respond: (response: Response) => void = () => undefined;
  fetchMock.mockReturnValueOnce(
    new Promise((resolve) => {
      respond = resolve;
    }),
  );
  await click(button(container, "Agent"));
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/applications/app-1/browser-apply",
    expect.objectContaining({ method: "POST", body: "{}" }),
  );
  expect(button(container, "Agent").disabled).toBe(true);
  expect(button(container, "Autofill").disabled).toBe(true);

  // The first step overtakes the start response, which must not rewind it.
  await emitRun(
    agentRun({
      stepCount: 3,
      lastAction: "Typed first name",
      updatedAt: "2026-12-24T05:00:03.000Z",
    }),
  );
  await act(async () => respond(runResponse(agentRun())));
  const progress = "Agent · step 3/40 · Typed first name";
  await waitUntil(() => expect(button(container, "Stop").disabled).toBe(false));
  expect(container.querySelector("output")?.textContent).toBe(progress);
  expect(button(container, "Autofill").disabled).toBe(true);
  expect(() => button(container, "Agent")).toThrow();

  await emitRun(agentRun({ applicationId: "app-2", stepCount: 9 }));
  expect(container.querySelector("output")?.textContent).toBe(progress);

  fetchMock.mockResolvedValueOnce(
    runResponse(agentRun({ status: "stopped", updatedAt: "2026-12-24T05:00:04.000Z" })),
  );
  await click(button(container, "Stop"));
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/applications/app-1/browser-apply/stop",
    expect.objectContaining({ method: "POST" }),
  );
  await waitUntil(() => expect(button(container, "Agent").disabled).toBe(false));
  expect(button(container, "Autofill").disabled).toBe(false);
  expect(container.querySelector("output")).toBeNull();
});

it("picks up a run that was already going, and keeps Stop after submission", async () => {
  fetchMock.mockImplementation(async () => runResponse(agentRun({ stepCount: 2 })));
  const { container } = await mountShown(fakeBrowser(), { readOnly: true });
  await waitUntil(() =>
    expect(container.querySelector("output")?.textContent).toBe("Agent · step 2/40"),
  );
  expect(button(container, "Stop").disabled).toBe(false);
  await emitRun(agentRun({ status: "completed" }));
  expect(() => button(container, "Stop")).toThrow();
  expect(() => button(container, "Agent")).toThrow();
});

it("shows why the agent could not start", async () => {
  const { container } = await mountShown(fakeBrowser());
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: "Browser not connected" }, { status: 409 }),
  );
  await click(button(container, "Agent"));
  await waitUntil(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Browser not connected"),
  );
  expect(button(container, "Agent").disabled).toBe(false);
});

it.each<[string, Partial<BrowserAgentRun>, string, string, string]>([
  [
    "paused",
    { pauseReason: { kind: "login_wall", detail: "Sign in to continue" } },
    "output",
    "text-warning-foreground",
    "Sign in to continue",
  ],
  [
    "failed",
    { error: "Ran out of steps" },
    "[role=alert]",
    "text-error-foreground",
    "Ran out of steps",
  ],
  [
    "completed",
    { summary: "Filled 12 fields" },
    "output",
    "text-muted-foreground",
    "Filled 12 fields",
  ],
])("shows a %s run, behind any newer page error", async (status, patch, selector, tone, text) => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);
  await emitRun(agentRun({ status: status as BrowserAgentRun["status"], ...patch }));
  const strip = container.querySelector(selector);
  expect(strip?.textContent).toBe(text);
  expect(strip?.classList.contains(tone)).toBe(true);
  expect(button(container, "Agent").disabled).toBe(false);

  await fake.emit({ error: "Page crashed" });
  expect(container.querySelector("[role=alert]")?.textContent).toBe("Page crashed");
  expect(container.textContent).not.toContain(text);
});

it.each(["captcha", "login_wall"] as const)("resumes a run paused on a %s", async (kind) => {
  const fake = fakeBrowser();
  const { container } = await mountShown(fake);
  const detail = "Finish this step, then resume";
  await emitRun(agentRun({ status: "paused", pauseReason: { kind, detail } }));
  // The page usually reports the same blocker, which must not hide Resume.
  await fake.emit({ blocker: { kind, detail: "Page blocker" } });
  expect(container.querySelector("output")?.textContent).toBe(detail);
  expect(container.querySelector('[aria-label="Verification code"]')).toBeNull();

  fetchMock.mockResolvedValueOnce(Response.json({ error: "Still blocked" }, { status: 409 }));
  await click(button(container, "Resume"));
  await waitUntil(() =>
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Still blocked"),
  );

  fetchMock.mockResolvedValueOnce(
    runResponse(agentRun({ stepCount: 4, updatedAt: "2026-12-24T05:00:05.000Z" })),
  );
  await click(button(container, "Resume"));
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/applications/app-1/browser-apply/resume",
    expect.objectContaining({ method: "POST", body: "{}" }),
  );
  await waitUntil(() =>
    expect(container.querySelector("output")?.textContent).toBe("Agent · step 4/40"),
  );
  expect(() => button(container, "Resume")).toThrow();
});

it("sends a verification code inline and keeps it for a retry when it fails", async () => {
  const { container } = await mountShown(fakeBrowser());
  await emitRun(
    agentRun({
      status: "paused",
      awaitingCode: true,
      pauseReason: { kind: "verification_code", detail: "Code sent" },
    }),
  );
  expect(container.querySelector("output")?.textContent).toBe("Checking Gmail or enter code");
  expect(() => button(container, "Resume")).toThrow();
  const input = container.querySelector<HTMLInputElement>('[aria-label="Verification code"]');
  if (!input) throw new Error("No code field");
  const send = button(container, "Send code");
  expect(send.disabled).toBe(true);
  await typeInto(input, " 123456 ");

  fetchMock.mockResolvedValueOnce(Response.json({ error: "No run is waiting" }, { status: 409 }));
  await click(send);
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/applications/app-1/submit-code",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ code: "123456" }) }),
  );
  await waitUntil(() =>
    expect(container.querySelector("[role=alert]")?.textContent).toBe("No run is waiting"),
  );
  expect(input.value).toBe(" 123456 ");

  fetchMock.mockResolvedValueOnce(Response.json({ accepted: false }));
  await click(send);
  await waitUntil(() =>
    expect(container.querySelector("[role=alert]")?.textContent).toBe(
      "The agent did not accept this code.",
    ),
  );

  fetchMock.mockResolvedValueOnce(Response.json({ accepted: true }));
  await click(send);
  await waitUntil(() => expect(container.querySelector("[role=alert]")).toBeNull());
});

it("offers both a code and Resume once the agent stops waiting for the code", async () => {
  const { container } = await mountShown(fakeBrowser());
  await emitRun(
    agentRun({
      status: "paused",
      pauseReason: { kind: "verification_code", detail: "No code arrived" },
    }),
  );
  expect(container.querySelector("output")?.textContent).toBe("No code arrived");
  expect(button(container, "Send code")).toBeDefined();
  expect(button(container, "Resume").disabled).toBe(false);
});
