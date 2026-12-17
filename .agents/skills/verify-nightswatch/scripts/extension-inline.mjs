#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { driveExtension, openSse } from "./extension-live.mjs";

const [runDir, executable, mode] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const { scenario, dataDir, baseUrl, evidenceDir: out } = read(path.join(runDir, "state.json"));
assert.equal(scenario, "generic-apply");
assert.ok(["change", "debugger"].includes(mode));
const probe = path.join(out, "probe");
const save = (name, value) =>
  fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2));
const id = "app-atlas-platform";
const detail = async () => (await fetch(`${baseUrl}/api/applications/${id}`)).json();
const { providers } = await (await fetch(`${baseUrl}/api/providers`)).json();
for (const name of ["codex", "claude", "agy"]) {
  assert.equal(providers.find((p) => p.provider === name)?.resolvedPath, path.join(probe, name));
}
const before = await detail();
save("before.json", before);
assert.equal(before.fields.length, 0);
const release = path.join(probe, "release");
assert.ok(!fs.existsSync(release));
const manual =
  "I built a TypeScript editor for distributed teams. I want to make collaboration easier at Atlas.";
const instruction = "Keep the editor example and connect it to Atlas.";
const events = openSse(baseUrl);
const exchanges = [];
const waitFor = async (test, label, ms = 10000) => {
  const deadline = Date.now() + ms;
  do {
    const result = await test();
    if (result) return result;
    await delay(60);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
};

// Inspect Chrome's closed shadow tree without replacing attachShadow or exposing it to the page.
async function overlay(session) {
  const { root } = await session.send("DOM.getDocument", { depth: 2, pierce: true });
  const html = root.children.find((node) => node.nodeName === "HTML");
  const host = html.children.find((node) => node.localName === "nightswatch-field-overlays");
  if (!host) return null;
  const [shadow] = host.shadowRoots;
  assert.equal(shadow.shadowRootType, "closed");
  const { object } = await session.send("DOM.resolveNode", { nodeId: shadow.nodeId });
  const { result, exceptionDetails } = await session.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    returnByValue: true,
    functionDeclaration: function inspect() {
      const center = (el) => {
        if (!el || !el.checkVisibility()) return null;
        const box = el.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      };
      const buttons = [...this.querySelectorAll("button")];
      const badges = buttons.filter((b) => b.querySelector("img"));
      const badge = badges[0];
      const send = this.querySelector('[aria-label="Send edit"]');
      return {
        count: badges.length,
        badge: center(badge),
        title: badge?.title,
        disabled: badge?.disabled,
        image: badge?.querySelector("img").naturalWidth,
        animation: badge && getComputedStyle(badge, "::after").animationName,
        spinning: badge
          ?.getAnimations({ subtree: true })
          .some((a) => a.animationName === "spin" && a.playState === "running"),
        dialog: this.querySelector('[role="dialog"]')?.getAttribute("aria-label"),
        prompt: this.querySelector("textarea")?.placeholder,
        send: center(send),
        arrow: send?.textContent,
        undo: center(buttons.find((b) => b.textContent === "Undo")),
        history: [...this.querySelectorAll('[role="log"] p')].map((p) => p.textContent),
      };
    }.toString(),
  });
  assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
  return result.value;
}

async function inspect(page) {
  const ctx = page.context();
  const panel = page.frames().find((frame) => frame.url().includes("/sidepanel.html"));
  const why = page.getByRole("textbox", { name: "Why Atlas?" });
  ctx.on("response", (res) => {
    if (
      !res.url().startsWith(`${baseUrl}/api/extension/applications/${id}/`) ||
      !/\/(resolve-profile|draft|revise|chat)$/.test(res.url())
    )
      return;
    const request = res.request();
    exchanges.push({
      url: res.url(),
      status: res.status(),
      request: request.postDataJSON(),
      body: res.json().catch(() => null),
    });
  });
  const autofill = panel.getByRole("button", { name: "Autofill", exact: true });
  await autofill.press("Enter");
  await panel.getByRole("button", { name: "Autofilling…", exact: true }).waitFor({ timeout: 4000 });
  await panel.getByText("Drafting 1 AI answer…", { exact: true }).waitFor({ timeout: 35000 });
  await waitFor(() => fs.existsSync(path.join(probe, "drafting")), "held provider");
  const key = fs.readFileSync(path.join(probe, "drafting"), "utf8");
  const session = await ctx.newCDPSession(page);
  async function capture(name, clip) {
    const { data } = await session.send("Page.captureScreenshot", {
      clip: { x: 0, y: 0, width: 1280, height: 900, ...clip, scale: 2 },
    });
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, "base64"));
  }
  async function badge(name, pending = false) {
    const state = await waitFor(async () => {
      const value = await overlay(session);
      return value?.badge && value.image && value.disabled === pending && value;
    }, name);
    const rect = await why.boundingBox();
    const [x, y] = state.badge;
    const formMutations = await page.evaluate(() => window.formMutations);
    save(`${name}.json`, { state, rect, formMutations });
    assert.equal(state.count, 1);
    assert.ok(x > rect.x && x < rect.x + rect.width && y > rect.y && y < rect.y + rect.height);
    assert.equal(state.title, pending ? "Drafting answer…" : "Edit with Nightswatch AI");
    assert.equal(state.animation, pending ? "spin" : "none");
    assert.equal(state.spinning, pending);
    assert.equal(formMutations, 0);
    return state;
  }

  await badge("pending", true);
  const phase = await page.evaluate(() => {
    const form = document.querySelector("job-application").shadowRoot;
    const value = (id) => form.getElementById(id).value;
    return {
      ...window.fixtureState(),
      values: ["first", "last", "email", "salary", "gender", "why"].map(value),
      consent: form.getElementById("privacy").checked,
    };
  });
  save("phase.json", phase);
  await capture("01-drafting");
  fs.writeFileSync(path.join(out, "drafting.yml"), await panel.locator("body").ariaSnapshot());
  assert.deepEqual(phase.values, [
    "Alex",
    "Rivera",
    "alex.rivera@example.com",
    "250000",
    "decline",
    "",
  ]);
  assert.ok(phase.consent);
  assert.match(phase.chip, /Alex-Rivera-Resume\.pdf/);
  assert.match(await panel.locator("main").innerText(), /✓ Attached/);
  const uploads = phase.events.filter((e) => ["change", "drop"].includes(e.type));
  assert.deepEqual(
    uploads.map((e) => e.type),
    mode === "debugger" ? ["change", "drop", "change"] : ["change"],
  );
  assert.ok(uploads.every((e) => e.bytes > 0 && e.name === "Alex-Rivera-Resume.pdf"));
  assert.equal(uploads.at(-1).trusted, mode === "debugger");
  if (mode === "debugger") assert.ok(uploads.at(-1).marked);
  const resolved = exchanges.find((e) => e.url.endsWith("/resolve-profile"));
  assert.deepEqual((await resolved.body).pendingAiKeys, [key]);
  assert.ok(!exchanges.some((e) => e.url.endsWith("/draft")));
  fs.writeFileSync(release, "");
  await autofill.waitFor({ timeout: 15000 });
  const ready = await badge("ready");
  const draft = await detail();
  save("draft.json", draft);
  const answer = (data) => data.fields.find((entry) => entry.field.key === key).answer;
  assert.equal(answer(draft).origin, "ai");
  assert.equal(await why.inputValue(), answer(draft).value.text);
  await waitFor(async () => why.evaluate((el) => !el.style.outline), "end of draft highlight");
  await why.fill(manual);
  await page.mouse.click(...ready.badge);
  const chat = await waitFor(async () => {
    const state = await overlay(session);
    return state?.send && state;
  }, "chat");
  assert.equal(chat.dialog, "Why Atlas?");
  assert.equal(chat.prompt, "Ask for an edit…");
  assert.equal(chat.arrow, "↑");
  assert.deepEqual(chat.history, []);
  const area = await why.boundingBox();
  const clip = { x: Math.floor(area.x) - 48, y: Math.floor(area.y) - 34, width: 1030, height: 316 };
  await page.keyboard.insertText(instruction);
  await capture("02-composer", { ...clip, height: 236 });
  await page.mouse.click(...(await overlay(session)).send);
  await page.waitForFunction(
    (previous) => {
      const input = document.querySelector("job-application").shadowRoot.querySelector("textarea");
      return (
        input.value !== previous &&
        getComputedStyle(input).outlineColor === "rgb(22, 163, 74)" &&
        input.style.outlineWidth === "2px"
      );
    },
    manual,
    { timeout: 10000 },
  );
  await capture("03-revised", clip);
  const revised = await why.inputValue();
  assert.ok(revised && revised !== manual);
  const edit = exchanges.find((e) => e.url.endsWith("/revise"));
  assert.equal(edit.request.currentText, manual);
  assert.equal(edit.request.instruction, instruction);
  assert.equal((await edit.body).text, revised);
  const history = [instruction, revised];
  const changed = await badge("revised");
  assert.deepEqual(changed.history, history);
  await page.mouse.click(...changed.undo);
  await waitFor(async () => (await why.inputValue()) === manual, "Undo");
  assert.equal((await badge("undo")).undo, null);
  await capture("undo", clip);
  await page.reload();
  await page.locator("nightswatch-panel").waitFor({ state: "attached" });
  await page.waitForFunction(() => document.querySelector("nightswatch-panel").offsetHeight > 100);
  const restored = await badge("restored");
  assert.equal(await why.inputValue(), "");
  await capture("reload");
  await page.mouse.click(...restored.badge);
  await waitFor(async () => (await overlay(session))?.history.length === 2, "chat history");
  assert.deepEqual((await badge("reopened")).history, history);
  await capture("history", clip);
  const after = await detail();
  save("after.json", after);
  assert.equal(answer(after).value.text, revised);
  const db = new DatabaseSync(path.join(dataDir, "nightswatch.sqlite"), { readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT role,content FROM chat_messages WHERE application_id=? AND field_key=? ORDER BY rowid",
      )
      .all(id, key);
    const field = db
      .prepare(
        "SELECT origin,value_json FROM application_fields WHERE application_id=? AND field_key=?",
      )
      .get(id, key);
    save("sqlite.json", { rows, field });
    assert.deepEqual(
      rows.map((r) => r.role),
      ["user", "assistant"],
    );
    assert.deepEqual(
      rows.map((r) => r.content),
      history,
    );
    assert.equal(field.origin, "ai");
    assert.equal(JSON.parse(field.value_json).text, revised);
  } finally {
    db.close();
  }
  return { scenario, mode, feature: "xt-progressive, xt-inline", key, revised };
}

try {
  assert.ok(await events.waitFor((e) => e.type === "connected", 3000));
  await driveExtension(
    {
      "run-dir": runDir,
      "evidence-dir": out,
      executable,
      deviceScaleFactor: 2,
      playwright: "apps/server/node_modules/playwright-core",
      url: `https://jobs.gem.com/atlas/Platform01/apply?inline&mode=${mode}`,
      fixture: path.resolve(import.meta.dirname, "../fixtures/generic-apply.html"),
      upload: "block",
    },
    inspect,
  );
  assert.equal(read(path.join(out, "summary.json")).submitEventsCancelled, 0);
  assert.ok(
    events.frames.filter(
      ({ data }) => data.type === "application.updated" && data.applicationId === id,
    ).length >= 3,
  );
  assert.ok(exchanges.every((e) => e.status === 200));
} finally {
  fs.writeFileSync(release, "");
  await events.stop();
  save("events.json", events.frames);
  save(
    "exchanges.json",
    await Promise.all(exchanges.map(async (e) => ({ ...e, body: await e.body }))),
  );
}
