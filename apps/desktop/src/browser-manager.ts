import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BrowserApplicationContext,
  BrowserApplicationContextSchema,
  type BrowserBlocker,
  type BrowserBounds,
  type BrowserBridgeAction,
  type BrowserViewState,
  BrowserViewStateSchema,
  DraftPageFieldsResponseSchema,
  type FillReport,
  type FormField,
  MarkSubmittedResponseSchema,
  ResolveProfileResponseSchema,
  type SourceId,
} from "@nightswatch/shared";
import {
  type BrowserWindow,
  type WebContents,
  WebContentsView,
  type WebFrameMain,
  app,
  session,
} from "electron";

const BROWSER_PARTITION = "persist:nightswatch-browser";
const MAX_DRAFT_ROUNDS = 3;
const CDP_UPLOAD_ATTR = "data-nightswatch-cdp-upload";
const RECORDED_SOURCES = new Set<SourceId>(["greenhouse", "lever", "ashby", "workable", "workday"]);

export function chromeUserAgent(raw: string): string {
  return raw
    .replace(/\s*Electron\/[^\s]+/g, "")
    .replace(/\s*Nightswatch\/[^\s]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function clampBounds(bounds: BrowserBounds): Electron.Rectangle {
  return {
    x: Math.max(0, Math.round(bounds.x)),
    y: Math.max(0, Math.round(bounds.y)),
    width: Math.max(0, Math.round(bounds.width)),
    height: Math.max(0, Math.round(bounds.height)),
  };
}

export function normalizeNavigationUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = URL.parse(candidate);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  return parsed.href;
}

export function isEligibleFrameUrl(source: SourceId, topUrl: string, frameUrl: string): boolean {
  const frame = URL.parse(frameUrl);
  if (!frame || (frame.protocol !== "http:" && frame.protocol !== "https:")) return false;
  if (RECORDED_SOURCES.has(source)) return true;
  const top = URL.parse(topUrl);
  return top !== null && frame.origin === top.origin;
}

export function summarizeReports(reports: readonly FillReport[]): {
  filledCount: number;
  totalCount: number;
  missingRequiredCount: number;
} {
  const byKey = new Map<string, FillReport["fields"][number]>();
  for (const report of reports) {
    for (const entry of report.fields) {
      if (entry.status === "missing") continue;
      byKey.set(entry.field.key, entry);
    }
  }
  let filledCount = 0;
  let missingRequiredCount = 0;
  for (const entry of byKey.values()) {
    if (entry.status === "verified") {
      filledCount += 1;
    } else if (entry.field.required) {
      missingRequiredCount += 1;
    }
  }
  return { filledCount, totalCount: byKey.size, missingRequiredCount };
}

interface FrameProbeResult {
  fields: FormField[];
  blocker: BrowserBlocker | null;
  confirmed: boolean;
}

interface ManagedView {
  applicationId: string;
  view: WebContentsView;
  attached: boolean;
  bounds: Electron.Rectangle;
  state: BrowserViewState;
  reports: FillReport[];
  autoSubmitted: boolean;
  source: SourceId | null;
}

function defaultState(applicationId: string, url: string): BrowserViewState {
  return BrowserViewStateSchema.parse({
    applicationId,
    url,
    title: "",
    loading: true,
    canGoBack: false,
    canGoForward: false,
    visible: true,
    phase: "loading",
    filledCount: 0,
    totalCount: 0,
    missingRequiredCount: 0,
    pendingDraftCount: 0,
    blocker: null,
    error: null,
    confirmed: false,
    lastReport: null,
  });
}

let cachedDriverCode: string | null = null;
function loadFormDriverBundle(): string {
  if (cachedDriverCode !== null) return cachedDriverCode;
  const bundlePath = join(__dirname, "form-driver.iife.js");
  cachedDriverCode = readFileSync(bundlePath, "utf8");
  return cachedDriverCode;
}

function getBrowserSession(): Electron.Session {
  const browserSession = session.fromPartition(BROWSER_PARTITION);
  const sanitized = chromeUserAgent(browserSession.getUserAgent());
  if (sanitized && sanitized !== browserSession.getUserAgent()) {
    browserSession.setUserAgent(sanitized);
  }
  browserSession.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  browserSession.setPermissionCheckHandler(() => false);
  return browserSession;
}

async function ensureDriverInFrame(frame: WebFrameMain): Promise<boolean> {
  if (frame.isDestroyed()) return false;
  try {
    const present = await frame.executeJavaScript(
      "typeof globalThis.NightswatchFormDriver !== 'undefined'",
      false,
    );
    if (present) return true;
    await frame.executeJavaScript(loadFormDriverBundle(), false);
    return true;
  } catch {
    return false;
  }
}

async function runInFrame<T>(frame: WebFrameMain, expression: string): Promise<T | null> {
  if (frame.isDestroyed()) return null;
  if (!(await ensureDriverInFrame(frame))) return null;
  try {
    return (await frame.executeJavaScript(expression, true)) as T;
  } catch {
    return null;
  }
}

async function setFileWithCdp(
  wc: WebContents,
  markerValue: string,
  filePath: string,
): Promise<boolean> {
  const dbg = wc.debugger;
  const alreadyAttached = dbg.isAttached();
  if (!alreadyAttached) {
    try {
      dbg.attach("1.3");
    } catch {
      return false;
    }
  }
  const childSessionIds: string[] = [];
  const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
    if (method === "Target.attachedToTarget") {
      const targetInfo = params.targetInfo as { type?: string } | undefined;
      const sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
      if (sessionId && targetInfo?.type === "iframe") {
        childSessionIds.push(sessionId);
      }
    }
  };
  dbg.on("message", onMessage);
  try {
    await dbg
      .sendCommand("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      })
      .catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));

    const selector = `[${CDP_UPLOAD_ATTR}="${markerValue}"]`;
    const targets: (string | undefined)[] = [undefined, ...childSessionIds];
    for (const sessionId of targets) {
      try {
        await dbg.sendCommand("DOM.getDocument", { depth: 0 }, sessionId);
        const search = (await dbg.sendCommand(
          "DOM.performSearch",
          { query: selector, includeUserAgentShadowDOM: false },
          sessionId,
        )) as { searchId: string; resultCount: number };
        try {
          if (search.resultCount > 0) {
            const { nodeIds } = (await dbg.sendCommand(
              "DOM.getSearchResults",
              { searchId: search.searchId, fromIndex: 0, toIndex: search.resultCount },
              sessionId,
            )) as { nodeIds: number[] };
            const nodeId = nodeIds.find((id) => id > 0);
            if (nodeId) {
              await dbg.sendCommand(
                "DOM.setFileInputFiles",
                { files: [filePath], nodeId },
                sessionId,
              );
              return true;
            }
          }
        } finally {
          await dbg
            .sendCommand("DOM.discardSearchResults", { searchId: search.searchId }, sessionId)
            .catch(() => {});
        }
      } catch {
        // Try next frame target.
      }
    }
    return false;
  } finally {
    dbg.off("message", onMessage);
    if (!alreadyAttached && dbg.isAttached()) {
      try {
        dbg.detach();
      } catch {
        // Ignore detach errors after navigation.
      }
    }
  }
}

export class DesktopBrowserManager {
  private readonly views = new Map<string, ManagedView>();
  private readonly browserSession: Electron.Session;

  constructor(
    private readonly win: BrowserWindow,
    private readonly origin: string,
    private readonly publish: (state: BrowserViewState) => void,
  ) {
    this.browserSession = getBrowserSession();
  }

  private emit(managed: ManagedView): void {
    const validated = BrowserViewStateSchema.parse(managed.state);
    managed.state = validated;
    this.publish(validated);
  }

  private syncNavState(managed: ManagedView): void {
    const wc = managed.view.webContents;
    if (wc.isDestroyed()) return;
    managed.state = {
      ...managed.state,
      url: wc.getURL() || managed.state.url,
      title: wc.getTitle() || managed.state.title,
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
    };
    this.emit(managed);
  }

  private async fetchEngine(pathname: string, init?: RequestInit): Promise<Response> {
    const target = `${this.origin}${pathname}`;
    return this.win.webContents.session.fetch(target, init);
  }

  private async fetchContext(applicationId: string): Promise<BrowserApplicationContext> {
    const res = await this.fetchEngine(
      `/api/applications/${encodeURIComponent(applicationId)}/browser/context`,
    );
    if (!res.ok) {
      throw new Error(`Failed to load application context (HTTP ${res.status})`);
    }
    return BrowserApplicationContextSchema.parse(await res.json());
  }

  private async fetchResumeAsset(
    applicationId: string,
    context: BrowserApplicationContext,
  ): Promise<{ name: string; type: string; base64: string; diskPath: string } | null> {
    if (!context.resumeUrl || !context.resumeFileName) return null;
    const res = await this.fetchEngine(context.resumeUrl);
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    const dir = join(app.getPath("temp"), "nightswatch-browser", applicationId);
    mkdirSync(dir, { recursive: true });
    const diskPath = join(dir, context.resumeFileName);
    writeFileSync(diskPath, bytes);
    return {
      name: context.resumeFileName,
      type: "application/pdf",
      base64: bytes.toString("base64"),
      diskPath,
    };
  }

  private eligibleFrames(managed: ManagedView, source: SourceId): WebFrameMain[] {
    const main = managed.view.webContents.mainFrame;
    if (!main || main.isDestroyed()) return [];
    const topUrl = main.url;
    return main.framesInSubtree.filter(
      (frame) => !frame.isDestroyed() && isEligibleFrameUrl(source, topUrl, frame.url),
    );
  }

  private async probeView(managed: ManagedView, source: SourceId): Promise<FrameProbeResult> {
    const frames = this.eligibleFrames(managed, source);
    const fields: FormField[] = [];
    const seenKeys = new Set<string>();
    let blocker: BrowserBlocker | null = null;
    let confirmed = false;

    for (const frame of frames) {
      const result = await runInFrame<{
        fields: FormField[];
        blocker: { kind: "captcha" | "login_wall"; detail: string } | null;
        verificationCode: { detail: string } | null;
        confirmed: boolean;
      }>(
        frame,
        `(() => {
          const d = globalThis.NightswatchFormDriver;
          const layout = d.layoutForSource(${JSON.stringify(source)});
          const extracted = d.extract(document, layout);
          const pageBlocker = d.detectBlocker(document);
          const vc = d.detectVerificationCode(document, layout);
          return {
            fields: extracted ? extracted.fields.map((entry) => entry.field) : [],
            blocker: pageBlocker,
            verificationCode: vc ? { detail: vc.detail } : null,
            confirmed: d.isConfirmed(document, layout),
          };
        })()`,
      );
      if (!result) continue;
      for (const field of result.fields) {
        if (!seenKeys.has(field.key)) {
          seenKeys.add(field.key);
          fields.push(field);
        }
      }
      if (!blocker && result.blocker) {
        blocker = result.blocker;
      } else if (!blocker && result.verificationCode) {
        blocker = { kind: "verification_code", detail: result.verificationCode.detail };
      }
      if (result.confirmed) confirmed = true;
    }

    return { fields, blocker, confirmed };
  }

  private async checkAutoConfirmation(managed: ManagedView): Promise<void> {
    if (managed.autoSubmitted || !managed.source || managed.reports.length === 0) return;
    if (managed.state.phase === "autofilling" || managed.state.phase === "drafting") return;
    const probe = await this.probeView(managed, managed.source);
    if (probe.blocker && !managed.state.blocker) {
      managed.state = { ...managed.state, blocker: probe.blocker };
      this.emit(managed);
    }
    if (probe.confirmed) {
      managed.autoSubmitted = true;
      try {
        await this.markSubmitted(managed.applicationId);
      } catch {
        managed.autoSubmitted = false;
      }
    }
  }

  async open(input: {
    applicationId: string;
    url: string;
    bounds: BrowserBounds;
  }): Promise<BrowserViewState> {
    const normalized = normalizeNavigationUrl(input.url);
    if (!normalized) {
      throw new Error("Only HTTP and HTTPS URLs can open in the Nightswatch browser");
    }

    let managed = this.views.get(input.applicationId);
    const rect = clampBounds(input.bounds);

    if (!managed) {
      const view = new WebContentsView({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          session: this.browserSession,
        },
      });
      managed = {
        applicationId: input.applicationId,
        view,
        attached: false,
        bounds: rect,
        state: defaultState(input.applicationId, normalized),
        reports: [],
        autoSubmitted: false,
        source: null,
      };
      this.views.set(input.applicationId, managed);

      const wc = view.webContents;
      const ref = managed;
      wc.setWindowOpenHandler(({ url }) => {
        const safe = normalizeNavigationUrl(url);
        if (safe) {
          void wc.loadURL(safe).catch(() => {});
        }
        return { action: "deny" };
      });
      wc.on("did-start-loading", () => {
        ref.state = {
          ...ref.state,
          loading: true,
          error: null,
          phase: ref.state.phase === "idle" ? "loading" : ref.state.phase,
        };
        this.syncNavState(ref);
      });
      wc.on("did-stop-loading", () => {
        ref.state = {
          ...ref.state,
          loading: false,
          phase: ref.state.phase === "loading" ? "idle" : ref.state.phase,
        };
        this.syncNavState(ref);
        void this.checkAutoConfirmation(ref);
      });
      wc.on("did-navigate", () => {
        this.syncNavState(ref);
        void this.checkAutoConfirmation(ref);
      });
      wc.on("did-navigate-in-page", () => {
        this.syncNavState(ref);
        void this.checkAutoConfirmation(ref);
      });
      wc.on("page-title-updated", () => this.syncNavState(ref));
      wc.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
        if (!isMainFrame || code === -3) return;
        ref.state = {
          ...ref.state,
          loading: false,
          phase: "error",
          error: description || `Page failed to load (${code})`,
        };
        this.emit(ref);
      });

      this.attachView(managed, rect);
      void wc.loadURL(normalized).catch(() => {});
    } else {
      this.attachView(managed, rect);
      managed.state = { ...managed.state, visible: true };
      this.emit(managed);
    }

    return managed.state;
  }

  private attachView(managed: ManagedView, rect: Electron.Rectangle): void {
    managed.bounds = rect;
    for (const [id, other] of this.views) {
      if (id !== managed.applicationId && other.attached) {
        this.win.contentView.removeChildView(other.view);
        other.attached = false;
        other.state = { ...other.state, visible: false };
      }
    }
    if (!managed.attached) {
      this.win.contentView.addChildView(managed.view);
      managed.attached = true;
    }
    managed.view.setBounds(rect);
  }

  setBounds(applicationId: string, bounds: BrowserBounds): void {
    const managed = this.views.get(applicationId);
    if (!managed) return;
    const rect = clampBounds(bounds);
    managed.bounds = rect;
    if (managed.attached) {
      managed.view.setBounds(rect);
    }
  }

  setVisible(applicationId: string, visible: boolean): void {
    const managed = this.views.get(applicationId);
    if (!managed) return;
    if (visible) {
      this.attachView(managed, managed.bounds);
    } else if (managed.attached) {
      this.win.contentView.removeChildView(managed.view);
      managed.attached = false;
    }
    if (managed.state.visible !== visible) {
      managed.state = { ...managed.state, visible };
      this.emit(managed);
    }
  }

  async navigate(applicationId: string, rawUrl: string): Promise<void> {
    const managed = this.views.get(applicationId);
    if (!managed) return;
    const safe = normalizeNavigationUrl(rawUrl);
    if (!safe) {
      managed.state = { ...managed.state, error: "Enter an HTTP or HTTPS address." };
      this.emit(managed);
      return;
    }
    managed.state = { ...managed.state, error: null, url: safe };
    this.emit(managed);
    await managed.view.webContents.loadURL(safe);
  }

  goBack(applicationId: string): void {
    const wc = this.views.get(applicationId)?.view.webContents;
    if (wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack();
    }
  }

  goForward(applicationId: string): void {
    const wc = this.views.get(applicationId)?.view.webContents;
    if (wc && !wc.isDestroyed() && wc.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward();
    }
  }

  reload(applicationId: string): void {
    const wc = this.views.get(applicationId)?.view.webContents;
    if (wc && !wc.isDestroyed()) {
      wc.reload();
    }
  }

  async captureSnapshot(applicationId: string): Promise<string | null> {
    const managed = this.views.get(applicationId);
    if (!managed || managed.view.webContents.isDestroyed()) return null;
    try {
      const image = await managed.view.webContents.capturePage();
      if (image.isEmpty()) return null;
      return image.toDataURL();
    } catch {
      return null;
    }
  }

  getState(applicationId: string): BrowserViewState | null {
    return this.views.get(applicationId)?.state ?? null;
  }

  async close(applicationId: string): Promise<void> {
    const managed = this.views.get(applicationId);
    if (!managed) return;
    this.views.delete(applicationId);
    if (managed.attached) {
      try {
        this.win.contentView.removeChildView(managed.view);
      } catch {
        // Window may already be closing.
      }
      managed.attached = false;
    }
    if (!managed.view.webContents.isDestroyed()) {
      managed.view.webContents.close({ waitForBeforeUnload: false });
    }
  }

  destroyAll(): void {
    for (const id of [...this.views.keys()]) {
      void this.close(id);
    }
  }

  async autofill(applicationId: string): Promise<BrowserViewState> {
    const managed = this.views.get(applicationId);
    if (!managed) {
      throw new Error("Open the browser before autofilling");
    }

    managed.state = {
      ...managed.state,
      phase: "autofilling",
      error: null,
      blocker: null,
      pendingDraftCount: 0,
    };
    this.emit(managed);

    try {
      const context = await this.fetchContext(applicationId);
      managed.source = context.source;
      const resume = await this.fetchResumeAsset(applicationId, context);

      const probe = await this.probeView(managed, context.source);
      if (probe.confirmed) {
        managed.state = {
          ...managed.state,
          phase: "submitted",
          confirmed: true,
          blocker: null,
        };
        this.emit(managed);
        return managed.state;
      }

      const storedByKey = new Map(
        context.application.fields.map((entry) => [entry.field.key, entry]),
      );

      let pendingAiKeys: string[] = [];
      const pageFields = probe.fields.filter((field) => field.source === "page");
      if (pageFields.length > 0 && context.application.status !== "submitted") {
        const resolveRes = await this.fetchEngine(
          `/api/applications/${encodeURIComponent(applicationId)}/browser/resolve-profile`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: pageFields }),
          },
        );
        if (resolveRes.ok) {
          const resolved = ResolveProfileResponseSchema.parse(await resolveRes.json());
          for (const entry of resolved.fields) {
            storedByKey.set(entry.field.key, entry);
          }
          pendingAiKeys = resolved.pendingAiKeys;
        }
      }

      const runFillPass = async (): Promise<FillReport[]> => {
        const planned = [...storedByKey.values()].map(({ field, answer }) => ({ field, answer }));
        const reports: FillReport[] = [];
        for (const frame of this.eligibleFrames(managed, context.source)) {
          const report = await runInFrame<FillReport | null>(
            frame,
            `(async () => {
              const d = globalThis.NightswatchFormDriver;
              const layout = d.layoutForSource(${JSON.stringify(context.source)});
              const resumePayload = ${JSON.stringify(
                resume ? { name: resume.name, type: resume.type, base64: resume.base64 } : null,
              )};
              const files = {};
              if (resumePayload) {
                const raw = atob(resumePayload.base64);
                const bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
                files.tailored_resume = { name: resumePayload.name, type: resumePayload.type, bytes };
              }
              return await d.fill({
                doc: document,
                layout,
                fields: ${JSON.stringify(planned)},
                actuator: d.domActuator(),
                files,
                draft: async () => [],
              });
            })()`,
          );
          if (report) {
            reports.push(report);
          }
        }
        return reports;
      };

      let reports = await runFillPass();

      if (resume) {
        const needsCdpUpload = reports.some((report) =>
          report.fields.some(
            (entry) =>
              entry.field.kind === "file" &&
              entry.status !== "verified" &&
              entry.status !== "missing",
          ),
        );
        if (needsCdpUpload) {
          const marker = `nw-${Date.now()}`;
          for (const frame of this.eligibleFrames(managed, context.source)) {
            const marked = await runInFrame<boolean>(
              frame,
              `(() => {
                const d = globalThis.NightswatchFormDriver;
                const inputs = d.queryAllDeep(document, 'input[type="file"]');
                const input = inputs[0];
                if (!input) return false;
                input.setAttribute(${JSON.stringify(CDP_UPLOAD_ATTR)}, ${JSON.stringify(marker)});
                return true;
              })()`,
            );
            if (marked) {
              const attached = await setFileWithCdp(
                managed.view.webContents,
                marker,
                resume.diskPath,
              );
              await runInFrame(
                frame,
                `(() => {
                  const el = document.querySelector('[${CDP_UPLOAD_ATTR}=${JSON.stringify(marker)}]');
                  if (el) el.removeAttribute(${JSON.stringify(CDP_UPLOAD_ATTR)});
                })()`,
              );
              if (attached) {
                reports = await runFillPass();
                break;
              }
            }
          }
        }
      }

      for (let round = 0; round < MAX_DRAFT_ROUNDS; round += 1) {
        const toDraft = pageFields.filter((field) => {
          const entry = storedByKey.get(field.key);
          return pendingAiKeys.includes(field.key) && (!entry || entry.answer.origin === null);
        });
        if (toDraft.length === 0) break;

        managed.reports = reports;
        const partial = summarizeReports(reports);
        managed.state = {
          ...managed.state,
          phase: "drafting",
          pendingDraftCount: toDraft.length,
          filledCount: partial.filledCount,
          totalCount: partial.totalCount,
          missingRequiredCount: partial.missingRequiredCount,
          lastReport: reports[0] ?? null,
        };
        this.emit(managed);

        const draftRes = await this.fetchEngine(
          `/api/applications/${encodeURIComponent(applicationId)}/browser/draft`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: toDraft }),
          },
        );
        if (!draftRes.ok) {
          break;
        }
        const drafted = DraftPageFieldsResponseSchema.parse(await draftRes.json());
        for (const entry of drafted.fields) {
          storedByKey.set(entry.field.key, entry);
        }
        reports = await runFillPass();

        const nextProbe = await this.probeView(managed, context.source);
        const newlyAppeared = nextProbe.fields.filter(
          (field) => field.source === "page" && !storedByKey.has(field.key),
        );
        if (newlyAppeared.length === 0) break;
        const nextResolve = await this.fetchEngine(
          `/api/applications/${encodeURIComponent(applicationId)}/browser/resolve-profile`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: newlyAppeared }),
          },
        );
        if (!nextResolve.ok) break;
        const resolved = ResolveProfileResponseSchema.parse(await nextResolve.json());
        for (const entry of resolved.fields) {
          storedByKey.set(entry.field.key, entry);
        }
        pageFields.push(...newlyAppeared);
        pendingAiKeys = resolved.pendingAiKeys;
      }

      const finalProbe = await this.probeView(managed, context.source);
      managed.reports = reports;
      const summary = summarizeReports(reports);
      managed.state = {
        ...managed.state,
        phase: finalProbe.confirmed ? "submitted" : "ready",
        pendingDraftCount: 0,
        filledCount: summary.filledCount,
        totalCount: summary.totalCount,
        missingRequiredCount: summary.missingRequiredCount,
        blocker: finalProbe.blocker,
        confirmed: finalProbe.confirmed,
        error: null,
        lastReport: reports[0] ?? null,
      };
      this.emit(managed);
      return managed.state;
    } catch (error) {
      managed.state = {
        ...managed.state,
        phase: "error",
        pendingDraftCount: 0,
        error: error instanceof Error ? error.message : String(error),
      };
      this.emit(managed);
      return managed.state;
    }
  }

  async markSubmitted(applicationId: string): Promise<BrowserViewState> {
    const managed = this.views.get(applicationId);
    if (!managed) {
      throw new Error("Open the browser before marking submitted");
    }
    const confirmationUrl = managed.view.webContents.isDestroyed()
      ? managed.state.url
      : managed.view.webContents.getURL();
    const res = await this.fetchEngine(
      `/api/applications/${encodeURIComponent(applicationId)}/browser/submitted`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reports: managed.reports,
          confirmationUrl: confirmationUrl || undefined,
        }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(text || `Failed to mark application submitted (HTTP ${res.status})`);
    }
    MarkSubmittedResponseSchema.parse(await res.json());
    managed.autoSubmitted = true;
    managed.state = {
      ...managed.state,
      phase: "submitted",
      confirmed: true,
      error: null,
    };
    this.emit(managed);
    return managed.state;
  }

  private async ensureViewForBridge(applicationId: string): Promise<ManagedView> {
    const existing = this.views.get(applicationId);
    if (existing && !existing.view.webContents.isDestroyed()) {
      return existing;
    }
    const context = await this.fetchContext(applicationId);
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        session: this.browserSession,
      },
    });
    const managed: ManagedView = {
      applicationId,
      view,
      attached: false,
      bounds: { x: 0, y: 0, width: 1024, height: 800 },
      state: { ...defaultState(applicationId, context.postingUrl), visible: false },
      reports: [],
      autoSubmitted: false,
      source: context.source,
    };
    view.setBounds(managed.bounds);
    this.views.set(applicationId, managed);

    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      const safe = normalizeNavigationUrl(url);
      if (safe) void wc.loadURL(safe).catch(() => {});
      return { action: "deny" };
    });
    wc.on("did-navigate", () => this.syncNavState(managed));
    wc.on("did-navigate-in-page", () => this.syncNavState(managed));
    wc.on("did-stop-loading", () => {
      managed.state = { ...managed.state, loading: false };
      this.syncNavState(managed);
    });
    await wc.loadURL(context.postingUrl);
    await new Promise((resolve) => setTimeout(resolve, 600));
    return managed;
  }

  async executeBridgeAction(applicationId: string, action: BrowserBridgeAction): Promise<unknown> {
    const managed = await this.ensureViewForBridge(applicationId);
    const wc = managed.view.webContents;

    switch (action.kind) {
      case "autofill": {
        const state = await this.autofill(applicationId);
        return {
          url: state.url,
          phase: state.phase,
          filledCount: state.filledCount,
          totalCount: state.totalCount,
          missingRequiredCount: state.missingRequiredCount,
          blocker: state.blocker,
          confirmed: state.confirmed,
          error: state.error,
          unfilledRequired: (state.lastReport?.fields ?? [])
            .filter(
              (entry) =>
                entry.field.required && entry.status !== "verified" && entry.status !== "missing",
            )
            .map((entry) => ({
              key: entry.field.key,
              label: entry.field.label,
              kind: entry.field.kind,
              status: entry.status,
              detail: entry.detail,
            })),
        };
      }
      case "snapshot": {
        const source = managed.source ?? (await this.fetchContext(applicationId)).source;
        managed.source = source;
        const main = wc.mainFrame;
        return await runInFrame(
          main,
          `(() => {
            const d = globalThis.NightswatchFormDriver;
            const layout = d.layoutForSource(${JSON.stringify(source)});
            const selector = 'input:not([type="hidden"]), textarea, select, button, a[href], [role="button"], [role="combobox"], [role="option"], [role="checkbox"], [role="radio"]';
            const nodes = d.queryAllDeep(document, selector);
            const elements = [];
            let idx = 0;
            for (const el of nodes) {
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) continue;
              const style = getComputedStyle(el);
              if (style.visibility === "hidden" || style.display === "none") continue;
              idx += 1;
              if (idx > 120) break;
              const ref = "e" + idx;
              el.setAttribute("data-nw-ref", ref);
              const tag = el.tagName.toLowerCase();
              const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" ? "button" : tag);
              const label = (
                el.getAttribute("aria-label") ||
                (el.labels && el.labels[0] ? el.labels[0].textContent : "") ||
                el.getAttribute("placeholder") ||
                el.textContent ||
                el.getAttribute("name") ||
                ""
              ).replace(/\\s+/g, " ").trim().slice(0, 120);
              const item = {
                ref,
                role,
                label,
                type: el.getAttribute("type") || undefined,
                required: el.hasAttribute("required") || el.getAttribute("aria-required") === "true" || undefined,
                disabled: el.disabled || el.getAttribute("aria-disabled") === "true" || undefined,
              };
              if (tag === "input" || tag === "textarea" || tag === "select") {
                item.value = el.type === "checkbox" || el.type === "radio" ? Boolean(el.checked) : String(el.value || "").slice(0, 120);
              }
              if (tag === "select") {
                item.options = Array.from(el.options).slice(0, 30).map((o) => o.text.trim());
              }
              elements.push(item);
            }
            const alerts = Array.from(document.querySelectorAll('[role="alert"], .error, [aria-invalid="true"]'))
              .map((el) => (el.textContent || "").replace(/\\s+/g, " ").trim())
              .filter(Boolean)
              .slice(0, 10);
            const blocker = d.detectBlocker(document);
            const vc = d.detectVerificationCode(document, layout);
            return {
              url: location.href,
              title: document.title,
              elements,
              alerts,
              blocker: blocker || (vc ? { kind: "verification_code", detail: vc.detail } : null),
              confirmed: d.isConfirmed(document, layout),
            };
          })()`,
        );
      }
      case "click": {
        const point = await runInFrame<{ x: number; y: number; ok: boolean }>(
          wc.mainFrame,
          `(() => {
            const d = globalThis.NightswatchFormDriver;
            const el = d.queryAllDeep(document, '[data-nw-ref=${JSON.stringify(action.ref)}]')[0];
            if (!el) return { ok: false, x: 0, y: 0 };
            el.scrollIntoView({ block: "center", inline: "center" });
            const rect = el.getBoundingClientRect();
            return { ok: true, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
          })()`,
        );
        if (!point?.ok) throw new Error(`Element "${action.ref}" not found in current snapshot`);
        wc.sendInputEvent({
          type: "mouseDown",
          x: point.x,
          y: point.y,
          button: "left",
          clickCount: 1,
        });
        wc.sendInputEvent({
          type: "mouseUp",
          x: point.x,
          y: point.y,
          button: "left",
          clickCount: 1,
        });
        await new Promise((resolve) => setTimeout(resolve, 350));
        return { clicked: action.ref, url: wc.getURL() };
      }
      case "type": {
        const ok = await runInFrame<boolean>(
          wc.mainFrame,
          `(() => {
            const d = globalThis.NightswatchFormDriver;
            const el = d.queryAllDeep(document, '[data-nw-ref=${JSON.stringify(action.ref)}]')[0];
            if (!el) return false;
            el.scrollIntoView({ block: "center" });
            el.focus();
            const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            const nextVal = ${action.clear !== false ? JSON.stringify(action.text) : `(el.value || "") + ${JSON.stringify(action.text)}`};
            if (setter) setter.call(el, nextVal);
            else el.value = nextVal;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          })()`,
        );
        if (!ok) throw new Error(`Input "${action.ref}" not found`);
        return { typed: action.ref };
      }
      case "select": {
        const selected = await runInFrame<string | null>(
          wc.mainFrame,
          `(() => {
            const d = globalThis.NightswatchFormDriver;
            const el = d.queryAllDeep(document, '[data-nw-ref=${JSON.stringify(action.ref)}]')[0];
            if (!el) return null;
            const want = ${JSON.stringify(action.value)}.toLowerCase();
            if (el.tagName === "SELECT") {
              const opt = Array.from(el.options).find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want);
              if (!opt) return null;
              el.value = opt.value;
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              return opt.text.trim();
            }
            el.click();
            return "opened";
          })()`,
        );
        if (!selected) throw new Error(`Option "${action.value}" not found on "${action.ref}"`);
        return { selected, ref: action.ref };
      }
      case "upload_resume": {
        const context = await this.fetchContext(applicationId);
        const resume = await this.fetchResumeAsset(applicationId, context);
        if (!resume) throw new Error("No tailored resume PDF is available for this application");
        const marker = `nw-agent-${Date.now()}`;
        const marked = await runInFrame<boolean>(
          wc.mainFrame,
          `(() => {
            const d = globalThis.NightswatchFormDriver;
            const refSel = ${action.ref ? JSON.stringify(`[data-nw-ref="${action.ref}"]`) : "null"};
            const el = (refSel ? d.queryAllDeep(document, refSel)[0] : null) || d.queryAllDeep(document, 'input[type="file"]')[0];
            if (!el || el.tagName !== "INPUT" || el.type !== "file") return false;
            el.setAttribute(${JSON.stringify(CDP_UPLOAD_ATTR)}, ${JSON.stringify(marker)});
            return true;
          })()`,
        );
        if (!marked) throw new Error("No file input found on page");
        const ok = await setFileWithCdp(wc, marker, resume.diskPath);
        await runInFrame(
          wc.mainFrame,
          `(() => { const el = document.querySelector('[${CDP_UPLOAD_ATTR}=${JSON.stringify(marker)}]'); if (el) el.removeAttribute(${JSON.stringify(CDP_UPLOAD_ATTR)}); })()`,
        );
        if (!ok) throw new Error("Failed to attach tailored resume via CDP");
        return { uploaded: resume.name };
      }
      case "navigate": {
        await this.navigate(applicationId, action.url);
        await new Promise((resolve) => setTimeout(resolve, 500));
        return { url: wc.getURL(), title: wc.getTitle() };
      }
      case "scroll": {
        const delta = (action.pixels ?? 500) * (action.direction === "up" ? -1 : 1);
        await wc.executeJavaScript(`window.scrollBy(0, ${delta})`);
        return { scrolled: delta };
      }
      case "screenshot": {
        const img = await wc.capturePage();
        const size = img.getSize();
        return {
          pngBase64: img.toPNG().toString("base64"),
          width: size.width,
          height: size.height,
          url: wc.getURL(),
        };
      }
      case "click_at": {
        const x = Math.round(action.x);
        const y = Math.round(action.y);
        wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        await new Promise((resolve) => setTimeout(resolve, 350));
        return { clickedAt: { x, y }, url: wc.getURL() };
      }
      case "type_text": {
        for (const ch of action.text) {
          wc.sendInputEvent({ type: "char", keyCode: ch });
        }
        if (action.pressEnter) {
          wc.sendInputEvent({ type: "keyDown", keyCode: "Return" });
          wc.sendInputEvent({ type: "keyUp", keyCode: "Return" });
        }
        return { typedChars: action.text.length };
      }
      case "mark_submitted": {
        const state = await this.markSubmitted(applicationId);
        return { status: state.phase, confirmed: state.confirmed, url: state.url };
      }
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  }
}
