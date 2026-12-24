#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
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
import { driveExtension } from "./extension-live.mjs";

const scripts = import.meta.dirname;
const repoRoot = path.resolve(scripts, "../../../..");
const fixture = path.join(
  repoRoot,
  "packages/form-driver/test/fixtures/smartrecruiters-oneclick-apply.html",
);
const applicationId = "app-sr-oneclick-verify";
const postingId = "job-sr-oneclick-verify";

const { values: flags } = parseArgs({
  options: {
    "out-dir": { type: "string" },
    "board-token": { type: "string", default: "Bet3651" },
    "posting-id": { type: "string", default: "744000168771535" },
    "publication-id": { type: "string", default: "1878eccd-938f-4fa9-80a9-b10d2038ae41" },
    company: { type: "string", default: "bet365" },
    title: { type: "string", default: "Senior Back-End Engineer, Sports Platform" },
    executable: { type: "string" },
  },
});

assert(flags["out-dir"], "Required: --out-dir <directory>");
const boardToken = flags["board-token"];
const numericId = flags["posting-id"];
const publicationId = flags["publication-id"];
const company = flags.company;
const title = flags.title;
const out = path.resolve(flags["out-dir"]);
fs.mkdirSync(out, { recursive: true });

const oneClickUrl = `https://jobs.smartrecruiters.com/oneclick-ui/company/${boardToken}/publication/${publicationId}?dcr_ci=${boardToken}`;
const canonicalUrl = `https://jobs.smartrecruiters.com/${boardToken}/${numericId}`;
const wrongTenantUrl = `https://jobs.smartrecruiters.com/oneclick-ui/company/OtherCo/publication/${publicationId}`;

const save = (name, data) =>
  fs.writeFileSync(path.join(out, name), `${JSON.stringify(data, null, 2)}\n`);

function chromePath() {
  if (flags.executable) return flags.executable;
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const expected = chromium.executablePath();
  if (fs.existsSync(expected)) return expected;
  const [cache, suffix] = expected.split(/chromium-\d+/);
  const cached = fs
    .readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((name) => path.join(cache, name, suffix))
    .find((file) => fs.existsSync(file));
  assert(cached, "Set CHROMIUM or --executable to a Chrome for Testing binary");
  return cached;
}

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
          website: "https://alexrivera.dev",
        }),
      })
      .run();
    db.update(runtimeState).set({ daemonState: "paused", firstSyncCompleted: true }).run();
    const now = new Date().toISOString();
    db.insert(boards)
      .values({
        id: "board-sr-verify",
        source: "smartrecruiters",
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
      .get("smartrecruiters", boardToken).id;
    insertPostingWithDescription(
      db,
      {
        id: postingId,
        boardId,
        source: "smartrecruiters",
        externalId: `${boardToken.toLowerCase()}:${numericId}`,
        url: canonicalUrl,
        title,
        company,
        location: "Denver, Colorado, United States",
        remotePolicy: "Hybrid",
        filterVerdict: "passed",
        keywordSpansJson: "[]",
        discoveredAt: now,
      },
      `${title} at ${company}`,
    );
    db.insert(applications)
      .values({
        id: applicationId,
        jobPostingId: postingId,
        status: "needs_input",
        needsInputReason: "extension_required",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const pdfPath = path.join(dir, "resume.pdf");
    fs.writeFileSync(
      pdfPath,
      buildTestPdf([[{ x: 72, y: 720, text: `Alex Rivera - Tailored Resume for ${company}` }]]),
    );
    db.insert(tailoredResumes)
      .values({
        id: "resume-sr-verify",
        applicationId,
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-sr-oneclick-"));
const runDir = path.join(scratch, "run");
const probeDir = path.join(scratch, "probe");
const env = {
  ...process.env,
  HOME: scratch,
  PATH: [probeDir, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
};
const control = (command, ...args) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [path.join(scripts, "control-nightswatch.mjs"), command, "--run-dir", runDir, ...args],
      { env, encoding: "utf8" },
    ),
  );

try {
  const executable = chromePath();
  execFileSync(path.join(scripts, "provider-probe.sh"), [probeDir]);
  fs.copyFileSync(path.join(scripts, "board-provider.mjs"), path.join(probeDir, "codex"));

  const { baseUrl } = control("launch", "--from-db", seed(scratch), "--evidence-dir", out);
  save("doctor.json", control("doctor"));

  const codeRes = await fetch(`${baseUrl}/api/connections/extensions/pairing-code`, {
    method: "POST",
  });
  assert.equal(codeRes.status, 201);
  const { code } = await codeRes.json();
  const pairRes = await fetch(`${baseUrl}/api/extension/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, deviceName: "sr-api-check" }),
  });
  assert.equal(pairRes.status, 201);
  const { token } = await pairRes.json();

  const matchOneClick = await (
    await fetch(`${baseUrl}/api/extension/match`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tabUrl: oneClickUrl, frameUrls: [] }),
    })
  ).json();
  assert.equal(matchOneClick.match, "prepared");
  assert.equal(matchOneClick.posting.id, postingId);
  assert.equal(matchOneClick.application.id, applicationId);

  const matchWrongTenant = await (
    await fetch(`${baseUrl}/api/extension/match`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tabUrl: wrongTenantUrl, frameUrls: [] }),
    })
  ).json();
  assert.equal(matchWrongTenant.match, "unknown");

  const ingestRes = await fetch(`${baseUrl}/api/jobs/ingest-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: oneClickUrl }),
  });
  assert.equal(ingestRes.status, 200);
  const ingestBody = await ingestRes.json();
  assert.equal(ingestBody.created, false);
  assert.equal(ingestBody.detail.application.id, applicationId);
  save("api-checks.json", {
    oneClickUrl,
    match: {
      status: matchOneClick.match,
      postingId: matchOneClick.posting.id,
      applicationId: matchOneClick.application.id,
    },
    wrongTenant: matchWrongTenant,
    ingest: {
      status: ingestRes.status,
      created: ingestBody.created,
      applicationId: ingestBody.detail.application.id,
    },
  });

  const extDir = path.join(out, "extension");
  await driveExtension({
    "run-dir": runDir,
    "evidence-dir": extDir,
    url: oneClickUrl,
    fixture,
    steps: "autofill,submit",
    playwright: path.join(repoRoot, "apps/server/node_modules/playwright-core"),
    executable,
  });

  const reports = JSON.parse(
    fs.readFileSync(path.join(extDir, "fill-reports-after-autofill.json"), "utf8"),
  );
  const byKey = new Map(reports.flatMap((r) => r.fields).map((entry) => [entry.field.key, entry]));
  assert.equal(byKey.size, 14);
  for (const [key, entry] of byKey) {
    assert.equal(entry.status, "verified", `${key} (${entry.field.label}) was ${entry.status}`);
  }
  assert.equal(byKey.get("confirm-email-input")?.observed?.text, "alex.rivera@example.com");
  assert.equal(byKey.get("spl-form-element_10")?.observed?.query, "San Francisco, CA, US");
  assert.equal(byKey.get("spl-form-element_12")?.observed?.query, "+1");
  assert.equal(byKey.get("spl-form-element_5")?.observed?.text, "4155550199");
  assert.deepEqual(byKey.get("spl-dropzone-file-input-1")?.observed, {
    kind: "file",
    asset: "tailored_resume",
  });
  assert.equal(byKey.get("spl-dropzone-file-input-2")?.observed, null);

  const submitted = JSON.parse(
    fs.readFileSync(path.join(extDir, "submitted-application.json"), "utf8"),
  );
  assert.equal(submitted.application.status, "submitted");
  save("passed.json", {
    scenario: "onboarded",
    feature: "xt-match, xt-autofill, ext-match, pipe-ingest-url, fd-widgets",
    oneClickUrl,
    fieldsVerified: byKey.size,
    submittedStatus: submitted.application.status,
  });
} finally {
  if (fs.existsSync(path.join(runDir, "state.json"))) control("stop");
  fs.rmSync(scratch, { recursive: true, force: true });
}
