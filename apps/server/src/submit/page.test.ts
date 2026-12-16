import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BridgeAction,
  FormProbe,
  PageBlocker,
  PlannedField,
  VerificationCodePrompt,
} from "@nightswatch/form-driver";
import { BOARD_LAYOUTS, BRIDGE_GLOBAL, DRAFT_GLOBAL } from "@nightswatch/form-driver";
import type { FillReport, FormField, SourceId } from "@nightswatch/shared";
import type { Frame, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { createPlaywrightSubmitPage } from "./page.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
});

interface RecordedAction {
  op: "click" | "fill" | "type" | "press" | "setFiles";
  selector: string;
  detail?: unknown;
}

interface FakeDriver {
  probeForm?: (source: SourceId) => FormProbe;
  fillThroughBridge?: (args: {
    source: SourceId;
    fields: PlannedField[];
    files: Record<string, { name: string; type: string }>;
  }) => Promise<FillReport | null>;
  probeConfirmation?: (source: SourceId) => {
    confirmed: boolean;
    blocker: PageBlocker | null;
    verificationCode?: VerificationCodePrompt | null;
  };
}

interface FakeFrame {
  name: string;
  currentUrl: string;
  detached: boolean;
  evaluateError: Error | null;
  driver: FakeDriver | null;
  actions: RecordedAction[];
  fillArgs: {
    source: SourceId;
    fields: PlannedField[];
    files: Record<string, { name: string; type: string }>;
  }[];
  frame: Frame;
  evaluate: <R, Arg>(fn: (arg: Arg) => R | Promise<R>, arg: Arg) => Promise<R>;
}

function createFakeFrame(
  name: string,
  options: {
    url: string;
    detached?: boolean;
    evaluateError?: Error | null;
    driver?: FakeDriver | null;
  },
): FakeFrame {
  const actions: RecordedAction[] = [];
  const state: FakeFrame = {
    name,
    currentUrl: options.url,
    detached: options.detached ?? false,
    evaluateError: options.evaluateError ?? null,
    driver: options.driver ?? null,
    actions,
    fillArgs: [],
    frame: null as unknown as Frame,
    evaluate: null as unknown as FakeFrame["evaluate"],
  };

  const makeLocator = (selector: string) => ({
    first() {
      return makeLocator(selector);
    },
    async click() {
      actions.push({ op: "click", selector });
    },
    async fill(text: string) {
      actions.push({ op: "fill", selector, detail: text });
    },
    async pressSequentially(text: string) {
      actions.push({ op: "type", selector, detail: text });
    },
    async press(key: string) {
      actions.push({ op: "press", selector, detail: key });
    },
    async setInputFiles(file: { name: string; mimeType: string; buffer: Buffer }) {
      actions.push({
        op: "setFiles",
        selector,
        detail: { name: file.name, mimeType: file.mimeType, bytes: file.buffer.length },
      });
    },
  });

  const evaluate = async <R, Arg>(fn: (arg: Arg) => R | Promise<R>, arg: Arg): Promise<R> => {
    if (state.detached) {
      throw new Error(`Frame ${state.name} was detached`);
    }
    if (state.evaluateError) {
      throw state.evaluateError;
    }
    const scope = globalThis as Record<string, unknown>;
    const previous = scope.NightswatchFormDriver;
    scope.NightswatchFormDriver = state.driver
      ? {
          probeForm: (source: SourceId) =>
            state.driver?.probeForm?.(source) ?? { blocker: null, fields: null },
          fillThroughBridge: async (input: {
            source: SourceId;
            fields: PlannedField[];
            files: Record<string, { name: string; type: string }>;
          }) => {
            state.fillArgs.push(input);
            return state.driver?.fillThroughBridge?.(input) ?? null;
          },
          probeConfirmation: (source: SourceId) => {
            const res = state.driver?.probeConfirmation?.(source);
            return {
              confirmed: res?.confirmed ?? false,
              blocker: res?.blocker ?? null,
              verificationCode: res?.verificationCode ?? null,
            };
          },
        }
      : undefined;
    try {
      return await fn(arg);
    } finally {
      scope.NightswatchFormDriver = previous;
    }
  };

  state.evaluate = evaluate;
  state.frame = {
    isDetached: () => state.detached,
    url: () => state.currentUrl,
    locator: (selector: string) => makeLocator(selector),
    evaluate,
  } as unknown as Frame;

  return state;
}

function createFakePage(mainFrame: FakeFrame, childFrames: FakeFrame[] = []) {
  const frames = [mainFrame, ...childFrames];
  const bindings = new Map<string, (source: { frame: Frame }, ...args: unknown[]) => unknown>();
  const functions = new Map<string, (...args: unknown[]) => unknown>();

  const page = {
    mainFrame: () => mainFrame.frame,
    frames: () => frames.map((entry) => entry.frame),
    url: () => mainFrame.currentUrl,
    evaluate: <R, Arg>(fn: (arg: Arg) => R | Promise<R>, arg: Arg) => mainFrame.evaluate(fn, arg),
    locator: (selector: string) => mainFrame.frame.locator(selector),
    async goto(url: string) {
      mainFrame.currentUrl = url;
    },
    async waitForLoadState() {},
    async screenshot() {},
    async exposeBinding(
      name: string,
      callback: (source: { frame: Frame }, ...args: unknown[]) => unknown,
    ) {
      bindings.set(name, callback);
    },
    async exposeFunction(name: string, callback: (...args: unknown[]) => unknown) {
      functions.set(name, callback);
    },
  } as unknown as Page;

  return {
    page,
    frames,
    async invokeBridge(frame: FakeFrame, action: BridgeAction): Promise<void> {
      const binding = bindings.get(BRIDGE_GLOBAL);
      if (binding) {
        await binding({ frame: frame.frame }, action);
        return;
      }
      const fn = functions.get(BRIDGE_GLOBAL);
      if (!fn) {
        throw new Error(`No ${BRIDGE_GLOBAL} registered`);
      }
      await fn(action);
    },
    async invokeDraft(frame: FakeFrame, gaps: FormField[]) {
      const binding = bindings.get(DRAFT_GLOBAL);
      if (binding) {
        return binding({ frame: frame.frame }, gaps);
      }
      const fn = functions.get(DRAFT_GLOBAL);
      if (!fn) {
        throw new Error(`No ${DRAFT_GLOBAL} registered`);
      }
      return fn(gaps);
    },
  };
}

const SAMPLE_FIELDS: FormField[] = [
  {
    key: "first_name",
    label: "First Name",
    kind: "text",
    required: true,
    source: "page",
    options: null,
  },
];

const PLANNED_FIELDS: PlannedField[] = [
  {
    field: SAMPLE_FIELDS[0] as FormField,
    answer: { status: "ready", value: { kind: "text", text: "Alex" }, origin: "profile" },
  },
];

const GAP_FIELD: FormField = {
  key: "candidate-location",
  label: "Location (City)",
  kind: "text",
  required: true,
  source: "page",
  options: null,
};

function makeReport(frameUrl: string): FillReport {
  return {
    frameUrl,
    passes: 1,
    stable: true,
    fields: [],
  };
}

describe("createPlaywrightSubmitPage", () => {
  it("discovers, fills, bridges, submits, and confirms a form inside a child iframe", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-page-test-"));
    cleanups.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const resumePath = path.join(tmpDir, "Alex-Rivera-Resume.pdf");
    fs.writeFileSync(resumePath, "%PDF-1.4\n");

    const mainFrame = createFakeFrame("main", {
      url: "https://www.mongodb.com/careers/jobs/8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const detachedSibling = createFakeFrame("detached-analytics", {
      url: "https://analytics.example.com/pixel",
      detached: true,
    });
    const throwingSibling = createFakeFrame("mid-nav-video", {
      url: "https://video.example.com/embed",
      evaluateError: new Error("Execution context was destroyed"),
    });

    let confirmed = false;
    let drafted: unknown = null;
    const formIframe = createFakeFrame("greenhouse-embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        fillThroughBridge: async () => {
          await fake.invokeBridge(formIframe, { op: "click", selector: "#first_name" });
          await fake.invokeBridge(formIframe, {
            op: "type",
            selector: "#first_name",
            text: "Alex",
          });
          await fake.invokeBridge(formIframe, { op: "press", selector: "#first_name", key: "Tab" });
          await fake.invokeBridge(formIframe, {
            op: "setFiles",
            selector: 'input[type="file"]',
            file: { name: "Alex-Rivera-Resume.pdf", type: "application/pdf" },
          });
          drafted = await fake.invokeDraft(formIframe, [GAP_FIELD]);
          return makeReport(formIframe.currentUrl);
        },
        probeConfirmation: () => ({ confirmed, blocker: null }),
      },
    });

    const fake = createFakePage(mainFrame, [detachedSibling, throwingSibling, formIframe]);
    const submitPage = await createPlaywrightSubmitPage({
      page: fake.page,
      source: "greenhouse",
      files: {
        tailored_resume: {
          name: "Alex-Rivera-Resume.pdf",
          type: "application/pdf",
          path: resumePath,
        },
      },
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 15,
    });

    expect(await submitPage.waitForForm(200)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(submitPage.url()).toBe(
      "https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8383896",
    );

    const draftedReply = [
      {
        key: GAP_FIELD.key,
        answer: {
          status: "ready" as const,
          value: { kind: "text" as const, text: "New York, NY" },
          origin: "profile" as const,
        },
      },
    ];
    const report = await submitPage.fill(PLANNED_FIELDS, async (gaps) =>
      gaps[0]?.key === GAP_FIELD.key ? draftedReply : [],
    );
    expect(report).toEqual(makeReport(formIframe.currentUrl));
    expect(formIframe.fillArgs).toEqual([
      {
        source: "greenhouse",
        fields: PLANNED_FIELDS,
        files: {
          tailored_resume: { name: "Alex-Rivera-Resume.pdf", type: "application/pdf" },
        },
      },
    ]);
    expect(drafted).toEqual(draftedReply);
    expect(mainFrame.fillArgs).toHaveLength(0);
    expect(mainFrame.actions).toEqual([]);
    expect(formIframe.actions).toEqual([
      { op: "click", selector: "#first_name" },
      { op: "type", selector: "#first_name", detail: "Alex" },
      { op: "press", selector: "#first_name", detail: "Tab" },
      {
        op: "setFiles",
        selector: 'input[type="file"]',
        detail: { name: "Alex-Rivera-Resume.pdf", mimeType: "application/pdf", bytes: 9 },
      },
    ]);

    expect(await submitPage.detectBlocker()).toBeNull();

    await submitPage.clickSubmit();
    expect(formIframe.actions.at(-1)).toEqual({
      op: "click",
      selector: BOARD_LAYOUTS.greenhouse?.submitButton,
    });
    expect(mainFrame.actions).toEqual([]);

    formIframe.currentUrl = "https://job-boards.greenhouse.io/embed/job_app/confirmation";
    confirmed = true;
    expect(await submitPage.waitForConfirmation(200)).toEqual({ kind: "confirmed" });
    expect(submitPage.url()).toBe("https://job-boards.greenhouse.io/embed/job_app/confirmation");
  });

  it("ignores an empty form root on the parent page when a child iframe holds populated fields", async () => {
    const emptyParent = createFakeFrame("main", {
      url: "https://example.com/careers/1",
      driver: {
        probeForm: () => ({ blocker: null, fields: [] }),
      },
    });
    const populatedIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?token=1",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
      },
    });

    const submitPage = await createPlaywrightSubmitPage({
      page: createFakePage(emptyParent, [populatedIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 15,
    });

    expect(await submitPage.waitForForm(200)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(submitPage.url()).toBe("https://job-boards.greenhouse.io/embed/job_app?token=1");
  });

  it("restarts settling if the form iframe navigates before the settle window completes", async () => {
    const mainFrame = createFakeFrame("main", {
      url: "https://example.com/careers/reload",
      driver: { probeForm: () => ({ blocker: null, fields: null }) },
    });
    let probes = 0;
    let navigatedAt = 0;
    const formIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?v=1",
      driver: {
        probeForm: () => {
          probes += 1;
          if (probes === 2) {
            navigatedAt = Date.now();
            formIframe.currentUrl = "https://job-boards.greenhouse.io/embed/job_app?v=2";
          }
          return { blocker: null, fields: SAMPLE_FIELDS };
        },
      },
    });

    const submitPage = await createPlaywrightSubmitPage({
      page: createFakePage(mainFrame, [formIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 10,
      formSettleMs: 50,
    });

    expect(await submitPage.waitForForm(400)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(navigatedAt).toBeGreaterThan(0);
    expect(Date.now() - navigatedAt).toBeGreaterThanOrEqual(50);
    expect(submitPage.url()).toBe("https://job-boards.greenhouse.io/embed/job_app?v=2");
  });

  it("detects blockers on main or child frames and never lets an unrelated sibling iframe confirm submission", async () => {
    const captcha: PageBlocker = {
      kind: "captcha",
      detail: "The page shows a reCAPTCHA challenge",
    };
    const loginWall: PageBlocker = {
      kind: "login_wall",
      detail: "The page asks to sign in or create an account",
    };

    const emptyMain = createFakeFrame("main", {
      url: "https://example.com/careers/1",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const blockedIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?token=1",
      driver: {
        probeForm: () => ({ blocker: captcha, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: captcha }),
      },
    });
    const iframeBlockerPage = await createPlaywrightSubmitPage({
      page: createFakePage(emptyMain, [blockedIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });
    expect(await iframeBlockerPage.waitForForm(100)).toEqual({ kind: "blocked", blocker: captcha });
    expect(iframeBlockerPage.url()).toBe("https://job-boards.greenhouse.io/embed/job_app?token=1");

    const blockedMain = createFakeFrame("main", {
      url: "https://example.com/careers/2",
      driver: {
        probeForm: () => ({ blocker: loginWall, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: loginWall }),
      },
    });
    const healthyIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?token=2",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const mainBlockerPage = await createPlaywrightSubmitPage({
      page: createFakePage(blockedMain, [healthyIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });
    expect(await mainBlockerPage.waitForForm(100)).toEqual({ kind: "blocked", blocker: loginWall });
    expect(await mainBlockerPage.detectBlocker()).toEqual(loginWall);
    expect(mainBlockerPage.url()).toBe("https://example.com/careers/2");

    const hostMain = createFakeFrame("main", {
      url: "https://example.com/careers/3",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const unrelatedThanksIframe = createFakeFrame("newsletter", {
      url: "https://newsletter.example.com/thanks",
      driver: {
        probeForm: () => ({ blocker: loginWall, fields: null }),
        probeConfirmation: () => ({ confirmed: true, blocker: null }),
      },
    });
    let formBlocker: PageBlocker | null = null;
    const realFormIframe = createFakeFrame("embed", {
      url: "https://jobs.lever.co/example/123/apply",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        probeConfirmation: () => ({ confirmed: false, blocker: formBlocker }),
      },
    });
    const siblingPage = await createPlaywrightSubmitPage({
      page: createFakePage(hostMain, [unrelatedThanksIframe, realFormIframe]).page,
      source: "lever",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });
    expect(await siblingPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(await siblingPage.detectBlocker()).toBeNull();
    expect(await siblingPage.waitForConfirmation(30)).toEqual({ kind: "timeout" });

    formBlocker = captcha;
    expect(await siblingPage.detectBlocker()).toEqual(captcha);
    expect(await siblingPage.waitForConfirmation(100)).toEqual({
      kind: "blocked",
      blocker: captcha,
    });
    expect(siblingPage.url()).toBe("https://jobs.lever.co/example/123/apply");
  });

  it("propagates blocker inspection failures on the selected form frame instead of returning null", async () => {
    const mainFrame = createFakeFrame("main", {
      url: "https://example.com/careers/err",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const formIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?token=err",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const submitPage = await createPlaywrightSubmitPage({
      page: createFakePage(mainFrame, [formIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });
    expect(await submitPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });

    formIframe.evaluateError = new Error("Execution context was destroyed");
    await expect(submitPage.detectBlocker()).rejects.toThrow("Execution context was destroyed");

    formIframe.evaluateError = null;
    formIframe.detached = true;
    await expect(submitPage.detectBlocker()).rejects.toThrow(/detached/);
  });

  it("refuses fill and clickSubmit when the selected form iframe detaches", async () => {
    const mainFrame = createFakeFrame("main", {
      url: "https://www.mongodb.com/careers/jobs/8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const formIframe = createFakeFrame("greenhouse-embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        fillThroughBridge: async () => makeReport(formIframe.currentUrl),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });

    const submitPage = await createPlaywrightSubmitPage({
      page: createFakePage(mainFrame, [formIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });

    expect(await submitPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });

    formIframe.detached = true;
    expect(await submitPage.fill(PLANNED_FIELDS, async () => [])).toBeNull();
    expect(mainFrame.fillArgs).toHaveLength(0);

    await expect(submitPage.clickSubmit()).rejects.toThrow(/detached/);
    expect(mainFrame.actions).toEqual([]);
  });

  it("confirms via mainFrame if the parent page navigates after clicking submit in an iframe", async () => {
    const mainFrame = createFakeFrame("main", {
      url: "https://www.mongodb.com/careers/jobs/8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const formIframe = createFakeFrame("greenhouse-embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8383896",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        fillThroughBridge: async () => makeReport(formIframe.currentUrl),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });

    const submitPage = await createPlaywrightSubmitPage({
      page: createFakePage(mainFrame, [formIframe]).page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });

    expect(await submitPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(await submitPage.fill(PLANNED_FIELDS, async () => [])).toEqual(
      makeReport(formIframe.currentUrl),
    );
    await submitPage.clickSubmit();
    expect(formIframe.actions).toEqual([
      { op: "click", selector: BOARD_LAYOUTS.greenhouse?.submitButton },
    ]);

    formIframe.detached = true;
    mainFrame.currentUrl = "https://job-boards.greenhouse.io/mongodb/jobs/8383896/confirmation";
    mainFrame.driver = {
      probeConfirmation: () => ({ confirmed: true, blocker: null }),
    };
    expect(await submitPage.waitForConfirmation(100)).toEqual({ kind: "confirmed" });
    expect(submitPage.url()).toBe(
      "https://job-boards.greenhouse.io/mongodb/jobs/8383896/confirmation",
    );
  });

  it("isolates bridge actions to the active form frame and resets state on a second open", async () => {
    const mainFrame = createFakeFrame("main", {
      url: "https://example.com/careers/1",
      driver: {
        probeForm: () => ({ blocker: null, fields: null }),
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const siblingFrame = createFakeFrame("sibling", {
      url: "https://ads.example.com/widget",
    });
    const formIframe = createFakeFrame("embed", {
      url: "https://job-boards.greenhouse.io/embed/job_app?token=1",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        fillThroughBridge: async () => {
          await expect(
            fake.invokeBridge(siblingFrame, { op: "click", selector: "#evil" }),
          ).rejects.toThrow(/outside the active form frame/);
          await expect(fake.invokeDraft(siblingFrame, [GAP_FIELD])).rejects.toThrow(
            /outside the active form frame/,
          );
          await fake.invokeBridge(formIframe, { op: "click", selector: "#first_name" });
          return makeReport(formIframe.currentUrl);
        },
        probeConfirmation: () => ({ confirmed: false, blocker: null }),
      },
    });
    const fake = createFakePage(mainFrame, [siblingFrame, formIframe]);
    const submitPage = await createPlaywrightSubmitPage({
      page: fake.page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });

    await expect(
      fake.invokeBridge(formIframe, { op: "click", selector: "#early" }),
    ).rejects.toThrow(/outside the active form frame/);

    expect(await submitPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    await submitPage.fill(PLANNED_FIELDS, async () => []);
    expect(siblingFrame.actions).toEqual([]);
    expect(formIframe.actions).toEqual([{ op: "click", selector: "#first_name" }]);

    await expect(fake.invokeBridge(formIframe, { op: "click", selector: "#late" })).rejects.toThrow(
      /outside the active form frame/,
    );

    await submitPage.open("https://job-boards.greenhouse.io/discord/jobs/999");
    expect(submitPage.url()).toBe("https://job-boards.greenhouse.io/discord/jobs/999");
  });

  it("keeps direct main-frame form behavior unchanged", async () => {
    let confirmed = false;
    const mainFrame = createFakeFrame("main", {
      url: "https://job-boards.greenhouse.io/discord/jobs/12345",
      driver: {
        probeForm: () => ({ blocker: null, fields: SAMPLE_FIELDS }),
        fillThroughBridge: async () => {
          await fake.invokeBridge(mainFrame, { op: "click", selector: "#first_name" });
          return makeReport(mainFrame.currentUrl);
        },
        probeConfirmation: () => ({ confirmed, blocker: null }),
      },
    });
    const fake = createFakePage(mainFrame);
    const submitPage = await createPlaywrightSubmitPage({
      page: fake.page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });

    await submitPage.open("https://job-boards.greenhouse.io/discord/jobs/12345");
    expect(await submitPage.waitForForm(100)).toEqual({ kind: "form", fields: SAMPLE_FIELDS });
    expect(await submitPage.fill(PLANNED_FIELDS, async () => [])).toEqual(
      makeReport(mainFrame.currentUrl),
    );
    expect(mainFrame.actions).toEqual([{ op: "click", selector: "#first_name" }]);

    await submitPage.clickSubmit();
    expect(mainFrame.actions.at(-1)).toEqual({
      op: "click",
      selector: BOARD_LAYOUTS.greenhouse?.submitButton,
    });

    mainFrame.currentUrl = "https://job-boards.greenhouse.io/discord/jobs/12345/confirmation";
    confirmed = true;
    expect(await submitPage.waitForConfirmation(100)).toEqual({ kind: "confirmed" });
    expect(submitPage.url()).toBe(
      "https://job-boards.greenhouse.io/discord/jobs/12345/confirmation",
    );
  });

  it("detects verification_code prompts and submits codes into split-box and single-box inputs", async () => {
    const splitPrompt: VerificationCodePrompt = {
      detail: "The page asks for an emailed security code",
      inputCount: 4,
      inputSelectors: [
        "#security-input-0",
        "#security-input-1",
        "#security-input-2",
        "#security-input-3",
      ],
      submitSelector: 'form#application-form button[type="submit"]',
    };
    const mainFrame = createFakeFrame("main", {
      url: "https://job-boards.greenhouse.io/discord/jobs/12345",
      driver: {
        probeConfirmation: () => ({
          confirmed: false,
          blocker: null,
          verificationCode: splitPrompt,
        }),
      },
    });
    const fake = createFakePage(mainFrame);
    const submitPage = await createPlaywrightSubmitPage({
      page: fake.page,
      source: "greenhouse",
      files: {},
      rewrites: [],
      close: async () => {},
      pollMs: 5,
      formSettleMs: 10,
    });

    expect(await submitPage.waitForConfirmation(100)).toEqual({
      kind: "verification_code",
      prompt: splitPrompt,
    });

    await submitPage.submitVerificationCode(splitPrompt, "AB12");
    expect(mainFrame.actions).toEqual([
      { op: "fill", selector: "#security-input-0", detail: "" },
      { op: "type", selector: "#security-input-0", detail: "A" },
      { op: "fill", selector: "#security-input-1", detail: "" },
      { op: "type", selector: "#security-input-1", detail: "B" },
      { op: "fill", selector: "#security-input-2", detail: "" },
      { op: "type", selector: "#security-input-2", detail: "1" },
      { op: "fill", selector: "#security-input-3", detail: "" },
      { op: "type", selector: "#security-input-3", detail: "2" },
      { op: "click", selector: 'form#application-form button[type="submit"]' },
    ]);

    mainFrame.actions.length = 0;
    await submitPage.submitVerificationCode(
      {
        detail: "The page asks for an emailed security code",
        inputCount: 1,
        inputSelectors: ["#security_code"],
        submitSelector: 'button[type="submit"]',
      },
      "  987654  ",
    );
    expect(mainFrame.actions).toEqual([
      { op: "fill", selector: "#security_code", detail: "" },
      { op: "type", selector: "#security_code", detail: "987654" },
      { op: "click", selector: 'button[type="submit"]' },
    ]);
  });
});
