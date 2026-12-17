import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = mkdtempSync(join(tmpdir(), "nightswatch-package-"));
const evidence = resolve(process.argv[2] ?? "artifacts/desktop-local");
mkdirSync(evidence, { recursive: true });
const source = fileURLToPath(
  new URL(
    `../release/${process.arch === "arm64" ? "mac-arm64" : "mac"}/Nightswatch.app`,
    import.meta.url,
  ),
);
const bundle = join(root, "Nightswatch.app");
cpSync(source, bundle, { recursive: true, verbatimSymlinks: true });
const runtime = join(bundle, "Contents/Resources/runtime");
const node = join(runtime, "node");
const cwd = join(runtime, "server");
const profile = join(root, "profile");
const data = join(profile, "data");
const env = { ...process.env, NIGHTSWATCH_DATA_DIR: data };
env.NODE_PATH = undefined;
env.NIGHTSWATCH_DB_PATH = undefined;
const launch = () =>
  _electron.launch({
    executablePath: join(bundle, "Contents/MacOS/Nightswatch"),
    args: [`--user-data-dir=${profile}`],
    cwd: root,
    env: { ...env, NIGHTSWATCH_DB_PATH: ":memory:", NIGHTSWATCH_SUBMIT_URL_MAP: "invalid" },
    timeout: 30000,
  });
const capture = async (page, name) => {
  writeFileSync(join(evidence, `${name}.txt`), await page.locator("body").ariaSnapshot());
  await page.screenshot({ animations: "disabled", path: join(evidence, `${name}.png`) });
};
const remote = createServer((_req, res) => res.end("Remote test server"));
let app;
let origin;
function serverPids() {
  return execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(`${node} dist/index.js`))
    .map((line) => Number.parseInt(line.trim(), 10));
}
async function quit() {
  await app.close();
  app = undefined;
  assert.deepEqual(serverPids(), []);
  await assert.rejects(fetch(`${origin}/api/health`));
}
try {
  assert(!existsSync(join(cwd, "data")));
  execFileSync(
    node,
    [
      "-e",
      `require("impit");require.resolve("@nightswatch/form-driver/bundle");require("node:assert")(process.versions.node.startsWith("24."))`,
    ],
    { cwd, env },
  );
  app = await launch();
  const setup = await app.firstWindow();
  await setup.locator("#local").waitFor();
  await capture(setup, "connect");
  const opened = app.waitForEvent("window", { timeout: 45000 });
  await setup.locator("#local").click();
  const first = await opened;
  await first.waitForURL("http://127.0.0.1:*/**", { timeout: 15000 });
  origin = new URL(first.url()).origin;
  const health = await (await fetch(`${origin}/api/health`)).json();
  console.log(health);
  assert(health.schemaVersion >= 2 && health.status === "ok");
  assert(existsSync(join(data, "nightswatch.sqlite")));
  const pids = serverPids();
  assert.equal(pids.length, 1);
  writeFileSync(
    join(root, "state.json"),
    JSON.stringify({ pid: pids[0], baseUrl: origin, authMode: "local" }),
  );
  const doctor = execFileSync(process.execPath, [
    ".agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs",
    "doctor",
    "--run-dir",
    root,
  ]);
  writeFileSync(join(evidence, "doctor.json"), doctor);
  assert(JSON.parse(doctor).ok);
  await quit();
  execFileSync(node, ["dist/db/seed.js", "manual-review"], { cwd, env, stdio: "inherit" });
  app = await launch();
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForURL(`${origin}/`);
  await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
  await page.getByText(/Ramp/).first().waitFor();
  const { providers } = await (await fetch(`${origin}/api/providers`)).json();
  console.log(providers.map((p) => p.resolvedPath));
  assert(providers.some((p) => p.resolvedPath));
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await capture(page, "mission");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByText("Providers", { exact: true }).first().click();
  await page.getByText("Subscription CLIs", { exact: true }).first().waitFor();
  await page.locator('[aria-label="Loading providers"]').waitFor({ state: "hidden" });
  await page.getByText("Antigravity", { exact: true }).filter({ visible: true }).first().waitFor();
  await capture(page, "providers");
  const setting = { deleteClosedPostingsAfterDays: 47 };
  assert(
    (
      await fetch(`${origin}/api/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(setting),
      })
    ).ok,
  );
  await quit();
  remote.listen(Number(new URL(origin).port), "127.0.0.1");
  await once(remote, "listening");
  const old = origin;
  app = await launch();
  const fallback = await app.firstWindow();
  await fallback.waitForURL("http://127.0.0.1:*/**");
  origin = new URL(fallback.url()).origin;
  assert.notEqual(origin, old);
  const settings = await (await fetch(`${origin}/api/settings`)).json();
  assert.equal(settings.settings.deleteClosedPostingsAfterDays, 47);
  const pair = await fetch(`${origin}/api/connections/extensions/pairing-code`, {
    method: "POST",
    headers: { "X-Forwarded-Host": new URL(old).host },
  });
  assert.equal((await pair.json()).engineUrl, origin);
  const changed = app.waitForEvent("window");
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()
      .items[0].submenu.items.find((i) => i.label === "Change Server")
      .click(),
  );
  const connect = await changed;
  assert.deepEqual(serverPids(), []);
  await connect.locator("#address").fill(old);
  const switched = app.waitForEvent("window");
  await connect.locator("button[type=submit]").click();
  await (await switched).getByText("Remote test server").waitFor();
  await quit();
  assert.equal(await (await fetch(old)).text(), "Remote test server");
  execFileSync(
    node,
    [
      "--input-type=module",
      "-e",
      `import {resolveTectonicBinary} from "./dist/resume/tectonic.js";import {execFileSync} from "node:child_process";const bin=await resolveTectonicBinary({dataDir:process.env.NIGHTSWATCH_DATA_DIR});execFileSync(bin,["--version"],{stdio:"inherit"})`,
    ],
    { cwd, env, stdio: "inherit" },
  );
  console.log("Packaged app passed", evidence);
} finally {
  await app?.close();
  remote.close();
  rmSync(root, { recursive: true, force: true });
}
