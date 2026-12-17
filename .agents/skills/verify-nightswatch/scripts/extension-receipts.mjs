#!/usr/bin/env node
// Only the proxy and the isolated engine receive traffic. The posting and receipt
// documents are local fixtures at the URLs the unpacked extension needs to match.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "../../../../apps/server/node_modules/playwright-core/index.mjs";
import { openSse } from "./extension-live.mjs";

const [runDir, out, executablePath] = process.argv.slice(2);
const { baseUrl, dataDir, scenario } = JSON.parse(fs.readFileSync(path.join(runDir, "state.json")));
assert.equal(scenario, "manual-review");
assert.match(baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
fs.mkdirSync(out, { recursive: true });
const save = (name, data) => fs.writeFileSync(path.join(out, name), JSON.stringify(data, null, 2));
const button = (frame, name) => frame.getByRole("button", { name, exact: true });
const summary = {
  scenario,
  feature: "xt-reconnect, xt-receipt",
  baseUrl,
  outages: [],
  receipts: [],
};
const cases = [
  {
    id: "app-notion-staff-pe",
    title: "Staff Product Engineer",
    kind: "survey",
    posting: "https://jobs.ashbyhq.com/notion/8821/application",
    receipt: "https://jobs.ashbyhq.com/receipt",
  },
  {
    id: "app-acme-senior-swe",
    title: "Senior Software Engineer, Fleet Platform",
    kind: "manual",
    posting:
      "https://acme.wd5.myworkdayjobs.com/External_Careers/job/San-Francisco-CA/Senior-Software-Engineer_JR2041",
  },
  {
    id: "app-ramp-senior-fe",
    title: "Senior Frontend Engineer",
    kind: "redirect",
    posting: "https://boards.greenhouse.io/ramp/jobs/6210",
    receipt: "https://boards.greenhouse.io/thank-you?utm_source=fixture#done",
  },
];

function board({ title, kind, receipt }, sent) {
  const survey = kind === "survey";
  const confirmation = `<h1>Application received</h1><p>Thank you for applying for the ${title} position.</p>
    ${survey ? '<label>How was your application experience?<input placeholder="Optional feedback"></label>' : ""}`;
  const form = `<h1>${title}</h1><form id="application-form" class="ashby-application-form-container">
    <label data-field-path="name">Full name<input name="name" value="Alex Rivera" required></label>
    <label data-field-path="email">Email<input name="email" type="email" value="alex@example.com" required></label>
    <button type="submit">Submit application</button></form>
    <script>document.querySelector('form').onsubmit = event => {
      event.preventDefault();
      ${survey ? `history.pushState({}, "", "${receipt}"); document.querySelector("main").innerHTML = ${JSON.stringify(confirmation)};` : `location.assign("${receipt}");`}
    }</script>`;
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
    <style>
      body { font: 16px/1.5 system-ui; color:#20252d; margin:0; background:#f6f7f9 }
      main { background:white; border:1px solid #dce0e6; border-radius:15px; margin:32px auto; max-width:580px; padding:40px }
      header { color:#556474; font-weight:500; border-bottom:1px solid #e5e7eb; padding-bottom:20px; margin-bottom:32px }
      h1 { font-size:30px; letter-spacing:-.03em; margin:0 0 8px }
      p { margin:0; color:#495563 }
      label { display:block; font-weight:500; margin-top:24px }
      input,button { padding:12px 16px; font:inherit; border-radius:8px; border:1px solid #d1d5db }
      input { width:100%; box-sizing:border-box; display:block; margin-top:6px }
      button { background:#20252d; color:white; margin-top:28px }
    </style><main><header>Careers &nbsp; / &nbsp; Application</header>${sent || kind === "manual" ? confirmation : form}</main>`;
}

const documents = new Map();
for (const job of cases) {
  documents.set(job.posting, board(job, false));
  if (job.receipt) documents.set(job.receipt.split("#")[0], board(job, true));
}

// Preserve Host as a loopback web dev server would. Never log the pairing token.
const proxy = http.createServer((req, res) => {
  const upstream = http.request(
    baseUrl + req.url,
    { method: req.method, headers: req.headers },
    (reply) => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () => res.destroy());
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
summary.proxyUrl = proxyUrl;
const dist = path.resolve("apps/extension/dist");
let outage;
let context;
let sse;

async function pair() {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const app = await context.newPage();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: proxyUrl });
  await app.goto(proxyUrl);
  for (const label of ["Settings", "Connections", "Pair extension"])
    await button(app, label).click();
  const address = app.getByRole("status", { name: "Nightswatch address" });
  assert.equal(await address.innerText(), baseUrl);
  const code = await app.getByRole("status", { name: "Pairing code" }).innerText();
  assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await button(app, "Copy Nightswatch address").click();
  assert.equal(await app.evaluate(() => navigator.clipboard.readText()), baseUrl);
  await address.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await app.mouse.move(0, 0);
  const dialog = app.getByRole("dialog", { name: "Settings" });
  fs.writeFileSync(path.join(out, "settings.yml"), await dialog.ariaSnapshot());
  const section = dialog
    .locator("section")
    .filter({ has: app.getByRole("heading", { name: "Browser extension", exact: true }) });
  const { x, y, width, height } = await section.boundingBox();
  await app.screenshot({
    path: path.join(out, "settings.png"),
    clip: { x: x - 20, y: y - 18, width: width + 40, height: height + 36 },
    animations: "disabled",
  });

  const options = await context.newPage();
  await options.goto(new URL("options.html", worker.url()).href);
  await options.getByLabel("Nightswatch address").fill(proxyUrl);
  await options.getByLabel("Pairing code").fill(code);
  await options.getByLabel("This browser's name").fill("Chrome verification");
  const [paired, status] = await Promise.all([
    options.waitForResponse(`${proxyUrl}/api/extension/pair`),
    options.waitForResponse(`${baseUrl}/api/extension/status`),
    button(options, "Pair").click(),
  ]);
  assert.equal(paired.status(), 201);
  assert.equal((await paired.json()).engineUrl, baseUrl);
  assert.equal(status.status(), 200);
  await options.getByText(`Connected to ${baseUrl} as Chrome verification.`).waitFor();
  summary.storedEngine = await options.evaluate(
    async () => (await chrome.storage.local.get("connection")).connection.engineUrl,
  );
  assert.equal(summary.storedEngine, baseUrl);
  await button(app, "Revoke Chrome verification").waitFor();
  await options.close();
  await app.close();
  console.log("Paired through proxy and verified direct engine storage");
}

async function panelFor(page, title) {
  const isPanel = (f) =>
    f.url().startsWith("chrome-extension://") && f.url().includes("/sidepanel.html");
  const panel = page.frames().find(isPanel) ?? (await page.waitForEvent("framenavigated", isPanel));
  await panel.getByRole("heading", { name: title, exact: true }).waitFor();
  return panel;
}

async function capture(page, panel, name) {
  fs.writeFileSync(path.join(out, `${name}.yml`), await panel.locator("body").ariaSnapshot());
  const card = await page.getByRole("main").boundingBox();
  const frame = await page.locator("nightswatch-panel").boundingBox();
  const { width, height } = page.viewportSize();
  const bottom = Math.max(card.y + card.height, frame.y + frame.height);
  await page.screenshot({
    path: path.join(out, `${name}.png`),
    clip: { x: 0, y: 0, width, height: Math.min(height, Math.ceil(bottom) + 32) },
  });
}

async function disconnect(page, panel) {
  const banner = panel.getByText("Reconnecting to Nightswatch…", { exact: true });
  const preview = button(panel, "Open tailored resume PDF in a new tab");
  await preview.waitFor();
  await panel.getByText("Reading the page…").waitFor({ state: "hidden" });
  const before = await panel.locator("main").innerText();
  const canvas = await preview.locator("canvas").elementHandle();
  for (const mode of ["503", "network"]) {
    outage = { mode, misses: 0 };
    await banner.waitFor({ state: "visible", timeout: 18000 });
    assert.equal(outage.misses, 2);
    assert.ok(await canvas.evaluate((el) => el.isConnected));
    assert.ok(await button(panel, "Autofill").isEnabled());
    assert.ok(await button(panel, "Mark as Submitted").isVisible());
    await capture(page, panel, mode);
    summary.outages.push(outage);
    outage = null;
    await banner.waitFor({ state: "hidden", timeout: 18000 });
    assert.equal(await panel.locator("main").innerText(), before);
    assert.ok(await canvas.evaluate((el) => el.isConnected));
    console.log(mode, "recovered with the original prepared view");
  }
}

async function submitted(page, job, phase, start) {
  const panel = await panelFor(page, job.title);
  const badge = panel.getByRole("status").filter({ hasText: /^Submitted$/ });
  await badge.waitFor();
  const elapsed = Date.now() - start;
  // The submission notification may redraw the badge. Inspect the live node after its stroke animates.
  await panel.waitForFunction(() => {
    const check = document.querySelector('[role="status"] svg path');
    return (
      check &&
      getComputedStyle(check).stroke === "rgb(21, 128, 61)" &&
      check.getAnimations().every((animation) => animation.playState === "finished")
    );
  });
  await badge.locator("svg path").waitFor();
  if (job.kind === "survey")
    assert.ok(await page.getByLabel("How was your application experience?").isEditable());
  await capture(page, panel, `${job.kind}-${phase}`);
  return elapsed;
}

async function exercise(job) {
  const { id, kind, posting, receipt = posting } = job;
  const page = await context.newPage();
  await page.goto(posting);
  const panel = await panelFor(page, job.title);
  await button(panel, "Mark as Submitted").waitFor();
  if (kind === "redirect") await disconnect(page, panel);
  if (kind === "manual") {
    await panel.getByText(/The employer shows its confirmation/).waitFor();
    await button(panel, "Mark as Submitted").click();
  }
  const start = Date.now();
  const [result] = await Promise.all([
    context.waitForEvent(
      "response",
      (r) => r.url() === `${baseUrl}/api/extension/applications/${id}/submitted`,
    ),
    (kind === "manual"
      ? button(panel, "Yes, mark as submitted")
      : button(page, "Submit application")
    ).click(),
    page.waitForURL(receipt),
  ]);
  const first = await submitted(page, job, "confirmed", start);
  const request = result.request().postDataJSON();
  const body = await result.json();
  save(`${kind}-submission.json`, { request, status: result.status(), body });
  assert.equal(result.status(), 200);
  assert.equal(request.confirmationUrl, receipt);
  if (kind === "manual") assert.deepEqual(request.reports, []);
  else assert.ok(request.reports.some((r) => r.fields.some((f) => f.observed)));
  const event = await sse.waitFor(
    (e) => e.type === "application.updated" && e.applicationId === id && e.status === "submitted",
    3000,
  );
  assert.ok(event);
  const detail = await (await fetch(`${baseUrl}/api/applications/${id}`)).json();
  save(`${kind}-application.json`, detail);
  assert.equal(detail.readOnly, true);
  assert.equal(detail.application.status, "submitted");
  const db = new DatabaseSync(path.join(dataDir, "nightswatch.sqlite"), { readOnly: true });
  const row = db.prepare("SELECT status, confirmation_url FROM applications WHERE id = ?").get(id);
  db.close();
  assert.equal(row.status, "submitted");
  assert.equal(row.confirmation_url, receipt.split("?")[0]);
  const reloadStart = Date.now();
  await page.reload();
  const reload = await submitted(page, job, "reload", reloadStart);
  await page.close();
  const fresh = await context.newPage();
  const tabStart = Date.now();
  await fresh.goto(receipt);
  const newTab = await submitted(fresh, job, "fresh", tabStart);
  await fresh.close();
  summary.receipts.push({
    id,
    kind,
    row,
    reports: request.reports.length,
    ms: { first, reload, newTab },
  });
  console.log(summary.receipts.at(-1));
}

try {
  context = await chromium.launchPersistentContext("", {
    executablePath,
    channel: "chromium",
    headless: true,
    colorScheme: "light",
    deviceScaleFactor: 2,
    viewport: { width: 1200, height: 800 },
    args: [
      "--force-device-scale-factor=2",
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
    ],
  });
  context.setDefaultTimeout(12000);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (outage && url.href === `${baseUrl}/api/extension/status`) {
      outage.misses++;
      return outage.mode === "503"
        ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
        : route.abort("connectionfailed");
    }
    if (url.origin === baseUrl || url.origin === proxyUrl || url.protocol === "chrome-extension:")
      return route.continue();
    const html = documents.get(url.href);
    if (html && route.request().method() === "GET")
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return route.abort("blockedbyclient");
  });
  await pair();
  sse = openSse(baseUrl);
  assert.ok(await sse.waitFor((e) => e.type === "connected", 3000));
  for (const job of cases) await exercise(job);
} catch (error) {
  for (const page of context?.pages() ?? []) {
    if (!page.url().startsWith("https:")) continue;
    await page.screenshot({ path: path.join(out, "failure.png") });
    console.error(page.url(), await page.locator("body").ariaSnapshot());
    for (const f of page.frames().slice(1))
      console.error(f.url(), await f.locator("body").ariaSnapshot());
  }
  throw error;
} finally {
  await sse?.stop();
  save("events.json", sse?.frames ?? []);
  save("summary.json", summary);
  proxy.close();
  proxy.closeAllConnections();
  await context?.close();
}
