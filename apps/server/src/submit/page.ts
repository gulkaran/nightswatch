import fs from "node:fs";
import { createRequire } from "node:module";
import type {
  BridgeAction,
  DraftGaps,
  PageBlocker,
  PlannedField,
  RemoteFiles,
  RepeatingSectionCounts,
  VerificationCodePrompt,
} from "@nightswatch/form-driver";
import { BOARD_LAYOUTS, BRIDGE_GLOBAL, DRAFT_GLOBAL } from "@nightswatch/form-driver";
import type { AnswerAsset, FillReport, FormField, SourceId } from "@nightswatch/shared";
import { type Frame, type Page, chromium } from "playwright-core";
import type { SubmitUrlRewrite } from "../config.js";

export type FormWait =
  | { kind: "form"; fields: FormField[] }
  | { kind: "blocked"; blocker: PageBlocker }
  | { kind: "absent" };

export type ConfirmationWait =
  | { kind: "confirmed" }
  | { kind: "blocked"; blocker: PageBlocker }
  | { kind: "verification_code"; prompt: VerificationCodePrompt }
  | { kind: "timeout" };

/**
 * The posting's page as the Submit Runner works it. The Chrome implementation drives a real
 * browser; tests drive the run's decisions with a fake.
 */
export interface SubmitPage {
  /** Opens the URL, after any test-only rewrite. */
  open(url: string): Promise<void>;
  /** Waits for the board's form, or for something that blocks it. */
  waitForForm(timeoutMs: number): Promise<FormWait>;
  /** Fills until stable; fields the page shows that the plan lacks go to `draft`. */
  fill(
    fields: PlannedField[],
    draft: DraftGaps,
    repeatingCounts?: RepeatingSectionCounts,
  ): Promise<FillReport | null>;
  detectBlocker(): Promise<PageBlocker | null>;
  /** Clicks the board's submit button with trusted input. */
  clickSubmit(): Promise<void>;
  /** Enters an emailed security/verification code and clicks the prompt's submit button. */
  submitVerificationCode(prompt: VerificationCodePrompt, code: string): Promise<void>;
  waitForConfirmation(
    timeoutMs: number,
    options?: { ignoreVerificationCode?: boolean },
  ): Promise<ConfirmationWait>;
  url(): string;
  screenshot(file: string): Promise<void>;
  close(): Promise<void>;
}

/** A file on disk the runner attaches for an answer asset. */
export interface AttachableFile {
  name: string;
  type: string;
  path: string;
}

export interface OpenSubmitPageInput {
  source: SourceId;
  files: Partial<Record<AnswerAsset, AttachableFile>>;
  /** Chrome's profile, kept between runs so the browser builds a history like a person's. */
  profileDir: string;
  /** Test only: where to open pages instead. While set, writes may only go to loopback. */
  rewrites: readonly SubmitUrlRewrite[];
  /** Refuses every request but GET, HEAD, and OPTIONS, for a dry run. */
  readOnly: boolean;
}

export type OpenSubmitPage = (input: OpenSubmitPageInput) => Promise<SubmitPage>;

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const POLL_MS = 250;
/**
 * How long the form must stay the same before it is filled. A server-rendered form is replaced
 * when the page's scripts take over (hydration), which wipes anything written before.
 */
const FORM_SETTLE_MS = 1_000;
/** How long the page may keep fetching after load before the runner stops waiting for quiet. */
const NETWORK_IDLE_TIMEOUT_MS = 15_000;
/** How long a trusted click may wait for its element to take pointer input. */
const CLICK_TIMEOUT_MS = 5_000;

export function rewriteUrl(url: string, rewrites: readonly SubmitUrlRewrite[]): string {
  const rule = rewrites.find((entry) => url.startsWith(entry.from));
  return rule ? `${rule.to}${url.slice(rule.from.length)}` : url;
}

function isLoopback(url: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Calls into the Form Driver bundle the page was given. Runs in the page. */
type DriverGlobal = typeof import("@nightswatch/form-driver");
interface PageScope {
  NightswatchFormDriver?: DriverGlobal;
}

async function poll<T>(
  timeoutMs: number,
  pollMs: number,
  probe: () => Promise<T | null>,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let found: T | null = null;
    try {
      found = await probe();
    } catch {
      // A navigation tore down the page's context; the next probe reads the new document.
    }
    if (found !== null || Date.now() >= deadline) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

async function safeEvaluate<T>(
  frame: Frame,
  fn: (board: SourceId) => T,
  board: SourceId,
): Promise<T | null> {
  if (frame.isDetached()) {
    return null;
  }
  try {
    return await frame.evaluate(fn, board);
  } catch {
    return null;
  }
}

async function act(
  frame: Frame,
  action: BridgeAction,
  files: OpenSubmitPageInput["files"],
): Promise<void> {
  const target = frame.locator(action.selector);
  switch (action.op) {
    case "click":
      await target.click({ timeout: CLICK_TIMEOUT_MS });
      return;
    case "type":
      await target.pressSequentially(action.text);
      return;
    case "press":
      await target.press(action.key);
      return;
    case "setFiles": {
      const file = Object.values(files).find((entry) => entry?.name === action.file.name);
      if (!file) {
        throw new Error(`No file named ${action.file.name} to attach`);
      }
      await target.setInputFiles({
        name: file.name,
        mimeType: file.type,
        buffer: fs.readFileSync(file.path),
      });
      return;
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

export interface PlaywrightSubmitPageInput {
  page: Page;
  source: SourceId;
  files: OpenSubmitPageInput["files"];
  rewrites: readonly SubmitUrlRewrite[];
  close: () => Promise<void>;
  pollMs?: number;
  formSettleMs?: number;
}

export async function createPlaywrightSubmitPage(
  input: PlaywrightSubmitPageInput,
): Promise<SubmitPage> {
  const layout = BOARD_LAYOUTS[input.source];
  if (!layout) {
    throw new Error(`The Form Driver has no layout for ${input.source}`);
  }
  const { page, source } = input;
  const pollMs = input.pollMs ?? POLL_MS;
  const formSettleMs = input.formSettleMs ?? FORM_SETTLE_MS;
  let draft: DraftGaps = async () => [];
  let formFrame: Frame | null = null;
  let activeFillFrame: Frame | null = null;
  let verificationFrame: Frame | null = null;
  let evidenceUrl: string | null = null;
  await page.exposeBinding(BRIDGE_GLOBAL, ({ frame }, action: BridgeAction) => {
    if (!activeFillFrame || frame !== activeFillFrame) {
      throw new Error("Ignored bridge action outside the active form frame");
    }
    return act(frame, action, input.files);
  });
  await page.exposeBinding(DRAFT_GLOBAL, ({ frame }, gaps: FormField[]) => {
    if (!activeFillFrame || frame !== activeFillFrame) {
      throw new Error("Ignored draft request outside the active form frame");
    }
    return draft(gaps);
  });
  const remoteFiles: RemoteFiles = {};
  for (const [asset, file] of Object.entries(input.files) as [AnswerAsset, AttachableFile][]) {
    remoteFiles[asset] = { name: file.name, type: file.type };
  }

  const attachedFrames = (): Frame[] => {
    const attached = page.frames().filter((frame) => !frame.isDetached());
    if (formFrame && !formFrame.isDetached()) {
      return [formFrame, ...attached.filter((frame) => frame !== formFrame)];
    }
    return attached;
  };

  const outcomeFrames = (): Frame[] => {
    const main = page.mainFrame();
    const targets: Frame[] = [];
    if (formFrame && !formFrame.isDetached()) {
      targets.push(formFrame);
    }
    if (!main.isDetached() && !targets.includes(main)) {
      targets.push(main);
    }
    return targets;
  };

  return {
    async open(url) {
      formFrame = null;
      activeFillFrame = null;
      verificationFrame = null;
      evidenceUrl = null;
      draft = async () => [];
      await page.goto(rewriteUrl(url, input.rewrites), { waitUntil: "load", timeout: 60_000 });
      await page
        .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
        .catch(() => {});
    },
    async waitForForm(timeoutMs) {
      let settling: { frame: Frame; url: string; signature: string; since: number } | null = null;
      const found = await poll<FormWait>(timeoutMs, pollMs, async () => {
        const main = page.mainFrame();
        let candidate: { frame: Frame; url: string; fields: FormField[] } | null = null;
        let childBlocker: { frame: Frame; blocker: PageBlocker } | null = null;
        for (const frame of attachedFrames()) {
          const probe = await safeEvaluate(
            frame,
            (board) => (globalThis as PageScope).NightswatchFormDriver?.probeForm(board) ?? null,
            source,
          );
          if (frame === main && probe?.blocker) {
            evidenceUrl = frame.url();
            return { kind: "blocked", blocker: probe.blocker };
          }
          if (!candidate && probe?.fields && probe.fields.length > 0) {
            if (probe.blocker) {
              evidenceUrl = frame.url();
              return { kind: "blocked", blocker: probe.blocker };
            }
            candidate = { frame, url: frame.url(), fields: probe.fields };
          } else if (!childBlocker && probe?.blocker) {
            childBlocker = { frame, blocker: probe.blocker };
          }
        }
        if (!candidate) {
          if (childBlocker) {
            evidenceUrl = childBlocker.frame.url();
            return { kind: "blocked", blocker: childBlocker.blocker };
          }
          settling = null;
          return null;
        }
        const signature = JSON.stringify(
          candidate.fields.map((field) => [field.key, field.kind, field.required]),
        );
        if (
          settling?.frame !== candidate.frame ||
          settling.url !== candidate.url ||
          settling.signature !== signature
        ) {
          settling = {
            frame: candidate.frame,
            url: candidate.url,
            signature,
            since: Date.now(),
          };
          return null;
        }
        if (Date.now() - settling.since >= formSettleMs) {
          formFrame = candidate.frame;
          evidenceUrl = null;
          return { kind: "form", fields: candidate.fields };
        }
        return null;
      });
      return found ?? { kind: "absent" };
    },
    async fill(fields, drafter, repeatingCounts) {
      const target = formFrame ?? page.mainFrame();
      if (target.isDetached()) {
        return null;
      }
      draft = drafter;
      activeFillFrame = target;
      try {
        return await target.evaluate(
          (args) => {
            const driver = (globalThis as PageScope).NightswatchFormDriver;
            if (!driver) {
              throw new Error("The Form Driver bundle isn't on the page");
            }
            return driver.fillThroughBridge(args);
          },
          {
            source,
            fields,
            files: remoteFiles,
            ...(repeatingCounts ? { repeatingCounts } : {}),
          },
        );
      } finally {
        activeFillFrame = null;
        draft = async () => [];
      }
    },
    async detectBlocker() {
      const target = formFrame ?? page.mainFrame();
      if (target.isDetached()) {
        throw new Error("The application form's frame detached before blocker check");
      }
      const targetProbe = await target.evaluate((board) => {
        const driver = (globalThis as PageScope).NightswatchFormDriver;
        if (!driver) {
          throw new Error("The Form Driver bundle isn't on the page");
        }
        return driver.probeConfirmation(board);
      }, source);
      if (targetProbe.blocker) {
        evidenceUrl = target.url();
        return targetProbe.blocker;
      }
      const main = page.mainFrame();
      if (main !== target) {
        const mainProbe = await safeEvaluate(
          main,
          (board) =>
            (globalThis as PageScope).NightswatchFormDriver?.probeConfirmation(board) ?? null,
          source,
        );
        if (mainProbe?.blocker) {
          evidenceUrl = main.url();
          return mainProbe.blocker;
        }
      }
      return null;
    },
    async clickSubmit() {
      const target = formFrame ?? page.mainFrame();
      if (target.isDetached()) {
        throw new Error("The application form's frame detached before submit");
      }
      await target.locator(layout.submitButton).first().click({ timeout: CLICK_TIMEOUT_MS });
    },
    async submitVerificationCode(prompt, code) {
      const target =
        (verificationFrame && !verificationFrame.isDetached() ? verificationFrame : null) ??
        formFrame ??
        page.mainFrame();
      if (target.isDetached()) {
        throw new Error("The application form's frame detached before entering the security code");
      }
      const trimmed = code.trim();
      if (prompt.inputSelectors.length === 1) {
        const selector = prompt.inputSelectors[0];
        if (selector) {
          const input = target.locator(selector).first();
          await input.fill("");
          await input.pressSequentially(trimmed);
        }
      } else {
        for (let i = 0; i < prompt.inputSelectors.length; i += 1) {
          const selector = prompt.inputSelectors[i];
          if (!selector) {
            continue;
          }
          const input = target.locator(selector).first();
          await input.fill("");
          const char = trimmed[i] ?? "";
          if (char) {
            await input.pressSequentially(char);
          }
        }
      }
      await target.locator(prompt.submitSelector).first().click({ timeout: CLICK_TIMEOUT_MS });
    },
    async waitForConfirmation(timeoutMs, options) {
      const ignoreVerificationCode = options?.ignoreVerificationCode ?? false;
      const found = await poll<ConfirmationWait>(timeoutMs, pollMs, async () => {
        for (const frame of outcomeFrames()) {
          const probe = await safeEvaluate(
            frame,
            (board) =>
              (globalThis as PageScope).NightswatchFormDriver?.probeConfirmation(board) ?? null,
            source,
          );
          if (probe?.confirmed) {
            evidenceUrl = frame.url();
            return { kind: "confirmed" };
          }
          if (probe?.blocker) {
            evidenceUrl = frame.url();
            return { kind: "blocked", blocker: probe.blocker };
          }
          if (!ignoreVerificationCode && probe?.verificationCode) {
            evidenceUrl = frame.url();
            verificationFrame = frame;
            return { kind: "verification_code", prompt: probe.verificationCode };
          }
        }
        return null;
      });
      if (found !== null) {
        return found;
      }
      if (ignoreVerificationCode) {
        for (const frame of outcomeFrames()) {
          const probe = await safeEvaluate(
            frame,
            (board) =>
              (globalThis as PageScope).NightswatchFormDriver?.probeConfirmation(board) ?? null,
            source,
          );
          if (probe?.verificationCode) {
            evidenceUrl = frame.url();
            verificationFrame = frame;
            return { kind: "verification_code", prompt: probe.verificationCode };
          }
        }
      }
      return { kind: "timeout" };
    },
    url: () => evidenceUrl ?? (formFrame && !formFrame.isDetached() ? formFrame.url() : page.url()),
    async screenshot(file) {
      await page.screenshot({ path: file, fullPage: true });
    },
    close: input.close,
  } satisfies SubmitPage;
}

/** Opens Google Chrome (the real channel, not bundled Chromium) headless on a kept profile. */
export const openChromeSubmitPage: OpenSubmitPage = async (input) => {
  if (!BOARD_LAYOUTS[input.source]) {
    throw new Error(`The Form Driver has no layout for ${input.source}`);
  }
  fs.mkdirSync(input.profileDir, { recursive: true });
  const context = await chromium.launchPersistentContext(input.profileDir, {
    channel: "chrome",
    headless: true,
    // The Form Driver bundle is injected into every document, whatever its script policy.
    bypassCSP: true,
    viewport: { width: 1280, height: 1000 },
  });
  try {
    if (input.readOnly || input.rewrites.length > 0) {
      await context.route("**/*", (route) => {
        const request = route.request();
        const allowed =
          READ_METHODS.has(request.method()) || (!input.readOnly && isLoopback(request.url()));
        return allowed ? route.continue() : route.abort("blockedbyclient");
      });
    }
    await context.addInitScript({
      path: createRequire(import.meta.url).resolve("@nightswatch/form-driver/bundle"),
    });
    const page = context.pages()[0] ?? (await context.newPage());
    return await createPlaywrightSubmitPage({
      page,
      source: input.source,
      files: input.files,
      rewrites: input.rewrites,
      close: () => context.close(),
    });
  } catch (error) {
    await context.close();
    throw error;
  }
};
