import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ApplicationField,
  type BrowserApplicationContext,
  BrowserApplicationContextSchema,
  type BrowserBlocker,
  type BrowserBounds,
  type BrowserViewState,
  BrowserViewStateSchema,
  DraftPageFieldsResponseSchema,
  type FieldAnswer,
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
    .replace(/\s*Nightswatch\/[^\s]+/gi, "")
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

export function selectFieldsToDraft(
  pendingAiKeys: readonly string[],
  storedByKey: ReadonlyMap<string, ApplicationField>,
  fallbackByKey: ReadonlyMap<string, FormField>,
): FormField[] {
  const result: FormField[] = [];
  const seen = new Set<string>();
  for (const key of pendingAiKeys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = storedByKey.get(key);
    if (entry && entry.answer.origin !== null) continue;
    const field = entry?.field ?? fallbackByKey.get(key);
    if (field) {
      result.push({ ...field, source: "page" });
    }
  }
  return result;
}

export function selectNewlyAppearedFields(
  probed: readonly FormField[],
  seenByKey: ReadonlyMap<string, FormField>,
): FormField[] {
  return probed.filter((field) => {
    const previous = seenByKey.get(field.key);
    return !previous || previous.kind !== field.kind;
  });
}

interface FrameProbeResult {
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
    let blocker: BrowserBlocker | null = null;
    let confirmed = false;

    for (const frame of frames) {
      const result = await runInFrame<{
        blocker: { kind: "captcha" | "login_wall"; detail: string } | null;
        verificationCode: { detail: string } | null;
        confirmed: boolean;
      }>(
        frame,
        `(() => {
          const d = globalThis.NightswatchFormDriver;
          const layout = d.layoutForSource(${JSON.stringify(source)});
          const pageBlocker = d.detectBlocker(document);
          const vc = d.detectVerificationCode(document, layout);
          return {
            blocker: pageBlocker,
            verificationCode: vc ? { detail: vc.detail } : null,
            confirmed: d.isConfirmed(document, layout),
          };
        })()`,
      );
      if (!result) continue;
      if (!blocker && result.blocker) {
        blocker = result.blocker;
      } else if (!blocker && result.verificationCode) {
        blocker = { kind: "verification_code", detail: result.verificationCode.detail };
      }
      if (result.confirmed) confirmed = true;
    }

    return { blocker, confirmed };
  }

  private async probeFieldsToResolve(
    managed: ManagedView,
    source: SourceId,
    planned: ReadonlyArray<{ field: FormField; answer: FieldAnswer }>,
  ): Promise<FormField[]> {
    const frames = this.eligibleFrames(managed, source);
    const fields: FormField[] = [];
    const seenKeys = new Set<string>();

    for (const frame of frames) {
      const probed = await runInFrame<FormField[]>(
        frame,
        `(async () => {
          const d = globalThis.NightswatchFormDriver;
          const layout = d.layoutForSource(${JSON.stringify(source)});
          return await d.probePageFields({
            doc: document,
            layout,
            fields: ${JSON.stringify(planned)},
            actuator: d.domActuator(),
          });
        })()`,
      );
      if (!probed) continue;
      for (const field of probed) {
        if (!seenKeys.has(field.key)) {
          seenKeys.add(field.key);
          fields.push(field);
        }
      }
    }

    return fields;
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
      const toPlanned = () =>
        [...storedByKey.values()].map(({ field, answer }) => ({ field, answer }));

      const repeatingCounts = {
        employment: context.employmentCount ?? 0,
        education: context.educationCount ?? 0,
      };
      if (repeatingCounts.employment > 1 || repeatingCounts.education > 1) {
        for (const frame of this.eligibleFrames(managed, context.source)) {
          await runInFrame(
            frame,
            `(async () => {
              const d = globalThis.NightswatchFormDriver;
              const layout = d.layoutForSource(${JSON.stringify(context.source)});
              if (typeof d.expandRepeatingSections === "function") {
                await d.expandRepeatingSections(document, layout, ${JSON.stringify(repeatingCounts)});
              }
            })()`,
          );
        }
      }

      let pendingAiKeys: string[] = [];
      const pageFieldsByKey = new Map<string, FormField>();
      if (context.application.status !== "submitted") {
        const fieldsToResolve = await this.probeFieldsToResolve(
          managed,
          context.source,
          toPlanned(),
        );
        for (const field of fieldsToResolve) {
          pageFieldsByKey.set(field.key, field);
        }
        if (fieldsToResolve.length > 0) {
          const resolveRes = await this.fetchEngine(
            `/api/applications/${encodeURIComponent(applicationId)}/browser/resolve-profile`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ fields: fieldsToResolve }),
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
      }

      const runFillPass = async (): Promise<FillReport[]> => {
        const planned = toPlanned();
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
        const toDraft = selectFieldsToDraft(pendingAiKeys, storedByKey, pageFieldsByKey);
        if (toDraft.length > 0) {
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
          pendingAiKeys = [];
          reports = await runFillPass();
        }

        if (context.application.status === "submitted") break;
        const nextFields = await this.probeFieldsToResolve(managed, context.source, toPlanned());
        const newlyAppeared = selectNewlyAppearedFields(nextFields, pageFieldsByKey);
        if (newlyAppeared.length === 0) break;
        for (const field of newlyAppeared) {
          pageFieldsByKey.set(field.key, field);
        }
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
        pendingAiKeys = resolved.pendingAiKeys;
        const anyReady = resolved.fields.some((entry) => entry.answer.status === "ready");
        if (anyReady) {
          reports = await runFillPass();
        }
        if (pendingAiKeys.length === 0 && !anyReady) {
          break;
        }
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
}
