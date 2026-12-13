// The side panel for one tab: the application Nightswatch prepared for the posting in it, the
// form's required fields as the latest fill report left them, and the four actions. It talks to
// the engine itself and asks the service worker for anything that touches the tab's frames.
import {
  type ExtensionApplication,
  type ExtensionProfile,
  type FillReport,
  type FillStatus,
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
import { type Connection, draftFields, markSubmitted, matchTab, resumePdf } from "./lib/engine.js";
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
import { type ChecklistState, checklist, draftableGaps, unansweredInApp } from "./lib/reports.js";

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
  /** The resume, for the person to attach when neither the DOM nor the debugger could. */
  download: { url: string; name: string } | null;
  confirmingSubmit: boolean;
}

type View =
  | { kind: "loading" }
  | { kind: "connection"; state: ConnectionState }
  | { kind: "closed" }
  | { kind: "not_web" }
  | { kind: "unknown"; tabUrl: string }
  | {
      kind: "not_prepared";
      posting: MatchedPosting;
      applicationId: string | null;
      prepareStatus: PrepareJobStatus | null;
    }
  | { kind: "error"; text: string }
  | PreparedView;

const STATE_COPY: Record<ChecklistState, string> = {
  filled: "Filled",
  empty: "Not filled",
  different: "Different",
  needs_you: "Needs you",
};

const REASON_COPY: Record<NeedsInputReason, string> = {
  review_before_submit: "Ready for your review",
  extension_required: "Finish in your browser",
  unresolved_fields: "Answers need your input",
  blocker_captcha: "Blocked by CAPTCHA",
  blocker_auth: "Sign-in required",
  submit_unconfirmed: "Submission not confirmed",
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
let resumeCache: { applicationId: string; file: WireFile } | null = null;
let preparePoll: ReturnType<typeof setTimeout> | null = null;

function setView(next: View): void {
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
  resumeCache = { applicationId: application.id, file };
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
  } else {
    render();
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
      setView({ kind: "unknown", tabUrl: urls.tabUrl });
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
        download: same?.download ?? null,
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

function summarize(tab: TabForms): Notice {
  const counts: Record<FillStatus, number> = {
    verified: 0,
    unresolved: 0,
    mismatch: 0,
    missing: 0,
  };
  for (const form of tab.forms) {
    for (const entry of form.report.fields) {
      counts[entry.status] += 1;
    }
  }
  const total = counts.verified + counts.unresolved + counts.mismatch;
  if (total === 0) {
    return { tone: "info", text: "No application form on this page to fill." };
  }
  const left = counts.unresolved + counts.mismatch;
  const parts = [`Filled ${counts.verified} of ${total} fields.`];
  if (left > 0) {
    parts.push(`${left} need${left === 1 ? "s" : ""} you, outlined in amber.`);
  }
  if (counts.missing > 0) {
    parts.push(
      `${counts.missing} answered field${counts.missing === 1 ? " isn't" : "s aren't"} on this page.`,
    );
  }
  return { tone: left > 0 ? "info" : "success", text: parts.join(" ") };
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
    patch(applicationId, { tab, busy: null, notice: summarize(tab) });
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

async function draftMissing(): Promise<void> {
  const current = prepared();
  if (!current) {
    return;
  }
  const applicationId = current.application.id;
  const gaps = draftableGaps(onScreen(current), current.application.fields);
  patch(applicationId, { busy: { action: "draft", label: null, done: 0 }, notice: null });
  try {
    await draftFields(connection(), applicationId, gaps);
    // The drafted answers are stored fields now; fill with them.
    const result = await matchTab(connection(), await askWorker({ kind: "tab.urls", tabId }));
    if (result.match === "prepared" && result.application.id === applicationId) {
      patch(applicationId, { application: result.application, busy: null });
    }
  } catch (error) {
    patch(applicationId, { busy: null, notice: { tone: "error", text: errorText(error) } });
    return;
  }
  await autofill(true);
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
    download: null,
  });
  try {
    const file = await resumeFile(current);
    const result = await askWorker({ kind: "tab.attach", tabId, job: jobOf(current), file });
    switch (result.kind) {
      case "verified":
        patch(applicationId, {
          busy: null,
          notice: {
            tone: "success",
            text:
              result.via === "debugger"
                ? `Attached ${file.name} through Chrome's debugger, since the page ignored the first try.`
                : `Attached ${file.name}.`,
          },
        });
        break;
      case "download": {
        const blob = new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], {
          type: file.type,
        });
        patch(applicationId, {
          busy: null,
          notice: {
            tone: "error",
            text: `The page didn't take the resume (${result.reason}). Download it and attach it yourself.`,
          },
          download: { url: URL.createObjectURL(blob), name: file.name },
        });
        break;
      }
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
  return h("section", { class: "card" }, h("h2", { class: "card__title" }, title), ...children);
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
  const copy: Record<PrepareJobStatus | "none", string> = {
    none: "Nightswatch knows this posting but hasn't prepared it. Open it in Nightswatch and press Prepare. This panel fills the form once it's ready.",
    queued:
      "Nightswatch has this application queued to prepare. This panel updates when it's ready.",
    running:
      "Nightswatch is preparing this application: tailoring the resume and drafting answers. This panel updates when it's ready.",
    failed: "Prepare failed for this application. Open it in Nightswatch and press Prepare again.",
    succeeded:
      "Nightswatch prepared this application, but it isn't waiting on you. Open it in Nightswatch to see where it stands.",
  };
  return h(
    "div",
    {},
    postingHeading(current.posting),
    section(
      "Not prepared yet",
      paragraph(copy[current.prepareStatus ?? "none"]),
      h(
        "div",
        { class: "actions" },
        button("Open in Nightswatch", () => openInApp(path), { primary: true }),
      ),
    ),
  );
}

function renderUnknown(tabUrl: string): HTMLElement {
  return section(
    "Nightswatch doesn't know this page",
    paragraph(
      "If this is a job posting, paste its URL into Paste job URL in Nightswatch, then press Prepare. This panel fills the application once it's prepared.",
    ),
    h(
      "div",
      { class: "actions" },
      button("Copy page URL", () => void navigator.clipboard.writeText(tabUrl)),
      button("Open Nightswatch", () => openInApp("/"), { primary: true }),
    ),
  );
}

function renderChecklist(current: PreparedView): HTMLElement | null {
  const items = checklist(onScreen(current));
  if (items.length === 0) {
    return null;
  }
  const review = new Set(
    current.application.fields
      .filter((entry) => entry.answer.status === "needs_review")
      .map((entry) => entry.field.key),
  );
  const filled = items.filter((item) => item.state === "filled").length;
  return h(
    "section",
    { class: "card", "aria-label": "Required fields" },
    h(
      "h2",
      { class: "card__title" },
      "Required fields",
      h("span", { class: "card__count" }, `${filled} of ${items.length} filled`),
    ),
    h(
      "ul",
      { class: "checklist" },
      ...items.map((item) =>
        h(
          "li",
          { class: `checklist__item checklist__item--${item.state}` },
          h("span", { class: "dot", "aria-hidden": "true" }),
          h("span", { class: "checklist__label" }, item.label),
          review.has(item.key) && h("span", { class: "tag" }, "Review"),
          h("span", { class: "checklist__status" }, STATE_COPY[item.state]),
        ),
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
    return paragraph(
      "No application form on this page yet. Open the application, signing in if the site asks, and this panel finds the form.",
      "callout",
    );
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
  const inApp = unansweredInApp(application.fields);
  const appPath = `/apps/${encodeURIComponent(application.id)}`;

  const status = readOnly
    ? `Submitted${application.submittedAt ? ` ${new Date(application.submittedAt).toLocaleString()}` : ""}`
    : application.needsInputReason
      ? REASON_COPY[application.needsInputReason]
      : "Prepared";

  const actions = readOnly
    ? null
    : h(
        "div",
        { class: "actions actions--stack" },
        button("Autofill", () => void autofill(false), {
          primary: true,
          disabled: busy || !hasForm,
        }),
        button(
          gaps.length > 0 ? `Draft missing answers (${gaps.length})` : "Draft missing answers",
          () => void draftMissing(),
          {
            disabled: busy || !hasForm || gaps.length === 0,
            title:
              gaps.length === 0
                ? "Every field on the page has an answer or was left for you"
                : "Drafts answers for the questions Prepare never saw, then fills them",
          },
        ),
        button("Attach resume", () => void attachResume(), {
          disabled: busy || !hasForm || !application.resumePath,
        }),
        current.confirmingSubmit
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
            }),
      );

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
        {
          href: "#",
          class: "link",
          onclick: (event: Event) => {
            event.preventDefault();
            openInApp(appPath);
          },
        },
        "Open in Nightswatch",
      ),
    ),
    readOnly ? null : formStatus(current),
    busyLine(current),
    current.notice &&
      h(
        "p",
        { class: `notice notice--${current.notice.tone}`, role: "status" },
        current.notice.text,
      ),
    current.download &&
      h(
        "a",
        { class: "button", href: current.download.url, download: current.download.name },
        `Download ${current.download.name}`,
      ),
    actions,
    !readOnly &&
      inApp.length > 0 &&
      section(
        "Answer in Nightswatch",
        paragraph(
          "Nightswatch never guesses these. Answer them in the app, then press Autofill again.",
          "text text--muted",
        ),
        h("ul", { class: "plain-list" }, ...inApp.map((field) => h("li", {}, field.label))),
        h(
          "div",
          { class: "actions" },
          button("Open answers", () => openInApp(`${appPath}/answers`)),
        ),
      ),
    renderChecklist(current),
    !readOnly &&
      paragraph(
        "Autofill never submits. Review the form, press the employer's Submit button yourself, then press Mark as Submitted.",
        "text text--muted footnote",
      ),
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

onConnectionChanged(() => void refreshConnection());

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
