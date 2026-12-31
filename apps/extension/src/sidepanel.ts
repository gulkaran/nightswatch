import {
  type ExtensionApplication,
  type ExtensionPrepCaptureResponse,
  type ExtensionPrepLookupResponse,
  type ExtensionPrepSource,
  type ExtensionProfile,
  type ExtensionProfileSnapshot,
  type FillReport,
  type LogoTheme,
  type MatchedPosting,
  type PrepareJobStatus,
  type ResumeDocument,
  formatLocationPill,
  formatRelativeTime,
  isApplicationReadOnly,
  resumeFileName,
} from "@nightswatch/shared";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import { createCompanyLogos } from "./lib/company-logos.js";
import {
  type ConnectionState,
  type StoredConnection,
  describeConnection,
  loadConnection,
  onConnectionChanged,
  pairedConnection,
  probeConnection,
} from "./lib/connection.js";
import { h } from "./lib/dom.js";
import {
  type Connection,
  EngineError,
  capturePrepProblem,
  companyLogo,
  fetchProfile,
  lookupPrepProblem,
  matchTab,
  preparePosting,
  resumePdf,
} from "./lib/engine.js";
import { frameJob } from "./lib/job.js";
import {
  type FrameEvent,
  type FrameJob,
  type PendingPrepCapture,
  type TabForms,
  type WireFile,
  type WireFiles,
  type WorkerEvent,
  askWorker,
  base64FromBytes,
  errorText,
  tellExtension,
} from "./lib/messages.js";
import {
  type AutoClose,
  type PrepFormDraft,
  applyPrepLookup,
  createAutoClose,
  createPrepFormDraft,
  focusPrepNotes,
  keepPrepPlace,
  prepCaptureRequest,
  renderPrepCaptureView,
  renderPrepSavedView,
} from "./lib/prep-panel-view.js";
import { metadataIcon, renderProfileTab, tabIcon } from "./lib/profile-view.js";
import { missingFields, resumeAttached } from "./lib/reports.js";

const CONNECTION_POLL_MS = 5_000;
const PREPARE_POLL_MS = 5_000;

type Action = "autofill" | "submit";

interface Notice {
  tone: "info" | "success" | "error";
  text: string;
}

interface PreparedView {
  kind: "prepared";
  posting: MatchedPosting;
  application: ExtensionApplication;
  profile: ExtensionProfile | null;
  resume: ResumeDocument | null;
  companyLogos: Record<string, string>;
  /** The tab's frames as the last read or fill found them. Null until the first read. */
  tab: TabForms | null;
  attempted: Set<string>;
  busy: { action: Action; label: string | null; done: number; drafting?: number } | null;
  notice: Notice | null;
  confirmingSubmit: boolean;
}

interface SubmittedView {
  kind: "submitted";
  applicationId: string;
  posting: MatchedPosting;
  profile: ExtensionProfile | null;
  resume: ResumeDocument | null;
  companyLogos: Record<string, string>;
  unsubmitting?: boolean;
  error?: string;
}

interface PrepCaptureView {
  kind: "prep_capture";
  pending: PendingPrepCapture;
  lookup: ExtensionPrepLookupResponse | null;
  lookupError?: string;
  saving: boolean;
  saveError?: string;
  /** Identifies this capture: every update of the view keeps the same object. */
  draft: PrepFormDraft;
}

interface PrepSavedView {
  kind: "prep_saved";
  result: ExtensionPrepCaptureResponse;
  source: ExtensionPrepSource;
}

type View =
  | { kind: "loading" }
  | SubmittedView
  | { kind: "connection"; state: ConnectionState }
  | { kind: "closed" }
  | { kind: "not_web" }
  | { kind: "unknown"; tabUrl: string }
  | {
      kind: "not_prepared";
      posting: MatchedPosting;
      prepareStatus: PrepareJobStatus | null;
      error?: string;
    }
  | { kind: "error"; text: string }
  | PreparedView
  | PrepCaptureView
  | PrepSavedView;

type PanelTab = "autofill" | "profile";

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.mjs");

const root = document.getElementById("app") as HTMLElement;
let tabId = 0;
let stored: StoredConnection = { engineUrl: "", pairing: null };
const colorSchemeQuery =
  typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : null;
let logoTheme: LogoTheme = colorSchemeQuery?.matches ? "dark" : "light";

function themedLogoPath(path: string | null | undefined): string | null {
  if (!path) return null;
  if (!path.startsWith("/api/extension/logos/")) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}theme=${logoTheme}`;
}

let view: View = { kind: "loading" };
let activeTab: PanelTab = "autofill";
let profileSnapshot: {
  status: "idle" | "loading" | "loaded" | "error";
  data: ExtensionProfileSnapshot | null;
  error?: string;
} = { status: "idle", data: null };
let resumeCache: {
  applicationId: string;
  file: WireFile;
  url: string;
  thumbnail: HTMLCanvasElement;
} | null = null;
let preparePoll: ReturnType<typeof setTimeout> | null = null;
/** Unsaved captures by problem, so notes outlive a lost connection or a detour to another page. */
const prepCaptures = new Map<string, PrepCaptureView>();
let prepAutoClose: AutoClose | null = null;

function setView(next: View): void {
  if (
    resumeCache &&
    (next.kind !== "prepared" || next.application.id !== resumeCache.applicationId)
  ) {
    URL.revokeObjectURL(resumeCache.url);
    resumeCache = null;
  }
  if (next.kind !== "prep_saved") {
    prepAutoClose?.cancel();
    prepAutoClose = null;
  }
  view = next;
  retainLogos();
  render();
}

function retainLogos(): void {
  const paths = new Set<string>();
  const add = (path: string | null | undefined) => {
    const themed = themedLogoPath(path);
    if (themed) paths.add(themed);
  };
  for (const path of Object.values(profileSnapshot.data?.companyLogos ?? {})) add(path);
  if ("posting" in view) add(view.posting.companyLogoUrl);
  if ("companyLogos" in view) {
    for (const path of Object.values(view.companyLogos)) add(path);
  }
  logos.retain(paths);
}

function prepared(): PreparedView | null {
  return view.kind === "prepared" ? view : null;
}

/** Updates the prepared view, unless the panel has moved on to another application. */
function patch(applicationId: string, update: Partial<PreparedView>): void {
  const current = prepared();
  if (current && current.application.id === applicationId) {
    setView({ ...current, ...update });
  }
}

function connection(): Connection {
  const paired = pairedConnection(stored);
  if (!paired) {
    throw new Error("Pair the extension first");
  }
  return paired;
}

const logos = createCompanyLogos(async (path) => companyLogo(connection(), path));

async function ensureProfileSnapshot(force = false): Promise<void> {
  if (!force && (profileSnapshot.status === "loading" || profileSnapshot.status === "loaded")) {
    return;
  }
  profileSnapshot = { status: "loading", data: profileSnapshot.data };
  render();
  try {
    const data = await fetchProfile(connection());
    profileSnapshot = { status: "loaded", data };
  } catch (error) {
    profileSnapshot = { status: "error", data: null, error: errorText(error) };
  }
  render();
}

function selectTab(next: PanelTab): void {
  if (activeTab === next) return;
  activeTab = next;
  if (next === "profile" && view.kind !== "prepared" && view.kind !== "submitted") {
    void ensureProfileSnapshot();
  }
  render();
}

function openInApp(path: string): void {
  void chrome.tabs.create({ url: `${stored.engineUrl}${path}` });
}

function jobOf(current: PreparedView): FrameJob {
  return frameJob(current.application, current.posting.source, current.profile, current.resume);
}

async function drawPreview(bytes: Uint8Array<ArrayBuffer>, canvas: HTMLCanvasElement) {
  const task = getDocument({ data: bytes.slice() });
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: 640 / page.getViewport({ scale: 1 }).width });
    canvas.width = 640;
    canvas.height = viewport.height;
    await page.render({ canvas, viewport }).promise;
  } finally {
    await task.destroy();
  }
}

async function resumeFile(current: PreparedView): Promise<WireFile> {
  const { application, profile } = current;
  if (resumeCache?.applicationId === application.id) {
    return resumeCache.file;
  }
  if (!application.resumePath) {
    throw new Error("Nightswatch has no tailored resume for this application yet");
  }
  const bytes = await resumePdf(connection(), application.resumePath);
  const file = {
    name: resumeFileName(profile?.fullName),
    type: "application/pdf",
    base64: base64FromBytes(bytes),
  };
  if (prepared()?.application.id !== application.id) {
    throw new Error("The application changed while loading the resume.");
  }
  if (resumeCache) URL.revokeObjectURL(resumeCache.url);
  resumeCache = {
    applicationId: application.id,
    file,
    thumbnail: h("canvas"),
    url: URL.createObjectURL(new Blob([bytes], { type: file.type })),
  };
  const { thumbnail } = resumeCache;
  void drawPreview(bytes, thumbnail).catch(() => {
    thumbnail.hidden = true;
  });
  render();
  return file;
}

async function filesFor(current: PreparedView, job: FrameJob): Promise<WireFiles> {
  return job.fileNames.tailored_resume ? { tailored_resume: await resumeFile(current) } : {};
}

// ---------------------------------------------------------------------------------------------
// Reading the tab and the engine
// ---------------------------------------------------------------------------------------------

const reconnecting = h(
  "p",
  { class: "notice notice--info", role: "status", hidden: true },
  "Reconnecting to Nightswatch…",
);
const chromeBar = h("div", { class: "chrome" });
const main = h("main", { class: "main" }, reconnecting);
root.replaceChildren(chromeBar, main);
let failures = 0;
let poll: ReturnType<typeof setTimeout>;
let generation = 0;
let matchGeneration = 0;
let retryMatch = false;

async function refreshConnection(): Promise<void> {
  clearTimeout(poll);
  const current = ++generation;
  const saved = await loadConnection();
  const state = await probeConnection(saved);
  if (generation !== current) return;
  stored = { ...saved, engineUrl: state.engineUrl };
  failures = state.kind === "unreachable" ? failures + 1 : 0;
  reconnecting.hidden = failures < 2;
  if (state.kind === "connected") {
    if (
      retryMatch ||
      view.kind === "connection" ||
      view.kind === "loading" ||
      view.kind === "error"
    ) {
      await rematch();
    }
  } else if (!failures || view.kind === "loading" || view.kind === "connection") {
    reconnecting.hidden = true;
    matchGeneration++;
    setView({ kind: "connection", state });
  }
  if (generation === current) {
    poll = setTimeout(
      () => void refreshConnection(),
      Math.min(CONNECTION_POLL_MS * 2 ** Math.max(0, failures - 1), 30_000),
    );
  }
}

/** Matches the tab to a posting, keeping the panel's state when it is the same application. */
async function rematch(): Promise<void> {
  // The confirmation closes the panel by itself.
  if (view.kind === "prep_saved") return;
  const request = ++matchGeneration;
  if (preparePoll) {
    clearTimeout(preparePoll);
    preparePoll = null;
  }
  let urls: Awaited<ReturnType<typeof askWorker<"tab.urls">>>;
  try {
    urls = await askWorker({ kind: "tab.urls", tabId });
  } catch {
    setView({ kind: "closed" });
    return;
  }
  if (!/^https?:/.test(urls.tabUrl)) {
    setView({ kind: "not_web" });
    return;
  }
  const pending = await askWorker({ kind: "tab.prep_pending", tabId }).catch(() => null);
  if (request !== matchGeneration) return;
  if (pending) {
    enterPrepCapture(pending);
    return;
  }
  let result: Awaited<ReturnType<typeof matchTab>>;
  try {
    result = await matchTab(connection(), urls);
    if (request !== matchGeneration) return;
    retryMatch = false;
    if (result.match === "prepared") {
      await askWorker({
        kind: "tab.bind",
        tabId,
        tabUrl: urls.tabUrl,
        applicationId: result.application.id,
        source: result.posting.source,
        submitted: isApplicationReadOnly(result.application.status),
      });
    }
  } catch (error) {
    if (request !== matchGeneration) return;
    if ((view.kind === "prepared" || view.kind === "submitted") && error instanceof EngineError) {
      retryMatch = true;
      return;
    }
    setView({ kind: "error", text: errorText(error) });
    return;
  }
  if (request !== matchGeneration) return;
  switch (result.match) {
    case "unknown":
      setView({ kind: "unknown", tabUrl: urls.tabUrl });
      return;
    case "not_prepared":
      setView({
        kind: "not_prepared",
        posting: result.posting,
        prepareStatus: result.prepareStatus,
      });
      if (result.prepareStatus === "queued" || result.prepareStatus === "running") {
        preparePoll = setTimeout(() => void rematch(), PREPARE_POLL_MS);
      }
      return;
    case "prepared": {
      if (isApplicationReadOnly(result.application.status)) {
        setView({
          kind: "submitted",
          applicationId: result.application.id,
          posting: result.posting,
          profile: result.profile,
          resume: result.resume,
          companyLogos: result.companyLogos,
        });
        return;
      }
      const same = prepared()?.application.id === result.application.id ? prepared() : null;
      setView({
        kind: "prepared",
        posting: result.posting,
        application: result.application,
        profile: result.profile,
        resume: result.resume,
        companyLogos: result.companyLogos,
        tab: same?.tab ?? null,
        attempted: same?.attempted ?? new Set(),
        busy: same?.busy ?? null,
        notice: same?.notice ?? null,
        confirmingSubmit: false,
      });
      const current = prepared();
      if (current?.application.resumePath && !resumeCache) {
        void resumeFile(current).catch((error) =>
          patch(current.application.id, { notice: { tone: "error", text: errorText(error) } }),
        );
      }
      await readForms();
      return;
    }
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}

/** Reads every frame's form against the plan. The service worker records the reports. */
async function readForms(): Promise<void> {
  const current = prepared();
  if (!current || current.busy) {
    return;
  }
  const applicationId = current.application.id;
  try {
    const tab = await askWorker({ kind: "tab.read", tabId, job: jobOf(current) });
    patch(applicationId, { tab });
  } catch (error) {
    patch(applicationId, { notice: { tone: "error", text: errorText(error) } });
  }
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

async function prepare(current: Extract<View, { kind: "not_prepared" }>): Promise<void> {
  const pending: typeof current = { ...current, prepareStatus: "queued", error: undefined };
  setView(pending);
  try {
    await preparePosting(connection(), current.posting.id);
    if (view === pending) await rematch();
  } catch (error) {
    if (view === pending) setView({ ...current, error: errorText(error) });
  }
}

async function autofill(): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  patch(applicationId, {
    busy: { action: "autofill", label: null, done: 0 },
    notice: null,
  });
  try {
    const job = jobOf(current);
    const files = await filesFor(current, job);
    const tab = await askWorker({ kind: "tab.fill", tabId, job, files });
    const reports = tab.forms.map((form) => form.report);
    for (const report of reports) {
      for (const entry of report.fields) {
        if (entry.status !== "missing") current.attempted.add(entry.field.key);
      }
    }
    const notice: Notice | null = tab.uploadFailed
      ? {
          tone: "error",
          text: "Open the PDF and attach it manually. The form did not accept the upload.",
        }
      : tab.draftError
        ? { tone: "error", text: tab.draftError }
        : null;
    // Sync any newly drafted answers back into the panel's application state.
    try {
      const refreshed = await matchTab(connection(), await askWorker({ kind: "tab.urls", tabId }));
      if (refreshed.match === "prepared" && refreshed.application.id === applicationId) {
        patch(applicationId, { application: refreshed.application });
      }
    } catch {
      // Non-fatal: the form is already filled on the page.
    }
    patch(applicationId, { tab, busy: null, notice });
  } catch (error) {
    patch(applicationId, { busy: null, notice: { tone: "error", text: errorText(error) } });
  }
}

/**
 * The newest report of each frame on screen: the form step the person sees. The stored record
 * also keeps earlier steps, for Mark as Submitted.
 */
function onScreen(current: PreparedView): FillReport[] {
  return current.tab?.forms.map((form) => form.report) ?? [];
}

async function markAsSubmitted(): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  patch(applicationId, {
    busy: { action: "submit", label: null, done: 0 },
    confirmingSubmit: false,
    notice: null,
  });
  try {
    const { tabUrl } = await askWorker({ kind: "tab.urls", tabId });
    await askWorker({ kind: "tab.submit", tabId, applicationId, confirmationUrl: tabUrl });
    if (prepared()?.application.id === applicationId) {
      setView({
        kind: "submitted",
        applicationId,
        posting: current.posting,
        profile: current.profile,
        resume: current.resume,
        companyLogos: current.companyLogos,
      });
    }
  } catch (error) {
    patch(applicationId, { busy: null, notice: { tone: "error", text: errorText(error) } });
  }
}

async function markAsNotSubmitted(current: SubmittedView): Promise<void> {
  setView({ ...current, unsubmitting: true, error: undefined });
  try {
    await askWorker({ kind: "tab.unsubmit", tabId, applicationId: current.applicationId });
    await rematch();
  } catch (error) {
    if (view.kind === "submitted" && view.applicationId === current.applicationId) {
      setView({ ...current, unsubmitting: false, error: errorText(error) });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Interview prep
// ---------------------------------------------------------------------------------------------

function prepProblemKey({ draft }: PendingPrepCapture): string {
  return `${draft.source}:${draft.slug}`;
}

/** Updates a capture's view, and its place on screen unless the panel has moved on. */
function patchPrep(draft: PrepFormDraft, update: Partial<PrepCaptureView>): void {
  for (const [key, capture] of prepCaptures) {
    if (capture.draft !== draft) continue;
    const next = { ...capture, ...update };
    prepCaptures.set(key, next);
    if (view.kind === "prep_capture" && view.draft === draft) setView(next);
  }
}

function enterPrepCapture(pending: PendingPrepCapture): void {
  matchGeneration++;
  retryMatch = false;
  if (preparePoll) {
    clearTimeout(preparePoll);
    preparePoll = null;
  }
  const key = prepProblemKey(pending);
  const known = prepCaptures.get(key);
  // Reading the page again must not replace the solution that passed.
  const keepPassed = known?.pending.trigger === "accepted" && pending.trigger === "manual";
  const next: PrepCaptureView = known
    ? { ...known, pending: keepPassed ? known.pending : pending }
    : {
        kind: "prep_capture",
        pending,
        lookup: null,
        saving: false,
        draft: createPrepFormDraft(pending),
      };
  prepCaptures.set(key, next);
  setView(next);
  if (!next.lookup) void loadPrepLookup(next);
}

async function loadPrepLookup({ pending, draft }: PrepCaptureView): Promise<void> {
  const { source, slug, url, title, difficulty } = pending.draft;
  try {
    const lookup = await lookupPrepProblem(connection(), {
      source,
      slug,
      url,
      title,
      difficulty: difficulty ?? undefined,
    });
    // A second pass can start a second lookup: only the first one pre-fills the draft.
    if (prepCaptures.get(prepProblemKey(pending))?.lookup) return;
    applyPrepLookup(draft, lookup);
    patchPrep(draft, { lookup, lookupError: undefined });
  } catch (error) {
    patchPrep(draft, { lookupError: errorText(error) });
  }
}

async function savePrep(): Promise<void> {
  if (view.kind !== "prep_capture" || view.saving) return;
  const { draft, pending } = view;
  const payload = prepCaptureRequest(view);
  patchPrep(draft, { saving: true, saveError: undefined });
  try {
    const result = await capturePrepProblem(connection(), payload);
    prepCaptures.delete(prepProblemKey(pending));
    if (view.kind !== "prep_capture" || view.draft !== draft) return;
    matchGeneration++;
    prepAutoClose = createAutoClose(() => void closePrepPanel());
    setView({ kind: "prep_saved", result, source: payload.source });
    await clearPendingPrep();
  } catch (error) {
    patchPrep(draft, { saving: false, saveError: errorText(error) });
  }
}

async function clearPendingPrep(): Promise<void> {
  await askWorker({ kind: "tab.prep_clear", tabId }).catch(() => {});
}

async function closePrepPanel(): Promise<void> {
  prepAutoClose?.cancel();
  await askWorker({ kind: "tab.panel_close", tabId }).catch(() => {});
}

async function dismissPrep(): Promise<void> {
  if (view.kind === "prep_capture") prepCaptures.delete(prepProblemKey(view.pending));
  await clearPendingPrep();
  await closePrepPanel();
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

function button(
  label: string,
  onClick: () => void,
  options: { primary?: boolean; disabled?: boolean; title?: string } = {},
): HTMLButtonElement {
  return h(
    "button",
    {
      type: "button",
      class: options.primary ? "button button--primary" : "button",
      "data-action": label === "Autofill" ? "autofill" : undefined,
      disabled: options.disabled ?? false,
      title: options.title,
      onclick: () => onClick(),
    },
    label,
  );
}

function section(title: string, ...children: (Node | string | null | false)[]): HTMLElement {
  return h(
    "section",
    { class: "card", "aria-label": title },
    h("h2", { class: "card__title" }, title),
    ...children,
  );
}

function paragraph(text: string, className = "text"): HTMLElement {
  return h("p", { class: className }, text);
}

function inPrep(): boolean {
  return view.kind === "prep_capture" || view.kind === "prep_saved";
}

function renderPrepSaved(current: PrepSavedView, autoClose: AutoClose): HTMLElement {
  return renderPrepSavedView(current, {
    autoClose,
    onOpen: () => {
      openInApp(current.result.pagePath);
      void closePrepPanel();
    },
    onDone: () => void closePrepPanel(),
  });
}

function header(): HTMLElement {
  return h(
    "header",
    { class: "bar" },
    h(
      "span",
      { class: "bar__brand" },
      h("img", { src: "nightswatch-crow.png", alt: "", width: 22, height: 22 }),
      "nightswatch",
      inPrep() && h("span", { class: "prep-badge" }, "Interview Prep"),
    ),
    h(
      "button",
      {
        class: "close",
        type: "button",
        "aria-label": "Close Nightswatch",
        onclick: () => void (inPrep() ? dismissPrep() : sendToPage("panel.close")),
      },
      "×",
    ),
  );
}

function renderConnection(state: ConnectionState): HTMLElement {
  const titles: Record<ConnectionState["kind"], string> = {
    unpaired: "Pair this browser",
    connected: "Connected",
    revoked: "This browser was revoked",
    refused: "Nightswatch refused this extension",
    unreachable: "Can't reach Nightswatch",
  };
  return section(
    titles[state.kind],
    paragraph(describeConnection(state)),
    h(
      "div",
      { class: "actions" },
      button("Open settings", () => void chrome.runtime.openOptionsPage(), { primary: true }),
    ),
  );
}

function postingHeading(posting: MatchedPosting): HTMLElement {
  const { company, companyLogoUrl, postedAt, salaryRange } = posting;
  const location = formatLocationPill(posting.location, posting.remotePolicy);
  const age = postedAt ? formatRelativeTime(postedAt) : "";
  return h(
    "div",
    { class: "posting" },
    h(
      "div",
      { class: "job" },
      logos.avatar(company, themedLogoPath(companyLogoUrl)),
      h(
        "div",
        {},
        h("h1", { class: "posting__title" }, posting.title),
        h(
          "p",
          { class: "posting__company" },
          company,
          age && ` · ${age}${/^\d+[mhdw]$/.test(age) ? " ago" : ""}`,
        ),
      ),
    ),
    (location || salaryRange) &&
      h(
        "div",
        { class: "pills" },
        location && h("span", { class: "pill" }, metadataIcon("location"), h("span", {}, location)),
        salaryRange &&
          h("span", { class: "pill" }, metadataIcon("salary"), h("span", {}, salaryRange)),
      ),
  );
}

function renderNotPrepared(current: Extract<View, { kind: "not_prepared" }>): HTMLElement {
  const { prepareStatus } = current;
  const pending = prepareStatus === "queued" || prepareStatus === "running";
  return h(
    "div",
    {},
    postingHeading(current.posting),
    current.error && paragraph(current.error, "notice notice--error"),
    !current.error &&
      prepareStatus === "failed" &&
      paragraph(
        "Preparation failed. Try again or open the application for details.",
        "notice notice--error",
      ),
    prepareStatus !== "succeeded" &&
      button(
        pending ? (prepareStatus === "queued" ? "Queued…" : "Preparing…") : "Prepare Application",
        () => void prepare(current),
        { primary: true, disabled: pending },
      ),
    prepareStatus === "succeeded" &&
      paragraph("Preparation finished. Refresh to see the application."),
  );
}

function renderUnknown(tabUrl: string): HTMLElement {
  return section(
    "Nightswatch doesn't know this page",
    paragraph("Paste this job URL into Nightswatch to add the posting."),
    h(
      "div",
      { class: "actions" },
      button("Copy page URL", () => void navigator.clipboard.writeText(tabUrl)),
    ),
  );
}

function renderResume(current: PreparedView): HTMLElement | null {
  if (!current.application.resumePath) return null;
  const reports = onScreen(current);
  const attached = resumeAttached(reports);
  const otherFile = reports.some((report) => report.fields.some((entry) => entry.unverifiedFile));
  const preview = resumeCache;
  return h(
    "section",
    { class: "resume" },
    h(
      "div",
      { class: "meta" },
      h("strong", {}, "Tailored resume"),
      attached && h("span", { class: "attached", role: "status" }, "✓ Attached"),
      otherFile && h("span", { role: "status" }, "Existing file · unverified"),
    ),
    preview &&
      h(
        "button",
        {
          class: "preview",
          type: "button",
          "aria-label": "Open tailored resume PDF in a new tab",
          onclick: () => void chrome.tabs.create({ url: preview.url }),
        },
        preview.thumbnail,
        h("span", { class: "filename" }, preview.file.name),
        h("span", { class: "eye" }),
      ),
  );
}

function formStatus(current: PreparedView): Node | null {
  const { tab } = current;
  if (!tab) {
    return paragraph("Reading the page…", "text text--muted");
  }
  if (!tab.reached) {
    return h(
      "div",
      { class: "callout" },
      paragraph("Reload this page so Nightswatch can read it."),
      button("Reload page", () => void chrome.tabs.reload(tabId)),
    );
  }
  if (!tab.supported) {
    return paragraph("Autofill is unavailable on this form.", "callout");
  }
  if (tab.confirmed) {
    return paragraph(
      "The employer shows its confirmation. Press Mark as Submitted to record it in Nightswatch.",
      "callout callout--success",
    );
  }
  return null;
}

function busyLine(current: PreparedView): HTMLElement | null {
  const { busy } = current;
  if (!busy) {
    return null;
  }
  if (busy.drafting) {
    return h(
      "p",
      { class: "progress", role: "status" },
      `Drafting ${busy.drafting} AI answer${busy.drafting === 1 ? "" : "s"}…`,
    );
  }
  const copy: Record<Action, string> = {
    autofill: "Filling the form",
    submit: "Marking as submitted",
  };
  const detail = busy.label ? `: ${busy.label}` : "…";
  return h(
    "p",
    { class: "progress", role: "status" },
    `${copy[busy.action]}${detail}`,
    busy.done > 0 ? h("span", { class: "progress__count" }, `${busy.done} done`) : null,
  );
}

function submittedStatus(): HTMLElement {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const check = document.createElementNS(ns, "path");
  check.setAttribute("d", "M5 12.5 10 17.5 20 7");
  check.setAttribute("pathLength", "1");
  icon.append(check);
  return h("div", { class: "submitted", role: "status" }, icon, "Submitted");
}

function renderPrepared(current: PreparedView): HTMLElement {
  const { application } = current;

  const hasForm = (current.tab?.forms.length ?? 0) > 0;
  const busy = current.busy !== null;
  const autofilling = current.busy?.action === "autofill";
  const missing = autofilling ? [] : missingFields(onScreen(current), current.attempted);
  const appPath = `/apps/${encodeURIComponent(application.id)}`;

  const autofillButton = h(
    "button",
    {
      type: "button",
      class: "button button--primary",
      "data-action": "autofill",
      "aria-busy": autofilling ? "true" : undefined,
      disabled:
        busy || !hasForm || Boolean(application.resumePath && !resumeCache && !current.notice),
      onclick: () => void autofill(),
    },
    autofilling && h("span", { class: "spinner", "aria-hidden": "true" }),
    autofilling ? "Autofilling…" : "Autofill",
  );

  const submission = current.confirmingSubmit
    ? h(
        "div",
        { class: "confirm" },
        paragraph("Did you press the employer's Submit button?", "text"),
        h(
          "div",
          { class: "actions" },
          button("Yes, mark as submitted", () => void markAsSubmitted(), { primary: true }),
          button("Not yet", () => patch(application.id, { confirmingSubmit: false })),
        ),
      )
    : button("Mark as Submitted", () => patch(application.id, { confirmingSubmit: true }), {
        disabled: busy,
        title: "Press after you submit on the employer's page",
      });

  return h(
    "div",
    {},
    postingHeading(current.posting),
    autofillButton,
    formStatus(current),
    busyLine(current),
    current.notice &&
      h(
        "p",
        { class: `notice notice--${current.notice.tone}`, role: "status" },
        current.notice.text,
      ),
    renderResume(current),
    missing.length > 0 &&
      h(
        "details",
        { class: "card", open: missing.length <= 5 },
        h("summary", {}, `Missing fields (${missing.length})`),
        h("ul", { class: "checklist" }, ...missing.map(({ label }) => h("li", {}, label))),
        h(
          "div",
          { class: "actions" },
          button("Open answers", () => openInApp(`${appPath}/answers`)),
        ),
      ),
    submission,
  );
}

function renderSubmitted(current: SubmittedView): HTMLElement {
  return h(
    "div",
    {},
    postingHeading(current.posting),
    submittedStatus(),
    current.error && paragraph(current.error, "notice notice--error"),
    button(
      current.unsubmitting ? "Reverting…" : "Mark as not submitted",
      () => void markAsNotSubmitted(current),
      { disabled: current.unsubmitting },
    ),
  );
}

function renderTabs(): HTMLElement {
  const makeTab = (tab: PanelTab, label: string) =>
    h(
      "button",
      {
        type: "button",
        role: "tab",
        class: activeTab === tab ? "tab tab--active" : "tab",
        "aria-selected": activeTab === tab ? "true" : "false",
        onclick: () => selectTab(tab),
      },
      tabIcon(tab),
      label,
    );
  return h(
    "nav",
    { class: "tabs", role: "tablist", "aria-label": "Extension views" },
    makeTab("autofill", "Autofill"),
    makeTab("profile", "Profile"),
  );
}

function showTabs(): boolean {
  return (
    view.kind !== "loading" && view.kind !== "connection" && view.kind !== "closed" && !inPrep()
  );
}

function renderProfileBody(): HTMLElement {
  const avatarFrom = (companyLogos: Record<string, string>) => (company: string) =>
    logos.avatar(company, themedLogoPath(companyLogos[company]), "avatar avatar--entry");
  if (view.kind === "prepared" || view.kind === "submitted") {
    return renderProfileTab({
      profile: view.profile,
      resume: view.resume,
      companyAvatar: avatarFrom(view.companyLogos),
    });
  }
  return renderProfileTab({
    profile: profileSnapshot.data?.profile ?? null,
    resume: profileSnapshot.data?.resume ?? null,
    companyAvatar: avatarFrom(profileSnapshot.data?.companyLogos ?? {}),
    loading: profileSnapshot.status === "loading" || profileSnapshot.status === "idle",
    error: profileSnapshot.status === "error" ? profileSnapshot.error : undefined,
    onRetry: () => void ensureProfileSnapshot(true),
  });
}

/** The capture now on screen, whose caret and scroll a re-render keeps. */
let renderedPrep: PrepFormDraft | null = null;

function render(): void {
  const tabsVisible = showTabs();
  const body = (() => {
    if (tabsVisible && activeTab === "profile") {
      return renderProfileBody();
    }
    switch (view.kind) {
      case "loading":
        return paragraph("Loading…", "text text--muted");
      case "connection":
        return renderConnection(view.state);
      case "closed":
        return section("This tab closed", paragraph("Open the panel from another tab."));
      case "not_web":
        return section(
          "Nothing to fill here",
          paragraph("Open a job posting or an application form in this tab."),
        );
      case "unknown":
        return renderUnknown(view.tabUrl);
      case "not_prepared":
        return renderNotPrepared(view);
      case "error":
        return section(
          "Something went wrong",
          paragraph(view.text),
          h(
            "div",
            { class: "actions" },
            button("Try again", () => void rematch()),
          ),
        );
      case "submitted":
        return renderSubmitted(view);
      case "prepared":
        return renderPrepared(view);
      case "prep_capture":
        return renderPrepCaptureView(view, {
          onSave: () => void savePrep(),
          onSkip: () => void dismissPrep(),
          onOpenExisting: (pageId) => openInApp(`/prep/dsa/${encodeURIComponent(pageId)}`),
        });
      case "prep_saved":
        return prepAutoClose && renderPrepSaved(view, prepAutoClose);
      default: {
        const _exhaustive: never = view;
        return _exhaustive;
      }
    }
  })();
  const draft = view.kind === "prep_capture" ? view.draft : null;
  const restorePlace = draft && draft === renderedPrep ? keepPrepPlace(main) : null;
  chromeBar.replaceChildren(header(), ...(tabsVisible ? [renderTabs()] : []));
  main.replaceChildren(reconnecting, ...(body ? [body] : []));
  if (restorePlace) restorePlace();
  else if (draft) focusPrepNotes(main);
  renderedPrep = draft;
}

// ---------------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------------

function sendToPage(kind: "panel.bind" | "panel.close") {
  return chrome.tabs.sendMessage(tabId, { kind, key: location.hash.slice(1) }, { frameId: 0 });
}

async function mount() {
  tabId = await tellExtension({ kind: "frame.tab" });
  if (!(await sendToPage("panel.bind"))) return;
  chrome.runtime.onMessage.addListener((message: WorkerEvent | FrameEvent, sender) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (message.kind === "tab.drafting" && message.tabId === tabId) {
      const current = prepared();
      if (current?.busy)
        patch(message.applicationId, {
          tab: message.tab,
          busy: { ...current.busy, drafting: message.count },
        });
    } else if (message.kind === "tab.changed" && message.tabId === tabId) {
      if (view.kind === "unknown") {
        void rematch();
      } else {
        void readForms();
      }
    } else if (message.kind === "tab.submitted" && message.tabId === tabId) {
      void rematch();
    } else if (message.kind === "tab.prep_ready" && message.tabId === tabId) {
      // Unpaired or offline, the capture waits in the service worker for the next match.
      if (view.kind !== "connection" && pairedConnection(stored)) enterPrepCapture(message.pending);
    } else if (message.kind === "frame.revised" && sender.tab?.id === tabId) {
      const current = prepared();
      if (current?.application.id === message.applicationId) {
        const entry = current.application.fields.find(({ field }) => field.key === message.key);
        if (entry) entry.answer = message.answer;
      }
    } else if (message.kind === "frame.step" && sender.tab?.id === tabId) {
      const current = prepared();
      if (current?.busy && current.application.id === message.applicationId) {
        const { progress } = message;
        patch(current.application.id, {
          busy: {
            ...current.busy,
            label: progress.label,
            done: current.busy.done + (progress.status === null ? 0 : 1),
          },
        });
      }
    }
    return false;
  });

  chrome.tabs.onUpdated.addListener((updatedTabId, change) => {
    if (updatedTabId !== tabId) {
      return;
    }
    if (change.url) {
      void rematch();
    } else if (change.status === "complete") {
      void readForms();
    }
  });

  onConnectionChanged((next) => {
    if (next.pairing?.token !== stored.pairing?.token) {
      profileSnapshot = { status: "idle", data: null };
      setView({ kind: "loading" });
    }
    void refreshConnection();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void readForms();
    }
  });

  colorSchemeQuery?.addEventListener?.("change", (event) => {
    const next: LogoTheme = event.matches ? "dark" : "light";
    if (next === logoTheme) return;
    logoTheme = next;
    retainLogos();
    render();
  });

  render();
  await refreshConnection();
}

void mount();
