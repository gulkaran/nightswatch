import fs from "node:fs";
import { createRequire } from "node:module";
import type {
  BridgeAction,
  DraftGaps,
  FormProbe,
  PageBlocker,
  PlannedField,
  RemoteFiles,
} from "@nightswatch/form-driver";
import { BOARD_LAYOUTS, BRIDGE_GLOBAL, DRAFT_GLOBAL } from "@nightswatch/form-driver";
import type { AnswerAsset, FillReport, FormField, SourceId } from "@nightswatch/shared";
import { type Page, chromium } from "playwright-core";
import type { SubmitUrlRewrite } from "../config.js";

export type FormWait =
  | { kind: "form"; fields: FormField[] }
  | { kind: "blocked"; blocker: PageBlocker }
  | { kind: "absent" };

export type ConfirmationWait =
  | { kind: "confirmed" }
  | { kind: "blocked"; blocker: PageBlocker }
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
  fill(fields: PlannedField[], draft: DraftGaps): Promise<FillReport | null>;
  detectBlocker(): Promise<PageBlocker | null>;
  /** Clicks the board's submit button with trusted input. */
  clickSubmit(): Promise<void>;
  waitForConfirmation(timeoutMs: number): Promise<ConfirmationWait>;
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

async function poll<T>(timeoutMs: number, probe: () => Promise<T | null>): Promise<T | null> {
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
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

async function act(
  page: Page,
  action: BridgeAction,
  files: OpenSubmitPageInput["files"],
): Promise<void> {
  const target = page.locator(action.selector);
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

/** Opens Google Chrome (the real channel, not bundled Chromium) headless on a kept profile. */
export const openChromeSubmitPage: OpenSubmitPage = async (input) => {
  const layout = BOARD_LAYOUTS[input.source];
  if (!layout) {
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
    let draft: DraftGaps = async () => [];
    await page.exposeFunction(BRIDGE_GLOBAL, (action: BridgeAction) =>
      act(page, action, input.files),
    );
    await page.exposeFunction(DRAFT_GLOBAL, (gaps: FormField[]) => draft(gaps));
    const remoteFiles: RemoteFiles = {};
    for (const [asset, file] of Object.entries(input.files) as [AnswerAsset, AttachableFile][]) {
      remoteFiles[asset] = { name: file.name, type: file.type };
    }
    const source = input.source;

    return {
      async open(url) {
        await page.goto(rewriteUrl(url, input.rewrites), { waitUntil: "load", timeout: 60_000 });
        await page
          .waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS })
          .catch(() => {});
      },
      async waitForForm(timeoutMs) {
        let settling: { signature: string; since: number } | null = null;
        const found = await poll<FormWait>(timeoutMs, async () => {
          const probe = await page.evaluate(
            (board) => (globalThis as PageScope).NightswatchFormDriver?.probeForm(board) ?? null,
            source,
          );
          if (probe?.blocker) {
            return { kind: "blocked", blocker: probe.blocker };
          }
          if (!probe?.fields) {
            settling = null;
            return null;
          }
          const signature = JSON.stringify(
            probe.fields.map((field) => [field.key, field.kind, field.required]),
          );
          if (settling?.signature !== signature) {
            settling = { signature, since: Date.now() };
            return null;
          }
          return Date.now() - settling.since >= FORM_SETTLE_MS
            ? { kind: "form", fields: probe.fields }
            : null;
        });
        return found ?? { kind: "absent" };
      },
      async fill(fields, drafter) {
        draft = drafter;
        return page.evaluate(
          (args) => {
            const driver = (globalThis as PageScope).NightswatchFormDriver;
            if (!driver) {
              throw new Error("The Form Driver bundle isn't on the page");
            }
            return driver.fillThroughBridge(args);
          },
          { source, fields, files: remoteFiles },
        );
      },
      async detectBlocker() {
        return page.evaluate(
          (board) =>
            (globalThis as PageScope).NightswatchFormDriver?.probeConfirmation(board).blocker ??
            null,
          source,
        );
      },
      async clickSubmit() {
        await page.locator(layout.submitButton).first().click({ timeout: CLICK_TIMEOUT_MS });
      },
      async waitForConfirmation(timeoutMs) {
        const found = await poll<ConfirmationWait>(timeoutMs, async () => {
          const probe = await page.evaluate(
            (board) =>
              (globalThis as PageScope).NightswatchFormDriver?.probeConfirmation(board) ?? null,
            source,
          );
          if (probe?.confirmed) {
            return { kind: "confirmed" };
          }
          return probe?.blocker ? { kind: "blocked", blocker: probe.blocker } : null;
        });
        return found ?? { kind: "timeout" };
      },
      url: () => page.url(),
      async screenshot(file) {
        await page.screenshot({ path: file, fullPage: true });
      },
      close: () => context.close(),
    } satisfies SubmitPage;
  } catch (error) {
    await context.close();
    throw error;
  }
};
