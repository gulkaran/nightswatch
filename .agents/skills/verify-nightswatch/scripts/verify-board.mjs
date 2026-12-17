#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { parsePostingRef } from "../../../../apps/server/dist/ats/url-parser.js";
import { openDatabase } from "../../../../apps/server/dist/db/client.js";
import { seedScenario } from "../../../../apps/server/dist/db/fixtures/scenarios.js";
import { insertPostingWithDescription } from "../../../../apps/server/dist/db/posting-storage.js";
import {
  applications,
  boards,
  candidateProfiles,
  runtimeState,
  tailoredResumes,
} from "../../../../apps/server/dist/db/schema.js";
import { buildTestPdf } from "../../../../apps/server/dist/resume/test-pdf.js";
import { chromium } from "../../../../apps/server/node_modules/playwright-core/index.mjs";
import { guard } from "./board-guard.mjs";
import { serveUploadSink } from "./upload-sink.mjs";

const scripts = import.meta.dirname;
const extension = path.resolve("apps/extension/dist");
const driver = fs.readFileSync("packages/form-driver/dist/form-driver.iife.js", "utf8");
const id = "app-board-verification";
const { values: flags } = parseArgs({
  options: Object.fromEntries(
    [
      "source",
      "url",
      "out-dir",
      "title",
      "company",
      "external-id",
      "board-token",
      "timeout-ms",
    ].map((name) => [name, { type: "string" }]),
  ),
});
const { source, url } = flags;
assert(
  source && url && flags["out-dir"],
  "Required: --source <source> --url <posting> --out-dir <directory>",
);
const ref = parsePostingRef(url);
const target = new URL(url);
assert(
  ref?.source === source && target.protocol === "https:" && !target.username && !target.password,
  "Expected a supported HTTPS posting for --source",
);
const timeout = Number(flags["timeout-ms"] ?? 45000);
assert(Number.isSafeInteger(timeout) && timeout > 0, "Invalid --timeout-ms");
const out = path.resolve(flags["out-dir"]);
fs.mkdirSync(out, { recursive: true });
const save = (name, data) =>
  fs.writeFileSync(path.join(out, name), `${JSON.stringify(data, null, 2)}\n`);

function chrome() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const expected = chromium.executablePath();
  if (fs.existsSync(expected)) return expected;
  // Playwright may have been upgraded since the last Chrome for Testing install.
  const [cache, suffix] = expected.split(/chromium-\d+/);
  const cached = fs
    .readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((name) => path.join(cache, name, suffix))
    .find((file) => fs.existsSync(file));
  assert(cached, "Set CHROMIUM to a Chrome for Testing executable");
  return cached;
}

// Build the disposable snapshot before starting the scheduler, so even first sync stays off.
function seed(dir) {
  const file = path.join(dir, "seed.sqlite");
  const handle = openDatabase(file, { seedStarterBoards: false });
  try {
    const { db, sqlite } = handle;
    seedScenario(db, sqlite, "onboarded", { catalog: "curated" });
    const profile = db.select().from(candidateProfiles).get();
    db.update(candidateProfiles)
      .set({
        detailsJson: JSON.stringify({
          ...JSON.parse(profile.detailsJson),
          phone: "+14155550199",
          linkedin: "https://linkedin.com/in/alexrivera",
        }),
      })
      .run();
    db.update(runtimeState).set({ daemonState: "paused", firstSyncCompleted: true }).run();
    const boardToken = flags["board-token"] ?? ref.boardToken ?? source;
    const company = flags.company ?? boardToken;
    const title = flags.title ?? "Software Engineer";
    const now = new Date().toISOString();
    db.insert(boards)
      .values({
        id: "verification",
        source,
        boardToken,
        company,
        status: "paused",
        discoverySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
    const boardId = sqlite
      .prepare("SELECT id FROM boards WHERE source=? AND board_token=?")
      .get(source, boardToken).id;
    insertPostingWithDescription(
      db,
      {
        id: "posting",
        boardId,
        source,
        url,
        externalId: flags["external-id"] ?? ref.externalId,
        title,
        company,
        location: "San Francisco, CA",
        remotePolicy: "Hybrid",
        filterVerdict: "passed",
        keywordSpansJson: "[]",
        discoveredAt: now,
      },
      `${title} at ${company}`,
    );
    db.insert(applications)
      .values({
        id,
        jobPostingId: "posting",
        status: "needs_input",
        needsInputReason: "extension_required",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const pdfPath = path.join(dir, "resume.pdf");
    fs.writeFileSync(
      pdfPath,
      buildTestPdf([[{ x: 72, y: 720, text: "Alex Rivera - synthetic verification resume" }]]),
    );
    db.insert(tailoredResumes)
      .values({
        id: "resume",
        applicationId: id,
        latexSource: "Alex Rivera",
        pdfPath,
        diffHunksJson: "[]",
        updatedAt: now,
      })
      .run();
  } finally {
    handle.close();
  }
  return file;
}

async function api(baseUrl, route, method = "GET") {
  const response = await fetch(`${baseUrl}/api/${route}`, { method });
  assert(response.ok, `${route} returned ${response.status}`);
  return response.json();
}

async function pair(context, baseUrl) {
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 15000 }));
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const { code } = await api(baseUrl, "connections/extensions/pairing-code", "POST");
  const options = await context.newPage();
  await options.goto(`${origin}/options.html`);
  await options.getByLabel("Nightswatch address").fill(baseUrl);
  await options.getByLabel("Pairing code").fill(code);
  await options.getByRole("button", { name: "Pair", exact: true }).click();
  await options.getByText(/^Connected to /).waitFor({ timeout: 15000 });
  await options.close();
  return origin;
}

const webFrames = (page) => page.frames().filter((frame) => /^https?:/.test(frame.url()));
const panelOf = (page, origin) =>
  page.frames().find((frame) => frame.url().startsWith(`${origin}/sidepanel.html`));

// Use the same DOM-only extractor for widget anchors, including open shadow roots.
// This probe never fills. Only the unpacked extension is allowed to change answers.
async function inspect(frame) {
  if (!(await frame.evaluate(() => !!window.NightswatchFormDriver))) await frame.evaluate(driver);
  return frame.evaluate((source) => {
    const { extract, widgetAnchor, layoutForSource, detectBlocker } = window.NightswatchFormDriver;
    const blocker = detectBlocker(document)?.kind;
    const fields = extract(document, layoutForSource(source))?.fields ?? [];
    function snippet(node) {
      if (!node) return "<body></body>";
      // Rebuild inert markup with structural attributes only. Drop URLs, values, text,
      // hidden fields, inline handlers, data attributes and arbitrary child content.
      const clean = (el) => {
        const copy = document.createElement(el.localName.includes("-") ? "div" : el.localName);
        for (const key of [
          "role",
          "type",
          "id",
          "name",
          "class",
          "for",
          "placeholder",
          "aria-label",
          "aria-labelledby",
          "required",
          "aria-required",
          "autocomplete",
          "accept",
        ]) {
          const attr = el.getAttribute(key);
          if (attr !== null && !/@|https?:|[\w-]{40,}/i.test(attr))
            copy.setAttribute(key, attr.slice(0, 80));
        }
        return copy;
      };
      const control = clean(node);
      const container = node.parentElement ? clean(node.parentElement) : control;
      if (container !== control) container.append(control);
      return container.outerHTML.replace(/\s+/g, " ").slice(0, 600);
    }
    const wall = [...document.querySelectorAll("h1,h2,[role=heading],dialog,[role=dialog]")].some(
      (el) =>
        el.checkVisibility() &&
        /^(?:sign in|log in|create (?:an? |your )?account|sign up|enter your email)\b/i.test(
          el.innerText.trim(),
        ),
    );
    const fallback =
      document.querySelector("input:not([type=hidden]),textarea,select,[role=combobox],form") ??
      document.querySelector("main,[role=main],h1,#root,#__next") ??
      document.body ??
      document.documentElement;
    return {
      auth:
        blocker === "login_wall" ||
        wall ||
        /\b(?:sign in|log in) to (?:apply|continue)/i.test(document.body?.innerText ?? ""),
      captcha: blocker === "captcha",
      fallback: snippet(fallback),
      fields: fields.map(({ field, widget }) => ({
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: field.required,
        html: snippet(widgetAnchor(widget)),
      })),
    };
  }, source);
}

async function survey(page) {
  const frames = await Promise.all(
    webFrames(page).map(async (frame) => {
      try {
        return await inspect(frame);
      } catch (error) {
        if (!frame.isDetached() && !error.message.includes("context was destroyed")) throw error;
        return null;
      }
    }),
  );
  const active = frames.filter(Boolean);
  const fields = active.flatMap((frame) => frame.fields);
  return {
    fields,
    auth:
      /\/(?:login|sign-?in)(?:\/|$)/i.test(new URL(page.url()).pathname) ||
      (!fields.length && active.some((frame) => frame.auth)),
    captcha: active.some((frame) => frame.captcha),
    fallback: active[0]?.fallback ?? "<body></body>",
  };
}

async function enter(initialPage, deadline) {
  let page = initialPage;
  // Open one application, then at most one manual-entry or guidance dialog.
  let clicked = false;
  const until = Math.min(deadline, Date.now() + 15000);
  while (Date.now() < until) {
    const state = await survey(page);
    if (state.auth || state.captcha || state.fields.length || page.isClosed()) break;
    const cookies = page
      .locator('[data-ui="cookie-consent"], [role="dialog"]')
      .filter({ hasText: /cookies?/i, visible: true });
    const dismiss = cookies
      .getByRole("button", { name: /^(?:decline all|reject all|close|accept all)(?: cookies)?$/i })
      .filter({ visible: true })
      .first();
    if (await dismiss.isVisible()) {
      await dismiss.click({ timeout: 2000 });
      continue;
    }
    const name = clicked
      ? /^Apply manually$/i
      : /^(?:Apply(?: now| for this (?:job(?: online)?|position|role)| to this job)?|I['’]m interested|Submit Resume)$/i;
    for (const frame of webFrames(page)) {
      const action =
        clicked && source === "oracle"
          ? frame
              .locator('dialog,[role="dialog"],[role="alertdialog"]')
              .filter({ hasText: /before you apply/i })
              .getByRole("button", { name: /^OK$/i })
              .first()
          : frame
              .getByRole("link", { name })
              .or(frame.getByRole("button", { name }))
              .or(frame.getByRole("tab", { name }))
              .or(frame.locator('a, [role="button"], button').filter({ hasText: name }))
              .filter({ visible: true })
              .first();
      if (!(await action.isVisible())) continue;
      const href = await action.evaluate((el) => el.closest("a")?.href ?? null);
      if (href) {
        const dest = new URL(href);
        if (
          dest.protocol !== "https:" ||
          (dest.origin !== target.origin && parsePostingRef(href)?.source !== source)
        )
          continue;
      } else if (
        new URL(frame.url()).origin !== target.origin &&
        parsePostingRef(frame.url())?.source !== source
      )
        continue;
      const popup = page.waitForEvent("popup", { timeout: 1500 }).catch(() => null);
      await action.click({
        noWaitAfter: true,
        timeout: Math.max(1, Math.min(3000, deadline - Date.now())),
      });
      page = (await popup) ?? page;
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      if (clicked || !["workday", "oracle"].includes(source)) return page;
      clicked = true;
      break;
    }
    await delay(450);
  }
  return page;
}

// Count the real badge buttons inside the extension's closed shadow root.
async function badgeCount(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = await session.send("DOM.getDocument", { depth: 2, pierce: true });
    const html = root.children.find((node) => node.nodeName === "HTML");
    const host = html?.children.find((node) => node.localName === "nightswatch-field-overlays");
    const nodeId = host?.shadowRoots?.[0]?.nodeId;
    if (!nodeId) return 0;
    return (await session.send("DOM.querySelectorAll", { nodeId, selector: "button.badge" }))
      .nodeIds.length;
  } finally {
    await session.detach();
  }
}

// Re-read answers after a parser re-enables the controls. Files need the extension's upload identity.
async function finalAnswers(page, reports) {
  const entries = new Map();
  for (const report of reports) {
    for (const { field, expected } of report.fields) {
      if (expected && expected.kind !== "file")
        entries.set(field.key, { field, answer: { status: "ready", value: expected } });
    }
  }
  if (!entries.size) return [];
  const results = await Promise.all(
    webFrames(page).map((frame) =>
      frame.evaluate(
        ({ source, fields }) => {
          const driver = window.NightswatchFormDriver;
          if (!driver) return [];
          return (
            driver
              .check({ doc: document, layout: driver.layoutForSource(source), fields })
              ?.fields.filter(({ status, expected }) => expected && status !== "missing") ?? []
          );
        },
        { source, fields: [...entries.values()] },
      ),
    ),
  );
  return results.flat();
}

function scoreFields(reports, state, uploadRequestObserved, final) {
  const latest = new Map();
  for (const report of reports) {
    for (const { field, status, expected, observed, detail } of report.fields) {
      if (status === "missing" && latest.has(field.key)) continue;
      const { key, label, kind, required } = field;
      latest.set(key, { key, label, kind, required, status, expected, observed, detail });
    }
  }
  for (const [key, readings] of Map.groupBy(final, ({ field }) => field.key)) {
    const entry = latest.get(key);
    if (!entry || readings.length !== 1) continue;
    const { status, observed, expected } = readings[0];
    if (status === "verified" || entry.status === "verified")
      Object.assign(entry, { status, observed, expected, detail: null });
  }
  // If the extension never reported an extracted control, keep that failure visible.
  for (const { key, label, kind, required } of state.fields) {
    if (
      !latest.has(key) &&
      ![...latest.values()].some((field) => field.label === label && field.kind === kind)
    )
      latest.set(key, {
        key,
        label,
        kind,
        required,
        status: "unresolved",
        expected: null,
        observed: null,
        detail: "No extension report for this control",
      });
  }
  const extractedFields = [...latest.values()];
  const resume = extractedFields.find(
    (f) =>
      f.kind === "file" &&
      (f.expected?.asset === "tailored_resume" || /r[eé]sum[eé]|\bcv\b/i.test(f.label)),
  );
  const location = extractedFields.find(
    (f) =>
      /\b(?:location|city|where (?:are you|do you live))\b/i.test(f.label) &&
      !/relocat|preferred|willing/i.test(f.label),
  );
  const observed = (field) => ({
    status: field?.status ?? null,
    observed: field?.observed ?? null,
  });
  const assessment = (field) => ({
    present: !!field,
    ...observed(field),
    detail: field?.detail ?? null,
  });
  const formDetected =
    extractedFields.some((field) => field.status !== "missing") || state.fields.length > 0;
  const domSnippetsForFailures = extractedFields
    .filter((field) => field.status !== "verified")
    .map(({ key, label }) => ({
      key,
      html:
        (
          state.fields.find((field) => field.key === key) ??
          state.fields.find((field) => field.label === label)
        )?.html ?? state.fallback,
    }));
  if (!formDetected && !state.auth)
    domSnippetsForFailures.push({ key: null, html: state.fallback });
  return {
    formDetected,
    extractedFields,
    unlabeledFieldCount: extractedFields.filter((field) => /^generic:field_/.test(field.key))
      .length,
    resumeUpload: { ...assessment(resume), uploadRequestObserved },
    locationField: {
      ...assessment(location),
      label: location?.label ?? null,
      expected: location?.expected ?? null,
    },
    consentFields: extractedFields
      .filter((field) =>
        /consent|privacy|acknowledge|agreement|i agree|terms (?:of|and)|certify/i.test(field.label),
      )
      .map((field) => ({ label: field.label, ...observed(field) })),
    domSnippetsForFailures,
  };
}

async function verify(context, baseUrl, audit, sink) {
  await guard(context, baseUrl, audit.requests, sink);
  const origin = await pair(context, baseUrl);
  audit.paired = true;
  const errors = new Set();
  const record = (text, location) => {
    if (
      (location.includes(origin) || /form-driver|NightswatchFormDriver/i.test(location + text)) &&
      !/network|failed to fetch|failed to load resource|net::|blockedbyclient/i.test(text)
    )
      errors.add(text.slice(0, 500));
  };
  context.on("console", (msg) => {
    if (msg.type() === "error") record(msg.text(), msg.location().url);
    if (msg.text() === "Nightswatch verifier cancelled submit") audit.cancelled++;
  });
  context.on("weberror", (event) => record(event.error().message, event.error().stack ?? ""));
  const matches = [];
  context.on("response", (res) => {
    if (res.url() === `${baseUrl}/api/extension/match`)
      matches.push(
        res
          .json()
          .then((data) => data.match)
          .catch(() => "unknown"),
      );
    if (res.url().startsWith(`${baseUrl}/api/extension/applications/`))
      audit.engine.push({ route: res.url().split("/").pop(), status: res.status() });
  });
  let page = await context.newPage();
  let before = [];
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: remaining() });
    page = await enter(page, deadline);
    await delay(1800);
    let reloaded = false;
    const readyStart = Date.now();
    const readyUntil = Math.min(deadline, readyStart + 15000);
    while (!page.isClosed() && Date.now() < readyUntil) {
      const panel = panelOf(page, origin);
      const state = await survey(page);
      if (state.auth || (state.captcha && !state.fields.length)) break;
      const unavailable =
        !state.fields.length &&
        (await page
          .getByText(/this page isn['’]t available/i)
          .first()
          .isVisible());
      const missedLauncher = state.fields.length && !panel && Date.now() - readyStart > 5000;
      const current = parsePostingRef(page.url());
      if (
        !reloaded &&
        !state.captcha &&
        (unavailable || missedLauncher) &&
        current?.source === source &&
        current.externalId === ref.externalId
      ) {
        audit.reload = unavailable ? "unavailable" : "missing launcher";
        reloaded = true;
        await page.reload({ waitUntil: "domcontentloaded", timeout: remaining() });
        continue;
      }
      const button = panel?.locator('button[data-action="autofill"]:enabled');
      if (state.fields.length && (await button?.isVisible())) {
        before = state.fields;
        for (const frame of webFrames(page))
          await frame.evaluate(() => {
            if (!window.NightswatchFormDriver) return;
            window.__boardFilling = true;
            window.__boardMutations = 0;
            const observer = new MutationObserver((records) => {
              window.__boardMutations += records.length;
            });
            for (const form of window.NightswatchFormDriver.queryAllDeep(document, "form"))
              observer.observe(form, { childList: true, subtree: true });
          });
        await button.press("Enter", { timeout: remaining() });
        audit.autofill = true;
        await delay(350);
        await button.waitFor({ state: "visible", timeout: remaining() });
        await delay(650);
        break;
      }
      await delay(400);
    }
  } catch (error) {
    audit.driveError = error.message;
  }
  if (page.isClosed()) throw new Error("Posting closed during verification");
  const state = await survey(page);
  const panel = panelOf(page, origin);
  state.fields.push(...before);
  const worker = context.serviceWorkers().find((item) => item.url().startsWith(origin));
  const reports =
    (await (worker ?? panel)?.evaluate(
      async (key) => (await chrome.storage.session.get(key))[key] ?? [],
      `reports:${id}`,
    )) ?? [];
  const detail = await api(baseUrl, `applications/${id}`);
  audit.applicationStatus = detail.application.status;
  const mutations = await Promise.all(
    webFrames(page).map((frame) => frame.evaluate(() => window.__boardMutations ?? 0)),
  );
  const card = {
    source,
    url,
    finalUrl: page.url(),
    launcherOpened: !!panel,
    matchResult: (await matches.at(-1)) ?? "unknown",
    authGated: state.auth,
    captchaPresent: state.captcha,
    ...scoreFields(
      reports,
      state,
      audit.requests.some((item) => item.decision === "sink" && item.method !== "OPTIONS"),
      await finalAnswers(page, reports),
    ),
    aiFields: {
      count: detail.fields.filter((entry) => entry.answer.origin === "ai").length,
      overlayButtonCount: await badgeCount(page),
      hostMutations: mutations.reduce((sum, n) => sum + n, 0),
    },
    consoleErrors: [...errors],
  };
  if (panel)
    fs.writeFileSync(path.join(out, "panel.yml"), await panel.locator("body").ariaSnapshot());
  await page.screenshot({ path: path.join(out, "page.png"), timeout: 10000 });
  save("scorecard.json", card);
  console.log(JSON.stringify(card, null, 2));
  if (audit.driveError) throw new Error(audit.driveError);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-board-"));
const run = path.join(scratch, "run");
const probe = path.join(scratch, "probe");
const env = {
  HOME: scratch,
  PATH: [probe, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
};
const control = (command, ...args) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [path.join(scripts, "control-nightswatch.mjs"), command, "--run-dir", run, ...args],
      { env, encoding: "utf8" },
    ),
  );
const audit = {
  scenario: "onboarded",
  feature: "xt-board",
  paired: false,
  autofill: false,
  requests: [],
  cancelled: 0,
  engine: [],
};
let context;
let sink;
// Keep ownership of teardown on interrupts too. Playwright otherwise exits the process
// before the detached verification server can be stopped.
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    interrupted = true;
    process.exitCode = 1;
    void context?.close().catch(() => {});
  });
}
try {
  const executablePath = chrome();
  execFileSync(path.join(scripts, "provider-probe.sh"), [probe]);
  fs.copyFileSync(path.join(scripts, "board-provider.mjs"), path.join(probe, "codex"));
  const { baseUrl } = control("launch", "--from-db", seed(scratch), "--evidence-dir", out);
  save("doctor.json", control("doctor"));
  const { providers } = await api(baseUrl, "providers");
  for (const name of ["codex", "claude", "agy"])
    assert.equal(providers.find((p) => p.provider === name)?.resolvedPath, path.join(probe, name));
  const profile = path.join(scratch, "profile");
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
  fs.writeFileSync(
    path.join(profile, "Default", "Preferences"),
    JSON.stringify({
      download: { default_directory: path.join(scratch, "downloads"), prompt_for_download: false },
    }),
  );
  if (source === "greenhouse") sink = await serveUploadSink(scratch);
  context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    serviceWorkers: "block",
    viewport: { width: 1440, height: 1050 },
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      "--disable-quic",
      ...(sink
        ? [
            "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights",
            `--ignore-certificate-errors-spki-list=${sink.fingerprint}`,
          ]
        : []),
    ],
  });
  assert(!interrupted, "Verification interrupted");
  const cdp = await context.newCDPSession(context.pages()[0]);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
  await cdp.detach();
  await verify(context, baseUrl, audit, sink);
} catch (error) {
  if (!interrupted && fs.existsSync(path.join(run, "state.json")))
    save("doctor-after-error.json", control("doctor"));
  throw error;
} finally {
  try {
    await context?.close();
  } finally {
    if (sink) {
      sink.server.close();
      audit.sinkReceived = sink.received;
    }
    if (fs.existsSync(path.join(run, "state.json"))) audit.teardown = control("stop");
    fs.rmSync(scratch, { recursive: true, force: true });
    save("audit.json", audit);
  }
}
