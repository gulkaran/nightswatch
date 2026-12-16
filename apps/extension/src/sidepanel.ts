import {
  type ExtensionApplication,
  type ExtensionProfile,
  type FillReport,
  type MatchedPosting,
  type PrepareJobStatus,
  formatLocationPill,
  formatRelativeTime,
  isApplicationReadOnly,
  resumeFileName,
} from "@nightswatch/shared";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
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
  companyLogo,
  markSubmitted,
  matchTab,
  preparePosting,
  resumePdf,
} from "./lib/engine.js";
import { frameJob } from "./lib/job.js";
import {
  type FrameEvent,
  type FrameJob,
  type TabForms,
  type WireFile,
  type WireFiles,
  type WorkerEvent,
  askWorker,
  base64FromBytes,
  errorText,
  tellExtension,
} from "./lib/messages.js";
import { reportsKey, storedReports } from "./lib/report-store.js";
import { draftableGaps, missingFields, resumeAttached } from "./lib/reports.js";

const CONNECTION_POLL_MS = 5_000;
const PREPARE_POLL_MS = 5_000;

type Action = "autofill" | "draft" | "submit";

interface Notice {
  tone: "info" | "success" | "error";
  text: string;
}

interface PreparedView {
  kind: "prepared";
  posting: MatchedPosting;
  application: ExtensionApplication;
  profile: ExtensionProfile | null;
  /** The tab's frames as the last read or fill found them. Null until the first read. */
  tab: TabForms | null;
  reports: FillReport[];
  attempted: Set<string>;
  busy: { action: Action; label: string | null; done: number } | null;
  notice: Notice | null;
  confirmingSubmit: boolean;
}

type View =
  | { kind: "loading" }
  | { kind: "submitted"; posting: MatchedPosting }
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
  | PreparedView;

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.mjs");

const root = document.getElementById("app") as HTMLElement;
let tabId = 0;
let stored: StoredConnection = { engineUrl: "", pairing: null };

let view: View = { kind: "loading" };
let resumeCache: {
  applicationId: string;
  file: WireFile;
  url: string;
  thumbnail: HTMLCanvasElement;
} | null = null;
let preparePoll: ReturnType<typeof setTimeout> | null = null;

function setView(next: View): void {
  if (
    resumeCache &&
    (next.kind !== "prepared" || next.application.id !== resumeCache.applicationId)
  ) {
    URL.revokeObjectURL(resumeCache.url);
    resumeCache = null;
  }
  view = next;
  render();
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

function openInApp(path: string): void {
  void chrome.tabs.create({ url: `${stored.engineUrl}${path}` });
}

function jobOf(current: PreparedView): FrameJob {
  return frameJob(current.application, current.posting.source, current.profile);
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

async function refreshConnection(): Promise<void> {
  stored = await loadConnection();
  const connectionState = await probeConnection(stored);
  if (connectionState.kind !== "connected") {
    setView({ kind: "connection", state: connectionState });
    return;
  }
  if (view.kind === "connection" || view.kind === "loading" || view.kind === "error") {
    await rematch();
  }
}

/** Matches the tab to a posting, keeping the panel's state when it is the same application. */
async function rematch(): Promise<void> {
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
  let result: Awaited<ReturnType<typeof matchTab>>;
  try {
    const page = new URL(urls.tabUrl);
    if (/^jobs(?:\.eu)?\.lever\.co$/.test(page.hostname)) {
      page.pathname = page.pathname.replace(/\/thanks\/?$/, "");
    } else if (/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(page.hostname)) {
      page.pathname = page.pathname.replace(/\/confirmation\/?$/, "");
    }
    result = await matchTab(connection(), { ...urls, tabUrl: page.href });
  } catch (error) {
    setView({ kind: "error", text: errorText(error) });
    return;
  }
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
        setView({ kind: "submitted", posting: result.posting });
        return;
      }
      const same = prepared()?.application.id === result.application.id ? prepared() : null;
      setView({
        kind: "prepared",
        posting: result.posting,
        application: result.application,
        profile: result.profile,
        tab: same?.tab ?? null,
        attempted: same?.attempted ?? new Set(),
        reports: same?.reports ?? (await storedReports(result.application.id)),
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

async function autofill(draft: boolean): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  patch(applicationId, {
    busy: { action: draft ? "draft" : "autofill", label: null, done: 0 },
    notice: null,
  });
  try {
    const job = jobOf(current);
    const files = await filesFor(current, job);
    const tab = await askWorker({ kind: "tab.fill", tabId, job, files, draft });
    const reports = tab.forms.map((form) => form.report);
    for (const report of reports) {
      for (const entry of report.fields) {
        if (entry.status !== "missing") current.attempted.add(entry.field.key);
      }
    }
    if (
      files.tailored_resume &&
      !resumeAttached(reports) &&
      reports.some((report) =>
        report.fields.some(
          ({ expected, status, unverifiedFile }) =>
            expected?.kind === "file" &&
            expected.asset === "tailored_resume" &&
            status !== "missing" &&
            !unverifiedFile,
        ),
      )
    ) {
      const result = await askWorker({
        kind: "tab.attach",
        tabId,
        job,
        file: files.tailored_resume,
      });
      patch(applicationId, {
        busy: null,
        notice:
          result.kind === "download"
            ? {
                tone: "error",
                text: "Open the PDF and attach it manually. The form did not accept the upload.",
              }
            : null,
      });
      await readForms();
      return;
    }
    patch(applicationId, { tab, busy: null });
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

/**
 * Fills the form, drafting the questions Prepare never saw as it goes. The fill opens each
 * dropdown before drafting, so a question reaches the drafter with the options it lists.
 */
async function draftMissing(): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  await autofill(true);
  try {
    // The drafted answers are stored fields now.
    const result = await matchTab(connection(), await askWorker({ kind: "tab.urls", tabId }));
    if (result.match === "prepared" && result.application.id === applicationId) {
      patch(applicationId, { application: result.application });
    }
  } catch (error) {
    patch(applicationId, { notice: { tone: "error", text: errorText(error) } });
  }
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
    const reports = await storedReports(applicationId);
    await markSubmitted(connection(), applicationId, reports);
    if (prepared()?.application.id === applicationId)
      setView({ kind: "submitted", posting: current.posting });
  } catch (error) {
    patch(applicationId, { busy: null, notice: { tone: "error", text: errorText(error) } });
  }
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

function header(): HTMLElement {
  return h(
    "header",
    { class: "bar" },
    h(
      "span",
      { class: "bar__brand" },
      h("img", { src: "nightswatch-crow.png", alt: "", width: 22, height: 22 }),
      "nightswatch",
    ),
    h(
      "button",
      {
        class: "close",
        type: "button",
        "aria-label": "Close Nightswatch",
        onclick: () => void sendToPage("panel.close"),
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

let logo: { path: string; image: HTMLImageElement } | null = null;

function postingHeading(posting: MatchedPosting): HTMLElement {
  const { company, companyLogoUrl: path, postedAt, salaryRange } = posting;
  const location = formatLocationPill(posting.location, posting.remotePolicy);
  const age = postedAt ? formatRelativeTime(postedAt) : "";
  if (path !== logo?.path) {
    if (logo?.image.src.startsWith("blob:")) URL.revokeObjectURL(logo.image.src);
    logo = null;
    if (path) {
      const image = h("img", {
        alt: "",
        hidden: true,
        referrerpolicy: "no-referrer",
        onload: () => {
          image.hidden = false;
        },
      });
      logo = { path, image };
      void companyLogo(connection(), path)
        .then((src) => {
          image.src = src;
        })
        .catch(() => {
          image.remove();
        });
    }
  }
  return h(
    "div",
    { class: "posting" },
    h(
      "div",
      { class: "job" },
      h("span", { class: "avatar" }, company.slice(0, 1).toUpperCase(), logo?.image),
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
        location && h("span", { class: "pill" }, location),
        salaryRange && h("span", { class: "pill" }, salaryRange),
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
  if (tab.forms.length === 0) {
    return paragraph("Open the application form and sign in if prompted.", "callout");
  }
  return null;
}

function busyLine(current: PreparedView): HTMLElement | null {
  const { busy } = current;
  if (!busy) {
    return null;
  }
  const copy: Record<Action, string> = {
    autofill: "Filling the form",
    draft: "Drafting missing answers",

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
  const gaps = draftableGaps(onScreen(current), application.fields);
  const missing = missingFields(onScreen(current), current.attempted);
  const appPath = `/apps/${encodeURIComponent(application.id)}`;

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
        disabled: busy || current.reports.length === 0,
        title: "Press after you submit on the employer's page",
      });

  return h(
    "div",
    {},
    postingHeading(current.posting),
    button("Autofill", () => void autofill(false), {
      primary: true,
      disabled:
        busy || !hasForm || Boolean(application.resumePath && !resumeCache && !current.notice),
    }),
    formStatus(current),
    busyLine(current),
    current.notice &&
      h(
        "p",
        { class: `notice notice--${current.notice.tone}`, role: "status" },
        current.notice.text,
      ),
    renderResume(current),
    (missing.length > 0 || gaps.length > 0) &&
      h(
        "details",
        { class: "card", open: missing.length <= 5 },
        h(
          "summary",
          {},
          missing.length ? `Missing fields (${missing.length})` : "Optional answers",
        ),
        missing.length > 0 &&
          h("ul", { class: "checklist" }, ...missing.map(({ label }) => h("li", {}, label))),
        h(
          "div",
          { class: "actions" },
          gaps.length > 0 &&
            button(`Draft missing answers (${gaps.length})`, () => void draftMissing(), {
              disabled: busy,
            }),
          button("Open answers", () => openInApp(`${appPath}/answers`)),
        ),
      ),
    submission,
  );
}

function render(): void {
  const body = (() => {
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
        return h("div", {}, postingHeading(view.posting), submittedStatus());
      case "prepared":
        return renderPrepared(view);
      default: {
        const _exhaustive: never = view;
        return _exhaustive;
      }
    }
  })();
  root.replaceChildren(header(), h("main", { class: "main" }, body));
}

// ---------------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------------

function sendToPage(kind: "panel.bind" | "panel.close" | "panel.resize", height?: number) {
  return chrome.tabs.sendMessage(
    tabId,
    { kind, key: location.hash.slice(1), height },
    { frameId: 0 },
  );
}

async function mount() {
  tabId = await tellExtension({ kind: "frame.tab" });
  if (!(await sendToPage("panel.bind"))) return;
  new ResizeObserver(() => void sendToPage("panel.resize", root.offsetHeight)).observe(root);
  chrome.runtime.onMessage.addListener((message: WorkerEvent | FrameEvent, sender) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (message.kind === "tab.changed" && message.tabId === tabId) {
      void readForms();
    } else if (message.kind === "tab.submitted" && message.tabId === tabId) {
      void rematch();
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

  chrome.storage.onChanged.addListener((changes, area) => {
    const current = prepared();
    const change = current ? changes[reportsKey(current.application.id)] : undefined;
    if (area === "session" && current && change) {
      patch(current.application.id, {
        reports: Array.isArray(change.newValue) ? (change.newValue as FillReport[]) : [],
      });
    }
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

  onConnectionChanged(() => {
    setView({ kind: "loading" });
    void refreshConnection();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void readForms();
    }
  });

  setInterval(() => {
    if (document.visibilityState === "visible") {
      void refreshConnection();
    }
  }, CONNECTION_POLL_MS);

  render();
  await refreshConnection();
}

void mount();
