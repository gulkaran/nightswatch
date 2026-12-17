#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { driveExtension, openSse } from "./extension-live.mjs";

const [runDir, out, executable, mode] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const { scenario, baseUrl } = read(path.join(runDir, "state.json"));
assert.equal(scenario, "generic-apply");
assert.ok(["keep", "change", "drop", "debugger", "reject"].includes(mode));
const dir = path.join(out, mode);
fs.mkdirSync(dir, { recursive: true });
const save = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2));
const application = "app-atlas-platform";
const detail = async () => (await fetch(`${baseUrl}/api/applications/${application}`)).json();
save("before.json", await detail());
const events = openSse(baseUrl);
try {
  assert.ok(await events.waitFor((event) => event.type === "connected", 3000));
  await driveExtension(
    {
      "run-dir": runDir,
      "evidence-dir": dir,
      url: `https://jobs.gem.com/atlas/Platform01/apply?mode=${mode}`,
      fixture: path.resolve(import.meta.dirname, "../fixtures/generic-apply.html"),
      executable,
      playwright: "apps/server/node_modules/playwright-core",
      steps: "autofill",
      upload: "block",
    },
    async (page) => {
      const session = await page.context().newCDPSession(page);
      const { data } = await session.send("Page.captureScreenshot", {
        clip: { x: 0, y: 0, width: 1280, height: 840, scale: 2 },
      });
      fs.writeFileSync(path.join(dir, "application.png"), Buffer.from(data, "base64"));
      return page.evaluate(() => window.fixtureState());
    },
  );
} finally {
  await events.stop();
  save("events.json", events.frames);
  save("after.json", await detail());
}
const summary = read(path.join(dir, "summary.json"));
const reports = read(path.join(dir, "fill-reports-after-autofill.json"));
assert.equal(summary.applicationId, application);
assert.equal(read(path.join(dir, "before.json")).fields.length, 0);
assert.equal(read(path.join(dir, "after.json")).fields.length, 6);
assert.ok(
  events.frames.some(
    ({ data }) => data.type === "application.updated" && data.applicationId === application,
  ),
);
assert.equal(summary.submitEventsCancelled, 0);
const {
  events: log,
  location,
  selected,
  passwordEmpty,
  remainingFiles,
  chip,
  alert,
} = summary.fixture;
const city = mode === "debugger" ? "Toronto, Ontario, Canada" : "Toronto, ON, Canada";
assert.equal(location, city);
assert.deepEqual(
  log.filter((e) => e.type === "pick").map((e) => e.value),
  [city],
);
assert.equal(selected, "Yes");
assert.ok(passwordEmpty);
const fields = reports.flatMap((report) => report.fields);
assert.equal(fields.length, 6);
const file = fields.find((entry) => entry.field.kind === "file");
for (const field of fields) {
  if (field === file && mode === "reject") continue;
  assert.equal(field.status, "verified", field.field.label);
  assert.ok(field.observed, field.field.label);
}
assert.ok(
  fields.some((entry) => entry.observed?.text === city || entry.observed?.accept?.includes(city)),
);
const direct = mode === "keep" || mode === "change";
const uploads = log.filter((e) => e.type === "change" || e.type === "drop");
assert.deepEqual(
  uploads.map((e) => e.type),
  direct ? ["change"] : mode === "drop" ? ["change", "drop"] : ["change", "drop", "change"],
);
assert.ok(uploads.every((e) => e.bytes > 0 && e.name === "Alex-Rivera-Resume.pdf"));
assert.equal(uploads[0].trusted, false);
if (!direct) {
  assert.deepEqual(
    log
      .filter((e) => ["dragenter", "dragover", "drop"].includes(e.type) && !e.trusted)
      .map((e) => e.type),
    ["dragenter", "dragover", "drop"],
  );
}
if (mode === "debugger" || mode === "reject") {
  assert.ok(uploads.at(-1).trusted && uploads.at(-1).marked);
}
if (mode === "reject") {
  assert.ok(alert && !chip);
  assert.equal(remainingFiles, 1);
  assert.match(summary.panel.autofill, /attach it manually/i);
  assert.equal(file.status, "mismatch");
  assert.equal(file.observed, null);
  assert.doesNotMatch(summary.panel.autofill, /✓ Attached/);
} else {
  assert.ok(chip.includes(uploads.at(-1).name));
  assert.equal(remainingFiles, mode === "keep" ? 1 : 0);
  assert.match(summary.panel.autofill, /✓ Attached/);
}
save("passed.json", { scenario, feature: "xt-attach, fd-widgets", mode, fields: fields.length });
