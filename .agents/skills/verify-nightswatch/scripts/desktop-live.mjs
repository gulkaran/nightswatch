#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  _electron,
  chromium,
} from "../../../../apps/desktop/node_modules/playwright-core/index.mjs";

const [run, out] = process.argv.slice(2);
const read = (path) => readFileSync(path, "utf8");
const { baseUrl, scenario, authMode, dataDir } = JSON.parse(read(join(run, "state.json")));
assert.equal(scenario, "manual-review");
assert.equal(authMode, "token");
assert.match(baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
const token = read(join(dataDir, "instance.token")).trim();
const desktop = resolve("apps/desktop");
const executablePath = createRequire(join(desktop, "package.json"))("electron");
mkdirSync(out, { recursive: true });
const save = (name, data) => writeFileSync(join(out, name), JSON.stringify(data, null, 2));
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  writeFileSync(join(out, `${name}.txt`), await page.locator("body").ariaSnapshot());
  await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
  if (
    ["browser", "downloading", "ready", "collapsed", "github", "github-collapsed"].includes(name)
  ) {
    await page.getByRole("complementary").screenshot({
      path: join(out, `${name}-sidebar.png`),
      animations: "disabled",
    });
  }
}
async function signIn(page, electron) {
  await page.getByLabel("Instance access token").fill(token);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText(/Ramp/).first().waitFor();
  const cookies = !electron
    ? await page.context().cookies(baseUrl)
    : await electron.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.session.cookies.get({
          name: "nightswatch_session",
        }),
      );
  assert(cookies.some((c) => c.name === "nightswatch_session" && c.httpOnly));
}
const update = (page) =>
  page.getByRole("button", { name: /Downloading update|Restart to update|Download Nightswatch/ });
const pause = await fetch(`${baseUrl}/api/runtime`, {
  method: "PATCH",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ daemonState: "paused" }),
});
assert(pause.ok);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  await page.goto(baseUrl);
  await signIn(page);
  assert.equal(await page.evaluate(() => typeof window.nightswatchDesktop), "undefined");
  assert.equal(await update(page).count(), 0);
  await capture(page, "browser");
} finally {
  await browser.close();
}

const root = mkdtempSync(join(tmpdir(), "nw-desktop-"));
const profile = join(root, "profile");
const launch = (path) =>
  _electron.launch({ executablePath, args: [`--user-data-dir=${profile}`, path], timeout: 30000 });
let app;
async function open(page, button) {
  const next = app.waitForEvent("window", { timeout: 45000 });
  await page.getByRole("button", { name: button, exact: true }).click();
  const window = await next;
  window.setDefaultTimeout(15000);
  return window;
}
async function expectMain(check) {
  for (let i = 0; i < 100; i++) {
    if (await app.evaluate(check)) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${check}`);
}
try {
  app = await launch(desktop);
  const setup = await app.firstWindow();
  await setup.getByLabel("Server URL").fill(`${baseUrl}/invalid`);
  await setup.getByRole("button", { name: "Connect", exact: true }).click();
  await setup
    .getByRole("alert")
    .getByText(/without credentials/)
    .waitFor();
  await setup.reload();
  await setup.getByLabel("Server URL").fill(baseUrl);
  await capture(setup, "remote");
  await app.evaluate(({ Notification }) => {
    globalThis.alerts = [];
    const show = Notification.prototype.show;
    Notification.prototype.show = function () {
      globalThis.alerts.push(this);
      this.on("failed", (_, error) => {
        globalThis.deliveryError = error;
      });
      return show.call(this);
    };
  });
  const page = await open(setup, "Connect");
  await page.getByLabel("Instance access token").waitFor();
  await capture(page, "login");
  await signIn(page, app);
  assert.deepEqual(JSON.parse(read(join(profile, "connection.json"))), {
    mode: "remote",
    origin: baseUrl,
  });
  await page.reload();
  await page.getByText(/Ramp/).first().waitFor();
  await expectMain(({ app }) => app.dock.getBadge() === "3");
  assert.equal(await app.evaluate(() => globalThis.alerts.length), 0);
  assert.equal(await update(page).count(), 0);
  await page.getByRole("searchbox", { name: "Search applications" }).fill("zzznomatches");
  await page.getByText("No matching applications").first().waitFor();
  await capture(page, "filtered");
  assert.equal(await app.evaluate(({ app }) => app.dock.getBadge()), "3");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expectMain(({ BrowserWindow }) => !BrowserWindow.getAllWindows()[0].isVisible());
  const url = `${baseUrl}/api/applications/app-ramp-senior-fe`;
  const request = { value: { kind: "text", text: "$240k base" } };
  const frames = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  cdp.on("Network.eventSourceMessageReceived", (e) => frames.push([e.eventName, e.data]));
  const { response, detail } = await page.evaluate(
    async ({ url, request }) => {
      const patch = await fetch(`${url}/fields/ramp-senior-fe-salary`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!patch.ok) throw new Error("Salary edit failed");
      return { response: await patch.json(), detail: await (await fetch(url)).json() };
    },
    { url, request },
  );
  assert.equal(detail.application.needsInputReason, "review_before_submit");
  await expectMain(() => globalThis.alerts.length > 0);
  const messages = await app.evaluate(() => globalThis.alerts.map((n) => n.body));
  assert.deepEqual(messages, [
    "Application to Senior Frontend Engineer at Ramp is ready to submit",
  ]);
  await app.evaluate(() => {
    globalThis.alerts[0].emit("click");
  });
  await page.waitForURL(url.replace("/api/applications/", "/apps/"));
  await page.getByRole("navigation", { name: "Application sections" }).waitFor();
  await expectMain(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  await capture(page, "canvas");
  save("attention.json", {
    request,
    response,
    detail,
    frames,
    messages,
    filteredBadge: await app.evaluate(({ app }) => app.dock.getBadge()),
    deliveryError: await app.evaluate(() => globalThis.deliveryError),
  });
  assert(
    frames.some(
      ([name, data]) =>
        name === "application.updated" && JSON.parse(data).applicationId === "app-ramp-senior-fe",
    ),
  );
  await app.close();
  app = undefined;
  assert((await fetch(`${baseUrl}/api/health`)).ok);

  const copy = join(root, "apps", "desktop");
  cpSync(join(desktop, "dist"), join(copy, "dist"), { recursive: true });
  cpSync(join(desktop, "package.json"), join(copy, "package.json"));
  symlinkSync(resolve("apps/server"), join(root, "apps", "server"));
  symlinkSync(resolve("apps/web"), join(root, "web"));
  const main = join(copy, "dist/main.js");
  const source = read(main);
  const fixture = source.replace(
    /mode === "signed" \? .*? : void 0,/,
    `
    globalThis.release = Object.assign(new (require("node:events").EventEmitter)(), {
      checkForUpdates() { return null; },
      quitAndInstall() {
        try { process.kill(globalThis.serverPid, 0); globalThis.handoff = "alive"; }
        catch (error) { globalThis.handoff = error.code; }
      }
    }),`,
  );
  assert.notEqual(fixture, source, "Check the bundled updater selection");
  writeFileSync(join(profile, "connection.json"), JSON.stringify({ mode: "local" }));
  execFileSync(process.execPath, ["apps/server/dist/db/seed.js", "manual-review"], {
    env: {
      ...process.env,
      NIGHTSWATCH_DATA_DIR: join(profile, "data"),
      NIGHTSWATCH_DB_PATH: undefined,
    },
  });
  const dmg =
    "https://github.com/gulkaran/nightswatch/releases/download/v1.2.3/Nightswatch-1.2.3-arm64.dmg";
  const github = source.replace(
    /var mode = updateMode\(.*?\);/,
    `var mode = "github";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, options) => url === "https://api.github.com/repos/gulkaran/nightswatch/releases/latest"
      ? Response.json({tag_name:"v1.2.3", assets:[{browser_download_url:"${dmg}"}]})
      : realFetch(url, options);
    globalThis.opened = [];
    require("electron").shell.openExternal = async url => globalThis.opened.push(url);`,
  );
  assert.notEqual(github, source);
  writeFileSync(main, github);
  app = await launch(copy);
  const unsigned = await app.firstWindow();
  const download = unsigned.getByRole("button", { name: "Download Nightswatch 1.2.3 from GitHub" });
  await download.waitFor({ timeout: 15000 });
  for (const name of ["github", "github-collapsed"]) {
    await capture(unsigned, name);
    await download.click();
    await unsigned.getByRole("button", { name: "Toggle sidebar" }).click();
    await unsigned
      .getByRole("searchbox", { name: "Search applications" })
      .waitFor({ state: name === "github" ? "hidden" : "visible" });
  }
  assert.deepEqual(await app.evaluate(() => globalThis.opened), [dmg, dmg]);
  assert((await fetch(new URL("/api/health", unsigned.url()))).ok);
  await app.close();
  writeFileSync(main, fixture);
  app = await launch(copy);
  const local = await app.firstWindow();
  await local.getByText(/Ramp/).first().waitFor();
  const origin = new URL(local.url()).origin;
  assert.equal((await (await fetch(`${origin}/api/health`)).json()).status, "ok");
  const pid = Number(
    execFileSync("pgrep", ["-P", String(app.process().pid), "-f", "node dist/index.js"], {
      encoding: "utf8",
    }).trim(),
  );
  assert(pid > 0);
  writeFileSync(
    join(root, "state.json"),
    JSON.stringify({ pid, baseUrl: origin, authMode: "local" }),
  );
  const doctor = execFileSync(process.execPath, [
    ".agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs",
    "doctor",
    "--run-dir",
    root,
  ]);
  writeFileSync(join(out, "local-doctor.json"), doctor);
  assert(JSON.parse(doctor).ok);
  await app.evaluate((_, pid) => {
    globalThis.serverPid = pid;
    globalThis.release.emit("download-progress", { percent: 42 });
  }, pid);
  const button = update(local);
  await local.getByRole("button", { name: "Downloading update 42%" }).waitFor();
  assert(await button.isDisabled());
  await capture(local, "downloading");
  await app.evaluate(() => {
    globalThis.release.emit("update-downloaded", { version: "1.2.3" });
  });
  await local.getByRole("button", { name: "Restart to update to 1.2.3" }).waitFor();
  assert.equal(await button.innerText(), "Update");
  await capture(local, "ready");
  await local.getByRole("button", { name: "Toggle sidebar" }).click();
  await local.getByRole("searchbox", { name: "Search applications" }).waitFor({ state: "hidden" });
  assert.equal(await button.innerText(), "");
  await capture(local, "collapsed");
  await button.click();
  await expectMain(() => globalThis.handoff === "ESRCH");
  await assert.rejects(fetch(`${origin}/api/health`));
  save("handoff.json", { pid, origin, atInstall: "ESRCH" });
} finally {
  try {
    await app?.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
