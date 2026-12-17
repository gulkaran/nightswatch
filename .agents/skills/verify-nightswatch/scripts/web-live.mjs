#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { chromium } from "../../../../apps/server/node_modules/playwright-core/index.mjs";

const [runDir, out, action, name, toggle] = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(path.join(runDir, "state.json"), "utf8"));
const { baseUrl, scenario, submitUrlMap } = state;
if (new URL(baseUrl).hostname !== "127.0.0.1") throw new Error("Expected control instance");
if (action === "submit") {
  const fixture = submitUrlMap?.["https://job-boards.greenhouse.io/"];
  if (
    scenario !== "ready-to-submit" ||
    name !== "Data Engineer" ||
    !/^http:\/\/127\.0\.0\.1:\d+\/greenhouse\/$/.test(fixture)
  ) {
    throw new Error("Submit requires the mapped Discord seed and loopback fixture");
  }
}
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(12000);
  const role = (role, name) => page.getByRole(role, { name, exact: true });
  const button = (name) => role("button", name);
  const capture = async (step) => {
    fs.writeFileSync(path.join(out, `${step}.yml`), await page.locator("body").ariaSnapshot());
    await page.screenshot({ path: path.join(out, `${step}.png`), fullPage: true });
  };
  await page.goto(baseUrl + (action === "canvas" ? `/apps/${encodeURIComponent(name)}` : "/"));
  await button("Settings").waitFor();
  if (action === "canvas") {
    await page.getByRole("button", { name: /^Trace\b/ }).waitFor();
  } else if (action === "answers") {
    if (scenario !== "manual-review") throw new Error("Answers requires manual-review");
    await page.goto(`${baseUrl}/apps/app-ramp-senior-fe/answers`);
    const salary = role("textbox", "What are your salary expectations?");
    const url = `${baseUrl}/api/applications/app-ramp-senior-fe/fields/ramp-senior-fe-salary`;
    const edits = [];
    const held = Promise.withResolvers();
    await page.route(url, async (route) => {
      if (!edits.length) await held.promise;
      const response = await route.fetch();
      edits.push({ request: route.request().postDataJSON(), response: await response.json() });
      await route.fulfill({ response });
    });
    await Promise.all([page.waitForRequest(url), salary.fill("$200k")]);
    if (await button("Save").count()) throw new Error("Found a manual Save button");
    if (!(await salary.isEditable())) throw new Error("Saving locked the editor");
    await page.getByText("Saving…", { exact: true }).waitFor();
    await capture("saving");
    await salary.fill("$240k base");
    held.resolve();
    await page.getByText("Saved", { exact: true }).waitFor();
    await capture("saved");
    fs.writeFileSync(
      path.join(out, "answers.json"),
      JSON.stringify({ scenario, action, edits }, null, 2),
    );
    await page.reload();
    await salary.waitFor();
    if ((await salary.inputValue()) !== "$240k base") throw new Error("Lost the latest edit");
    if (await button("Mark reviewed").count()) throw new Error("Unexpected review button");
  } else if (action === "raven-prompt") {
    if (scenario !== "manual-review") throw new Error("Raven requires manual-review");
    const url = `${baseUrl}/api/settings/prompts/assistant`;
    const readPrompt = async () => {
      const response = await page.request.get(`${baseUrl}/api/settings`);
      return (await response.json()).prompts.find((entry) => entry.stage === "assistant");
    };
    const original = await readPrompt();
    if (original.isCustom) throw new Error("Start with the default Raven prompt");
    const errors = [];
    const writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.url() === url && request.method() === "PUT") writes.push(request.postDataJSON());
    });
    await button("Settings").click();
    await role("navigation", "Settings sections").getByRole("button", { name: "Prompts" }).click();
    await button("Raven Assistant").click();
    const draft = "You are Raven. Reply in one sentence.";
    const editor = role("textbox", "Raven Assistant system prompt");
    const [put] = await Promise.all([page.waitForResponse(url), editor.fill(draft)]);
    await page.getByText("Saved", { exact: true }).waitFor();
    const saved = await readPrompt();
    await capture("custom");
    const held = Promise.withResolvers();
    await page.route(url, async (route) => {
      await held.promise;
      await route.continue();
    });
    await Promise.all([page.waitForRequest(url), button("Reset to default").click()]);
    await button("Keyword Extraction").click();
    const other = role("textbox", "Keyword Extraction system prompt");
    const before = await other.innerText();
    const response = page.waitForResponse(url);
    held.resolve();
    const reset = await response;
    await page.locator("header").getByText("Reset to default", { exact: true }).waitFor();
    if ((await other.innerText()) !== before)
      throw new Error("Raven reset replaced another prompt");
    await button("Raven Assistant").click();
    const restored = await readPrompt();
    fs.writeFileSync(
      path.join(out, "raven-prompt.json"),
      JSON.stringify(
        {
          scenario,
          action,
          writes,
          errors,
          put: await put.json(),
          saved,
          reset: await reset.json(),
          restored,
        },
        null,
        2,
      ),
    );
    if (errors.length || writes.length !== 1 || !saved.isCustom || saved.prompt !== draft)
      throw new Error(
        `Expected one clean Raven save, got ${writes.length} writes and ${errors.length} errors`,
      );
    if (
      reset.request().method() !== "DELETE" ||
      restored.isCustom ||
      restored.prompt !== original.prompt
    )
      throw new Error("Raven prompt did not reset");
  } else if (action === "autosave") {
    if (scenario !== "manual-review") throw new Error("Autosave requires manual-review");
    const profile = async () => {
      await button("Settings").click();
      await role("navigation", "Settings sections")
        .getByRole("button", { name: "Profile", exact: true })
        .click();
    };
    await profile();
    await button("Add education").click();
    const address = role("textbox", "Street address");
    const saved = page.waitForResponse(
      (r) => r.url() === `${baseUrl}/api/settings/profile` && r.request().method() === "PATCH",
    );
    await address.fill("45 Example Street");
    if (!(await saved).ok()) throw new Error("Incomplete education row blocked address save");
    await page.getByText("Profile saved", { exact: true }).waitFor();
    await capture("address");
    await role("textbox", "School").last().fill("Example University");
    const flushed = page.waitForResponse(
      (r) => r.url() === `${baseUrl}/api/settings/profile` && r.request().method() === "PATCH",
    );
    await button("Close settings").click();
    if (!(await flushed).ok()) throw new Error("Close failed to flush profile");
    await page.reload();
    await profile();
    if (
      (await address.inputValue()) !== "45 Example Street" ||
      (await role("textbox", "School").last().inputValue()) !== "Example University"
    )
      throw new Error("Profile changes lost");
  } else if (action === "settings") {
    await button("Settings").click();
    await role("navigation", "Settings sections")
      .getByRole("button", { name, exact: true })
      .click();
    if (toggle === "Auto Prepare") {
      const control = role("switch", toggle);
      if (await control.isChecked()) throw new Error("Start with Auto Prepare off");
      await control.click();
      await role("alertdialog", "Turn on Auto Prepare?").waitFor();
      await capture("warning");
      await button("Cancel").click();
    }
  } else if (action === "sections") {
    const main = page.getByRole("main");
    const needs = main.getByRole("button", { name: /^Needs Your Action 3$/ });
    const submitted = main.getByRole("button", { name: /^Submitted 1$/ });
    const application = main.getByRole("link", { name: /Design Engineer.*Vercel/ });
    const findings = role("textbox", "Search recent findings");
    await needs.waitFor();
    if (
      (await needs.getAttribute("aria-expanded")) !== "true" ||
      (await submitted.getAttribute("aria-expanded")) !== "false" ||
      (await application.count()) !== 0
    )
      throw new Error("Unexpected initial sections");
    await findings.waitFor();
    await capture("default");
    await needs.press("Enter");
    if ((await needs.getAttribute("aria-expanded")) !== "false")
      throw new Error("Action list stayed open");
    await submitted.click();
    await application.hover();
    if (await main.getByRole("button", { name: "Dismiss Design Engineer", exact: true }).count())
      throw new Error("Submitted application can be dismissed");
    await findings.waitFor();
    await capture("expanded");
    await application.click();
    await page.waitForURL(`${baseUrl}/apps/app-vercel-design-eng`);
    await page.getByRole("button", { name: /^Trace\b/ }).waitFor();
  } else if (action === "filters") {
    if (scenario !== "manual-review") throw new Error("Filters requires manual-review");
    const query = role("textbox", "Search recent findings");
    const chip = button("Remove Company filter");
    await button("Filters").click();
    await role("menuitem", "Company").click();
    await page.getByRole("menuitemcheckbox", { name: /Notion/ }).click();
    await query.click();
    await query.fill("Product");
    await chip.waitFor();
    await capture("filtered");
    await page.getByRole("button", { name: /^Product Engineer, Notion AI/ }).click();
    await page.waitForURL("**/apps/*");
    await page.getByRole("button", { name: /^Trace\b/ }).waitFor();
    await capture("posting");
    await page.goBack();
    await query.waitFor();
    if ((await query.inputValue()) !== "Product" || !(await chip.isVisible()))
      throw new Error("Back lost the search or Company filter");
    await capture("restored");
    await chip.click();
    await query.fill("");
    await page
      .getByRole("link", { name: /Ramp.*Frontend|Frontend.*Ramp/ })
      .first()
      .click();
    await page.waitForURL("**/apps/*");
    await page.goBack();
    await query.waitFor();
    if ((await query.inputValue()) || (await chip.count()))
      throw new Error("Cleared filters returned");
  } else if (action === "findings") {
    await role("button", `Dismiss ${name}`).waitFor();
  } else if (["prepare", "dismiss", "submit"].includes(action)) {
    const row = page
      .getByRole("listitem")
      .filter({ has: button(`${action === "submit" ? "Submit" : "Dismiss"} ${name}`) });
    await row.hover();
    if (action === "prepare") await row.getByRole("button").filter({ hasText: name }).click();
    const target =
      action === "prepare"
        ? button("Prepare Application")
        : button(`${action === "submit" ? "Submit" : "Dismiss"} ${name}`);
    await target.waitFor();
    await capture("before");
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().startsWith(`${baseUrl}/api/`) &&
        r.url().endsWith(`/${action}`),
    );
    await target.click();
    const result = await response;
    fs.writeFileSync(
      path.join(out, "response.json"),
      JSON.stringify(
        {
          scenario,
          action,
          name,
          url: result.url(),
          status: result.status(),
          body: await result.json(),
        },
        null,
        2,
      ),
    );
    if (!result.ok()) throw new Error(`HTTP ${result.status()}`);
    if (action === "dismiss") await button("Undo").waitFor();
  } else
    throw new Error(
      "Expected canvas, answers, settings, autosave, sections, findings, filters, prepare, dismiss or submit",
    );
  await capture("after");
} finally {
  await browser.close();
}
