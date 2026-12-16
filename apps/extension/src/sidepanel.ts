import {
  type ExtensionApplication,
  type ExtensionProfile,
  type FillReport,
  type MatchedPosting,
  type NeedsInputReason,
  type PrepareJobStatus,
  SOURCE_REGISTRY,
  isApplicationReadOnly,
  resumeFileName,
} from "@nightswatch/shared";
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
} from "./lib/messages.js";
import { reportsKey, storedReports } from "./lib/report-store.js";
import { draftableGaps, missingFields, resumeAttached } from "./lib/reports.js";

const CONNECTION_POLL_MS = 5_000;
const PREPARE_POLL_MS = 5_000;

type Action = "autofill" | "draft" | "attach" | "submit";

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
  busy: { action: Action; label: string | null; done: number } | null;
  notice: Notice | null;
  previewOpen: boolean;
  confirmingSubmit: boolean;
}

type View =
  | { kind: "loading" }
  | { kind: "connection"; state: ConnectionState }
  | { kind: "closed" }
  | { kind: "not_web" }
  | { kind: "unknown"; tabUrl: string }
  | { kind: "submitted"; tabUrl: string; applicationId: string }
  | {
      kind: "not_prepared";
      posting: MatchedPosting;
      applicationId: string | null;
      prepareStatus: PrepareJobStatus | null;
      error?: string;
    }
  | { kind: "error"; text: string }
  | PreparedView;

const REASON_COPY: Record<NeedsInputReason, string> = {
  review_before_submit: "Ready for your review",
  extension_required: "Finish in your browser",
  unresolved_fields: "Answers need your input",
  blocker_captcha: "Blocked by CAPTCHA",
  blocker_auth: "Sign-in required",
  submit_unconfirmed: "Submission not confirmed",
  blocker_verification_code: "Security code needed",
  blocker_submission_error: "Submission failed",
};

const root = document.getElementById("app") as HTMLElement;
const params = new URL(location.href).searchParams;
/** A panel opened from the toolbar is bound to its tab. One opened from Chrome's menu follows. */
const pinnedTab = Number(params.get("tab")) || null;

let tabId = 0;
let stored: StoredConnection = { engineUrl: "", pairing: null };
let connectionState: ConnectionState | null = null;
let view: View = { kind: "loading" };
let resumeCache: { applicationId: string; file: WireFile; url: string } | null = null;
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
    url: URL.createObjectURL(new Blob([bytes], { type: file.type })),
  };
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
  connectionState = await probeConnection(stored);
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
    result = await matchTab(connection(), urls);
  } catch (error) {
    setView({ kind: "error", text: errorText(error) });
    return;
  }
  switch (result.match) {
    case "unknown":
      if (view.kind !== "submitted" || view.tabUrl !== urls.tabUrl) {
        setView({ kind: "unknown", tabUrl: urls.tabUrl });
      }
      return;
    case "not_prepared":
      setView({
        kind: "not_prepared",
        posting: result.posting,
        applicationId: result.applicationId,
        prepareStatus: result.prepareStatus,
      });
      if (result.prepareStatus === "queued" || result.prepareStatus === "running") {
        preparePoll = setTimeout(() => void rematch(), PREPARE_POLL_MS);
      }
      return;
    case "prepared": {
      const same = prepared()?.application.id === result.application.id ? prepared() : null;
      setView({
        kind: "prepared",
        posting: result.posting,
        application: result.application,
        profile: result.profile,
        tab: same?.tab ?? null,
        reports: same?.reports ?? (await storedReports(result.application.id)),
        busy: same?.busy ?? null,
        notice: same?.notice ?? null,
        previewOpen: same?.previewOpen ?? false,
        confirmingSubmit: false,
      });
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
    patch(applicationId, {
      tab,
      busy: null,
      notice: tab.forms.length
        ? { tone: "info", text: "Autofill finished. Review the form before submitting." }
        : null,
    });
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

async function attachResume(): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  patch(applicationId, {
    busy: { action: "attach", label: null, done: 0 },
    notice: null,
  });
  try {
    const file = await resumeFile(current);
    const result = await askWorker({ kind: "tab.attach", tabId, job: jobOf(current), file });
    switch (result.kind) {
      case "verified":
        patch(applicationId, { busy: null });
        break;
      case "download":
        patch(applicationId, {
          busy: null,
          previewOpen: true,
          notice: {
            tone: "error",
            text: `The page didn't take the resume (${result.reason}). Download it and attach it yourself.`,
          },
        });
        break;
      case "absent":
        patch(applicationId, {
          busy: null,
          notice: { tone: "info", text: "This page shows no resume upload for this application." },
        });
        break;
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  } catch (error) {
    patch(applicationId, { busy: null, notice: { tone: "error", text: errorText(error) } });
    return;
  }
  await readForms();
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
    const application = await markSubmitted(connection(), applicationId, reports);
    patch(applicationId, {
      application,
      busy: null,
      notice: {
        tone: "success",
        text: "Marked as submitted. Nightswatch recorded what each field held when you sent it.",
      },
    });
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
  const state = connectionState;
  const tone = state?.kind === "connected" ? "ok" : state?.kind === "unreachable" ? "down" : "warn";
  return h(
    "header",
    { class: "bar" },
    h("span", { class: "bar__brand" }, "Nightswatch"),
    h(
      "button",
      {
        type: "button",
        class: `bar__status bar__status--${tone}`,
        title: state ? describeConnection(state) : "Checking the connection",
        onclick: () => void chrome.runtime.openOptionsPage(),
      },
      h("span", { class: "dot", "aria-hidden": "true" }),
      state?.kind === "connected" ? "Connected" : state ? "Not connected" : "Checking",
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
  return h(
    "div",
    { class: "posting" },
    h(
      "p",
      { class: "posting__company" },
      `${posting.company} · ${SOURCE_REGISTRY[posting.source].label}`,
    ),
    h("h1", { class: "posting__title" }, posting.title),
  );
}

function renderNotPrepared(current: Extract<View, { kind: "not_prepared" }>): HTMLElement {
  const path = current.applicationId ? `/apps/${encodeURIComponent(current.applicationId)}` : "/";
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
    prepareStatus !== "succeeded" &&
      paragraph(
        pending
          ? "This panel updates when your resume and answers are ready."
          : "Tailor your resume and draft answers for this job.",
        "text text--muted",
      ),
    button("Open in Nightswatch", () => openInApp(path)),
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
      button("Open Nightswatch", () => openInApp("/"), { primary: true }),
    ),
  );
}

function renderResume(current: PreparedView): HTMLElement | null {
  const { application, previewOpen } = current;
  if (!application.resumePath) return null;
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
      h(
        "button",
        {
          type: "button",
          class: "disclosure",
          "aria-expanded": String(previewOpen),
          onclick: async () => {
            if (previewOpen) {
              patch(application.id, { previewOpen: false });
              return;
            }
            try {
              await resumeFile(current);
              patch(application.id, { previewOpen: true });
            } catch (error) {
              patch(application.id, { notice: { tone: "error", text: errorText(error) } });
            }
          },
        },
        "Tailored resume",
      ),
      attached && h("span", { class: "attached", role: "status" }, "✓ Attached"),
      otherFile && h("span", { role: "status" }, "Existing file · unverified"),
      !attached &&
        !otherFile &&
        !isApplicationReadOnly(application.status) &&
        button("Attach resume", () => void attachResume(), {
          disabled: Boolean(current.busy) || !current.tab?.forms.length,
        }),
    ),
    previewOpen &&
      preview &&
      h(
        "div",
        { class: "preview" },
        h("iframe", { title: "Tailored resume PDF", src: `${preview.url}#toolbar=0` }),
        h(
          "a",
          { class: "link", href: preview.url, download: preview.file.name },
          `Download ${preview.file.name}`,
        ),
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
    return paragraph(
      `Nightswatch can't fill ${SOURCE_REGISTRY[current.posting.source].label} forms yet. Your answers are in Nightswatch to copy from.`,
      "callout",
    );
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
    attach: "Attaching the resume",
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

function renderPrepared(current: PreparedView): HTMLElement {
  const { application } = current;
  const readOnly = isApplicationReadOnly(application.status);
  const hasForm = (current.tab?.forms.length ?? 0) > 0;
  const busy = current.busy !== null;
  const gaps = draftableGaps(onScreen(current), application.fields);
  const missing = missingFields(onScreen(current));
  const appPath = `/apps/${encodeURIComponent(application.id)}`;

  const status = readOnly
    ? `Submitted${application.submittedAt ? ` ${new Date(application.submittedAt).toLocaleString()}` : ""}`
    : application.needsInputReason
      ? REASON_COPY[application.needsInputReason]
      : "Prepared";

  const submission = readOnly
    ? null
    : current.confirmingSubmit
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
    h(
      "div",
      { class: "meta" },
      h("span", { class: `pill ${readOnly ? "pill--done" : "pill--attention"}` }, status),
      h(
        "a",
        { href: `${stored.engineUrl}${appPath}`, class: "link", target: "_blank", rel: "noopener" },
        "Open in Nightswatch",
      ),
    ),
    !readOnly &&
      button("Autofill", () => void autofill(false), {
        primary: true,
        disabled: busy || !hasForm,
      }),
    !readOnly && formStatus(current),
    busyLine(current),
    current.notice &&
      h(
        "p",
        { class: `notice notice--${current.notice.tone}`, role: "status" },
        current.notice.text,
      ),
    renderResume(current),
    !readOnly &&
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
    !readOnly &&
      !current.notice &&
      !current.tab?.confirmed &&
      paragraph("Review and submit on the employer’s page.", "text text--muted footnote"),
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
      case "submitted": {
        const viewApplicationId = view.applicationId;
        return section(
          "Submitted",
          button("Open in Nightswatch", () =>
            openInApp(`/apps/${encodeURIComponent(viewApplicationId)}`),
          ),
        );
      }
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

async function bindTab(): Promise<void> {
  if (pinnedTab !== null) {
    tabId = pinnedTab;
    return;
  }
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = active?.id ?? 0;
}

chrome.runtime.onMessage.addListener((message: WorkerEvent | FrameEvent, sender) => {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  if (message.kind === "tab.changed" && message.tabId === tabId) {
    void readForms();
  } else if (message.kind === "tab.submitted" && message.tabId === tabId) {
    if (view.kind === "unknown" && view.tabUrl === message.url) {
      setView({ kind: "submitted", tabUrl: message.url, applicationId: message.application.id });
    } else {
      patch(message.application.id, {
        application: message.application,
        confirmingSubmit: false,
        notice: null,
      });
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

chrome.tabs.onActivated.addListener(async ({ tabId: activeTabId, windowId }) => {
  if (pinnedTab !== null) {
    return;
  }
  const own = await chrome.windows.getCurrent();
  if (windowId === own.id && activeTabId !== tabId) {
    tabId = activeTabId;
    setView({ kind: "loading" });
    await rematch();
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
void bindTab().then(refreshConnection);
